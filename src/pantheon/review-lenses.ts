/**
 * Themis Review Lenses — parallel, read-only, deterministic review layers.
 *
 * Four independent lenses (security, contract, regression, design) scan the
 * same read-only input and each emit falsifiable findings. Aggregation turns
 * those findings into a single verdict compatible with
 * `pantheon_review_verdict` (`review-verdict.ts`): the lens layer never
 * dispatches sessions or adds remediation turns — it only returns data that
 * the existing verdict/reflex machinery consumes within its own bounds
 * (max-2 synthetic remediations in review-verdict, maxRetries in reflex).
 *
 * Quorum table (deterministic, see `aggregateLensResults`):
 *
 * | Finding shape                                             | Outcome |
 * | --------------------------------------------------------- | ------- |
 * | Floor-equivalent rule, severity critical/major, file:line present | BLOCK alone (single lens) |
 * | Non-Floor major/critical finding(s) from >= 2 distinct lenses, each file:line | BLOCK (corroborated) |
 * | Single-lens non-Floor finding(s), however many            | PASS + APPROVE_WITH_NOTES |
 * | Floor finding without a file:line location                | cannot BLOCK (BLOCK requires >= 1 falsifiable file:line finding) |
 * | Minor findings, including design Finish-tier failures     | never BLOCK; Finish reasons always surfaced in `reasons` |
 *
 * Design lens consumer caveats (PR16 `design-evidence.ts`, consumed read-only):
 *
 * - Surface Finish failures from `reasons`/results — the gate `verdict`
 *   alone hides them (a Finish-only FAIL still evaluates to PASS), so this
 *   adapter copies Finish messages into lens `reasons` and the aggregator
 *   always propagates them.
 * - The heading-order check is full-page: feed full HTML documents. Fragment
 *   HTML (no `<html>` root) is guarded here — its heading FAIL is downgraded
 *   to UNVERIFIED with an explicit reason instead of a spurious Floor BLOCK.
 * - Receipt `url` is optional in PR16 but required at this call site for the
 *   web surface (`buildDesignReceiptForReview` throws without it).
 * - Receipt verification is an unkeyed-hash consistency check only. Verdicts
 *   are always re-derived from machine results (`rederiveDesignReceipt`);
 *   a claimed verdict or hash is never trusted as authenticity.
 *
 * Seeded static heuristics only — no LLM, no I/O, no mutation of input.
 *
 * @module review-lenses
 */

import {
  type BuildReceiptInput,
  buildDesignEvidenceReceipt,
  CHECK_TIERS,
  DESIGN_CHECK_IDS,
  type DesignEvidenceInput,
  type DesignEvidenceReceiptV1,
  type DesignSurface,
  type DesignTier,
  evaluateDesignEvidenceGate,
  type GateEvaluation,
  getSurfaceProfile,
  runDesignEvidenceChecks,
  type SurfaceProfile,
  verifyDesignEvidenceReceipt,
} from './design-evidence.ts'
import type { ReviewFinding, ReviewVerdictValue } from './review-verdict.ts'

export type ReviewLensId = 'security' | 'contract' | 'regression' | 'design'
export type LensSeverity = 'critical' | 'major' | 'minor'
export type LensStatus = 'PASS' | 'FAIL' | 'UNVERIFIED' | 'N/A'

export const REVIEW_LENS_ORDER: readonly ReviewLensId[] = [
  'security',
  'contract',
  'regression',
  'design',
]

export interface LensFinding {
  readonly lens: ReviewLensId
  readonly severity: LensSeverity
  readonly file: string
  /** 1-based line number when the defect is locatable; BLOCK requires it. */
  readonly line?: number
  readonly ruleId: string
  /** Falsifiable claim: an observer can check the named line for the pattern. */
  readonly claim: string
  /** Floor-equivalent rules may BLOCK alone (see quorum table above). */
  readonly floorEquivalent: boolean
  /** Design-evidence tier, when this finding came through the design adapter. */
  readonly tier?: DesignTier
  readonly suggestion?: string
}

export interface LensResult {
  readonly lens: ReviewLensId
  readonly status: LensStatus
  readonly findings: readonly LensFinding[]
  /** Always surfaced by aggregation — design Finish failures live here. */
  readonly reasons: readonly string[]
  readonly summary: string
}

export interface LensFileInput {
  readonly path: string
  readonly content: string
}

export interface ContractExpectation {
  readonly expectedExports?: readonly { readonly file: string; readonly name: string }[]
  readonly expectedSignatures?: readonly {
    readonly file: string
    readonly name: string
    readonly signature: string
  }[]
}

export interface DesignLensExtra {
  /** File label used for located HTML findings. */
  readonly htmlFile?: string
  /** File label used for located CSS findings. */
  readonly cssFile?: string
  /** Pre-built PR16 receipt; verdict is re-derived from its results. */
  readonly receipt?: DesignEvidenceReceiptV1
  /** ISO instant used for waiver/gate evaluation (tests pin this). */
  readonly now?: string
}

export type DesignLensInput = Omit<DesignEvidenceInput, 'surface'> & {
  readonly surface?: DesignSurface
} & DesignLensExtra

export interface ReviewLensInput {
  readonly files?: readonly LensFileInput[]
  readonly diffText?: string
  readonly surface?: DesignSurface
  readonly surfaceProfile?: SurfaceProfile
  readonly design?: DesignLensInput
  readonly contract?: ContractExpectation
}

/** A lens is a pure, read-only function over the same input as its siblings. */
export interface ReviewLens {
  readonly id: ReviewLensId
  run(input: ReviewLensInput): LensResult
}

export interface LensAggregation {
  readonly verdict: 'PASS' | 'BLOCK'
  /** Compatible with `pantheon_review_verdict` values. */
  readonly reviewVerdict: ReviewVerdictValue
  readonly summary: string
  readonly findings: readonly LensFinding[]
  readonly blockingFindings: readonly LensFinding[]
  readonly reasons: readonly string[]
  readonly lensResults: readonly LensResult[]
}

export interface LensRuleInfo {
  readonly id: string
  readonly lens: ReviewLensId
  readonly severity: LensSeverity
  readonly floorEquivalent: boolean
  readonly description: string
}

export function formatLensFindingLocation(finding: LensFinding): string {
  return finding.line !== undefined ? `${finding.file}:${finding.line}` : finding.file
}

// ---------------------------------------------------------------------------
// Input normalization: files + unified diff -> scanned lines
// ---------------------------------------------------------------------------

interface ScannedLine {
  readonly file: string
  readonly line: number
  readonly text: string
}

export function parseUnifiedDiff(diffText: string): readonly ScannedLine[] {
  const out: ScannedLine[] = []
  let currentFile = 'unknown'
  let newLine = 0
  for (const raw of diffText.split(/\r?\n/)) {
    if (raw.startsWith('+++ ')) {
      const header = raw.slice(4).split('\t')[0] ?? ''
      currentFile = header.startsWith('b/') ? header.slice(2) : header
      continue
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
    if (hunk) {
      newLine = Number.parseInt(hunk[1] ?? '0', 10)
      continue
    }
    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      out.push({ file: currentFile, line: newLine, text: raw.slice(1) })
      newLine += 1
    } else if (raw.startsWith(' ') || raw.startsWith('+')) {
      newLine += 1
    }
  }
  return out
}

function splitLines(content: string): string[] {
  return content.split(/\r?\n/)
}

/**
 * The lens module and its fault-injection suite necessarily contain the
 * trigger literals being scanned for (rule patterns, claims, planted
 * defects). Scanning them would self-flag, so those two files are exempt
 * from the line scanners (documented risk: a real defect introduced there
 * is not lens-scanned; biome/tsc still gate those files).
 */
function isReviewLensSelfFile(file: string): boolean {
  return /(^|\/)review-lenses(?:\.test)?\.ts$/.test(file)
}

function collectScannedLines(input: ReviewLensInput): ScannedLine[] {
  const lines: ScannedLine[] = []
  for (const file of input.files ?? []) {
    if (isReviewLensSelfFile(file.path)) continue
    splitLines(file.content).forEach((text, idx) => {
      lines.push({ file: file.path, line: idx + 1, text })
    })
  }
  if (input.diffText) {
    lines.push(...parseUnifiedDiff(input.diffText).filter((l) => !isReviewLensSelfFile(l.file)))
  }
  return lines
}

function contentByFile(input: ReviewLensInput): Map<string, string> {
  const map = new Map<string, string>()
  for (const file of input.files ?? []) {
    if (!isReviewLensSelfFile(file.path)) map.set(file.path, file.content)
  }
  for (const line of collectScannedLines(input)) {
    if (map.has(line.file) && (input.files ?? []).some((f) => f.path === line.file)) continue
    const prev = map.get(line.file)
    map.set(line.file, prev ? `${prev}\n${line.text}` : line.text)
  }
  return map
}

function makeResult(
  lens: ReviewLensId,
  status: LensStatus,
  findings: readonly LensFinding[],
  reasons: readonly string[] = [],
): LensResult {
  return {
    lens,
    status,
    findings,
    reasons,
    summary: `${lens}: ${status} (${findings.length} finding${findings.length === 1 ? '' : 's'})`,
  }
}

function sortFindings(findings: readonly LensFinding[]): LensFinding[] {
  return [...findings].sort((a, b) => {
    if (a.file !== b.file) return a.file.localeCompare(b.file)
    const al = a.line ?? Number.MAX_SAFE_INTEGER
    const bl = b.line ?? Number.MAX_SAFE_INTEGER
    if (al !== bl) return al - bl
    if (a.ruleId !== b.ruleId) return a.ruleId.localeCompare(b.ruleId)
    return a.claim.localeCompare(b.claim)
  })
}

// ---------------------------------------------------------------------------
// Security lens (seeded static patterns)
// ---------------------------------------------------------------------------

interface PatternRule {
  readonly id: string
  readonly severity: LensSeverity
  readonly floorEquivalent: boolean
  readonly description: string
  readonly pattern: RegExp
  readonly claim: string
  readonly suggestion: string
}

const SECURITY_RULES: readonly PatternRule[] = [
  {
    id: 'security/hardcoded-secret',
    severity: 'critical',
    floorEquivalent: true,
    description: 'Credential-named variable assigned a quoted literal (value redacted).',
    pattern:
      /\b(?:api[_-]?key|secret|password|passwd|token|private[_-]?key)\b\s*[:=]\s*['"][^'"\s]{8,}['"]/i,
    claim:
      'Line assigns a quoted literal of 8+ chars to a credential-named variable (api key/secret/password/token); the secret value is redacted from this finding.',
    suggestion:
      'Read the credential from the environment or a secret store instead of embedding a literal.',
  },
  {
    id: 'security/eval',
    severity: 'critical',
    floorEquivalent: true,
    description: 'eval() executes dynamically built code.',
    pattern: /\beval\s*\(/,
    claim: 'Line calls eval(...), executing a dynamically supplied expression as code.',
    suggestion: 'Replace eval with a parser or an explicit dispatch table.',
  },
  {
    id: 'security/unsafe-exec',
    severity: 'critical',
    floorEquivalent: true,
    description: 'exec/execSync with template interpolation or string concatenation.',
    pattern: /\b(?:exec|execSync)\s*\(\s*(`[^`]*\$\{|['"][^'"\n]*['"]\s*\+|[A-Za-z_$][\w$]*\s*\+)/,
    claim:
      'Line passes an interpolated or concatenated string to exec/execSync (shell command built from variables).',
    suggestion: 'Use execFile/spawn with an argv array and no shell interpolation.',
  },
  {
    id: 'security/sql-interpolation',
    severity: 'critical',
    floorEquivalent: true,
    description: 'query/execute/run called with an interpolated or concatenated SQL string.',
    pattern: /\b(?:query|execute|run)\s*\(\s*(`[^`]*\$\{|['"][^'"\n]*['"]\s*\+)/,
    claim:
      'Line builds SQL by template interpolation or concatenation instead of bound parameters.',
    suggestion: 'Use parameterized queries with placeholders.',
  },
  {
    id: 'security/shell-true',
    severity: 'major',
    floorEquivalent: true,
    description: 'Child-process option shell:true re-enables shell interpretation.',
    pattern: /\bshell\s*:\s*true\b/,
    claim:
      'Line sets shell: true in child-process options, enabling shell interpretation of the command.',
    suggestion: 'Pass argv arrays without a shell (shell: false/absent).',
  },
  {
    id: 'security/innerhtml',
    severity: 'major',
    floorEquivalent: false,
    description: 'Assignment to innerHTML is an XSS sink heuristic (needs corroboration).',
    pattern: /\.innerHTML\s*=(?!=)/,
    claim: 'Line assigns to .innerHTML, an XSS sink when the value is untrusted.',
    suggestion: 'Use textContent or sanitize/escape before assigning HTML.',
  },
  {
    id: 'security/dangerous-html',
    severity: 'major',
    floorEquivalent: false,
    description: 'dangerouslySetInnerHTML / document.write sinks (needs corroboration).',
    pattern: /\bdangerouslySetInnerHTML\b|\bdocument\.write\s*\(/,
    claim: 'Line uses dangerouslySetInnerHTML or document.write, an XSS sink heuristic.',
    suggestion: 'Render escaped text nodes instead.',
  },
  {
    id: 'security/weak-hash',
    severity: 'major',
    floorEquivalent: false,
    description: 'MD5/SHA-1 via createHash (needs corroboration).',
    pattern: /\bcreateHash\s*\(\s*['"](?:md5|sha1)['"]\s*\)/i,
    claim: 'Line hashes with MD5/SHA-1, which are collision-weak for security uses.',
    suggestion: 'Use SHA-256+ for integrity and a KDF for passwords.',
  },
]

export const securityLens: ReviewLens = {
  id: 'security',
  run(input) {
    const lines = collectScannedLines(input)
    if (lines.length === 0) {
      return makeResult(
        'security',
        'N/A',
        [],
        ['security: no changed files or diff supplied to scan.'],
      )
    }
    const findings: LensFinding[] = []
    for (const line of lines) {
      for (const rule of SECURITY_RULES) {
        if (rule.pattern.test(line.text)) {
          findings.push({
            lens: 'security',
            severity: rule.severity,
            file: line.file,
            line: line.line,
            ruleId: rule.id,
            claim: rule.claim,
            floorEquivalent: rule.floorEquivalent,
            suggestion: rule.suggestion,
          })
        }
      }
    }
    const sorted = sortFindings(findings)
    return makeResult('security', sorted.length > 0 ? 'FAIL' : 'PASS', sorted)
  },
}

export function runSecurityLens(input: ReviewLensInput): LensResult {
  return securityLens.run(input)
}

// ---------------------------------------------------------------------------
// Regression lens (seeded edge-case patterns)
// ---------------------------------------------------------------------------

const ASYNC_FUNCTIONS = new Set([
  'fetch',
  'readFile',
  'writeFile',
  'appendFile',
  'unlink',
  'mkdir',
  'readdir',
  'rm',
  'stat',
])
const ASYNC_METHODS = new Set(['query', 'execute', 'send', 'insert', 'update'])

function calleeNames(text: string): string[] {
  const names: string[] = []
  for (const m of text.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (m[1]) names.push(m[1])
  }
  return names
}

function hasKnownAsyncCall(text: string): boolean {
  return calleeNames(text).some((n) => ASYNC_FUNCTIONS.has(n) || ASYNC_METHODS.has(n))
}

const regressionLens: ReviewLens = {
  id: 'regression',
  run(input) {
    const lines = collectScannedLines(input)
    if (lines.length === 0) {
      return makeResult(
        'regression',
        'N/A',
        [],
        ['regression: no changed files or diff supplied to scan.'],
      )
    }
    const findings: LensFinding[] = []
    const push = (line: ScannedLine, ruleId: string, severity: LensSeverity, claim: string) => {
      findings.push({
        lens: 'regression',
        severity,
        file: line.file,
        line: line.line,
        ruleId,
        claim,
        floorEquivalent: false,
      })
    }
    for (const line of lines) {
      const text = line.text
      const trimmed = text.trim()
      // Bare expression statement calling a known async API without await/return/void
      // and without an assignment (assignments are covered by missing-await).
      const bareCall = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/.exec(trimmed)
      if (
        bareCall &&
        !/^(?:await|return|void)\b/.test(trimmed) &&
        !trimmed.includes('=') &&
        hasKnownAsyncCall(trimmed)
      ) {
        const callee = bareCall[1] ?? 'call'
        push(
          line,
          'regression/unhandled-promise',
          'major',
          `Line starts a bare ${callee}(...) call to a known async API with no await/return/void and no .catch, so rejections are unhandled.`,
        )
      }
      const assignment = /(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(?!await\b)/.test(text)
      if (assignment && !/\bawait\b/.test(text) && hasKnownAsyncCall(text)) {
        push(
          line,
          'regression/missing-await',
          'major',
          'Line assigns the result of a known async API call without await; the variable holds a pending Promise, not the resolved value.',
        )
      }
      if (
        /for\s*\((?:[^;]*;)[^;]*<=\s*[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.length\b/.test(text)
      ) {
        push(
          line,
          'regression/off-by-one',
          'major',
          'For-loop condition uses <= arr.length, iterating one past the last valid index (arr[length] is undefined).',
        )
      }
      if (text.includes('.then(') && !text.includes('.catch(') && !/\bawait\b/.test(text)) {
        push(
          line,
          'regression/unhandled-then',
          'minor',
          'Line chains .then(...) with no .catch(...) on the same line; a rejection has no handler here.',
        )
      }
      if (/(?<![=!<>])==(?!=)|!=(?!=)/.test(text)) {
        push(
          line,
          'regression/loose-equality',
          'minor',
          'Line uses loose equality (== / !=) instead of strict equality.',
        )
      }
    }
    const sorted = sortFindings(findings)
    return makeResult('regression', sorted.length > 0 ? 'FAIL' : 'PASS', sorted)
  },
}

export function runRegressionLens(input: ReviewLensInput): LensResult {
  return regressionLens.run(input)
}

// ---------------------------------------------------------------------------
// Contract lens (export / signature drift + seeded type-ish checks)
// ---------------------------------------------------------------------------

function extractExportedNames(content: string): Set<string> {
  const names = new Set<string>()
  for (const m of content.matchAll(/export\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/g)) {
    if (m[1]) names.add(m[1])
  }
  for (const m of content.matchAll(
    /export\s+(?:const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g,
  )) {
    if (m[1]) names.add(m[1])
  }
  for (const m of content.matchAll(/export\s+abstract\s+class\s+([A-Za-z_$][\w$]*)/g)) {
    if (m[1]) names.add(m[1])
  }
  for (const m of content.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of (m[1] ?? '').split(',')) {
      const alias = part
        .split(/\s+as\s+/)
        .pop()
        ?.trim()
      if (alias) names.add(alias.replace(/\s+.*$/, ''))
    }
  }
  if (/export\s+default\b/.test(content)) names.add('default')
  return names
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function findDeclaration(
  content: string,
  name: string,
): { readonly params: string; readonly returnType?: string } | undefined {
  const fn = new RegExp(
    `function\\s+${escapeRegExp(name)}\\s*\\(([^)]*)\\)(?:\\s*:\\s*([^{;=\\n]+))?`,
  ).exec(content)
  if (fn) {
    return {
      params: fn[1] ?? '',
      ...(fn[2]?.trim() ? { returnType: fn[2].trim() } : {}),
    }
  }
  const arrow = new RegExp(
    `(?:const|let|var)\\s+${escapeRegExp(name)}\\s*=\\s*(?:async\\s*)?\\(([^)]*)\\)(?:\\s*:\\s*([^=\\n]+?))?\\s*=>`,
  ).exec(content)
  if (arrow) {
    return {
      params: arrow[1] ?? '',
      ...(arrow[2]?.trim() ? { returnType: arrow[2].trim() } : {}),
    }
  }
  const method = new RegExp(`\\b${escapeRegExp(name)}\\s*\\(([^)]*)\\)\\s*\\{`).exec(content)
  if (method) return { params: method[1] ?? '' }
  return undefined
}

function normalizeList(raw: string): string {
  return raw
    .split(',')
    .map((part) => part.trim().replace(/\s+/g, ' '))
    .filter((part) => part.length > 0)
    .join(', ')
}

const contractLens: ReviewLens = {
  id: 'contract',
  run(input) {
    const lines = collectScannedLines(input)
    const byFile = contentByFile(input)
    const hasExpectations =
      (input.contract?.expectedExports?.length ?? 0) > 0 ||
      (input.contract?.expectedSignatures?.length ?? 0) > 0
    if (lines.length === 0 && !hasExpectations) {
      return makeResult(
        'contract',
        'N/A',
        [],
        ['contract: no changed files or diff supplied to scan.'],
      )
    }
    const findings: LensFinding[] = []

    for (const expected of input.contract?.expectedExports ?? []) {
      const content = byFile.get(expected.file) ?? ''
      if (!extractExportedNames(content).has(expected.name)) {
        findings.push({
          lens: 'contract',
          severity: 'major',
          file: expected.file,
          ruleId: 'contract/missing-export',
          claim: `Expected export "${expected.name}" is not present in ${expected.file} (no export declaration for it); exported names found: ${[...extractExportedNames(content)].sort().join(', ') || '(none)'}.`,
          floorEquivalent: false,
        })
      }
    }

    for (const expected of input.contract?.expectedSignatures ?? []) {
      const content = byFile.get(expected.file) ?? ''
      const actual = findDeclaration(content, expected.name)
      const expectedParams = /\(([^)]*)\)/.exec(expected.signature)?.[1]
      if (!actual || expectedParams === undefined) continue
      const expectedReturn = /\)\s*:\s*(.+)$/.exec(expected.signature)?.[1]?.trim()
      const paramsDrift = normalizeList(actual.params) !== normalizeList(expectedParams)
      const returnDrift =
        expectedReturn !== undefined &&
        actual.returnType !== undefined &&
        normalizeList(actual.returnType) !== normalizeList(expectedReturn)
      if (paramsDrift || returnDrift) {
        const declLine = lines.find(
          (l) =>
            l.file === expected.file &&
            (l.text.includes(`function ${expected.name}(`) || l.text.includes(`${expected.name}(`)),
        )
        findings.push({
          lens: 'contract',
          severity: 'major',
          file: expected.file,
          ...(declLine ? { line: declLine.line } : {}),
          ruleId: 'contract/signature-drift',
          claim: `Signature of ${expected.name} drifted: expected "${expected.signature}" but found params (${normalizeList(actual.params)})${actual.returnType ? `: ${actual.returnType}` : ''}.`,
          floorEquivalent: false,
        })
      }
    }

    const typeRe =
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*:\s*(string|number|boolean)\s*=\s*(-?\d+(?:\.\d+)?|"[^"\n]*"|'[^'\n]*'|true|false)\b/
    for (const line of lines) {
      const m = typeRe.exec(line.text)
      if (!m) continue
      const [, varName, declared, literal] = m
      const literalKind =
        literal === 'true' || literal === 'false'
          ? 'boolean'
          : literal?.startsWith('"') || literal?.startsWith("'")
            ? 'string'
            : 'number'
      if (declared && literalKind !== declared) {
        findings.push({
          lens: 'contract',
          severity: 'major',
          file: line.file,
          line: line.line,
          ruleId: 'contract/type-mismatch',
          claim: `Variable ${varName} is annotated : ${declared} but initialized with a ${literalKind} literal (${literal}); the annotation and value disagree.`,
          floorEquivalent: false,
        })
      }
    }

    const sorted = sortFindings(findings)
    return makeResult('contract', sorted.length > 0 ? 'FAIL' : 'PASS', sorted)
  },
}

export function runContractLens(input: ReviewLensInput): LensResult {
  return contractLens.run(input)
}

// ---------------------------------------------------------------------------
// Design lens (adapter over PR16 design-evidence, consumed read-only)
// ---------------------------------------------------------------------------

export interface RederivedDesignReceipt {
  readonly consistent: boolean
  readonly claimedVerdict: DesignEvidenceReceiptV1['verdict']
  readonly derivedVerdict: GateEvaluation['verdict']
  readonly evaluation: GateEvaluation
  readonly reasons: readonly string[]
}

/**
 * Re-derives the verdict from machine results. The receipt hash is an
 * unkeyed consistency check only — never authenticity, never verdict.
 */
export function rederiveDesignReceipt(
  receipt: DesignEvidenceReceiptV1,
  now?: string,
): RederivedDesignReceipt {
  const consistent = verifyDesignEvidenceReceipt(receipt)
  const evaluation = evaluateDesignEvidenceGate(receipt.results, {
    surface: receipt.surface,
    requiredEvidence: receipt.requiredEvidence,
    now: now ?? receipt.generatedAt,
  })
  const reasons: string[] = [
    `design/receipt: claimed verdict ${receipt.verdict} discarded; re-derived ${evaluation.verdict} from machine results (receiptHash is an unkeyed consistency check, not authenticity).`,
  ]
  if (!consistent) {
    reasons.push(
      'design/receipt: receiptHash failed consistency verification against the canonical core; verdict re-derived from results, never trusted from the hash.',
    )
  }
  return {
    consistent,
    claimedVerdict: receipt.verdict,
    derivedVerdict: evaluation.verdict,
    evaluation,
    reasons,
  }
}

/**
 * Builds a PR16 receipt for review use. PR16 leaves `url` optional; at this
 * call site the web surface requires it so the receipt binds a real page.
 */
export function buildDesignReceiptForReview(input: BuildReceiptInput): DesignEvidenceReceiptV1 {
  if (input.surface === 'web' && (typeof input.url !== 'string' || input.url.trim().length === 0)) {
    throw new TypeError(
      'Web design receipt requires a non-empty url at the call site (PR16 receipt url is optional, but review receipts must bind the reviewed page).',
    )
  }
  return buildDesignEvidenceReceipt(input)
}

const PLACEHOLDER_LINE_PATTERNS: readonly RegExp[] = [
  /lorem\s+ipsum/i,
  /placeholder\s+text/i,
  /your\s+(?:text|title|content|heading|name)\s+here/i,
  /filler\s+text/i,
  /example\s+(?:title|heading|text)\b/i,
]

function designScannedLines(input: ReviewLensInput, html?: string, css?: string): ScannedLine[] {
  const lines = collectScannedLines(input)
  const files = input.files ?? []
  if (html !== undefined && !files.some((f) => f.content === html)) {
    const file = input.design?.htmlFile ?? 'index.html'
    for (const [idx, text] of splitLines(html).entries()) {
      lines.push({ file, line: idx + 1, text })
    }
  }
  if (css !== undefined && !files.some((f) => f.content === css)) {
    const file = input.design?.cssFile ?? 'styles.css'
    for (const [idx, text] of splitLines(css).entries()) {
      lines.push({ file, line: idx + 1, text })
    }
  }
  return lines
}

function locateDesignLine(
  lines: readonly ScannedLine[],
  input: ReviewLensInput,
  checkId: string,
  htmlFile: string,
  cssFile: string,
): ScannedLine | undefined {
  const inFile = (file: string, pred: (text: string) => boolean) =>
    lines.find((l) => l.file === file && pred(l.text))
  switch (checkId) {
    case 'heading-order': {
      const headings: { line: ScannedLine; level: number }[] = []
      for (const l of lines.filter((x) => x.file === htmlFile)) {
        for (const m of l.text.matchAll(/<h([1-6])\b[^>]*>/gi)) {
          headings.push({ line: l, level: Number.parseInt(m[1] ?? '0', 10) })
        }
      }
      for (let i = 0; i < headings.length; i++) {
        const cur = headings[i]
        if (!cur) continue
        if (i === 0 && cur.level !== 1) return cur.line
        const prev = headings[i - 1]?.level
        if (prev !== undefined && cur.level > prev + 1) return cur.line
      }
      return headings[0]?.line
    }
    case 'placeholder-text':
      return lines.find(
        (l) => l.file === htmlFile && PLACEHOLDER_LINE_PATTERNS.some((p) => p.test(l.text)),
      )
    case 'focus-visible':
      return (
        inFile(cssFile, (t) => /outline\s*:\s*(?:none|0)\b/.test(t)) ??
        inFile(cssFile, (t) => /:focus\b/.test(t))
      )
    case 'prefers-reduced-motion':
      return inFile(cssFile, (t) => /(?:transition|animation)\s*:/.test(t) && !t.includes('reduce'))
    case 'touch-target':
      return lines.find((l) => {
        if (l.file !== cssFile) return false
        const m = /(?:min-)?(?:width|height)\s*:\s*(\d+(?:\.\d+)?)px/.exec(l.text)
        return m !== null && Number.parseFloat(m[1] ?? '999') < 24
      })
    case 'contrast': {
      const pairs = input.design?.colorPairs ?? []
      const needles = pairs.flatMap((p) => [p.fg, p.bg]).filter((v) => v.length > 0)
      if (needles.length === 0) return undefined
      return lines.find((l) => needles.some((n) => l.text.toLowerCase().includes(n.toLowerCase())))
    }
    default:
      return undefined
  }
}

const designLens: ReviewLens = {
  id: 'design',
  run(input) {
    const design = input.design
    const htmlFromFiles = (input.files ?? []).find((f) => /\.html?$/i.test(f.path))?.content
    const cssFromFiles = (input.files ?? [])
      .filter((f) => /\.css$/i.test(f.path))
      .map((f) => f.content)
      .join('\n')
    const html = design?.html ?? htmlFromFiles
    const surface: DesignSurface =
      design?.surface ??
      input.surface ??
      input.surfaceProfile?.surface ??
      (html !== undefined || design?.receipt ? 'web' : 'cli')
    const profile: SurfaceProfile =
      input.surfaceProfile?.surface === surface ? input.surfaceProfile : getSurfaceProfile(surface)

    const reasons: string[] = []
    let evaluation: GateEvaluation
    if (design?.receipt) {
      const rederived = rederiveDesignReceipt(design.receipt, design.now)
      evaluation = rederived.evaluation
      reasons.push(...rederived.reasons)
    } else {
      const css = design?.css ?? (cssFromFiles.length > 0 ? cssFromFiles : undefined)
      const evidence: DesignEvidenceInput = {
        surface,
        ...(html !== undefined ? { html } : {}),
        ...(css !== undefined ? { css } : {}),
        ...(design?.text !== undefined ? { text: design.text } : {}),
        ...(design?.colorPairs !== undefined ? { colorPairs: design.colorPairs } : {}),
        ...(design?.touchTargets !== undefined ? { touchTargets: design.touchTargets } : {}),
        ...(design?.consoleErrors !== undefined ? { consoleErrors: design.consoleErrors } : {}),
        ...(design?.browserEvidence !== undefined
          ? { browserEvidence: design.browserEvidence }
          : {}),
        ...(design?.tuiEvidence !== undefined ? { tuiEvidence: design.tuiEvidence } : {}),
      }
      const results = runDesignEvidenceChecks(evidence)
      evaluation = evaluateDesignEvidenceGate(results, {
        surface,
        requiredEvidence: profile.requiredEvidence,
        ...(design?.now ? { now: design.now } : {}),
      })
    }
    reasons.push(...evaluation.reasons.map((r) => `design: ${r}`))

    const isFragment = !design?.receipt && html !== undefined && !/<html[\s>]/i.test(html)
    const htmlFile =
      design?.htmlFile ??
      (input.files ?? []).find((f) => /\.html?$/i.test(f.path))?.path ??
      'index.html'
    const cssFile =
      design?.cssFile ??
      (input.files ?? []).find((f) => /\.css$/i.test(f.path))?.path ??
      'styles.css'
    const lines = designScannedLines(input, html, design?.css)

    const findings: LensFinding[] = []
    let headingDowngraded = false
    let hasBlockingTierFail = false
    for (const result of evaluation.results) {
      if (result.status !== 'FAIL') continue
      if (isFragment && result.id === 'heading-order') {
        headingDowngraded = true
        reasons.push(
          'design/heading-order: fragment HTML supplied (no <html> root); the heading-order Floor check expects a full HTML document — feed a full document instead of a fragment, so this heading failure is downgraded to UNVERIFIED rather than a spurious Floor BLOCK.',
        )
        continue
      }
      const located = locateDesignLine(lines, input, result.id, htmlFile, cssFile)
      const fileForCheck =
        result.id === 'contrast' ||
        result.id === 'focus-visible' ||
        result.id === 'prefers-reduced-motion' ||
        result.id === 'touch-target'
          ? cssFile
          : htmlFile
      const detail = result.message ?? result.reason ?? 'status FAIL'
      if (result.tier === 'Floor') {
        hasBlockingTierFail = true
        findings.push({
          lens: 'design',
          severity: 'critical',
          file: located?.file ?? fileForCheck,
          ...(located ? { line: located.line } : {}),
          ruleId: `design/${result.id}`,
          claim: `Design-evidence ${result.id} (Floor) FAIL at ${located ? `${located.file}:${located.line}` : fileForCheck}: ${detail}. Floor checks are non-waivable.`,
          floorEquivalent: true,
          tier: result.tier,
        })
      } else if (result.tier === 'Reflex') {
        hasBlockingTierFail = true
        findings.push({
          lens: 'design',
          severity: 'major',
          file: located?.file ?? fileForCheck,
          ...(located ? { line: located.line } : {}),
          ruleId: `design/${result.id}`,
          claim: `Design-evidence ${result.id} (Reflex) FAIL at ${located ? `${located.file}:${located.line}` : fileForCheck}: ${detail}.`,
          floorEquivalent: false,
          tier: result.tier,
        })
      } else {
        // Finish tier: never blocking, but ALWAYS surfaced in reasons.
        reasons.push(`design/Finish ${result.id}: ${detail}`)
        findings.push({
          lens: 'design',
          severity: 'minor',
          file: located?.file ?? fileForCheck,
          ...(located ? { line: located.line } : {}),
          ruleId: `design/${result.id}`,
          claim: `Design-evidence ${result.id} (Finish) FAIL at ${located ? `${located.file}:${located.line}` : fileForCheck}: ${detail}. Finish-tier failures are recorded polish, not blockers.`,
          floorEquivalent: false,
          tier: result.tier,
        })
      }
    }

    const sorted = sortFindings(findings)
    const allNotApplicable =
      evaluation.results.length > 0 && evaluation.results.every((r) => r.status === 'N/A')
    let status: LensStatus
    if (allNotApplicable) status = 'N/A'
    else if (hasBlockingTierFail) status = 'FAIL'
    else if (headingDowngraded || evaluation.verdict === 'INCOMPLETE') status = 'UNVERIFIED'
    else status = 'PASS'
    return makeResult('design', status, sorted, reasons)
  },
}

export function runDesignLens(input: ReviewLensInput): LensResult {
  return designLens.run(input)
}

// ---------------------------------------------------------------------------
// Registry, runner, aggregation, verdict conversion
// ---------------------------------------------------------------------------

export const REVIEW_LENSES: readonly ReviewLens[] = [
  securityLens,
  contractLens,
  regressionLens,
  designLens,
]

export const REVIEW_LENS_RULES: readonly LensRuleInfo[] = [
  ...SECURITY_RULES.map((r) => ({
    id: r.id,
    lens: 'security' as const,
    severity: r.severity,
    floorEquivalent: r.floorEquivalent,
    description: r.description,
  })),
  {
    id: 'contract/missing-export',
    lens: 'contract',
    severity: 'major',
    floorEquivalent: false,
    description: 'Expected export absent from the supplied file content.',
  },
  {
    id: 'contract/signature-drift',
    lens: 'contract',
    severity: 'major',
    floorEquivalent: false,
    description:
      'Parameter/return list of a named declaration differs from the expected signature.',
  },
  {
    id: 'contract/type-mismatch',
    lens: 'contract',
    severity: 'major',
    floorEquivalent: false,
    description: 'Annotated primitive type disagrees with the initializing literal kind.',
  },
  {
    id: 'regression/unhandled-promise',
    lens: 'regression',
    severity: 'major',
    floorEquivalent: false,
    description: 'Bare call to a known async API with no await/return/void.',
  },
  {
    id: 'regression/missing-await',
    lens: 'regression',
    severity: 'major',
    floorEquivalent: false,
    description: 'Assignment of a known async API result without await.',
  },
  {
    id: 'regression/off-by-one',
    lens: 'regression',
    severity: 'major',
    floorEquivalent: false,
    description: 'For-loop condition <= arr.length iterates past the last index.',
  },
  {
    id: 'regression/unhandled-then',
    lens: 'regression',
    severity: 'minor',
    floorEquivalent: false,
    description: '.then(...) chain with no same-line .catch(...).',
  },
  {
    id: 'regression/loose-equality',
    lens: 'regression',
    severity: 'minor',
    floorEquivalent: false,
    description: 'Loose equality instead of strict equality.',
  },
  ...DESIGN_CHECK_IDS.map((id) => ({
    id: `design/${id}`,
    lens: 'design' as const,
    severity: (CHECK_TIERS[id] === 'Floor'
      ? 'critical'
      : CHECK_TIERS[id] === 'Reflex'
        ? 'major'
        : 'minor') as LensSeverity,
    floorEquivalent: CHECK_TIERS[id] === 'Floor',
    description: `PR16 design-evidence check "${id}" (tier ${CHECK_TIERS[id]}).`,
  })),
]

/**
 * Runs every lens independently over the same read-only input. A throwing
 * lens degrades to UNVERIFIED with its error in `reasons`; siblings still run.
 * Ordering is the fixed `REVIEW_LENS_ORDER`, never completion order.
 */
export function runReviewLenses(input: ReviewLensInput): readonly LensResult[] {
  return REVIEW_LENSES.map((lens) => {
    try {
      return lens.run(input)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return makeResult(
        lens.id,
        'UNVERIFIED',
        [],
        [`${lens.id}: lens threw and was isolated: ${message}`],
      )
    }
  })
}

function isBlockable(finding: LensFinding): boolean {
  return (
    finding.severity !== 'minor' &&
    finding.file.trim().length > 0 &&
    finding.line !== undefined &&
    finding.line >= 1 &&
    finding.claim.trim().length > 0
  )
}

export function aggregateLensResults(results: readonly LensResult[]): LensAggregation {
  const ordered = [...results].sort((a, b) => {
    const ai = REVIEW_LENS_ORDER.indexOf(a.lens)
    const bi = REVIEW_LENS_ORDER.indexOf(b.lens)
    const av = ai === -1 ? REVIEW_LENS_ORDER.length : ai
    const bv = bi === -1 ? REVIEW_LENS_ORDER.length : bi
    return av !== bv ? av - bv : a.lens.localeCompare(b.lens)
  })
  const findings = sortFindings(ordered.flatMap((r) => [...r.findings]))
  const reasons: string[] = []
  // Lens reasons are always propagated — in particular design Finish failures,
  // which the gate verdict alone would hide.
  for (const result of ordered) {
    for (const reason of result.reasons) reasons.push(`${result.lens}: ${reason}`)
  }
  for (const f of findings) {
    if (f.tier === 'Finish') {
      reasons.push(`design/Finish ${f.ruleId}: ${f.claim}`)
    }
  }

  const blockable = findings.filter(isBlockable)
  const floorBlocking = blockable.filter((f) => f.floorEquivalent)
  const unlocatedFloor = findings.filter(
    (f) => f.floorEquivalent && f.severity !== 'minor' && !isBlockable(f),
  )
  for (const f of unlocatedFloor) {
    reasons.push(
      `${f.lens}/${f.ruleId}: Floor-equivalent finding has no falsifiable file:line location, so it cannot BLOCK (BLOCK requires >= 1 falsifiable file:line finding).`,
    )
  }

  const distinctBlockableLenses = new Set(blockable.map((f) => f.lens)).size
  const corroborated = distinctBlockableLenses >= 2
  const isBlock = floorBlocking.length > 0 || corroborated
  if (!isBlock && blockable.length > 0) {
    reasons.push(
      `Non-Floor findings present in ${distinctBlockableLenses} lens(es) only; single-lens BLOCK requires a Floor-equivalent rule, otherwise corroboration from a second distinct lens is required.`,
    )
  }

  const blockingFindings = isBlock ? blockable : []
  const reviewVerdict: ReviewVerdictValue = isBlock
    ? 'BLOCK'
    : findings.length > 0 || ordered.some((r) => r.status === 'FAIL' || r.status === 'UNVERIFIED')
      ? 'APPROVE_WITH_NOTES'
      : 'APPROVE'
  const verdict: LensAggregation['verdict'] = isBlock ? 'BLOCK' : 'PASS'
  return {
    verdict,
    reviewVerdict,
    summary: `Lens review ${verdict}: ${blockingFindings.length} blocking finding(s), ${findings.length} total across ${ordered.length} lens(es).`,
    findings,
    blockingFindings,
    reasons,
    lensResults: ordered,
  }
}

/**
 * Converts an aggregation into the exact input shape of the existing
 * `pantheon_review_verdict` tool. The tool keeps its own max-2 synthetic
 * remediation bound; this converter adds no turns.
 */
export function lensAggregationToReviewVerdict(aggregation: LensAggregation): {
  readonly verdict: ReviewVerdictValue
  readonly summary: string
  readonly findings: readonly ReviewFinding[]
} {
  return {
    verdict: aggregation.reviewVerdict,
    summary: aggregation.summary,
    findings: aggregation.findings.map((f) => ({
      severity: f.severity,
      file: f.file,
      ...(f.line !== undefined ? { line: f.line } : {}),
      message: `[${f.lens}/${f.ruleId}] ${f.claim}`,
      ...(f.suggestion ? { suggestion: f.suggestion } : {}),
      ruleId: f.ruleId,
      lens: f.lens,
    })),
  }
}
