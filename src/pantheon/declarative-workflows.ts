/**
 * declarative-workflows.ts — versioned declarative workflow manifests (v2.8.0, PR9).
 *
 * Adaptation note (Antigravity → Pantheon): Antigravity drives workflows with
 * code (scripts/workflows executed by the agent runtime). Pantheon deliberately
 * uses DECLARATIVE manifests instead of executable workflow code, because a
 * manifest can be schema-validated and DAG-checked in CI (`validate-workflows`
 * in `check:generated`) before any agent runs it: unknown agents, gate kinds,
 * preconditions, duplicate stages, and dependency cycles fail the build, not a
 * live session. Code-driven workflows cannot offer that gate — their control
 * flow is opaque until execution. The trade-off is accepted for v1: manifests
 * describe stages/gates/inputs only; execution stays with the existing
 * orchestration seams (teamwork waves, Human Relay checkpoints, receipts).
 *
 * Scope (bounded v1):
 * - JSON manifests only (no YAML dependency is taken for this surface).
 * - Discovery: builtin `src/workflows/*.json`, then project
 *   `.opencode/workflows/*.json` overrides win on manifest `id`.
 * - Invocation parses typed `--flag` inputs against the manifest schema and
 *   produces an execution PLAN (topo waves + gates). There is no workflow
 *   interpreter loop: gate evaluation is a stub wired to existing seams where
 *   cheap (PR13 Human Relay via a structural creator shaped like PR8's
 *   `createHumanRelay`; test_slice/execution_receipt as receipt records).
 * - `design_evidence` and `ui_slop` gates are evaluated through
 *   `./design-evidence.ts` (`runDesignEvidenceChecks`,
 *   `evaluateDesignEvidenceGate`, `verifyDesignEvidenceReceipt`), accepting a
 *   verified receipt, raw `DesignEvidenceInput`, or a structural verdict
 *   adapter via `WorkflowGateDeps`.
 * - Non-workflow commands are untouched: callers fall back to the legacy
 *   `$ARGUMENTS` template expansion when no manifest matches the command name.
 *
 * The validator is hand-written (no new dependency). `zod` already exists in
 * package.json dependencies, but a manual validator keeps error output a
 * deterministic, ordered string list that both the plugin and the plain-.mjs
 * CI script can share without a schema-library version coupling.
 *
 * @module pantheon/declarative-workflows
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { canonicalAgentName } from './agent-names.mjs'
import { PANTHEON_AGENTS } from './delegation-policy.ts'
import {
  type DesignEvidenceInput,
  type DesignEvidenceReceiptV1,
  evaluateDesignEvidenceGate,
  type GateEvaluation,
  runDesignEvidenceChecks,
  verifyDesignEvidenceReceipt,
} from './design-evidence.ts'
import { EPHEMERAL_ARCHETYPES } from './ephemeral-worker.ts'

// ------------------------------------------------------------------- schema

export const WORKFLOW_GATE_KINDS = [
  'human_approval',
  'themis_review',
  'reproduction_red',
  'test_slice',
  'execution_receipt',
  'ui_slop',
  'design_evidence',
] as const

export type WorkflowGateKind = (typeof WORKFLOW_GATE_KINDS)[number]

export type WorkflowInputType = 'string' | 'number' | 'boolean'
export type WorkflowInputValue = string | number | boolean

export interface WorkflowInputSpec {
  readonly name: string
  readonly type: WorkflowInputType
  readonly required: boolean
  readonly default?: WorkflowInputValue
  readonly enum?: readonly WorkflowInputValue[]
}

export interface WorkflowStageSpec {
  readonly id: string
  readonly agent?: string
  readonly archetype?: string
  readonly depends_on: readonly string[]
  readonly parallel_safe: boolean
  readonly worktree?: boolean
}

export interface WorkflowGateSpec {
  readonly stage: string
  readonly kind: WorkflowGateKind
}

export interface WorkflowManifest {
  readonly id: string
  readonly version: string
  readonly description: string
  readonly entryAgent: string
  readonly inputs: readonly WorkflowInputSpec[]
  readonly preconditions: readonly string[]
  readonly stages: readonly WorkflowStageSpec[]
  readonly gates: readonly WorkflowGateSpec[]
}

export interface WorkflowValidationOptions {
  /** Agent ids accepted for `entryAgent`/`agent`. Defaults to the roster 8. */
  readonly agents?: Iterable<string>
  /** Archetype ids accepted for `entryAgent`/`archetype`. Defaults to ephemeral archetypes. */
  readonly archetypes?: Iterable<string> | Readonly<Record<string, unknown>>
}

export interface WorkflowValidationResult {
  readonly ok: boolean
  readonly errors: readonly string[]
  readonly manifest?: WorkflowManifest
}

const ID_PATTERN = /^pantheon-[a-z0-9]+(-[a-z0-9]+)*$/
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/
const NAME_PATTERN = /^[a-z][a-z0-9-]*$/
const STACK_PRECONDITION = /^stack:[a-z0-9][a-z0-9-]*$/
const ENV_PRECONDITION = /^env:[A-Z_][A-Z0-9_]*$/

/** Closed precondition vocabulary: `clean-tree`, `stack:<name>`, `env:<VAR>`. */
export function isWorkflowPrecondition(value: string): boolean {
  return value === 'clean-tree' || STACK_PRECONDITION.test(value) || ENV_PRECONDITION.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function resolveNameSet(
  values: Iterable<string> | Readonly<Record<string, unknown>> | undefined,
  fallback: readonly string[],
): ReadonlySet<string> {
  if (values === undefined) return new Set(fallback)
  const iterable = values as Iterable<string>
  if (typeof iterable[Symbol.iterator] === 'function') return new Set(iterable)
  return new Set(Object.keys(values as Readonly<Record<string, unknown>>))
}

function valueMatchesType(value: unknown, type: WorkflowInputType): value is WorkflowInputValue {
  if (type === 'string') return typeof value === 'string'
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  return typeof value === 'boolean'
}

// ---------------------------------------------------------------- validator

/**
 * Validate an unknown value as a workflow manifest. Errors are deterministic:
 * fields are checked in schema order (id, version, description, entryAgent,
 * inputs, preconditions, stages, gates, cycle) and array entries in index
 * order, so the same manifest always yields the same error list.
 */
export function parseWorkflowManifest(
  data: unknown,
  options: WorkflowValidationOptions = {},
): WorkflowValidationResult {
  const errors: string[] = []
  if (!isRecord(data)) {
    return { ok: false, errors: ['manifest: must be an object'] }
  }

  const agents = resolveNameSet(options.agents, [...PANTHEON_AGENTS])
  const archetypes = resolveNameSet(options.archetypes, Object.keys(EPHEMERAL_ARCHETYPES))

  let id = ''
  if (typeof data.id !== 'string' || !ID_PATTERN.test(data.id)) {
    errors.push('id: must match pantheon-* (lowercase kebab, prefixed pantheon-)')
  } else {
    id = data.id
  }

  let version = ''
  if (typeof data.version !== 'string' || !VERSION_PATTERN.test(data.version)) {
    errors.push('version: must be a semver string (major.minor.patch)')
  } else {
    version = data.version
  }

  let description = ''
  if (typeof data.description !== 'string' || data.description.trim() === '') {
    errors.push('description: must be a non-empty string')
  } else {
    description = data.description
  }

  let entryAgent = ''
  if (typeof data.entryAgent !== 'string' || data.entryAgent === '') {
    errors.push('entryAgent: must be a non-empty string')
  } else if (!agents.has(canonicalAgentName(data.entryAgent)) && !archetypes.has(data.entryAgent)) {
    errors.push(`entryAgent: unknown agent '${data.entryAgent}'`)
  } else {
    entryAgent = canonicalAgentName(data.entryAgent)
  }

  const inputs = parseInputs(data.inputs, errors)
  const preconditions = parsePreconditions(data.preconditions, errors)
  const stages = parseStages(data.stages, errors, agents, archetypes)
  const gates = parseGates(data.gates, errors, stages)

  if (stages.length > 0 && stagesGraphIsSound(stages)) {
    const cycle = findCycle(stages)
    if (cycle !== null) {
      errors.push(`stages: dependency cycle involving: ${cycle.join(' -> ')}`)
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    errors,
    manifest: { id, version, description, entryAgent, inputs, preconditions, stages, gates },
  }
}

function parseInputs(raw: unknown, errors: string[]): WorkflowInputSpec[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    errors.push('inputs: must be an array')
    return []
  }
  const inputs: WorkflowInputSpec[] = []
  const seen = new Set<string>()
  raw.forEach((entry, i) => {
    if (!isRecord(entry)) {
      errors.push(`inputs[${i}]: must be an object`)
      return
    }
    const name = entry.name
    if (typeof name !== 'string' || !NAME_PATTERN.test(name)) {
      errors.push(`inputs[${i}].name: must be a lowercase kebab name`)
      return
    }
    if (seen.has(name)) {
      errors.push(`inputs[${i}].name: duplicate input '${name}'`)
      return
    }
    seen.add(name)
    const type = entry.type
    if (type !== 'string' && type !== 'number' && type !== 'boolean') {
      errors.push(`inputs[${i}].type: must be one of string|number|boolean`)
      return
    }
    if (entry.required !== undefined && typeof entry.required !== 'boolean') {
      errors.push(`inputs[${i}].required: must be a boolean`)
      return
    }
    let enumValues: readonly WorkflowInputValue[] | undefined
    if (entry.enum !== undefined) {
      if (!Array.isArray(entry.enum) || entry.enum.length === 0) {
        errors.push(`inputs[${i}].enum: must be a non-empty array`)
        return
      }
      if (!entry.enum.every((v) => valueMatchesType(v, type))) {
        errors.push(`inputs[${i}].enum: every value must be of type ${type}`)
        return
      }
      enumValues = [...(entry.enum as WorkflowInputValue[])]
    }
    const parsed: {
      name: string
      type: WorkflowInputType
      required: boolean
      default?: WorkflowInputValue
      enum?: readonly WorkflowInputValue[]
    } = {
      name,
      type,
      required: entry.required === true,
    }
    if (entry.default !== undefined) {
      if (!valueMatchesType(entry.default, type)) {
        errors.push(`inputs[${i}].default: must be of type ${type}`)
        return
      }
      if (enumValues !== undefined && !enumValues.includes(entry.default)) {
        errors.push(`inputs[${i}].default: must be one of enum [${enumValues.join(', ')}]`)
        return
      }
      parsed.default = entry.default
    }
    if (enumValues !== undefined) parsed.enum = enumValues
    inputs.push(parsed)
  })
  return inputs
}

function parsePreconditions(raw: unknown, errors: string[]): string[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    errors.push('preconditions: must be an array of strings')
    return []
  }
  const preconditions: string[] = []
  raw.forEach((entry, i) => {
    if (typeof entry !== 'string' || !isWorkflowPrecondition(entry)) {
      errors.push(
        `preconditions[${i}]: unknown precondition '${String(entry)}' (allowed: clean-tree | stack:<name> | env:<VAR>)`,
      )
      return
    }
    preconditions.push(entry)
  })
  return preconditions
}

function parseStages(
  raw: unknown,
  errors: string[],
  agents: ReadonlySet<string>,
  archetypes: ReadonlySet<string>,
): WorkflowStageSpec[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    errors.push('stages: must be a non-empty array')
    return []
  }
  const stages: WorkflowStageSpec[] = []
  const seen = new Set<string>()
  raw.forEach((entry, i) => {
    if (!isRecord(entry)) {
      errors.push(`stages[${i}]: must be an object`)
      return
    }
    const stageId = entry.id
    if (typeof stageId !== 'string' || !NAME_PATTERN.test(stageId)) {
      errors.push(`stages[${i}].id: must be a lowercase kebab name`)
      return
    }
    if (seen.has(stageId)) {
      errors.push(`stages[${i}].id: duplicate stage id '${stageId}'`)
      return
    }
    seen.add(stageId)
    const hasAgent = entry.agent !== undefined
    const hasArchetype = entry.archetype !== undefined
    if (hasAgent === hasArchetype) {
      errors.push(`stages[${i}]: exactly one of agent/archetype is required`)
      return
    }
    if (
      hasAgent &&
      (typeof entry.agent !== 'string' || !agents.has(canonicalAgentName(entry.agent)))
    ) {
      errors.push(`stages[${i}].agent: unknown agent '${String(entry.agent)}'`)
      return
    }
    if (hasArchetype && (typeof entry.archetype !== 'string' || !archetypes.has(entry.archetype))) {
      errors.push(`stages[${i}].archetype: unknown archetype '${String(entry.archetype)}'`)
      return
    }
    let dependsOn: string[] = []
    if (entry.depends_on !== undefined) {
      if (
        !Array.isArray(entry.depends_on) ||
        !entry.depends_on.every((d) => typeof d === 'string')
      ) {
        errors.push(`stages[${i}].depends_on: must be an array of stage ids`)
        return
      }
      dependsOn = [...(entry.depends_on as string[])]
    }
    if (entry.parallel_safe !== undefined && typeof entry.parallel_safe !== 'boolean') {
      errors.push(`stages[${i}].parallel_safe: must be a boolean`)
      return
    }
    if (entry.worktree !== undefined && typeof entry.worktree !== 'boolean') {
      errors.push(`stages[${i}].worktree: must be a boolean`)
      return
    }
    const stage: {
      id: string
      agent?: string
      archetype?: string
      depends_on: readonly string[]
      parallel_safe: boolean
      worktree?: boolean
    } = {
      id: stageId,
      depends_on: dependsOn,
      // Omitted parallel_safe defaults to true; explicit false opts into a
      // singleton (sequential) wave in the execution plan.
      parallel_safe: entry.parallel_safe !== false,
    }
    if (hasAgent) stage.agent = entry.agent as string
    if (hasArchetype) stage.archetype = entry.archetype as string
    if (entry.worktree === true) stage.worktree = true
    stages.push(stage)
  })
  // Unknown-dependency check runs after ids are known (forward refs allowed).
  const ids = new Set(stages.map((s) => s.id))
  stages.forEach((stage, i) => {
    for (const dep of stage.depends_on) {
      if (!ids.has(dep)) {
        errors.push(`stages[${i}].depends_on: unknown stage '${dep}'`)
      }
    }
  })
  return stages
}

function parseGates(
  raw: unknown,
  errors: string[],
  stages: readonly WorkflowStageSpec[],
): WorkflowGateSpec[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    errors.push('gates: must be an array')
    return []
  }
  const stageIds = new Set(stages.map((s) => s.id))
  const gates: WorkflowGateSpec[] = []
  const seen = new Set<string>()
  raw.forEach((entry, i) => {
    if (!isRecord(entry)) {
      errors.push(`gates[${i}]: must be an object`)
      return
    }
    if (typeof entry.stage !== 'string' || !stageIds.has(entry.stage)) {
      errors.push(`gates[${i}].stage: unknown stage '${String(entry.stage)}'`)
      return
    }
    if (
      typeof entry.kind !== 'string' ||
      !(WORKFLOW_GATE_KINDS as readonly string[]).includes(entry.kind)
    ) {
      errors.push(`gates[${i}].kind: unknown gate kind '${String(entry.kind)}'`)
      return
    }
    const key = `${entry.stage}:${entry.kind}`
    if (seen.has(key)) {
      errors.push(`gates[${i}]: duplicate gate '${key}'`)
      return
    }
    seen.add(key)
    gates.push({ stage: entry.stage, kind: entry.kind as WorkflowGateKind })
  })
  return gates
}

function stagesGraphIsSound(stages: readonly WorkflowStageSpec[]): boolean {
  const ids = new Set(stages.map((s) => s.id))
  if (ids.size !== stages.length) return false
  return stages.every((s) => s.depends_on.every((d) => ids.has(d)))
}

/** Kahn levelization in manifest order; returns remaining ids on a cycle. */
function findCycle(stages: readonly WorkflowStageSpec[]): string[] | null {
  const placed = new Set<string>()
  let progressed = true
  while (placed.size < stages.length && progressed) {
    progressed = false
    for (const stage of stages) {
      if (!placed.has(stage.id) && stage.depends_on.every((d) => placed.has(d))) {
        placed.add(stage.id)
        progressed = true
      }
    }
  }
  if (placed.size === stages.length) return null
  return stages.filter((s) => !placed.has(s.id)).map((s) => s.id)
}

// --------------------------------------------------------------- arg parsing

export interface WorkflowArgumentsResult {
  readonly ok: boolean
  readonly errors: readonly string[]
  readonly values: Readonly<Record<string, WorkflowInputValue>>
  readonly positional: readonly string[]
}

function tokenizeWorkflowArgs(raw: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: string | null = null
  let escaped = false
  for (const ch of raw) {
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true
      continue
    }
    if (quote !== null) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      if (current !== '') tokens.push(current)
      current = ''
      continue
    }
    current += ch
  }
  if (current !== '') tokens.push(current)
  return tokens
}

function coerceWorkflowValue(
  spec: WorkflowInputSpec,
  rawValue: string,
  errors: string[],
): WorkflowInputValue | undefined {
  if (spec.type === 'string') return rawValue
  if (spec.type === 'number') {
    const num = Number(rawValue)
    if (rawValue.trim() === '' || !Number.isFinite(num)) {
      errors.push(`--${spec.name}: must be a number, got '${rawValue}'`)
      return undefined
    }
    return num
  }
  if (rawValue === 'true' || rawValue === '1') return true
  if (rawValue === 'false' || rawValue === '0') return false
  errors.push(`--${spec.name}: must be a boolean (true|false), got '${rawValue}'`)
  return undefined
}

/**
 * Parse `--name value` / `--name=value` flags against the manifest inputs
 * schema (required/enum/default, number/boolean coercion). Positional tokens
 * are returned untouched so callers keep the legacy `$ARGUMENTS` tail.
 * Boolean flags consume a following bare token as their value unless the next
 * token is another flag or the end of input (bare `--flag` means true).
 */
export function parseWorkflowArguments(
  manifest: WorkflowManifest,
  rawArgs: string,
): WorkflowArgumentsResult {
  const errors: string[] = []
  const values: Record<string, WorkflowInputValue> = {}
  for (const spec of manifest.inputs) {
    if (spec.default !== undefined) values[spec.name] = spec.default
  }
  const specsByName = new Map(manifest.inputs.map((s) => [s.name, s]))
  const positional: string[] = []
  const tokens = tokenizeWorkflowArgs(rawArgs)
  const provided = new Set<string>()
  let afterTerminator = false

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] as string
    if (afterTerminator) {
      positional.push(token)
      continue
    }
    if (token === '--') {
      afterTerminator = true
      continue
    }
    if (!token.startsWith('--') || token.length <= 2) {
      positional.push(token)
      continue
    }
    const body = token.slice(2)
    const eq = body.indexOf('=')
    const name = eq >= 0 ? body.slice(0, eq) : body
    const spec = specsByName.get(name)
    if (spec === undefined) {
      errors.push(`unknown flag '--${name}'`)
      continue
    }
    provided.add(name)
    let rawValue: string | undefined = eq >= 0 ? body.slice(eq + 1) : undefined
    if (rawValue === undefined) {
      const next = tokens[i + 1]
      if (spec.type === 'boolean') {
        if (next !== undefined && !next.startsWith('--')) {
          rawValue = next
          i++
        } else {
          rawValue = 'true'
        }
      } else if (next === undefined || next.startsWith('--')) {
        errors.push(`--${name}: requires a value`)
        continue
      } else {
        rawValue = next
        i++
      }
    }
    const coerced = coerceWorkflowValue(spec, rawValue, errors)
    if (coerced === undefined) continue
    if (spec.enum !== undefined && !spec.enum.includes(coerced)) {
      errors.push(`--${name}: must be one of [${spec.enum.join(', ')}], got '${String(coerced)}'`)
      continue
    }
    values[name] = coerced
  }

  for (const spec of manifest.inputs) {
    if (spec.required && !provided.has(spec.name)) {
      errors.push(`missing required input '${spec.name}' (--${spec.name} <value>)`)
    }
  }

  return { ok: errors.length === 0, errors, values, positional }
}

// ------------------------------------------------------------- plan building

export interface WorkflowPlannedStage {
  readonly id: string
  readonly agent?: string
  readonly archetype?: string
  readonly depends_on: readonly string[]
  readonly parallel_safe: boolean
  readonly worktree?: boolean
  /** Ledger seed key (`<workflowId>:<stageId>`); data-level only in v1. */
  readonly stepKey: string
  readonly wave: number
}

export interface WorkflowPlannedGate extends WorkflowGateSpec {
  readonly wave: number
}

export interface WorkflowExecutionPlan {
  readonly workflowId: string
  readonly version: string
  readonly entryAgent: string
  readonly inputs: Readonly<Record<string, WorkflowInputValue>>
  readonly preconditions: readonly string[]
  readonly waves: readonly (readonly string[])[]
  readonly stages: readonly WorkflowPlannedStage[]
  readonly gates: readonly WorkflowPlannedGate[]
}

/**
 * Build the data-level execution plan: topo waves over `depends_on` (Kahn
 * levels, manifest order inside a wave). Stages with `parallel_safe: false`
 * are sequentialized into singleton waves immediately after their level wave.
 * No interpreter runs here — the plan is the seed a deepwork/step-ledger
 * consumer (or the entry agent prompt) executes.
 */
export function buildWorkflowPlan(
  manifest: WorkflowManifest,
  inputs: Readonly<Record<string, WorkflowInputValue>>,
): WorkflowExecutionPlan {
  const levelOf = new Map<string, number>()
  let progressed = true
  while (levelOf.size < manifest.stages.length && progressed) {
    progressed = false
    for (const stage of manifest.stages) {
      if (levelOf.has(stage.id)) continue
      if (stage.depends_on.every((d) => levelOf.has(d))) {
        const level =
          stage.depends_on.length === 0
            ? 0
            : Math.max(...stage.depends_on.map((d) => (levelOf.get(d) as number) + 1))
        levelOf.set(stage.id, level)
        progressed = true
      }
    }
  }

  const maxLevel = Math.max(0, ...levelOf.values())
  const waves: string[][] = []
  for (let level = 0; level <= maxLevel; level++) {
    const inLevel = manifest.stages.filter((s) => levelOf.get(s.id) === level)
    const parallel = inLevel.filter((s) => s.parallel_safe !== false).map((s) => s.id)
    if (parallel.length > 0) waves.push(parallel)
    for (const stage of inLevel) {
      if (stage.parallel_safe === false) waves.push([stage.id])
    }
  }

  const waveOf = new Map<string, number>()
  waves.forEach((wave, index) => {
    for (const stageId of wave) waveOf.set(stageId, index)
  })

  const stages: WorkflowPlannedStage[] = manifest.stages.map((stage) => {
    const planned: {
      id: string
      agent?: string
      archetype?: string
      depends_on: readonly string[]
      parallel_safe: boolean
      worktree?: boolean
      stepKey: string
      wave: number
    } = {
      id: stage.id,
      depends_on: stage.depends_on,
      parallel_safe: stage.parallel_safe,
      stepKey: `${manifest.id}:${stage.id}`,
      wave: waveOf.get(stage.id) as number,
    }
    if (stage.agent !== undefined) planned.agent = stage.agent
    if (stage.archetype !== undefined) planned.archetype = stage.archetype
    if (stage.worktree !== undefined) planned.worktree = stage.worktree
    return planned
  })

  return {
    workflowId: manifest.id,
    version: manifest.version,
    entryAgent: manifest.entryAgent,
    inputs,
    preconditions: manifest.preconditions,
    waves,
    stages,
    gates: manifest.gates.map((gate) => ({
      ...gate,
      wave: waveOf.get(gate.stage) as number,
    })),
  }
}

// ------------------------------------------------------------ gate evaluation

/** Structural shape of PR8's `createHumanRelay` creator (PR13 store-backed). */
export interface WorkflowHumanRelayInput {
  readonly sessionID: string
  readonly gate: 'gate1' | 'destructive' | 'merge_ephemeral'
  readonly payload: unknown
  readonly stepKey?: string
  readonly now?: number
}

export interface WorkflowHumanRelayPending {
  readonly token: string
  readonly actionHash: string
  readonly gate: string
}

export type WorkflowHumanRelayCreator = (
  input: WorkflowHumanRelayInput,
) => WorkflowHumanRelayPending

/**
 * Structural design-evidence verdict shape accepted alongside real
 * `DesignEvidenceReceiptV1` receipts and raw `DesignEvidenceInput` payloads.
 */
export interface DesignEvidenceLike {
  readonly status?: string
  readonly verdict?: string
  readonly receiptId?: string
  readonly evidenceRef?: string
}

export type DesignEvidenceValue = DesignEvidenceReceiptV1 | DesignEvidenceInput | DesignEvidenceLike

export type DesignEvidenceProvider = (input: {
  readonly stage: string
  readonly kind: 'ui_slop' | 'design_evidence'
}) => DesignEvidenceValue | undefined

export interface WorkflowGateReceipt {
  readonly version: 1
  readonly kind: WorkflowGateKind
  readonly stage: string
  readonly workflowId: string
  readonly wave: number
  readonly recordedAt: number
}

export type WorkflowGateEvaluationStatus =
  | 'pending'
  | 'passed'
  | 'blocked'
  | 'recorded'
  | 'unavailable'

export interface WorkflowGateEvaluation {
  readonly stage: string
  readonly kind: WorkflowGateKind
  readonly wave: number
  readonly status: WorkflowGateEvaluationStatus
  readonly reason?: string
  readonly token?: string
  readonly actionHash?: string
  readonly receiptId?: string
  readonly receipt?: WorkflowGateReceipt
}

export interface WorkflowGateDeps {
  readonly sessionID?: string
  readonly now?: number
  readonly createHumanRelay?: WorkflowHumanRelayCreator
  readonly designEvidence?: DesignEvidenceProvider
  readonly designEvidenceInput?: DesignEvidenceInput
  readonly designEvidenceReceipt?: DesignEvidenceReceiptV1
}

const PASS_VERDICTS = new Set([
  'pass',
  'passed',
  'pass_with_waivers',
  'approve',
  'approved',
  'allow',
])

function isDesignEvidenceReceipt(value: unknown): value is DesignEvidenceReceiptV1 {
  return (
    isRecord(value) &&
    value.kind === 'design-evidence' &&
    Array.isArray(value.results) &&
    typeof value.receiptHash === 'string'
  )
}

function isDesignEvidenceInput(value: unknown): value is DesignEvidenceInput {
  return (
    isRecord(value) &&
    (value.surface === 'web' || value.surface === 'tui' || value.surface === 'cli')
  )
}

function evaluationToGateResult(
  base: { stage: string; kind: WorkflowGateKind; wave: number },
  evaluation: GateEvaluation,
  receiptId?: string,
): WorkflowGateEvaluation {
  const receiptField = receiptId !== undefined ? { receiptId } : {}
  if (evaluation.verdict === 'PASS' || evaluation.verdict === 'PASS_WITH_WAIVERS') {
    return { ...base, status: 'passed' as const, ...receiptField }
  }
  const detail =
    evaluation.verdict === 'FAIL' && evaluation.failures.length > 0
      ? `: ${evaluation.failures.join(', ')}`
      : evaluation.verdict === 'INCOMPLETE' && evaluation.incomplete.length > 0
        ? `: ${evaluation.incomplete.join(', ')}`
        : ''
  return {
    ...base,
    status: 'blocked' as const,
    reason: `design evidence verdict '${evaluation.verdict}'${detail}`,
    ...receiptField,
  }
}

/**
 * Evaluate plan gates against injected seams (stubs in v1 — no interpreter):
 * - human_approval: mints a real PR13 pending checkpoint when a relay creator
 *   is wired; fail-closed `blocked` otherwise.
 * - test_slice / execution_receipt: recorded as receipt records.
 * - themis_review / reproduction_red: `pending` awaiting external evidence.
 * - ui_slop / design_evidence: verified via `./design-evidence.ts`
 *   (receipt re-derivation, deterministic check run, or structural verdict
 *   adapter); `unavailable` when no evidence is supplied.
 */
export function evaluateWorkflowGates(
  plan: WorkflowExecutionPlan,
  deps: WorkflowGateDeps = {},
): WorkflowGateEvaluation[] {
  return plan.gates.map((gate) => {
    const base = { stage: gate.stage, kind: gate.kind, wave: gate.wave }
    switch (gate.kind) {
      case 'human_approval': {
        if (deps.createHumanRelay === undefined || deps.sessionID === undefined) {
          return {
            ...base,
            status: 'blocked' as const,
            reason:
              'human_relay_not_wired: requires a PR13 checkpoint creator (createHumanRelay-shaped)',
          }
        }
        try {
          const pending = deps.createHumanRelay({
            sessionID: deps.sessionID,
            gate: 'gate1',
            payload: { workflowId: plan.workflowId, stage: gate.stage, kind: gate.kind },
            stepKey: `${plan.workflowId}:${gate.stage}`,
            ...(deps.now !== undefined ? { now: deps.now } : {}),
          })
          return {
            ...base,
            status: 'pending' as const,
            reason: 'awaiting human approval checkpoint consumption',
            token: pending.token,
            actionHash: pending.actionHash,
          }
        } catch (error) {
          return {
            ...base,
            status: 'blocked' as const,
            reason: `human_relay_error: ${error instanceof Error ? error.message : String(error)}`,
          }
        }
      }
      case 'test_slice':
      case 'execution_receipt':
        return {
          ...base,
          status: 'recorded' as const,
          receipt: {
            version: 1,
            kind: gate.kind,
            stage: gate.stage,
            workflowId: plan.workflowId,
            wave: gate.wave,
            recordedAt: deps.now ?? Date.now(),
          },
        }
      case 'themis_review':
        return { ...base, status: 'pending' as const, reason: 'awaiting themis_review receipt' }
      case 'reproduction_red':
        return {
          ...base,
          status: 'pending' as const,
          reason: 'awaiting reproduction_red evidence',
        }
      case 'ui_slop':
      case 'design_evidence': {
        const evidence =
          deps.designEvidence !== undefined
            ? deps.designEvidence({ stage: gate.stage, kind: gate.kind })
            : (deps.designEvidenceReceipt ?? deps.designEvidenceInput)
        if (evidence === undefined) {
          return {
            ...base,
            status: 'unavailable' as const,
            reason:
              deps.designEvidence !== undefined
                ? 'design_evidence_missing: provider returned no evidence'
                : 'design_evidence_missing: no design evidence supplied',
          }
        }
        if (isDesignEvidenceReceipt(evidence)) {
          if (!verifyDesignEvidenceReceipt(evidence)) {
            return {
              ...base,
              status: 'blocked' as const,
              reason: 'design evidence receiptHash verification failed',
              receiptId: evidence.receiptHash,
            }
          }
          const evaluation = evaluateDesignEvidenceGate(evidence.results, {
            surface: evidence.surface,
            requiredEvidence: evidence.requiredEvidence,
            ...(deps.now !== undefined ? { now: new Date(deps.now).toISOString() } : {}),
          })
          return evaluationToGateResult(base, evaluation, evidence.receiptHash)
        }
        if (isDesignEvidenceInput(evidence)) {
          const results = runDesignEvidenceChecks(evidence)
          const evaluation = evaluateDesignEvidenceGate(results, {
            surface: evidence.surface,
            ...(deps.now !== undefined ? { now: new Date(deps.now).toISOString() } : {}),
          })
          return evaluationToGateResult(base, evaluation)
        }
        const explicitVerdict = evidence.verdict?.toLowerCase()
        const statusValue = evidence.status?.toLowerCase()
        const verdict = explicitVerdict ?? statusValue ?? ''
        const explicitBlock =
          explicitVerdict === 'block' || explicitVerdict === 'fail' || statusValue === 'blocked'
        const passed =
          !explicitBlock &&
          (PASS_VERDICTS.has(verdict) ||
            (explicitVerdict === undefined && statusValue === 'passed'))
        const receiptField =
          evidence.receiptId !== undefined ? { receiptId: evidence.receiptId } : {}
        return passed
          ? { ...base, status: 'passed' as const, ...receiptField }
          : {
              ...base,
              status: 'blocked' as const,
              reason: `design evidence verdict '${evidence.verdict ?? evidence.status ?? 'unknown'}'`,
              ...receiptField,
            }
      }
      default:
        return {
          ...base,
          status: 'blocked' as const,
          reason: `unknown gate kind '${String(gate.kind)}'`,
        }
    }
  })
}

// ------------------------------------------------------------------- loader

export interface WorkflowFileError {
  readonly file: string
  readonly errors: readonly string[]
}

export interface WorkflowDiscoveryResult {
  readonly manifests: ReadonlyMap<string, WorkflowManifest>
  readonly errors: readonly WorkflowFileError[]
  readonly sources: ReadonlyMap<string, string>
}

export function loadWorkflowManifestFile(
  filePath: string,
  options: WorkflowValidationOptions = {},
): WorkflowValidationResult & { readonly file?: string } {
  let data: unknown
  try {
    data = JSON.parse(readFileSync(filePath, 'utf8')) as unknown
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return { ok: false, errors: [`${filePath}: invalid JSON: ${detail}`], file: filePath }
  }
  const result = parseWorkflowManifest(data, options)
  return { ...result, file: filePath }
}

function readManifestDir(
  dir: string | undefined,
  target: Map<string, WorkflowManifest>,
  sources: Map<string, string>,
  errors: WorkflowFileError[],
  options: WorkflowValidationOptions,
): void {
  if (dir === undefined || !existsSync(dir)) return
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
  for (const file of files) {
    const filePath = join(dir, file)
    const result = loadWorkflowManifestFile(filePath, options)
    if (!result.ok || result.manifest === undefined) {
      errors.push({ file: filePath, errors: result.errors })
      continue
    }
    // Later directories win on id (project overrides builtin).
    target.set(result.manifest.id, result.manifest)
    sources.set(result.manifest.id, filePath)
  }
}

/**
 * Discover manifests from the builtin dir, then the project dir (project
 * files win on id). Invalid files are collected as errors — never thrown —
 * so discovery is safe to run inside the command-transform hot path; the CI
 * gate (`scripts/validate-workflows.mjs`) is what fails the build on them.
 */
export function discoverWorkflowManifests(opts: {
  readonly builtinDir?: string
  readonly projectDir?: string
  readonly validation?: WorkflowValidationOptions
}): WorkflowDiscoveryResult {
  const manifests = new Map<string, WorkflowManifest>()
  const sources = new Map<string, string>()
  const errors: WorkflowFileError[] = []
  const validation = opts.validation ?? {}
  readManifestDir(opts.builtinDir, manifests, sources, errors, validation)
  readManifestDir(opts.projectDir, manifests, sources, errors, validation)
  return { manifests, errors, sources }
}

// ----------------------------------------------------------------- rendering

export interface WorkflowPromptResult {
  readonly ok: boolean
  readonly errors: readonly string[]
  readonly text: string
  readonly values: Readonly<Record<string, WorkflowInputValue>>
  readonly positional: readonly string[]
  readonly plan?: WorkflowExecutionPlan
}

/**
 * Render the prompt text for a workflow invocation. On flag-parse failure the
 * errors are surfaced AND the raw args are preserved verbatim (legacy tail),
 * so a mistyped flag degrades to a readable prompt instead of a crash. On
 * success the text carries the typed inputs, the execution plan JSON
 * (waves/gates — the data-level deepwork/step-ledger seed), and the raw tail.
 */
export function renderWorkflowPrompt(
  manifest: WorkflowManifest,
  rawArgs: string,
): WorkflowPromptResult {
  const parsed = parseWorkflowArguments(manifest, rawArgs)
  const header = `# Workflow ${manifest.id} v${manifest.version}\n${manifest.description}\n\nEntry agent: ${manifest.entryAgent}`
  if (!parsed.ok) {
    const errorLines = parsed.errors.map((e) => `- ${e}`).join('\n')
    const text = `${header}\n\nWorkflow argument errors:\n${errorLines}\n\n${rawArgs.trim()}`.trim()
    return {
      ok: false,
      errors: parsed.errors,
      text,
      values: parsed.values,
      positional: parsed.positional,
    }
  }
  const plan = buildWorkflowPlan(manifest, parsed.values)
  const text = [
    header,
    `\nTyped inputs: ${JSON.stringify(parsed.values)}`,
    `\nExecution plan (topo waves + gates; stepKey seeds deepwork/step-ledger):\n${JSON.stringify(plan, null, 2)}`,
    rawArgs.trim() !== '' ? `\nArguments:\n${rawArgs.trim()}` : '',
  ]
    .filter((part) => part !== '')
    .join('\n')
  return {
    ok: true,
    errors: parsed.errors,
    text,
    values: parsed.values,
    positional: parsed.positional,
    plan,
  }
}
