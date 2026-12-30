/**
 * Ephemeral Operation Workers (`ephemeral-worker.ts`).
 *
 * Allows `@zeus` to spawn short-lived slice workers with:
 * - dynamic role slug or v2.3 archetype/retired-agent alias,
 * - canonical base agent (`brontes` default, `apollo` when `readOnly: true`,
 *   or resolved from `EPHEMERAL_ARCHETYPES` / `RETIRED_AGENT_ALIASES`),
 * - optional disposable sibling git worktree under `<project-parent>/.pantheon-worktrees/`,
 * - `#seq` claim + final `[done]`/`[blocker]` slots on `pantheon_board`,
 * - automatic sub-session and worktree cleanup in `finally`.
 *
 * @module pantheon/ephemeral-worker
 */

import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { canonicalAgentName } from './agent-names.mjs'
import { NON_EDIT_AGENTS } from './auto-permissions.ts'
import { appendBoardMessage } from './board-messages.ts'
import { getSharedBus } from './bus.ts'
import { DENIED_DELEGATION_TARGETS, PANTHEON_AGENTS } from './delegation-policy.ts'
import { type KnownAgent, RETIRED_AGENT_ALIASES } from './model-agents.ts'
import { normalizeOwnedPattern, ownedPatternMatches } from './owned-patterns.ts'
import { resolveDelegationTarget } from './project-agent-resolver.ts'
import { assistantTexts, readSessionTranscript } from './session-transcript.ts'
import { findInstalledSkill, scanInstalledSkills } from './skill-search-tool.ts'
import { updateStepLedger } from './step-ledger.ts'
import type { SessionModelRef } from './step-runner.ts'
import {
  DEFAULT_WALL_CLOCK_MS,
  runAtomicStepSubSession,
  type StepHaltReason,
  type SubSessionDomainLike,
} from './step-runner.ts'
import { resolveSharedPantheonRoot } from './tool-context.ts'
import {
  createPantheonWorktreeDefinition,
  resolvePantheonWorktreePath,
} from './worktree-orchestrator.ts'

export interface EphemeralArchetypeSpec {
  readonly role: string
  readonly baseAgent: KnownAgent
  readonly readOnly: boolean
  readonly description: string
  /** What the worker must do and return, added to its prompt. */
  readonly brief?: string
  /** Runs in the project itself, so it also sees work that is not committed yet. */
  readonly sharedTree?: true
}

/** Canonical v2.3 ephemeral worker archetypes replacing the 6 retired fixed agents. */
export const EPHEMERAL_ARCHETYPES: Readonly<Record<string, EphemeralArchetypeSpec>> = Object.freeze(
  {
    hotfix: {
      role: 'hotfix',
      baseAgent: 'brontes',
      readOnly: false,
      description: 'Bounded hotfixes, typos, and surgical style fixes.',
    },
    'infra-ci': {
      role: 'infra-ci',
      baseAgent: 'brontes',
      readOnly: false,
      description: 'Docker, CI pipelines, deployment, and infra configuration.',
    },
    'ai-pipeline': {
      role: 'ai-pipeline',
      baseAgent: 'brontes',
      readOnly: false,
      description: 'AI pipelines, RAG, embeddings, and vector store integration.',
    },
    observability: {
      role: 'observability',
      baseAgent: 'brontes',
      readOnly: false,
      description: 'Tracing, telemetry, metrics, and cost/latency instrumentation.',
    },
    geospatial: {
      role: 'geospatial',
      baseAgent: 'apollo',
      readOnly: true,
      description: 'Read-only geospatial, satellite, and remote-sensing analysis.',
    },
    'memory-adr': {
      role: 'memory-adr',
      baseAgent: 'iris',
      readOnly: false,
      description: 'Memory-bank curation and Architecture Decision Record authoring.',
    },
    'memory-consolidate': {
      role: 'memory-consolidate',
      baseAgent: 'iris',
      readOnly: false,
      description: 'Memory-bank consolidation, deduplication, and archival.',
    },
    challenger: {
      role: 'challenger',
      baseAgent: 'themis',
      readOnly: true,
      sharedTree: true,
      description: 'Tries to prove a risky plan or change wrong before it is built or merged.',
      brief:
        'Try to prove it wrong. Return at most 3 objections, worst first, each with its evidence ' +
        '(file:line, or a command and its output) and the smallest change that answers it. ' +
        'No evidence, no objection: do not list style, taste or a doubt you did not check. ' +
        'End with STANDS or CHANGE FIRST. Do not call `pantheon_review_verdict`.',
    },
    tracer: {
      role: 'tracer',
      baseAgent: 'themis',
      readOnly: true,
      sharedTree: true,
      description: 'Finds the cause of a failure that survived repairs, without fixing it.',
      brief:
        'Find the cause; fix nothing. Reproduce the failure, name 2 or 3 competing causes, and run ' +
        'the check that rules each one out. Return the cause that survived with its file:line and ' +
        'the evidence, the test that should fail because of it, and why the earlier repairs missed ' +
        'it. If none survived, say what is still unknown. Do not call `pantheon_review_verdict`.',
    },
  },
)

/** Resolve either a v2.3 archetype slug or a retired v2.2 agent name to its archetype spec. */
export function resolveEphemeralArchetype(roleOrAlias: string): EphemeralArchetypeSpec | undefined {
  const key = roleOrAlias.trim().replace(/^@/, '').toLowerCase()
  if (!key) return undefined
  if (Object.hasOwn(EPHEMERAL_ARCHETYPES, key)) {
    return EPHEMERAL_ARCHETYPES[key]
  }
  const alias = Object.hasOwn(RETIRED_AGENT_ALIASES, key) ? RETIRED_AGENT_ALIASES[key] : undefined
  if (alias) {
    return (
      EPHEMERAL_ARCHETYPES[alias.role] ?? {
        role: alias.role,
        baseAgent: alias.baseAgent,
        readOnly: alias.readOnly,
        description: `Ephemeral ${alias.role} worker`,
      }
    )
  }
  return undefined
}

export interface SpawnEphemeralWorkerInput {
  readonly sessionDomain: SubSessionDomainLike
  readonly cwd: string
  readonly stepKey: string
  readonly role: string
  readonly objective: string
  readonly baseAgent?: string
  /** Explicit route for this worker; when present it is mandatory and verified before prompting. */
  readonly hostModelCatalog?: readonly import('./host-model-catalog.ts').NormalizedHostModel[]
  readonly model?: SessionModelRef
  readonly readOnly?: boolean
  /** Installed skill IDs (see `pantheon_skill_search`); resolved to absolute SKILL.md paths. */
  readonly skills?: readonly string[]
  readonly isolateWorktree?: boolean
  readonly keepWorktree?: boolean
  readonly parentSessionID?: string
  readonly extraContext?: string
  readonly threadId?: string
  readonly replyToSeq?: number
  readonly goal?: string
  readonly workstream?: string
  readonly maxTurns?: number
  readonly wallClockMs?: number
  readonly maxCostUsd?: number
  readonly ownedFiles?: readonly string[]
  readonly forbiddenFiles?: readonly string[]
  readonly autoVerify?: boolean
  readonly verifierAgent?: string
  readonly getSessionCostUsd?: (
    sessionID: string,
  ) => Promise<number | undefined> | number | undefined
  /** Called with the worker's session before its first prompt. */
  readonly onSession?: (sessionID: string) => void
  readonly to?: readonly string[]
}

export interface SpawnEphemeralWorkerResult {
  readonly ok: boolean
  readonly workerId: string
  readonly role: string
  readonly baseAgent: string
  readonly stepKey: string
  readonly sessionID?: string
  readonly worktreeDir?: string
  /** `advisory`: the host cannot rebind a session, so the worktree is only a prompt instruction. */
  readonly isolation?: 'enforced' | 'advisory'
  readonly worktreeCleaned: boolean
  readonly uncommitted?: UncommittedFiles
  readonly branch?: string
  /** Commit the disposable worktree started from; the merge gate's drift anchor. */
  readonly baseHead?: string
  readonly diffSummary?: string
  readonly ledgerMetadataError?: string
  readonly claimSeq?: number
  readonly finalSeq?: number
  readonly haltedReason?: StepHaltReason
  readonly elapsedMs?: number
  readonly costUsd?: number
  /** Provider-reported tokens for the worker dispatch; absent when the host reported none. */
  readonly tokensIn?: number
  readonly tokensOut?: number
  /** The worker's final message, when no parent session receives it from the host. */
  readonly report?: string
  readonly verification?: VerifyEphemeralBranchesResult
  readonly error?: string
}

export interface EphemeralBranchReviewTarget {
  readonly branch: string
  readonly stepKey?: string
  readonly workerRole?: string
}

export interface VerifyEphemeralBranchesInput {
  readonly branches: ReadonlyArray<string | EphemeralBranchReviewTarget>
  readonly sharedRoot: string
  readonly verifierAgent?: string
  readonly sessionDomain?: SubSessionDomainLike
  readonly parentSessionID?: string
  readonly threadId?: string
  readonly baseRef?: string
}

export interface VerifyEphemeralBranchItemResult {
  readonly branch: string
  readonly stepKey: string
  readonly workerRole: string
  readonly verdict: 'APPROVE' | 'BLOCK'
  readonly diffSummary?: string
  readonly boardSeq?: number
  readonly error?: string
}

export interface VerifyEphemeralBranchesResult {
  readonly ok: boolean
  readonly verifierAgent: string
  readonly verifiersSpawned: number
  readonly results: readonly VerifyEphemeralBranchItemResult[]
}

export const DEFAULT_EPHEMERAL_MAX_TURNS = 8
export const DEFAULT_VERIFIER_AGENT = 'themis'
const REVIEW_AGENTS: ReadonlySet<string> = new Set(['themis', 'athena', 'apollo'])
const MAX_REVIEW_PATCH_CHARS = 12_000
const execFileAsync = promisify(execFile)

async function runGit(cwd: string, args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', [...args], {
    cwd,
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  })
  return stdout
}

export interface UncommittedFiles {
  /** The step's own files first, then the rest, up to {@link UNCOMMITTED_SHOWN}. */
  readonly files: readonly string[]
  readonly total: number
  readonly note: string
}

const UNCOMMITTED_SHOWN = 10

/**
 * The user's changes that are not committed yet. A temporary worker starts from
 * the last commit and does not see them, and nobody was told.
 */
async function uncommittedFiles(
  root: string,
  ownedFiles: readonly string[] = [],
): Promise<UncommittedFiles | undefined> {
  const listed = await Promise.all([
    runGit(root, ['diff', '--name-only', '-z', 'HEAD']),
    runGit(root, ['ls-files', '--others', '--exclude-standard', '-z']),
  ]).catch(() => [])
  const files = [...new Set(listed.flatMap((out) => out.split('\0')))].filter(
    (file) => file !== '' && !file.startsWith('.pantheon/'),
  )
  if (files.length === 0) return undefined
  const owned = files.filter((file) =>
    ownedFiles.some((pattern) => ownedPatternMatches(file, normalizeOwnedPattern(pattern))),
  )
  const first = new Set(owned)
  return {
    files: [...owned, ...files.filter((file) => !first.has(file))].slice(0, UNCOMMITTED_SHOWN),
    total: files.length,
    note:
      'This worker started from the last commit and did not see these changes.' +
      (owned.length > 0
        ? ` It worked on an older version of ${owned.slice(0, 3).join(', ')}: compare before you merge.`
        : ''),
  }
}

function sanitizeEphemeralBranchStep(stepKey: string): string {
  const cleaned = stepKey
    .replace(/[^a-zA-Z0-9._/-]/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/^[-./]+|[-./]+$/g, '')
  return cleaned || `step-${Date.now()}`
}

async function preserveWorktreeChanges(
  worktreeDir: string,
  stepKey: string,
  role: string,
  baseHead: string | undefined,
): Promise<{ preserved: boolean; branch?: string; diffSummary?: string; error?: string }> {
  try {
    const status = (await runGit(worktreeDir, ['status', '--porcelain'])).trim()
    if (status.length > 0) {
      await runGit(worktreeDir, ['add', '-A'])
      const commitMsg = `chore(pantheon): ephemeral worker ${role} step ${stepKey}`
      try {
        await runGit(worktreeDir, ['commit', '-m', commitMsg, '--no-verify'])
      } catch {
        await runGit(worktreeDir, [
          '-c',
          'user.name=Pantheon',
          '-c',
          'user.email=pantheon@local',
          'commit',
          '-m',
          commitMsg,
          '--no-verify',
        ])
      }
    }

    const currentHead = (await runGit(worktreeDir, ['rev-parse', 'HEAD'])).trim()
    if (baseHead && currentHead !== baseHead) {
      const branch = `pantheon/eph/${sanitizeEphemeralBranchStep(stepKey)}`
      await runGit(worktreeDir, ['branch', '-f', branch, 'HEAD'])
      const diffRaw = (
        await runGit(worktreeDir, ['diff', '--stat', `${baseHead}..${currentHead}`])
      ).trim()
      const diffSummary = diffRaw
        ? diffRaw
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .join(' | ')
        : undefined
      return {
        preserved: true,
        branch,
        ...(diffSummary !== undefined ? { diffSummary } : {}),
      }
    }
    return { preserved: false }
  } catch (err: unknown) {
    return {
      preserved: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

const SAFE_EPHEMERAL_ROLE_RE = /^[a-z0-9][a-z0-9-]{0,31}$/
const EPHEMERAL_ROLE_MAX_LENGTH = 32
const FALLBACK_EPHEMERAL_ROLE = 'worker'

export interface RecordEphemeralBranchPatch {
  readonly branch: string
  readonly baseHead?: string
  readonly role?: string
  readonly worktreeDir?: string
}

/**
 * Persist a preserved worker branch on the ledger entry (D06: ephemeral
 * metadata lives on the entry, never in a sidecar).
 *
 * Best-effort and honest: an unknown step key is never created here, and the
 * caller receives the failure reason instead of a silent no-op. Recording a
 * fresh branch also clears the review/merge/discard markers, because those describe the
 * *previous* branch content that this run just replaced.
 */
export function recordEphemeralBranch(
  workspaceDir: string,
  stepKey: string,
  patch: RecordEphemeralBranchPatch,
): { recorded: boolean; error?: string } {
  try {
    return updateStepLedger(workspaceDir, (ledger) => {
      const entry = ledger.steps[stepKey]
      if (!entry) return { recorded: false as const, error: 'step_not_found' }
      const ephemeral = {
        ...entry.ephemeral,
        branch: patch.branch,
        ...(patch.baseHead ? { baseHead: patch.baseHead } : {}),
        ...(patch.role ? { role: patch.role } : {}),
        ...(patch.worktreeDir ? { worktreeDir: patch.worktreeDir } : {}),
      }
      delete ephemeral.verdict
      delete ephemeral.reviewedSha
      delete ephemeral.mergedUnreviewed
      delete ephemeral.mergedAt
      delete ephemeral.mergeTree
      delete ephemeral.discardedAt
      entry.ephemeral = ephemeral
      entry.updatedAt = new Date().toISOString()
      return { recorded: true as const }
    })
  } catch (err: unknown) {
    return { recorded: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** Keep the verdict with the exact commit it covers, so the merge can require it. */
function recordBranchReview(
  workspaceDir: string,
  stepKey: string,
  branch: string,
  reviewedSha: string,
  verdict: 'APPROVE' | 'BLOCK',
): void {
  updateStepLedger(workspaceDir, (ledger) => {
    const entry = ledger.steps[stepKey]
    if (entry?.ephemeral?.branch !== branch) return
    entry.ephemeral = { ...entry.ephemeral, verdict, reviewedSha }
    entry.updatedAt = new Date().toISOString()
  })
}

/**
 * Derive a validator-safe role slug (see `SAFE_EPHEMERAL_ROLE_RE`) from an
 * arbitrary label such as a step key. Lowercases, maps every character outside
 * `[a-z0-9-]` to `-`, collapses repeated separators, trims edge separators,
 * truncates to 32 chars, and guarantees a non-empty alnum-leading result.
 */
export function deriveEphemeralRoleSlug(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, EPHEMERAL_ROLE_MAX_LENGTH)
    .replace(/-+$/, '')
  return SAFE_EPHEMERAL_ROLE_RE.test(slug) ? slug : FALLBACK_EPHEMERAL_ROLE
}

const SAFE_PROJECT_AGENT_RE = /^[a-z][a-z0-9-]{1,48}$/

export interface ProjectAgentRecord {
  readonly name: string
  readonly path: string
  readonly readOnly: boolean
}

/** Frontmatter permission value (`edit: deny`) for a forged project agent. */
function frontmatterPermission(raw: string, key: string): string | undefined {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)?.[1]
  if (!fm) return undefined
  return new RegExp(`^\\s{2}${key}:\\s*["']?([a-z]+)["']?\\s*$`, 'm').exec(fm)?.[1]
}

/** Resolve `<root>/.opencode/agents/<name>.md` (forged project specialist), if present. */
export function resolveProjectAgent(root: string, name: string): ProjectAgentRecord | undefined {
  if (!SAFE_PROJECT_AGENT_RE.test(name)) return undefined
  const resolution = resolveDelegationTarget(root, name)
  if (!resolution.allowed || resolution.kind !== 'custom') return undefined
  const file = resolution.path
  if (!existsSync(file)) return undefined
  let raw = ''
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
  const denied = (key: string) => frontmatterPermission(raw, key) === 'deny'
  const readOnly = denied('edit') && denied('bash') && denied('shell')
  return { name, path: file, readOnly }
}

export const SKILL_PATH_HINT =
  'Read each SKILL.md below (absolute path) before implementing; these paths work inside the isolated worktree.'

function resolveSkillLines(
  sharedRoot: string,
  skills: readonly string[],
): { readonly lines: string[]; readonly unknown: string[] } {
  const installed = scanInstalledSkills(sharedRoot)
  const lines: string[] = []
  const unknown: string[] = []
  for (const raw of skills) {
    const id = typeof raw === 'string' ? raw.trim() : ''
    if (!id) continue
    const rec = findInstalledSkill(installed, id)
    if (!rec) {
      unknown.push(id)
      continue
    }
    const abs = isAbsolute(rec.path) ? rec.path : resolve(sharedRoot, rec.path)
    lines.push(`- Skill: ${rec.id} (Path: ${abs})`)
  }
  return { lines, unknown }
}

export async function spawnEphemeralWorker(
  input: SpawnEphemeralWorkerInput,
): Promise<SpawnEphemeralWorkerResult> {
  const rawRole = typeof input.role === 'string' ? input.role.trim().toLowerCase() : ''
  if (!SAFE_EPHEMERAL_ROLE_RE.test(rawRole)) {
    return {
      ok: false,
      workerId: `eph-${input.stepKey}`,
      role: rawRole,
      baseAgent: input.readOnly === true ? 'apollo' : 'brontes',
      stepKey: input.stepKey,
      worktreeCleaned: false,
      error: 'role must match ^[a-z0-9][a-z0-9-]{0,31}$',
    }
  }

  const archetype = resolveEphemeralArchetype(rawRole)
  const role = archetype?.role ?? rawRole
  const effectiveReadOnly = input.readOnly ?? archetype?.readOnly ?? false
  const defaultBase =
    input.readOnly !== undefined && input.readOnly !== archetype?.readOnly
      ? input.readOnly
        ? 'apollo'
        : 'brontes'
      : (archetype?.baseAgent ?? (effectiveReadOnly ? 'apollo' : 'brontes'))
  const baseAgent =
    typeof input.baseAgent === 'string' && input.baseAgent.trim()
      ? canonicalAgentName(input.baseAgent.trim().replace(/^@/, '').toLowerCase())
      : defaultBase
  const failEarly = (error: string): SpawnEphemeralWorkerResult => ({
    ok: false,
    workerId: `eph-${input.stepKey}`,
    role,
    baseAgent,
    stepKey: input.stepKey,
    worktreeCleaned: false,
    error,
  })
  const sharedRoot = resolveSharedPantheonRoot(input.cwd)
  // Denylisted host built-ins are never a valid baseAgent, even when a
  // project file shadows the name (same denylist as native delegation).
  if (DENIED_DELEGATION_TARGETS.has(baseAgent)) {
    return failEarly(
      `baseAgent "${baseAgent}" is a denylisted host built-in and cannot run as an ephemeral worker`,
    )
  }
  const isCanonical = PANTHEON_AGENTS.has(baseAgent)
  const projectResolution = isCanonical ? undefined : resolveDelegationTarget(sharedRoot, baseAgent)
  const projectAgent = isCanonical ? undefined : resolveProjectAgent(sharedRoot, baseAgent)
  if (!isCanonical && !projectAgent) {
    const reason =
      projectResolution && !projectResolution.allowed ? projectResolution.reason : 'not-found'
    return failEarly(
      `baseAgent "${baseAgent}" is not a canonical Pantheon agent or a valid project agent in .opencode/agents/ (resolve=${reason})`,
    )
  }
  // Mechanical only for an explicit `readOnly: true`: archetype-derived readOnly stays a
  // default that an explicit baseAgent override may supersede (back-compat).
  const enforceReadOnly = input.readOnly === true
  if (enforceReadOnly) {
    // readOnly is mechanical: only agents whose own permissions deny edits may run.
    const safe = projectAgent ? projectAgent.readOnly : NON_EDIT_AGENTS.has(baseAgent)
    if (!safe) {
      return failEarly(
        `readOnly worker cannot use mutating baseAgent "${baseAgent}"; use apollo or a project agent with edit/bash/shell denied`,
      )
    }
  }
  const skillResolution = resolveSkillLines(sharedRoot, input.skills ?? [])
  if (skillResolution.unknown.length > 0) {
    return failEarly(
      `Unknown skill ID(s): ${skillResolution.unknown.join(', ')}. Use pantheon_skill_search to discover installed skills.`,
    )
  }

  const workerId = `eph-${role}-${Date.now()}`
  const threadId = input.threadId?.trim() || input.goal?.trim() || input.stepKey
  const bus = getSharedBus()
  const rawRecipients = Array.isArray(input.to)
    ? input.to.map((entry) => entry.trim().replace(/^@/, '').toLowerCase()).filter(Boolean)
    : []
  const recipients = rawRecipients.length > 0 ? Array.from(new Set(rawRecipients)) : ['zeus']

  const worktreeDriver = createPantheonWorktreeDefinition()
  let worktreeDir: string | undefined
  let worktreeCreated = false
  let worktreeCleaned = false
  let baseHead: string | undefined
  let uncommitted: UncommittedFiles | undefined
  let preservedBranch: string | undefined
  let diffSummary: string | undefined
  let preserveError: string | undefined
  let ledgerMetadataError: string | undefined
  let claimSeq: number | undefined
  let finalSeq: number | undefined
  let runOk = false
  let sessionID: string | undefined
  let haltedReason: StepHaltReason | undefined
  let elapsedMs: number | undefined
  let costUsd: number | undefined
  let tokensIn: number | undefined
  let tokensOut: number | undefined
  let verification: VerifyEphemeralBranchesResult | undefined
  let runError: string | undefined
  let report: string | undefined
  // An explicit baseAgent that can edit still supersedes a read-only archetype.
  const reportOnly = enforceReadOnly || (effectiveReadOnly && NON_EDIT_AGENTS.has(baseAgent))

  try {
    const isolate = input.isolateWorktree ?? archetype?.sharedTree !== true
    if (isolate && existsSync(join(sharedRoot, '.git'))) {
      const hasCommit = await runGit(sharedRoot, ['rev-parse', '--verify', '-q', 'HEAD']).catch(
        () => '',
      )
      if (hasCommit === '') {
        throw new Error(
          'this project has no commit yet, and a temporary worker starts from the last commit. ' +
            'Make a first commit, or do this step without a temporary worker.',
        )
      }
      uncommitted = await uncommittedFiles(sharedRoot, input.ownedFiles)
      const candidateDir = resolvePantheonWorktreePath(
        sharedRoot,
        `eph-${input.stepKey}-${Date.now()}`,
      )
      const ac = new AbortController()
      const created = await worktreeDriver.create(
        { sourceDirectory: sharedRoot, directory: candidateDir },
        { signal: ac.signal },
      )
      worktreeDir = created.directory
      worktreeCreated = true
      try {
        baseHead = (await runGit(worktreeDir, ['rev-parse', 'HEAD'])).trim()
      } catch {
        baseHead = undefined
      }
    }

    const claimLabel = input.workstream?.trim() ?? ''
    const boundedClaimLabel =
      claimLabel.length > 120 ? `${claimLabel.slice(0, 117)}...` : claimLabel
    const claimRecipients = Array.from(new Set([...recipients, DEFAULT_VERIFIER_AGENT]))
    const replyToSeqRaw = input.replyToSeq
    const replyToSeq =
      typeof replyToSeqRaw === 'number' && Number.isInteger(replyToSeqRaw) && replyToSeqRaw > 0
        ? replyToSeqRaw
        : undefined
    const claimMsg = await appendBoardMessage(sharedRoot, {
      channel: 'team',
      threadId,
      ...(replyToSeq !== undefined ? { replyToSeq } : {}),
      ...(input.goal !== undefined ? { goal: input.goal } : {}),
      ...(input.workstream !== undefined ? { workstream: input.workstream } : {}),
      stepKey: input.stepKey,
      from: role,
      to: claimRecipients,
      tag: 'claim',
      body: `[claim] Ephemeral worker (${role} on @${baseAgent}) starting step ${input.stepKey}${boundedClaimLabel ? ` [${boundedClaimLabel}]` : ''}`,
      ephemeral: {
        role,
        baseAgent,
        ...(worktreeDir !== undefined ? { worktreeDir } : {}),
        status: 'running',
      },
    })
    claimSeq = claimMsg.seq

    bus.emit('ephemeral:worker', {
      workerId,
      role,
      baseAgent,
      stepKey: input.stepKey,
      action: 'spawned',
      ...(worktreeDir !== undefined ? { worktreeDir } : {}),
      seq: claimSeq,
      timestamp: Date.now(),
    })

    const effectiveCwd = worktreeDir ?? input.cwd
    const sortedSkillLines = [...skillResolution.lines].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    const contextLines = [
      `[EPHEMERAL OPERATION WORKER]`,
      `role: ${role}`,
      `baseAgent: ${baseAgent}`,
      `readOnly: ${effectiveReadOnly}`,
      ...(archetype ? [`archetype: ${archetype.description}`] : []),
      ...(archetype?.brief ? [archetype.brief] : []),
      ...(projectAgent ? [`projectAgent: ${projectAgent.path}`] : []),
      ...(sortedSkillLines.length > 0 ? ['', 'Skills:', SKILL_PATH_HINT, ...sortedSkillLines] : []),
      ...(input.extraContext?.trim() ? ['', input.extraContext.trim()] : []),
      // Place dynamic per-worker metadata after static context so the prompt prefix stays cacheable.
      `worktree: ${effectiveCwd}`,
      ...(uncommitted
        ? [
            `The user has ${uncommitted.total} uncommitted file(s) that you do not see here, such as ${uncommitted.files.slice(0, 5).join(', ')}. ` +
              'If one of them matters to this step, say so in your report.',
          ]
        : []),
      `boardSeq: #${claimSeq}`,
    ]

    const runRes = await runAtomicStepSubSession({
      sessionDomain: input.sessionDomain,
      cwd: effectiveCwd,
      ledgerRoot: sharedRoot,
      stepKey: input.stepKey,
      objective: input.objective,
      agent: baseAgent,
      ...(input.model ? { model: input.model, requiredModelRoute: true } : {}),
      ...(input.hostModelCatalog ? { hostModelCatalog: input.hostModelCatalog } : {}),
      cleanupSession: true,
      ...(worktreeDir !== undefined ? { sessionDirectory: worktreeDir } : {}),
      extraContext: contextLines.join('\n'),
      ...(reportOnly ? { reportOnly: true } : {}),
      ...(input.parentSessionID !== undefined ? { parentSessionID: input.parentSessionID } : {}),
      maxTurns: input.maxTurns ?? DEFAULT_EPHEMERAL_MAX_TURNS,
      wallClockMs: input.wallClockMs ?? DEFAULT_WALL_CLOCK_MS,
      ...(input.maxCostUsd !== undefined ? { maxCostUsd: input.maxCostUsd } : {}),
      ...(input.ownedFiles !== undefined ? { ownedFiles: input.ownedFiles } : {}),
      ...(input.forbiddenFiles !== undefined ? { forbiddenFiles: input.forbiddenFiles } : {}),
      ...(input.onSession !== undefined ? { onSession: input.onSession } : {}),
      ...(input.getSessionCostUsd !== undefined
        ? { getSessionCostUsd: input.getSessionCostUsd }
        : {}),
    })

    sessionID = runRes.sessionID
    runOk = runRes.ok
    haltedReason = runRes.haltedReason
    elapsedMs = runRes.elapsedMs
    costUsd = runRes.costUsd
    tokensIn = runRes.tokensIn
    tokensOut = runRes.tokensOut
    report = runRes.report
    if (!runRes.ok && runRes.error) {
      runError = runRes.error
    }

    bus.emit('ephemeral:worker', {
      workerId,
      role,
      baseAgent,
      stepKey: input.stepKey,
      action: runOk ? 'completed' : 'failed',
      ...(sessionID !== undefined ? { sessionID } : {}),
      ...(worktreeDir !== undefined ? { worktreeDir } : {}),
      seq: claimSeq,
      timestamp: Date.now(),
    })
  } catch (err: unknown) {
    runOk = false
    runError = err instanceof Error ? err.message : String(err)
    bus.emit('ephemeral:worker', {
      workerId,
      role,
      baseAgent,
      stepKey: input.stepKey,
      action: 'failed',
      ...(worktreeDir !== undefined ? { worktreeDir } : {}),
      ...(claimSeq !== undefined ? { seq: claimSeq } : {}),
      timestamp: Date.now(),
    })
  } finally {
    if (worktreeCreated && worktreeDir && enforceReadOnly) {
      // Mechanical readOnly: discard any mutation instead of preserving a branch.
      try {
        const dirty = (await runGit(worktreeDir, ['status', '--porcelain'])).trim().length > 0
        const head = (await runGit(worktreeDir, ['rev-parse', 'HEAD'])).trim()
        if (dirty || (baseHead !== undefined && head !== baseHead)) {
          if (baseHead) await runGit(worktreeDir, ['reset', '--hard', baseHead])
          await runGit(worktreeDir, ['clean', '-fdq'])
          runOk = false
          runError = 'readOnly violation: worker mutated files; changes discarded'
        }
      } catch {
        /* best-effort guard */
      }
    }
    if (worktreeCreated && worktreeDir) {
      const preserved = await preserveWorktreeChanges(worktreeDir, input.stepKey, role, baseHead)
      preservedBranch = preserved.branch
      diffSummary = preserved.diffSummary
      preserveError = preserved.error
      if (preservedBranch) {
        // D06: the branch and its base belong on the ledger entry, so the merge
        // gate never has to re-derive them (or guess) from git alone.
        const rec = recordEphemeralBranch(sharedRoot, input.stepKey, {
          branch: preservedBranch,
          ...(baseHead !== undefined ? { baseHead } : {}),
          role,
          ...(worktreeDir !== undefined ? { worktreeDir } : {}),
        })
        if (!rec.recorded) ledgerMetadataError = rec.error ?? 'ledger_metadata_not_recorded'
      }
      if (input.keepWorktree !== true && !preserveError) {
        try {
          const ac = new AbortController()
          await worktreeDriver.remove(
            { directory: worktreeDir, force: true },
            { signal: ac.signal },
          )
          worktreeCleaned = true
        } catch {
          worktreeCleaned = false
        }
      }
    }

    const finalStatus: 'completed' | 'failed' | 'cleaned' = worktreeCleaned
      ? 'cleaned'
      : runOk
        ? 'completed'
        : 'failed'
    const mentionText = recipients.map((r) => `@${r}`).join(' ')
    const branchNote = preservedBranch
      ? ` (branch: ${preservedBranch}${diffSummary ? `; diff: ${diffSummary}` : ''})`
      : preserveError
        ? ` (worktree kept due to preserve error: ${preserveError})`
        : ''
    try {
      const finalMsg = await appendBoardMessage(sharedRoot, {
        channel: 'team',
        threadId,
        ...(input.goal !== undefined ? { goal: input.goal } : {}),
        ...(input.workstream !== undefined ? { workstream: input.workstream } : {}),
        stepKey: input.stepKey,
        from: role,
        to: recipients,
        ...(claimSeq !== undefined ? { replyToSeq: claimSeq } : {}),
        tag: runOk ? 'done' : 'blocker',
        body: runOk
          ? `[done] ${mentionText} Ephemeral worker (${role}) finished step ${input.stepKey}${worktreeCleaned ? ' and cleaned worktree' : ''}${branchNote}`
          : `[blocker] ${mentionText} Ephemeral worker (${role}) failed step ${input.stepKey}: ${runError ?? 'step not marked done'}${branchNote}`,
        ephemeral: {
          role,
          baseAgent,
          ...(sessionID !== undefined ? { sessionID } : {}),
          ...(worktreeDir !== undefined ? { worktreeDir } : {}),
          status: finalStatus,
        },
      })
      finalSeq = finalMsg.seq
    } catch {
      /* best-effort board finalization */
    }

    if (worktreeCleaned) {
      bus.emit('ephemeral:worker', {
        workerId,
        role,
        baseAgent,
        stepKey: input.stepKey,
        action: 'cleaned',
        ...(sessionID !== undefined ? { sessionID } : {}),
        ...(worktreeDir !== undefined ? { worktreeDir } : {}),
        ...(finalSeq !== undefined ? { seq: finalSeq } : {}),
        timestamp: Date.now(),
      })
    }

    if (input.autoVerify === true && runOk && preservedBranch) {
      verification = await verifyEphemeralBranches({
        sessionDomain: input.sessionDomain,
        branches: [{ branch: preservedBranch, stepKey: input.stepKey, workerRole: role }],
        sharedRoot,
        verifierAgent: input.verifierAgent ?? DEFAULT_VERIFIER_AGENT,
        ...(input.parentSessionID !== undefined ? { parentSessionID: input.parentSessionID } : {}),
        threadId,
      })
    }
  }

  return {
    ok: runOk,
    workerId,
    role,
    baseAgent,
    stepKey: input.stepKey,
    ...(sessionID !== undefined ? { sessionID } : {}),
    ...(worktreeDir !== undefined
      ? {
          worktreeDir,
          isolation:
            typeof input.sessionDomain.move === 'function'
              ? ('enforced' as const)
              : ('advisory' as const),
        }
      : {}),
    worktreeCleaned,
    ...(uncommitted !== undefined ? { uncommitted } : {}),
    ...(preservedBranch !== undefined ? { branch: preservedBranch } : {}),
    ...(baseHead !== undefined ? { baseHead } : {}),
    ...(diffSummary !== undefined ? { diffSummary } : {}),
    ...(ledgerMetadataError !== undefined ? { ledgerMetadataError } : {}),
    ...(claimSeq !== undefined ? { claimSeq } : {}),
    ...(finalSeq !== undefined ? { finalSeq } : {}),
    ...(haltedReason !== undefined ? { haltedReason } : {}),
    ...(elapsedMs !== undefined ? { elapsedMs } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
    ...(tokensIn !== undefined ? { tokensIn } : {}),
    ...(tokensOut !== undefined ? { tokensOut } : {}),
    ...(report !== undefined ? { report } : {}),
    ...(verification !== undefined ? { verification } : {}),
    ...(runError !== undefined ? { error: runError } : {}),
  }
}

function normalizeBranchTarget(entry: string | EphemeralBranchReviewTarget): {
  readonly branch: string
  readonly stepKey: string
  readonly workerRole: string
} {
  const branch = (typeof entry === 'string' ? entry : entry.branch).trim()
  const rawStep =
    typeof entry !== 'string' && entry.stepKey?.trim()
      ? entry.stepKey.trim()
      : branch.startsWith('pantheon/eph/')
        ? branch.slice('pantheon/eph/'.length)
        : branch
  const stepKey = rawStep || 'unknown-step'
  const workerRole =
    typeof entry !== 'string' && entry.workerRole?.trim()
      ? entry.workerRole.trim().replace(/^@/, '').toLowerCase()
      : deriveEphemeralRoleSlug(stepKey)
  return { branch, stepKey, workerRole }
}

/**
 * Partition worker branches across verifiers at a 1:2–4 ratio
 * (1 verifier per 2–4 branches; a single branch still gets 1 verifier).
 */
export function partitionBranchesForVerifiers<T>(items: readonly T[]): T[][] {
  const n = items.length
  if (n === 0) return []
  if (n === 1) return [[...items]]
  const numVerifiers = Math.ceil(n / 4)
  const baseSize = Math.floor(n / numVerifiers)
  const remainder = n % numVerifiers
  const batches: T[][] = []
  let offset = 0
  for (let i = 0; i < numVerifiers; i += 1) {
    const size = baseSize + (i < remainder ? 1 : 0)
    batches.push(items.slice(offset, offset + size))
    offset += size
  }
  return batches
}

/**
 * The verdict the reviewer gave for one branch, or `undefined` when there is none.
 *
 * The reviewer may quote the diff, and the diff may contain a forged approval. So an approval
 * counts only in the verdict lines that end the last message, while a BLOCK next to the branch
 * name counts anywhere, quoted or not. A good review can be refused, never the other way round.
 */
function parseVerifierVerdict(
  transcript: readonly unknown[],
  branch: string,
): { verdict: 'APPROVE' | 'BLOCK'; notes?: string } | undefined {
  const messages = transcript
    .map((entry) => assistantTexts(entry).join('\n').trimEnd())
    .filter((text) => text !== '')
  const escaped = branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const name = new RegExp(`(?<![\\w/-])${escaped}(?![\\w-])`)
  const allLines = messages.flatMap((text) => text.split(/\r?\n/))
  if (allLines.some((line) => name.test(line) && /\bBLOCK/i.test(line))) return { verdict: 'BLOCK' }

  const lastLines = (messages.at(-1) ?? '').split(/\r?\n/).reverse()
  let foundInLastBlock: { verdict: 'APPROVE'; notes?: string } | undefined
  let trailingNotes: string[] = []
  for (const line of lastLines) {
    if (line.trim() === '') continue
    // Four spaces are quoted code. Markdown decoration may surround verdicts.
    const plain = line.replace(/[*`|]/g, ' ').replace(/^ {0,3}(?:[-#]+ +)?/, '')
    const [, subject, word, inlineNotes] =
      /^(\S+?)\s*[:\s]\s*(APPROVE\s*$|APPROVE_WITH_NOTES\b|BLOCK\b)(.*)$/.exec(plain) ?? []
    if (word === undefined) {
      const bullet = /^ {0,3}[-*] (\S.*)$/.exec(line)?.[1]
      if (!bullet || /\b(?:block|reject)/i.test(bullet)) return foundInLastBlock
      trailingNotes.unshift(bullet)
      continue
    }
    // Only an explicit APPROVE_WITH_NOTES can introduce a list of notes.
    if (trailingNotes.length > 0 && word !== 'APPROVE_WITH_NOTES') return foundInLastBlock
    if (subject === branch) {
      if (/^BLOCK\b/i.test(word)) return { verdict: 'BLOCK' }
      const notes = [inlineNotes?.trim(), ...trailingNotes]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 400)
      foundInLastBlock = { verdict: 'APPROVE', ...(notes ? { notes } : {}) }
    }
    trailingNotes = []
  }
  return foundInLastBlock
}

/**
 * Allocate 1 verifier (`themis` by default) per 2–4 `pantheon/eph/<stepKey>`
 * worker branches, collect `git diff` patches, optionally run verifier
 * sub-sessions, and post `[done]` / `[blocker]` back to `@<workerRole>`.
 */
export async function verifyEphemeralBranches(
  input: VerifyEphemeralBranchesInput,
): Promise<VerifyEphemeralBranchesResult> {
  const sharedRoot = resolveSharedPantheonRoot(input.sharedRoot)
  const verifierAgent =
    typeof input.verifierAgent === 'string' && input.verifierAgent.trim()
      ? input.verifierAgent.trim().replace(/^@/, '').toLowerCase()
      : DEFAULT_VERIFIER_AGENT
  const baseRef = input.baseRef?.trim() || 'HEAD'

  const targets = input.branches
    .map(normalizeBranchTarget)
    .filter((t) => t.branch.length > 0)
    .sort((a, b) => (a.branch < b.branch ? -1 : a.branch > b.branch ? 1 : 0))

  if (targets.length === 0) {
    return { ok: true, verifierAgent, verifiersSpawned: 0, results: [] }
  }

  // The author of a change must not approve it: only agents that never write may review.
  const canReview =
    REVIEW_AGENTS.has(verifierAgent) ||
    resolveProjectAgent(sharedRoot, verifierAgent)?.readOnly === true
  if (!canReview) {
    return {
      ok: false,
      verifierAgent,
      verifiersSpawned: 0,
      results: targets.map((target) => ({
        ...target,
        verdict: 'BLOCK' as const,
        error: `"${verifierAgent}" can write files or records, so it cannot review; use themis or a read-only project agent`,
      })),
    }
  }

  const batches = partitionBranchesForVerifiers(targets)
  const results: VerifyEphemeralBranchItemResult[] = []

  for (let batchIdx = 0; batchIdx < batches.length; batchIdx += 1) {
    const batch = batches[batchIdx]
    if (!batch) continue
    const diffs: Array<{
      target: (typeof targets)[number]
      diffSummary?: string
      patch: string
      sha?: string
      gitError?: string
    }> = []

    for (const target of batch) {
      let sha: string | undefined
      try {
        // Diff the commit, not the name, so the verdict covers exactly what was read.
        sha = (
          await runGit(sharedRoot, [
            'rev-parse',
            '--verify',
            '--end-of-options',
            `refs/heads/${target.branch}^{commit}`,
          ])
        ).trim()
        const stat = (await runGit(sharedRoot, ['diff', '--stat', `${baseRef}..${sha}`])).trim()
        const fullPatch = await runGit(sharedRoot, ['diff', `${baseRef}..${sha}`])
        const patch =
          fullPatch.length > MAX_REVIEW_PATCH_CHARS
            ? `${fullPatch.slice(0, MAX_REVIEW_PATCH_CHARS)}\n[DIFF TRUNCATED: ${MAX_REVIEW_PATCH_CHARS} of ${fullPatch.length} characters. Read the rest with: git diff ${baseRef}..${sha}. BLOCK if you cannot.]`
            : fullPatch
        diffs.push({
          target,
          sha,
          ...(stat
            ? {
                diffSummary: stat
                  .split('\n')
                  .map((l) => l.trim())
                  .join(' | '),
              }
            : {}),
          patch,
        })
      } catch (err: unknown) {
        diffs.push({
          target,
          // Kept so the failed review replaces an older approval of the same commit.
          ...(sha ? { sha } : {}),
          patch: '',
          gitError: err instanceof Error ? err.message : String(err),
        })
      }
    }

    let transcript: unknown[] | undefined
    let batchError: string | undefined

    if (
      typeof input.sessionDomain?.create === 'function' &&
      typeof input.sessionDomain?.prompt === 'function'
    ) {
      let verifierSessionId: string | undefined
      try {
        const created = await input.sessionDomain.create({
          title: `Verify ephemeral batch ${batchIdx + 1}/${batches.length} (${batch.length} branches)`,
          agent: verifierAgent,
          ...(input.parentSessionID ? { parentID: input.parentSessionID } : {}),
        })
        verifierSessionId = typeof created?.id === 'string' ? created.id : undefined
        if (verifierSessionId) {
          const promptSections = [
            `[EPHEMERAL BRANCH DIFF REVIEW — BATCH ${batchIdx + 1}/${batches.length}]`,
            `verifierAgent: ${verifierAgent}`,
            `branches: ${batch.map((b) => `${b.branch} (@${b.workerRole})`).join(', ')}`,
            '',
            'Review each branch diff below. End with one line per branch, starting with its full name:',
            '<branch>: APPROVE',
            '<branch>: APPROVE_WITH_NOTES <notes>',
            '<branch>: BLOCK <reason>',
            'Write nothing after APPROVE. For APPROVE_WITH_NOTES, use inline notes or bullets immediately below that line. Keep the verdict block at the end.',
            '',
            ...diffs.map(
              (d) =>
                `--- ${d.target.branch} (step: ${d.target.stepKey}, worker: @${d.target.workerRole}) ---\n` +
                (d.gitError
                  ? `GIT_DIFF_ERROR: ${d.gitError}`
                  : `${d.diffSummary ?? 'no stat'}\n${d.patch || '(empty diff)'}`),
            ),
          ]
          await input.sessionDomain.prompt({
            sessionID: verifierSessionId,
            text: promptSections.join('\n'),
            agents: [{ name: verifierAgent }],
            resume: true,
          })
          if (typeof input.sessionDomain.wait === 'function') {
            await input.sessionDomain.wait({ sessionID: verifierSessionId })
          }
          transcript = await readSessionTranscript(input.sessionDomain, verifierSessionId)
          // Bounded poll: host transcripts can lag briefly right after wait().
          const retryDelaysMs = [150, 300, 600]
          for (const delayMs of retryDelaysMs) {
            const allHaveVerdict = batch.every(
              (target) => parseVerifierVerdict(transcript ?? [], target.branch) !== undefined,
            )
            if (allHaveVerdict) break
            await new Promise((resolve) => setTimeout(resolve, delayMs))
            const next = await readSessionTranscript(input.sessionDomain, verifierSessionId)
            if (Array.isArray(next) && next.length > (transcript?.length ?? 0)) transcript = next
          }
        } else {
          batchError = 'verifier session.create returned no session id'
        }
      } catch (err: unknown) {
        batchError = err instanceof Error ? err.message : String(err)
      } finally {
        if (verifierSessionId && typeof input.sessionDomain.remove === 'function') {
          try {
            await input.sessionDomain.remove({ sessionID: verifierSessionId })
          } catch {
            /* best-effort cleanup */
          }
        }
      }
    }

    for (const item of diffs) {
      const { target, diffSummary: itemDiffSummary, gitError } = item
      const parsed = parseVerifierVerdict(transcript ?? [], target.branch)
      const itemError =
        gitError ??
        batchError ??
        (parsed === undefined ? `no verdict from ${verifierAgent}; treat as unreviewed` : undefined)
      const verdict = itemError ? 'BLOCK' : (parsed?.verdict ?? 'BLOCK')
      let recordError: string | undefined
      if (item.sha) {
        try {
          recordBranchReview(sharedRoot, target.stepKey, target.branch, item.sha, verdict)
        } catch (err: unknown) {
          recordError = `review not recorded: ${err instanceof Error ? err.message : String(err)}`
        }
      }

      let boardSeq: number | undefined
      try {
        const msg = await appendBoardMessage(sharedRoot, {
          channel: 'team',
          threadId: input.threadId?.trim() || target.stepKey,
          stepKey: target.stepKey,
          from: verifierAgent,
          to: [target.workerRole],
          tag: verdict === 'APPROVE' ? 'done' : 'blocker',
          body:
            verdict === 'APPROVE'
              ? `[done] @${target.workerRole} Verified ${target.branch} (${verifierAgent}): APPROVE${parsed?.notes ? `_WITH_NOTES — ${parsed.notes}` : ''}${itemDiffSummary ? ` (${itemDiffSummary})` : ''}`
              : `[blocker] @${target.workerRole} Verification failed for ${target.branch} (${verifierAgent}): ${itemError ?? 'BLOCK'}`,
        })
        boardSeq = msg.seq
      } catch {
        /* best-effort board post */
      }

      const error = itemError ?? recordError
      results.push({
        branch: target.branch,
        stepKey: target.stepKey,
        workerRole: target.workerRole,
        verdict,
        ...(itemDiffSummary !== undefined ? { diffSummary: itemDiffSummary } : {}),
        ...(boardSeq !== undefined ? { boardSeq } : {}),
        ...(error !== undefined ? { error } : {}),
      })
    }
  }

  return {
    ok: results.every((r) => r.verdict === 'APPROVE'),
    verifierAgent,
    verifiersSpawned: batches.length,
    results,
  }
}
