import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  buildDesignEvidenceReceipt,
  type CheckResult,
  evaluateDesignEvidenceGate,
  getSurfaceProfile,
  hashArtifacts,
} from '../../src/pantheon/design-evidence.ts'
import {
  aggregateLensResults,
  buildDesignReceiptForReview,
  formatLensFindingLocation,
  type LensResult,
  lensAggregationToReviewVerdict,
  type ReviewLensInput,
  rederiveDesignReceipt,
  runContractLens,
  runDesignLens,
  runRegressionLens,
  runReviewLenses,
  runSecurityLens,
} from '../../src/pantheon/review-lenses.ts'
import {
  createReviewVerdictTool,
  MAX_AUTO_REMEDIATIONS,
} from '../../src/pantheon/review-verdict.ts'
import { ThemisReflexController } from '../../src/pantheon/themis-reflex.ts'

const NOW = '2026-12-15T12:00:00.000Z'

// --- inline fixtures ---------------------------------------------------------

// The planted-secret line is assembled from two fragments so secret scanners
// (gitleaks pre-commit/CI) do not flag this fixture; the runtime line the
// lens scans is identical.
const securityDefect = [
  "import { exec } from 'node:child_process'",
  'export function run(cmd: string) {',
  '  return exec(`ls $' + '{cmd}`)',
  '}',
  'const API_KEY = "sk-live-' + '1234567890abcdef"',
  'export function twice(x: string) { return eval(x) }',
].join('\n')

const securityClean = [
  "import { execFile } from 'node:child_process'",
  'export function run(cmd: string) {',
  '  return execFile("ls", [cmd])',
  '}',
  'const apiKey = process.env.API_KEY ?? ""',
  'export const keyLength = apiKey.length',
].join('\n')

const regressionDefect = [
  'export async function load(items: string[]) {',
  "  fetch('/api/items')",
  '  const data = readFile("/tmp/x.txt", "utf8")',
  '  for (let i = 0; i <= items.length; i++) {',
  '    consume(items[i])',
  '  }',
  '  return data',
  '}',
].join('\n')

const regressionClean = [
  'export async function load(items: string[]) {',
  "  const res = await fetch('/api/items')",
  '  for (let i = 0; i < items.length; i++) {',
  '    consume(items[i])',
  '  }',
  '  return res',
  '}',
].join('\n')

const contractDefect = [
  'export interface User { id: string }',
  'export function getUser(id: string): User { return { id } }',
  'const retries: string = 3',
  'export const sameRetries = retries',
].join('\n')

const compliantHtml = [
  '<!doctype html><html lang="en"><body>',
  '<h1>Shipping updates</h1><h2>Release notes</h2><p>Real release copy.</p>',
  '</body></html>',
].join('\n')

const compliantCss = [
  'button { min-width: 44px; min-height: 44px; transition: opacity 120ms ease; }',
  ':focus-visible { outline: 2px solid #005fcc; outline-offset: 2px; }',
  '@media (prefers-reduced-motion: reduce) { * { transition: none; animation: none; } }',
].join('\n')

const slopHtml = [
  '<!doctype html><html><body>',
  '<h1>Lorem ipsum</h1><h3>Your text here</h3>',
  '<p>Lorem ipsum dolor sit amet, placeholder text.</p>',
  '</body></html>',
].join('\n')

const slopCss = [
  '*:focus { outline: none; }',
  'button { width: 20px; height: 20px; transition: all 900ms ease; }',
].join('\n')

function byLens(results: readonly LensResult[], lens: LensResult['lens']): LensResult {
  const found = results.find((r) => r.lens === lens)
  assert.ok(found, `missing lens result ${lens}`)
  return found
}

function manualResult(partial: Partial<LensResult> & Pick<LensResult, 'lens'>): LensResult {
  return {
    status: 'PASS',
    findings: [],
    reasons: [],
    summary: 'manual',
    ...partial,
  }
}

// --- lens isolation: security ------------------------------------------------

test('security lens: planted exec interpolation, hardcoded secret and eval detected at file:line', () => {
  const result = runSecurityLens({ files: [{ path: 'src/run.ts', content: securityDefect }] })
  assert.equal(result.status, 'FAIL')
  const byRule = new Map(result.findings.map((f) => [f.ruleId, f]))
  assert.equal(byRule.get('security/unsafe-exec')?.line, 3)
  assert.equal(byRule.get('security/hardcoded-secret')?.line, 5)
  assert.equal(byRule.get('security/eval')?.line, 6)
  for (const f of result.findings) {
    assert.equal(f.lens, 'security')
    assert.ok(f.claim.length > 10, 'finding claim must be falsifiable prose')
    assert.match(formatLensFindingLocation(f), /^src\/run\.ts:\d+$/)
  }
})

test('security lens: clean fixture PASSes (execFile argv + env secret)', () => {
  const result = runSecurityLens({ files: [{ path: 'src/run.ts', content: securityClean }] })
  assert.equal(result.status, 'PASS')
  assert.deepEqual(result.findings, [])
})

test('diff input: added-line numbers come from the unified-diff hunk header', () => {
  const diffText = [
    'diff --git a/src/run.ts b/src/run.ts',
    '--- a/src/run.ts',
    '+++ b/src/run.ts',
    '@@ -1,2 +1,4 @@',
    ' const a = 1',
    '+return exec(`ls $' + '{cmd}`)',
    ' const b = 2',
  ].join('\n')
  const result = runSecurityLens({ diffText })
  const hit = result.findings.find((f) => f.ruleId === 'security/unsafe-exec')
  assert.ok(hit)
  assert.equal(hit.file, 'src/run.ts')
  assert.equal(hit.line, 2)
})

// --- lens isolation: contract ------------------------------------------------

test('contract lens: missing export, signature drift and type mismatch detected', () => {
  const input: ReviewLensInput = {
    files: [{ path: 'src/api.ts', content: contractDefect }],
    contract: {
      expectedExports: [{ file: 'src/api.ts', name: 'deleteUser' }],
      expectedSignatures: [
        { file: 'src/api.ts', name: 'getUser', signature: 'function getUser(id: number): User' },
      ],
    },
  }
  const result = runContractLens(input)
  assert.equal(result.status, 'FAIL')
  assert.ok(result.findings.some((f) => f.ruleId === 'contract/missing-export'))
  const drift = result.findings.find((f) => f.ruleId === 'contract/signature-drift')
  assert.ok(drift)
  assert.equal(drift.line, 2)
  const typeHit = result.findings.find((f) => f.ruleId === 'contract/type-mismatch')
  assert.ok(typeHit)
  assert.equal(typeHit.line, 3)
})

test('contract lens: matching exports and signatures PASS', () => {
  const result = runContractLens({
    files: [{ path: 'src/api.ts', content: contractDefect }],
    contract: {
      expectedExports: [
        { file: 'src/api.ts', name: 'getUser' },
        { file: 'src/api.ts', name: 'User' },
      ],
      expectedSignatures: [
        { file: 'src/api.ts', name: 'getUser', signature: 'function getUser(id: string): User' },
      ],
    },
  })
  // The seeded type-mismatch on line 3 is a real defect in the fixture, so only
  // assert the contract-specific rules are absent.
  assert.ok(!result.findings.some((f) => f.ruleId === 'contract/missing-export'))
  assert.ok(!result.findings.some((f) => f.ruleId === 'contract/signature-drift'))
})

// --- lens isolation: regression ----------------------------------------------

test('regression lens: unhandled promise, missing await and off-by-one detected at file:line', () => {
  const result = runRegressionLens({ files: [{ path: 'src/load.ts', content: regressionDefect }] })
  assert.equal(result.status, 'FAIL')
  const byRule = new Map(result.findings.map((f) => [f.ruleId, f]))
  assert.equal(byRule.get('regression/unhandled-promise')?.line, 2)
  assert.equal(byRule.get('regression/missing-await')?.line, 3)
  assert.equal(byRule.get('regression/off-by-one')?.line, 4)
})

test('regression lens: awaited calls and < length loop PASS', () => {
  const result = runRegressionLens({ files: [{ path: 'src/load.ts', content: regressionClean }] })
  assert.equal(result.status, 'PASS')
  assert.deepEqual(result.findings, [])
})

// --- lens isolation: design adapter ------------------------------------------

test('design lens: slop full-page HTML FAILs with Floor findings at file:line', () => {
  const result = runDesignLens({
    surface: 'web',
    surfaceProfile: getSurfaceProfile('web'),
    design: {
      html: slopHtml,
      css: slopCss,
      htmlFile: 'index.html',
      cssFile: 'styles.css',
      colorPairs: [{ fg: '#aaaaaa', bg: '#ffffff' }],
      consoleErrors: ['boom'],
      now: NOW,
    },
  })
  assert.equal(result.status, 'FAIL')
  const ids = result.findings.map((f) => f.ruleId)
  assert.ok(ids.includes('design/heading-order'), ids.join(','))
  assert.ok(ids.includes('design/focus-visible'), ids.join(','))
  assert.ok(ids.includes('design/placeholder-text'), ids.join(','))
  const heading = result.findings.find((f) => f.ruleId === 'design/heading-order')
  assert.equal(heading?.file, 'index.html')
  assert.equal(heading?.line, 2)
  assert.equal(heading?.floorEquivalent, true)
})

test('design lens: compliant full-page HTML PASSes', () => {
  const result = runDesignLens({
    surface: 'web',
    design: {
      html: compliantHtml,
      css: compliantCss,
      htmlFile: 'index.html',
      cssFile: 'styles.css',
      colorPairs: [{ fg: '#000000', bg: '#ffffff' }],
      consoleErrors: [],
      now: NOW,
    },
  })
  assert.equal(result.status, 'PASS')
  assert.deepEqual(result.findings, [])
})

test('design lens: fragment HTML is guarded — heading Floor downgraded to UNVERIFIED with full-document caveat', () => {
  const result = runDesignLens({
    surface: 'web',
    design: {
      html: '<h2>Section</h2><h4>Sub</h4>',
      css: compliantCss,
      htmlFile: 'fragment.html',
      cssFile: 'styles.css',
      colorPairs: [{ fg: '#000000', bg: '#ffffff' }],
      consoleErrors: [],
      now: NOW,
    },
  })
  assert.ok(!result.findings.some((f) => f.ruleId === 'design/heading-order'))
  assert.equal(result.status, 'UNVERIFIED')
  assert.ok(
    result.reasons.some((r) => /fragment/i.test(r) && /full HTML document/i.test(r)),
    result.reasons.join(' | '),
  )
  const agg = aggregateLensResults([result])
  assert.equal(agg.verdict, 'PASS')
})

test('design lens via receipt: Finish failures always surfaced in reasons even when re-derived verdict PASSes', () => {
  const results: CheckResult[] = [
    { id: 'contrast', tier: 'Floor', surface: 'web', status: 'PASS' },
    {
      id: 'polish-copy',
      tier: 'Finish',
      surface: 'web',
      status: 'FAIL',
      message: 'Finish polish: hero copy still says TBD',
    },
  ]
  const receipt = buildDesignEvidenceReceipt({
    commit: '2295943c457d9a7cffaf661bf5769136eb126901',
    url: 'https://example.test/page',
    surface: 'web',
    viewportOrTerminal: '1280x800',
    toolVersion: 'design-evidence/1',
    session: 'ses-test',
    artifactHashes: hashArtifacts({ 'index.html': compliantHtml }),
    generatedAt: NOW,
    results,
    requiredEvidence: [],
  })
  assert.equal(receipt.verdict, 'PASS')
  const result = runDesignLens({ surface: 'web', design: { receipt, now: NOW } })
  assert.equal(result.status, 'PASS')
  assert.ok(
    result.reasons.some((r) => /Finish/.test(r) && /hero copy still says TBD/.test(r)),
    result.reasons.join(' | '),
  )
  const agg = aggregateLensResults([result])
  assert.equal(agg.verdict, 'PASS')
  assert.ok(
    agg.reasons.some((r) => /hero copy still says TBD/.test(r)),
    agg.reasons.join(' | '),
  )
})

test('design receipt caveats: verdict re-derived from results (claimed PASS discarded), hash is consistency-only, web url required', () => {
  const results: CheckResult[] = [
    { id: 'contrast', tier: 'Floor', surface: 'web', status: 'FAIL', message: 'low contrast' },
  ]
  const failing = buildDesignEvidenceReceipt({
    commit: '2295943c457d9a7cffaf661bf5769136eb126901',
    url: 'https://example.test/page',
    surface: 'web',
    viewportOrTerminal: '1280x800',
    toolVersion: 'design-evidence/1',
    session: 'ses-test',
    artifactHashes: hashArtifacts({ 'index.html': slopHtml }),
    generatedAt: NOW,
    results,
    requiredEvidence: [],
  })
  assert.equal(failing.verdict, 'FAIL')
  // Attacker/commentator flips verdict to PASS: hash no longer matches, and the
  // lens must re-derive FAIL from results rather than trust either field.
  const tampered = { ...failing, verdict: 'PASS' as const }
  const rederived = rederiveDesignReceipt(tampered, NOW)
  assert.equal(rederived.consistent, false)
  assert.equal(rederived.claimedVerdict, 'PASS')
  assert.equal(rederived.derivedVerdict, 'FAIL')
  assert.ok(
    rederived.reasons.some((r) => /unkeyed|consistency/i.test(r)),
    rederived.reasons.join(),
  )

  const lens = runDesignLens({ surface: 'web', design: { receipt: tampered, now: NOW } })
  assert.ok(lens.findings.some((f) => f.ruleId === 'design/contrast'))
  assert.ok(lens.reasons.some((r) => /re-derived/i.test(r)))

  assert.throws(
    () =>
      buildDesignReceiptForReview({
        commit: 'abc',
        surface: 'web',
        viewportOrTerminal: '1280x800',
        toolVersion: 'design-evidence/1',
        session: 'ses-test',
        artifactHashes: hashArtifacts({ 'index.html': compliantHtml }),
        generatedAt: NOW,
        results: [],
      }),
    /url/,
  )
  const gate = evaluateDesignEvidenceGate(results, { surface: 'web', now: NOW })
  assert.equal(gate.verdict, 'FAIL')
})

test('self-file exemption: lens sources/fixtures do not self-flag, identical content elsewhere still detected', () => {
  const selfResult = runSecurityLens({
    files: [{ path: 'src/pantheon/review-lenses.ts', content: securityDefect }],
  })
  assert.deepEqual(selfResult.findings, [])
  const otherResult = runSecurityLens({ files: [{ path: 'src/run.ts', content: securityDefect }] })
  assert.ok(otherResult.findings.length > 0)
})

test('dogfood: running all lenses over the lens module and its suite yields no findings', () => {
  const src = readFileSync(new URL('../../src/pantheon/review-lenses.ts', import.meta.url), 'utf8')
  const suite = readFileSync(new URL('./review-lenses.test.ts', import.meta.url), 'utf8')
  const results = runReviewLenses({
    files: [
      { path: 'src/pantheon/review-lenses.ts', content: src },
      { path: 'tests/pantheon/review-lenses.test.ts', content: suite },
    ],
  })
  for (const result of results) {
    assert.deepEqual(result.findings, [], `${result.lens} self-flagged: ${result.summary}`)
  }
})

// --- runner -------------------------------------------------------------------

test('runReviewLenses: independent lenses, deterministic order, one defect does not leak into other lenses', () => {
  const results = runReviewLenses({
    files: [
      { path: 'src/run.ts', content: securityDefect },
      { path: 'src/load.ts', content: regressionClean },
    ],
  })
  assert.deepEqual(
    results.map((r) => r.lens),
    ['security', 'contract', 'regression', 'design'],
  )
  assert.equal(byLens(results, 'security').status, 'FAIL')
  assert.equal(byLens(results, 'regression').status, 'PASS')
  assert.equal(byLens(results, 'design').status, 'N/A')
})

// --- aggregation quorum table --------------------------------------------------

const finding = (
  lens: LensResult['lens'],
  overrides: Partial<LensResult['findings'][number]> = {},
): LensResult['findings'][number] => ({
  lens,
  severity: 'major',
  file: 'src/x.ts',
  line: 10,
  ruleId: `${lens}/test-rule`,
  claim: 'Seeded claim: line contains the defect pattern',
  floorEquivalent: false,
  ...overrides,
})

test('aggregation: single Floor-equivalent finding BLOCKs alone; without file:line it cannot BLOCK', () => {
  const floor = aggregateLensResults([
    manualResult({
      lens: 'security',
      status: 'FAIL',
      findings: [finding('security', { severity: 'critical', floorEquivalent: true })],
    }),
  ])
  assert.equal(floor.verdict, 'BLOCK')
  assert.equal(floor.reviewVerdict, 'BLOCK')
  assert.equal(floor.blockingFindings.length, 1)

  const noLine = aggregateLensResults([
    manualResult({
      lens: 'security',
      status: 'FAIL',
      findings: [
        finding('security', { severity: 'critical', floorEquivalent: true, line: undefined }),
      ],
    }),
  ])
  assert.equal(noLine.verdict, 'PASS')
  assert.ok(
    noLine.reasons.some((r) => /file:line/.test(r)),
    noLine.reasons.join(' | '),
  )
})

test('aggregation: non-Floor major needs corroboration from a second distinct lens', () => {
  const single = aggregateLensResults([
    manualResult({ lens: 'regression', status: 'FAIL', findings: [finding('regression')] }),
  ])
  assert.equal(single.verdict, 'PASS')
  assert.equal(single.reviewVerdict, 'APPROVE_WITH_NOTES')
  assert.ok(single.reasons.some((r) => /corroboration/.test(r)))

  const sameLensTwice = aggregateLensResults([
    manualResult({
      lens: 'regression',
      status: 'FAIL',
      findings: [finding('regression'), finding('regression', { line: 11 })],
    }),
  ])
  assert.equal(sameLensTwice.verdict, 'PASS')

  const corroborated = aggregateLensResults([
    manualResult({ lens: 'regression', status: 'FAIL', findings: [finding('regression')] }),
    manualResult({ lens: 'security', status: 'FAIL', findings: [finding('security')] }),
  ])
  assert.equal(corroborated.verdict, 'BLOCK')
})

test('aggregation: minor-only and clean inputs PASS (notes only)', () => {
  const minor = aggregateLensResults([
    manualResult({
      lens: 'contract',
      status: 'FAIL',
      findings: [finding('contract', { severity: 'minor' })],
    }),
  ])
  assert.equal(minor.verdict, 'PASS')
  assert.equal(minor.reviewVerdict, 'APPROVE_WITH_NOTES')

  const clean = aggregateLensResults([manualResult({ lens: 'security' })])
  assert.equal(clean.verdict, 'PASS')
  assert.equal(clean.reviewVerdict, 'APPROVE')
})

// --- review-verdict compatibility ----------------------------------------------

test('converter feeds existing verdict tool and preserves two repairs and one change of hands', async () => {
  assert.equal(MAX_AUTO_REMEDIATIONS, 2)
  const agg = aggregateLensResults([
    manualResult({
      lens: 'security',
      status: 'FAIL',
      findings: [
        finding('security', {
          severity: 'critical',
          floorEquivalent: true,
          ruleId: 'security/eval',
          suggestion: 'Remove eval',
        }),
      ],
    }),
  ])
  const converted = lensAggregationToReviewVerdict(agg)
  assert.equal(converted.verdict, 'BLOCK')
  assert.equal(converted.findings[0]?.file, 'src/x.ts')
  assert.equal(converted.findings[0]?.line, 10)
  assert.equal(converted.findings[0]?.ruleId, 'security/eval')
  assert.equal(converted.findings[0]?.lens, 'security')

  const syntheticCalls: Array<Record<string, unknown>> = []
  const tool = createReviewVerdictTool({
    synthetic: async (input) => {
      syntheticCalls.push(input as Record<string, unknown>)
    },
  })
  for (let i = 0; i < 4; i++) {
    const res = JSON.parse(
      (
        await tool.execute(
          {
            verdict: converted.verdict,
            summary: converted.summary,
            targetAgent: 'brontes',
            findings: converted.findings,
          },
          { sessionID: 'ses_lens_1', agent: 'themis' },
        )
      ).output,
    ) as { ok: boolean; syntheticTriggered: boolean }
    assert.equal(res.ok, true)
  }
  assert.equal(syntheticCalls.length, 3, 'lens layer must not add remediation turns')
  assert.match(String(syntheticCalls[2]?.text ?? ''), /CHANGE OF HANDS/)
  assert.match(String(syntheticCalls[0]?.text ?? ''), /src\/x\.ts:10/)
})

// --- themis-reflex wiring -------------------------------------------------------

test('reflex: medium/high risk runs lenses and feeds BLOCK into the existing bounded retry loop', () => {
  const controller = new ThemisReflexController({ maxRetries: 2 })
  const input: ReviewLensInput & { risk: 'high' } = {
    risk: 'high',
    files: [{ path: 'src/run.ts', content: securityDefect }],
  }
  const d1 = controller.evaluateWithReviewLenses('task-lens-1', 'brontes', input)
  assert.equal(d1.action, 'retry')
  assert.equal(d1.attempt, 1)
  assert.match(d1.prompt, /security\/unsafe-exec/)
  assert.match(d1.prompt, /src\/run\.ts:3/)
  assert.equal(d1.lensAggregation?.verdict, 'BLOCK')

  const d2 = controller.evaluateWithReviewLenses('task-lens-1', 'brontes', input)
  assert.equal(d2.action, 'retry')
  assert.equal(d2.attempt, 2)

  const d3 = controller.evaluateWithReviewLenses('task-lens-1', 'brontes', input)
  assert.equal(d3.action, 'escalate')
})

test('reflex: low risk skips lenses; clean medium/high risk passes without consuming retries', () => {
  const controller = new ThemisReflexController({ maxRetries: 2 })
  const low = controller.evaluateWithReviewLenses('task-lens-low', 'brontes', {
    risk: 'low',
    files: [{ path: 'src/run.ts', content: securityDefect }],
  })
  assert.equal(low.action, 'pass')
  assert.equal(low.lensAggregation, undefined)

  const clean = controller.evaluateWithReviewLenses('task-lens-clean', 'brontes', {
    risk: 'medium',
    files: [{ path: 'src/run.ts', content: securityClean }],
  })
  assert.equal(clean.action, 'pass')
  assert.equal(clean.lensAggregation?.verdict, 'PASS')
})
