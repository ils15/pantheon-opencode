/**
 * policy-gates.ts — policy-as-code decision gates (v2.8.0, PR17; Wave 3,
 * depends on PR13 durable approval checkpoints).
 *
 * Layering (strictest-first; a lower layer can only ever TIGHTEN):
 *
 *   host deny / kill-switch / engine hard-denies      (auto-permissions: supreme floor)
 *     > global policy   `$XDG_CONFIG_HOME/opencode/pantheon/policy.json`
 *                       (trusted OS config dir — NEVER workspace-local)
 *       > agent policy  `<trusted>/pantheon/agents/<agent>.json`
 *         > session     in-memory document + scoped grants (once/session/always)
 *           > builtins  shipped defaults, consulted only when no layer speaks
 *
 * Council conditions baked in:
 *   - Merge is deny > ask > allow; numeric caps take the MIN across layers.
 *   - A workspace-local policy file is never read as any layer, so it cannot
 *     loosen the global floor (trust root lives outside the workspace).
 *   - Malformed policy FAILS CLOSED (deny). This deliberately differs from
 *     `goal-loop-config.ts`, where malformed config yields defaults because
 *     config parsing must never take the hook down.
 *   - Jev (local-decision) outcomes are ADVISORY receipts hash-pinned into
 *     the single PR13 store's decisions collection. A receipt is NEVER an
 *     approval: approval remains PR13's distinct-principal checkpoint flow.
 *   - Cost/call caps are enforced by atomic in-process reservation
 *     (synchronous check-and-increment: reserve before the call, settle
 *     after). Cross-process counters are NOT claimed — a persisted snapshot
 *     would inherit the PR13 store's whole-file last-writer-wins rewrite.
 *   - This module is the single session-counter owner for tool calls/cost;
 *     `local-decision-budget.ts` remains the separate provider-monthly Jev
 *     ledger and is not duplicated here.
 *
 * @module pantheon/policy-gates
 */

import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import {
  type ApprovalCheckpointStore,
  computeActionHash,
  computeDecisionReceiptHash,
  type DecisionReceipt,
} from './approval-checkpoint-store.ts'

/** Persisted policy document schema version. */
export const POLICY_GATES_SCHEMA_VERSION = 1

export type PolicyEffect = 'allow' | 'ask' | 'deny'
export type PolicyLayerName = 'global' | 'agent' | 'session'

export interface PolicyRule {
  readonly id?: string
  /** Exact tool name, `*`, a `<prefix>*` glob, or a category: `os-tools` | `file-write`. */
  readonly tool: string
  readonly effect: PolicyEffect
}

export interface PolicyCapsInput {
  /** Hard cap on tool calls per session (PR17 is the single counter owner). */
  readonly maxToolCallsPerSession?: number
  /** Hard session cost budget in USD micros; reservations past it deny. */
  readonly costBudgetMicros?: number
  /** Fractions of the cost budget at which a soft NOTIFY fires (never blocks). */
  readonly costAskThresholds?: readonly number[]
}

export interface PolicyDocument {
  readonly version: 1
  readonly rules?: readonly PolicyRule[]
  readonly caps?: PolicyCapsInput
}

/** Fully-resolved caps: every field concrete after MIN + shipped defaults. */
export interface ResolvedPolicyCaps {
  readonly maxToolCallsPerSession: number
  readonly costBudgetMicros: number
  readonly costAskThresholds: readonly number[]
}

export const SHIPPED_DEFAULT_CAPS: ResolvedPolicyCaps = {
  maxToolCallsPerSession: 500,
  costBudgetMicros: 10_000_000,
  costAskThresholds: [0.5, 0.8],
}

/**
 * Bootstrap policy used when no trusted global file exists, so existing
 * installs keep working: ask before shell/file-write, finite generous caps.
 */
export const SHIPPED_DEFAULT_POLICY: PolicyDocument = {
  version: 1,
  rules: [
    { id: 'ask_on_os_tools', tool: 'os-tools', effect: 'ask' },
    { id: 'ask_on_file_write', tool: 'file-write', effect: 'ask' },
  ],
  caps: { ...SHIPPED_DEFAULT_CAPS },
}

/** Tools that can run arbitrary OS commands (the `ask_on_os_tools` builtin). */
export const OS_TOOL_NAMES: ReadonlySet<string> = new Set(['bash', 'shell', 'execute'])

/** Tools that mutate workspace files (builtin ask unless a layer says otherwise). */
export const FILE_WRITE_TOOL_NAMES: ReadonlySet<string> = new Set([
  'edit',
  'write',
  'hashline_edit',
  'ast_rewrite',
])

/** Read-only inspection tools the builtin layer allows when no layer speaks. */
const BUILTIN_SAFE_TOOLS: ReadonlySet<string> = new Set([
  'read',
  'glob',
  'grep',
  'question',
  'todoread',
  'todowrite',
])

const EFFECT_STRICTNESS: Record<PolicyEffect, number> = { allow: 0, ask: 1, deny: 2 }

const LAYER_NAMES: readonly PolicyLayerName[] = ['global', 'agent', 'session']

// ---------------------------------------------------------------------------
// Layer model + validation (strict: unknown shapes are malformed)
// ---------------------------------------------------------------------------

export type PolicyLayer =
  | { readonly doc: PolicyDocument }
  | { readonly malformed: true; readonly errors?: readonly string[] }

export type PolicyLayers = {
  readonly global?: PolicyLayer
  readonly agent?: PolicyLayer
  readonly session?: PolicyLayer
}

export type PolicyValidation =
  | { readonly ok: true; readonly doc: PolicyDocument }
  | { readonly ok: false; readonly errors: string[] }

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasOnlyKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
  errors: string[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) errors.push(`${label}: unknown key "${key}"`)
  }
}

/** Validate + normalize one policy document. Any defect => malformed. */
export function validatePolicyDocument(value: unknown): PolicyValidation {
  const errors: string[] = []
  if (!isRecord(value)) return { ok: false, errors: ['policy: top level must be an object'] }
  hasOnlyKeys(value, ['version', 'rules', 'caps'], 'policy', errors)
  if (value.version !== POLICY_GATES_SCHEMA_VERSION) {
    errors.push(`policy: version must be ${POLICY_GATES_SCHEMA_VERSION}`)
  }

  const rules: PolicyRule[] = []
  if (value.rules !== undefined) {
    if (!Array.isArray(value.rules)) {
      errors.push('policy.rules: must be an array')
    } else {
      value.rules.forEach((raw, i) => {
        if (!isRecord(raw)) {
          errors.push(`policy.rules[${i}]: must be an object`)
          return
        }
        hasOnlyKeys(raw, ['id', 'tool', 'effect'], `policy.rules[${i}]`, errors)
        if (typeof raw.tool !== 'string' || raw.tool === '') {
          errors.push(`policy.rules[${i}].tool: must be a non-empty string`)
        }
        if (raw.effect !== 'allow' && raw.effect !== 'ask' && raw.effect !== 'deny') {
          errors.push(`policy.rules[${i}].effect: must be allow|ask|deny`)
        }
        if (raw.id !== undefined && (typeof raw.id !== 'string' || raw.id === '')) {
          errors.push(`policy.rules[${i}].id: must be a non-empty string`)
        }
        if (
          typeof raw.tool === 'string' &&
          raw.tool !== '' &&
          (raw.effect === 'allow' || raw.effect === 'ask' || raw.effect === 'deny')
        ) {
          rules.push({
            ...(typeof raw.id === 'string' ? { id: raw.id } : {}),
            tool: raw.tool,
            effect: raw.effect,
          })
        }
      })
    }
  }

  let caps: PolicyCapsInput | undefined
  if (value.caps !== undefined) {
    if (!isRecord(value.caps)) {
      errors.push('policy.caps: must be an object')
    } else {
      hasOnlyKeys(
        value.caps,
        ['maxToolCallsPerSession', 'costBudgetMicros', 'costAskThresholds'],
        'policy.caps',
        errors,
      )
      const parsed: {
        maxToolCallsPerSession?: number
        costBudgetMicros?: number
        costAskThresholds?: number[]
      } = {}
      for (const field of ['maxToolCallsPerSession', 'costBudgetMicros'] as const) {
        const v = value.caps[field]
        if (v !== undefined) {
          if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
            errors.push(`policy.caps.${field}: must be a non-negative integer`)
          } else {
            parsed[field] = v
          }
        }
      }
      const thresholds = value.caps.costAskThresholds
      if (thresholds !== undefined) {
        if (
          !Array.isArray(thresholds) ||
          thresholds.some((t) => typeof t !== 'number' || !Number.isFinite(t) || t <= 0 || t > 1)
        ) {
          errors.push('policy.caps.costAskThresholds: must be fractions in (0, 1]')
        } else {
          parsed.costAskThresholds = [...new Set(thresholds as number[])].sort((a, b) => a - b)
        }
      }
      caps = parsed
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    doc: {
      version: 1,
      ...(rules.length > 0 ? { rules } : {}),
      ...(caps !== undefined ? { caps } : {}),
    },
  }
}

/** Parse one policy file's text. Malformed JSON/shape => `{ ok: false }`. */
export function parsePolicyDocument(raw: string): PolicyValidation {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return { ok: false, errors: [`policy: invalid JSON (${(error as Error).message})`] }
  }
  return validatePolicyDocument(parsed)
}

/** Wrap an untrusted in-memory value as a (validated or malformed) layer. */
export function layerFromUnknown(value: unknown): PolicyLayer {
  const result = validatePolicyDocument(value)
  return result.ok ? { doc: result.doc } : { malformed: true, errors: result.errors }
}

// ---------------------------------------------------------------------------
// Grants: once / session / always scoped, exact-tool, audited
// ---------------------------------------------------------------------------

export type GrantScope = 'once' | 'session' | 'always'

export interface PolicyGrant {
  readonly id: string
  readonly scope: GrantScope
  /** Exact tool name the grant allows (never a category, never a glob). */
  readonly tool: string
  /** Required for every scope: matching key for `once`/`session`, origin (audit) for `always`. */
  readonly sessionID?: string
  readonly agent?: string
  readonly grantedAt: number
}

export interface GrantAuditRecord {
  readonly action: 'granted' | 'consumed' | 'revoked'
  readonly grantId: string
  readonly tool: string
  readonly scope: GrantScope
  readonly sessionID?: string
  readonly agent?: string
  readonly ts: number
}

export interface GrantMatchContext {
  readonly sessionID?: string
  readonly agent?: string
}

function grantMatches(grant: PolicyGrant, tool: string, ctx: GrantMatchContext): boolean {
  if (grant.tool !== tool) return false
  if (grant.scope !== 'always' && grant.sessionID !== ctx.sessionID) return false
  if (grant.agent !== undefined && grant.agent !== ctx.agent) return false
  return true
}

/**
 * In-memory grant store. Presentation (prompt batching, Esc-dismiss) is a UI
 * concern elsewhere; this exports only grant decisions + audit records.
 */
export class PolicyGrantStore {
  private grants: PolicyGrant[] = []
  private audit: GrantAuditRecord[] = []

  grant(input: {
    readonly scope: GrantScope
    readonly tool: string
    readonly sessionID?: string
    readonly agent?: string
    readonly now?: number
  }): PolicyGrant {
    if (input.tool === '') throw new TypeError('grant requires a non-empty exact tool')
    // Every scope records its origin session — `always` included: an
    // unattributed standing grant is unauditable, so it is refused here.
    if (input.sessionID === undefined || input.sessionID === '') {
      throw new TypeError(`grant scope "${input.scope}" requires a sessionID`)
    }
    const grant: PolicyGrant = {
      id: `grant-${randomUUID()}`,
      scope: input.scope,
      tool: input.tool,
      ...(input.sessionID !== undefined ? { sessionID: input.sessionID } : {}),
      ...(input.agent !== undefined ? { agent: input.agent } : {}),
      grantedAt: input.now ?? Date.now(),
    }
    this.grants.push(grant)
    this.audit.push({
      action: 'granted',
      grantId: grant.id,
      tool: grant.tool,
      scope: grant.scope,
      ...(grant.sessionID !== undefined ? { sessionID: grant.sessionID } : {}),
      ...(grant.agent !== undefined ? { agent: grant.agent } : {}),
      ts: grant.grantedAt,
    })
    return grant
  }

  hasMatchingGrant(tool: string, ctx: GrantMatchContext): PolicyGrant | undefined {
    return this.grants.find((g) => grantMatches(g, tool, ctx))
  }

  /**
   * Spend-on-match: find a matching grant and, for `once`, remove it.
   * When several grants match, the most perishable (`once`) is spent first
   * so reusable session/always grants are not burned through needlessly.
   */
  consumeMatchingGrant(
    tool: string,
    ctx: GrantMatchContext & { readonly now?: number },
  ): PolicyGrant | undefined {
    const matches = this.grants.filter((g) => grantMatches(g, tool, ctx))
    const match = matches.find((g) => g.scope === 'once') ?? matches[0]
    if (match === undefined) return undefined
    if (match.scope === 'once') {
      this.grants = this.grants.filter((g) => g.id !== match.id)
    }
    this.audit.push({
      action: 'consumed',
      grantId: match.id,
      tool: match.tool,
      scope: match.scope,
      ...(match.sessionID !== undefined ? { sessionID: match.sessionID } : {}),
      ...(match.agent !== undefined ? { agent: match.agent } : {}),
      ts: ctx.now ?? Date.now(),
    })
    return match
  }

  revoke(grantId: string, now = Date.now()): boolean {
    const grant = this.grants.find((g) => g.id === grantId)
    if (grant === undefined) return false
    this.grants = this.grants.filter((g) => g.id !== grantId)
    this.audit.push({
      action: 'revoked',
      grantId: grant.id,
      tool: grant.tool,
      scope: grant.scope,
      ...(grant.sessionID !== undefined ? { sessionID: grant.sessionID } : {}),
      ...(grant.agent !== undefined ? { agent: grant.agent } : {}),
      ts: now,
    })
    return true
  }

  list(): readonly PolicyGrant[] {
    return [...this.grants]
  }

  auditLog(): readonly GrantAuditRecord[] {
    return [...this.audit]
  }
}

// ---------------------------------------------------------------------------
// Pure resolver
// ---------------------------------------------------------------------------

export interface ResolvePolicyInput {
  readonly tool: string
  readonly sessionID?: string
  readonly agent?: string
  readonly layers?: PolicyLayers
  readonly grants?: readonly PolicyGrant[]
  /** Supreme floor (auto-permissions hard-deny): no layer/grant can loosen it. */
  readonly hardDeny?: boolean
  /** Kill-switch (`PANTHEON_AUTO_PERMISSIONS=off`): allows cap at ask. */
  readonly autoPermissionsDisabled?: boolean
}

export interface ResolvedPolicyDecision {
  readonly effect: PolicyEffect
  readonly reason: string
  /** Layers/builtins that produced the final effect (grant/hard-deny included). */
  readonly decidedBy: readonly string[]
  readonly caps: ResolvedPolicyCaps
}

function ruleMatches(ruleTool: string, tool: string): boolean {
  if (ruleTool === '*' || ruleTool === tool) return true
  if (ruleTool === 'os-tools') return OS_TOOL_NAMES.has(tool)
  if (ruleTool === 'file-write') return FILE_WRITE_TOOL_NAMES.has(tool)
  if (ruleTool.endsWith('*')) return tool.startsWith(ruleTool.slice(0, -1))
  return false
}

/** Strictest matching effect within one layer, or undefined when silent. */
function layerEffect(doc: PolicyDocument, tool: string): PolicyEffect | undefined {
  let best: PolicyEffect | undefined
  for (const rule of doc.rules ?? []) {
    if (!ruleMatches(rule.tool, tool)) continue
    if (best === undefined || EFFECT_STRICTNESS[rule.effect] > EFFECT_STRICTNESS[best]) {
      best = rule.effect
    }
  }
  return best
}

function resolveCaps(layers: PolicyLayers): ResolvedPolicyCaps {
  let maxToolCalls: number | undefined
  let maxCost: number | undefined
  const thresholds = new Set<number>()
  let sawThresholds = false
  for (const name of LAYER_NAMES) {
    const layer = layers[name]
    if (layer === undefined || 'malformed' in layer) continue
    const caps = layer.doc.caps
    if (caps === undefined) continue
    if (caps.maxToolCallsPerSession !== undefined) {
      maxToolCalls =
        maxToolCalls === undefined
          ? caps.maxToolCallsPerSession
          : Math.min(maxToolCalls, caps.maxToolCallsPerSession)
    }
    if (caps.costBudgetMicros !== undefined) {
      maxCost =
        maxCost === undefined ? caps.costBudgetMicros : Math.min(maxCost, caps.costBudgetMicros)
    }
    if (caps.costAskThresholds !== undefined) {
      sawThresholds = true
      for (const t of caps.costAskThresholds) thresholds.add(t)
    }
  }
  return {
    maxToolCallsPerSession: maxToolCalls ?? SHIPPED_DEFAULT_CAPS.maxToolCallsPerSession,
    costBudgetMicros: maxCost ?? SHIPPED_DEFAULT_CAPS.costBudgetMicros,
    costAskThresholds: sawThresholds
      ? [...thresholds].sort((a, b) => a - b)
      : [...SHIPPED_DEFAULT_CAPS.costAskThresholds],
  }
}

/**
 * Pure layered resolution. Stricter-first across global/agent/session;
 * builtins speak only when every real layer is silent on the tool; a grant
 * converts `ask` to `allow` but never touches `deny`; hard-deny and the
 * kill-switch sit above all of it.
 */
export function resolvePolicyDecision(input: ResolvePolicyInput): ResolvedPolicyDecision {
  const layers: PolicyLayers = input.layers ?? {}
  const caps = resolveCaps(layers)

  if (input.hardDeny === true) {
    return {
      effect: 'deny',
      reason: 'hard-deny-supreme',
      decidedBy: ['hard-deny'],
      caps,
    }
  }

  for (const name of LAYER_NAMES) {
    const layer = layers[name]
    if (layer !== undefined && 'malformed' in layer) {
      return {
        effect: 'deny',
        reason: `malformed-policy-fail-closed:${name}`,
        decidedBy: [`malformed:${name}`],
        caps,
      }
    }
  }

  let effect: PolicyEffect | undefined
  const decidedBy: string[] = []
  for (const name of LAYER_NAMES) {
    const layer = layers[name]
    if (layer === undefined || 'malformed' in layer) continue
    const layerVerdict = layerEffect(layer.doc, input.tool)
    if (layerVerdict === undefined) continue
    if (effect === undefined || EFFECT_STRICTNESS[layerVerdict] > EFFECT_STRICTNESS[effect]) {
      effect = layerVerdict
      decidedBy.length = 0
      decidedBy.push(name)
    } else if (layerVerdict === effect) {
      decidedBy.push(name)
    }
  }

  let reason: string
  if (effect === undefined) {
    if (OS_TOOL_NAMES.has(input.tool)) {
      effect = 'ask'
      reason = 'builtin:ask_on_os_tools'
    } else if (FILE_WRITE_TOOL_NAMES.has(input.tool)) {
      effect = 'ask'
      reason = 'builtin:ask_on_file_write'
    } else if (BUILTIN_SAFE_TOOLS.has(input.tool) || input.tool.startsWith('pantheon_')) {
      effect = 'allow'
      reason = 'builtin:safe-tool'
    } else {
      effect = 'ask'
      reason = 'builtin:unknown-tool-default-ask'
    }
    decidedBy.push('builtin')
  } else {
    reason = `layered:${decidedBy.join('+')}`
  }

  if (effect === 'ask') {
    const grant = (input.grants ?? []).find((g) =>
      grantMatches(g, input.tool, {
        ...(input.sessionID !== undefined ? { sessionID: input.sessionID } : {}),
        ...(input.agent !== undefined ? { agent: input.agent } : {}),
      }),
    )
    if (grant !== undefined) {
      effect = 'allow'
      reason = `grant:${grant.scope}`
      decidedBy.push('grant')
    }
  }

  if (effect === 'allow' && input.autoPermissionsDisabled === true) {
    return {
      effect: 'ask',
      reason: 'kill-switch-auto-permissions-off',
      decidedBy: ['kill-switch'],
      caps,
    }
  }

  return { effect, reason, decidedBy, caps }
}

// ---------------------------------------------------------------------------
// Trusted global resolution + loading (never workspace-local)
// ---------------------------------------------------------------------------

export interface TrustedGlobalPolicyPathOptions {
  readonly env?: Record<string, string | undefined>
  readonly homeDir?: string
  readonly workspaceDir?: string
}

/**
 * `<config-dir>/opencode/pantheon/policy.json` under the OS config dir
 * (`$XDG_CONFIG_HOME` when absolute, else `~/.config`) — the same trusted
 * root `plugin.ts` uses for global overrides. Returns undefined when the
 * resolved path would fall inside the workspace (untrusted root): callers
 * must then fall back to the shipped default, never to a workspace file.
 */
export function resolveTrustedGlobalPolicyPath(
  options: TrustedGlobalPolicyPathOptions = {},
): string | undefined {
  const env = options.env ?? process.env
  const xdg = env.XDG_CONFIG_HOME?.trim()
  const base =
    xdg !== undefined && xdg !== '' && isAbsolute(xdg)
      ? xdg
      : join(options.homeDir ?? homedir(), '.config')
  const candidate = resolve(join(base, 'opencode', 'pantheon', 'policy.json'))
  if (options.workspaceDir !== undefined && options.workspaceDir !== '') {
    const workspace = resolve(options.workspaceDir)
    if (candidate === workspace || candidate.startsWith(`${workspace}${sep}`)) return undefined
  }
  return candidate
}

export type LoadedPolicyLayer =
  | {
      readonly kind: 'loaded'
      readonly doc: PolicyDocument
      readonly source: 'file' | 'shipped-default'
      readonly path?: string
    }
  | { readonly kind: 'malformed'; readonly errors: readonly string[]; readonly path: string }
  | { readonly kind: 'absent' }

export interface LoadedLayeredPolicies {
  readonly global: LoadedPolicyLayer
  readonly agent: LoadedPolicyLayer
}

function loadOneLayer(path: string | undefined): LoadedPolicyLayer {
  if (path === undefined) return { kind: 'absent' }
  if (!existsSync(path)) return { kind: 'absent' }
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch (error) {
    return {
      kind: 'malformed',
      errors: [`unreadable policy file (${(error as Error).message})`],
      path,
    }
  }
  const parsed = parsePolicyDocument(raw)
  return parsed.ok
    ? { kind: 'loaded', doc: parsed.doc, source: 'file', path }
    : { kind: 'malformed', errors: parsed.errors, path }
}

/**
 * Load global (+ optional agent) policy from the trusted config dir only.
 * A missing global file bootstraps the shipped default; a malformed one is
 * reported as malformed so resolution fails closed. Workspace-local files
 * (`.pantheon/policy.json`) are deliberately never consulted.
 */
export function loadLayeredPolicies(options: {
  readonly workspaceDir: string
  readonly agent?: string
  readonly env?: Record<string, string | undefined>
  readonly homeDir?: string
  readonly globalPolicyPath?: string
}): LoadedLayeredPolicies {
  const globalPath =
    options.globalPolicyPath ??
    resolveTrustedGlobalPolicyPath({
      ...(options.env !== undefined ? { env: options.env } : {}),
      ...(options.homeDir !== undefined ? { homeDir: options.homeDir } : {}),
      workspaceDir: options.workspaceDir,
    })
  const globalLayer = loadOneLayer(globalPath)
  const global: LoadedPolicyLayer =
    globalLayer.kind === 'absent'
      ? {
          kind: 'loaded',
          doc: SHIPPED_DEFAULT_POLICY,
          source: 'shipped-default',
          ...(globalPath !== undefined ? { path: globalPath } : {}),
        }
      : globalLayer

  let agent: LoadedPolicyLayer = { kind: 'absent' }
  if (options.agent !== undefined && options.agent !== '' && globalPath !== undefined) {
    agent = loadOneLayer(join(dirname(globalPath), 'agents', `${options.agent}.json`))
  }
  return { global, agent }
}

/** Convert loaded layers into resolver inputs (absent => no layer). */
export function policyLayersFromLoaded(loaded: LoadedLayeredPolicies): PolicyLayers {
  const convert = (layer: LoadedPolicyLayer): PolicyLayer | undefined => {
    if (layer.kind === 'absent') return undefined
    if (layer.kind === 'malformed') return { malformed: true, errors: layer.errors }
    return { doc: layer.doc }
  }
  const global = convert(loaded.global)
  const agent = convert(loaded.agent)
  return {
    ...(global !== undefined ? { global } : {}),
    ...(agent !== undefined ? { agent } : {}),
  }
}

// ---------------------------------------------------------------------------
// Atomic budget tracker (single session-counter owner)
// ---------------------------------------------------------------------------

export type BudgetReservationDenial = 'tool-call-cap' | 'cost-hard-cap'

export type BudgetReserveResult =
  | {
      readonly ok: true
      readonly reservationId: string
      readonly sessionID: string
      readonly estimatedCostMicros: number
      /** Soft thresholds crossed by this reservation (notify-only, never blocks). */
      readonly notifyThresholds: readonly number[]
    }
  | {
      readonly ok: false
      readonly reason: BudgetReservationDenial
      readonly effect: 'deny'
    }

export interface BudgetSnapshot {
  readonly sessionID: string
  readonly toolCallsReserved: number
  readonly toolCallsSettled: number
  readonly costReservedMicros: number
  readonly costSettledMicros: number
  readonly costProjectedMicros: number
  readonly notifiedThresholds: readonly number[]
}

interface SessionBudgetState {
  reservedCount: number
  settledCount: number
  reservedMicros: number
  settledMicros: number
  notified: Set<number>
}

interface LiveReservation {
  readonly sessionID: string
  readonly estimatedCostMicros: number
}

/**
 * In-process atomic counters: `reserve` performs check-and-increment
 * synchronously (no await inside), so interleaved async callers in one
 * process can never overshoot a cap. Cross-process there is no guarantee —
 * see the module header (PR13 whole-file LWW applies to any future
 * persisted snapshot).
 */
export class PolicyBudgetTracker {
  private sessions = new Map<string, SessionBudgetState>()
  private reservations = new Map<string, LiveReservation>()

  private stateFor(sessionID: string): SessionBudgetState {
    let state = this.sessions.get(sessionID)
    if (state === undefined) {
      state = {
        reservedCount: 0,
        settledCount: 0,
        reservedMicros: 0,
        settledMicros: 0,
        notified: new Set(),
      }
      this.sessions.set(sessionID, state)
    }
    return state
  }

  reserve(input: {
    readonly sessionID: string
    readonly caps: ResolvedPolicyCaps
    readonly estimatedCostMicros?: number
  }): BudgetReserveResult {
    const estimate = input.estimatedCostMicros ?? 0
    if (!Number.isFinite(estimate) || estimate < 0) {
      throw new TypeError('reserve requires a finite, non-negative estimatedCostMicros')
    }
    const estimated = Math.floor(estimate)
    const state = this.stateFor(input.sessionID)
    // --- atomic section: no await between check and increment ---
    if (state.reservedCount + state.settledCount >= input.caps.maxToolCallsPerSession) {
      return { ok: false, reason: 'tool-call-cap', effect: 'deny' }
    }
    const projected = state.settledMicros + state.reservedMicros + estimated
    if (input.caps.costBudgetMicros <= 0 || projected > input.caps.costBudgetMicros) {
      return { ok: false, reason: 'cost-hard-cap', effect: 'deny' }
    }
    state.reservedCount += 1
    state.reservedMicros += estimated
    // --- end atomic section ---
    const reservationId = `res-${randomUUID()}`
    this.reservations.set(reservationId, {
      sessionID: input.sessionID,
      estimatedCostMicros: estimated,
    })
    const notifyThresholds: number[] = []
    if (input.caps.costBudgetMicros > 0) {
      const fraction = projected / input.caps.costBudgetMicros
      for (const threshold of [...input.caps.costAskThresholds].sort((a, b) => a - b)) {
        if (fraction >= threshold && !state.notified.has(threshold)) {
          state.notified.add(threshold)
          notifyThresholds.push(threshold)
        }
      }
    }
    return {
      ok: true,
      reservationId,
      sessionID: input.sessionID,
      estimatedCostMicros: estimated,
      notifyThresholds,
    }
  }

  /** Replace a reservation's estimate with the actual cost. Unknown id => false. */
  settle(reservationId: string, actualCostMicros: number): boolean {
    const reservation = this.reservations.get(reservationId)
    if (reservation === undefined) return false
    if (!Number.isFinite(actualCostMicros) || actualCostMicros < 0) {
      throw new TypeError('settle requires a finite, non-negative actualCostMicros')
    }
    this.reservations.delete(reservationId)
    const state = this.stateFor(reservation.sessionID)
    state.reservedCount -= 1
    state.reservedMicros -= reservation.estimatedCostMicros
    state.settledCount += 1
    state.settledMicros += Math.floor(actualCostMicros)
    return true
  }

  /** Free a reservation that never ran. Unknown id => false. */
  release(reservationId: string): boolean {
    const reservation = this.reservations.get(reservationId)
    if (reservation === undefined) return false
    this.reservations.delete(reservationId)
    const state = this.stateFor(reservation.sessionID)
    state.reservedCount -= 1
    state.reservedMicros -= reservation.estimatedCostMicros
    return true
  }

  snapshot(sessionID: string): BudgetSnapshot {
    const state = this.sessions.get(sessionID)
    if (state === undefined) {
      return {
        sessionID,
        toolCallsReserved: 0,
        toolCallsSettled: 0,
        costReservedMicros: 0,
        costSettledMicros: 0,
        costProjectedMicros: 0,
        notifiedThresholds: [],
      }
    }
    return {
      sessionID,
      toolCallsReserved: state.reservedCount,
      toolCallsSettled: state.settledCount,
      costReservedMicros: state.reservedMicros,
      costSettledMicros: state.settledMicros,
      costProjectedMicros: state.settledMicros + state.reservedMicros,
      notifiedThresholds: [...state.notified].sort((a, b) => a - b),
    }
  }
}

// ---------------------------------------------------------------------------
// Jev receipts (advisory only) + PolicyGate facade
// ---------------------------------------------------------------------------

/** Canonical input hash for a Jev decision (reuses PR13 canonical hashing). */
export function jevInputHash(input: unknown): string {
  return computeActionHash(input)
}

export type GateReserveResult =
  | BudgetReserveResult
  | { readonly ok: false; readonly reason: 'policy-deny'; readonly effect: 'deny' }

export interface PolicyGateOptions {
  readonly store?: ApprovalCheckpointStore
  readonly layers?: PolicyLayers
  readonly loaded?: LoadedLayeredPolicies
  readonly grants?: PolicyGrantStore
  readonly budget?: PolicyBudgetTracker
  readonly now?: () => number
}

/**
 * Facade wiring resolver + grants + budget + the PR13 store. `decide` is the
 * synchronous dispatch decision point: when the grant-free baseline is
 * `ask`, it spends a matching grant via `consumeMatchingGrant` in the same
 * synchronous turn (no await between check and spend), so a `once` grant
 * converts exactly one dispatch. Pure evaluation stays available through
 * the exported `resolvePolicyDecision` (which never spends).
 * `recordJevReceipt` is the ONLY path that persists a Jev outcome and it
 * writes an advisory receipt — it can never mint an approval checkpoint.
 */
export class PolicyGate {
  private readonly store?: ApprovalCheckpointStore
  private readonly layers: PolicyLayers
  private readonly grants: PolicyGrantStore
  private readonly budget: PolicyBudgetTracker
  private readonly now: () => number
  private memoryReceipts: DecisionReceipt[] = []

  constructor(options: PolicyGateOptions = {}) {
    if (options.store !== undefined) this.store = options.store
    const fromLoaded = options.loaded !== undefined ? policyLayersFromLoaded(options.loaded) : {}
    this.layers = { ...fromLoaded, ...options.layers }
    this.grants = options.grants ?? new PolicyGrantStore()
    this.budget = options.budget ?? new PolicyBudgetTracker()
    this.now = options.now ?? Date.now
  }

  decide(input: {
    readonly tool: string
    readonly sessionID?: string
    readonly agent?: string
    readonly hardDeny?: boolean
    readonly autoPermissionsDisabled?: boolean
  }): ResolvedPolicyDecision {
    // Grant-free baseline first: hard-deny, malformed fail-closed, layer
    // deny and the kill-switch all settle here WITHOUT spending anything.
    const baseline = resolvePolicyDecision({
      tool: input.tool,
      ...(input.sessionID !== undefined ? { sessionID: input.sessionID } : {}),
      ...(input.agent !== undefined ? { agent: input.agent } : {}),
      ...(input.hardDeny !== undefined ? { hardDeny: input.hardDeny } : {}),
      ...(input.autoPermissionsDisabled !== undefined
        ? { autoPermissionsDisabled: input.autoPermissionsDisabled }
        : {}),
      layers: this.layers,
      grants: [],
    })
    if (baseline.effect !== 'ask' || input.autoPermissionsDisabled === true) {
      return baseline
    }
    // Atomic in-process spend: this whole method is synchronous, so no
    // other dispatch can interleave between the ask check above and the
    // `once` removal inside consumeMatchingGrant.
    const spent = this.grants.consumeMatchingGrant(input.tool, {
      ...(input.sessionID !== undefined ? { sessionID: input.sessionID } : {}),
      ...(input.agent !== undefined ? { agent: input.agent } : {}),
      now: this.now(),
    })
    if (spent === undefined) return baseline
    return {
      effect: 'allow',
      reason: `grant:${spent.scope}`,
      decidedBy: [...baseline.decidedBy, 'grant'],
      caps: baseline.caps,
    }
  }

  /**
   * Persist a Jev advisory receipt into the PR13 store decisions collection
   * (or an in-memory list when no store was injected). Hash-pinned and
   * tamper-evident; confers NO approval authority.
   */
  recordJevReceipt(input: {
    readonly sessionID: string
    readonly decision: string
    readonly provider?: string
    readonly model?: string
    readonly input?: unknown
    readonly inputHash?: string
    readonly verdict: string
    readonly effect: string
    readonly policyVersion?: number
    readonly ts?: number
  }): DecisionReceipt {
    const inputHash = input.inputHash ?? jevInputHash(input.input)
    const fields = {
      policyVersion: input.policyVersion ?? POLICY_GATES_SCHEMA_VERSION,
      decision: input.decision,
      provider: input.provider,
      model: input.model,
      inputHash,
      verdict: input.verdict,
      effect: input.effect,
      sessionID: input.sessionID,
      ts: input.ts ?? this.now(),
    }
    if (this.store !== undefined) {
      return this.store.appendDecisionReceipt({
        kind: 'policy-decision',
        policyVersion: fields.policyVersion,
        decision: fields.decision,
        ...(fields.provider !== undefined ? { provider: fields.provider } : {}),
        ...(fields.model !== undefined ? { model: fields.model } : {}),
        inputHash: fields.inputHash,
        verdict: fields.verdict,
        effect: fields.effect,
        sessionID: fields.sessionID,
        ts: fields.ts,
      })
    }
    const base = {
      version: 1 as const,
      kind: 'policy-decision' as const,
      policyVersion: fields.policyVersion,
      decision: fields.decision,
      ...(fields.provider !== undefined ? { provider: fields.provider } : {}),
      ...(fields.model !== undefined ? { model: fields.model } : {}),
      inputHash: fields.inputHash,
      verdict: fields.verdict,
      effect: fields.effect,
      ts: fields.ts,
      sessionID: fields.sessionID,
    }
    const hash = computeDecisionReceiptHash(base)
    const receipt: DecisionReceipt = {
      ...base,
      id: `pdr-${hash.slice(0, 12)}-${randomUUID().replaceAll('-', '').slice(0, 16)}`,
      hash,
    }
    this.memoryReceipts.push(receipt)
    return receipt
  }

  /** Grant an exact tool (audited; persisted as a grant receipt when stored). */
  grantTool(input: {
    readonly scope: GrantScope
    readonly tool: string
    readonly sessionID?: string
    readonly agent?: string
  }): PolicyGrant {
    const grant = this.grants.grant({ ...input, now: this.now() })
    if (this.store !== undefined && grant.sessionID !== undefined) {
      this.store.appendDecisionReceipt({
        kind: 'grant',
        policyVersion: POLICY_GATES_SCHEMA_VERSION,
        decision: `grant:${grant.scope}`,
        ...(grant.agent !== undefined ? { model: grant.agent } : {}),
        inputHash: jevInputHash({
          tool: grant.tool,
          scope: grant.scope,
          sessionID: grant.sessionID,
          ...(grant.agent !== undefined ? { agent: grant.agent } : {}),
        }),
        verdict: 'granted',
        effect: 'allow',
        sessionID: grant.sessionID,
        ts: grant.grantedAt,
      })
    }
    return grant
  }

  /**
   * Decide first (spending a matching `once` grant atomically in `decide`),
   * then reserve against the resolved caps. A policy `deny` blocks before
   * any budget is spent; `ask`/`allow` reserve (authorization UX stays
   * with the caller/host prompt).
   */
  reserveToolCall(input: {
    readonly sessionID: string
    readonly tool: string
    readonly agent?: string
    readonly estimatedCostMicros?: number
    readonly hardDeny?: boolean
  }): GateReserveResult {
    const decision = this.decide({
      tool: input.tool,
      sessionID: input.sessionID,
      ...(input.agent !== undefined ? { agent: input.agent } : {}),
      ...(input.hardDeny !== undefined ? { hardDeny: input.hardDeny } : {}),
    })
    if (decision.effect === 'deny') {
      return { ok: false, reason: 'policy-deny', effect: 'deny' }
    }
    return this.budget.reserve({
      sessionID: input.sessionID,
      caps: decision.caps,
      estimatedCostMicros: input.estimatedCostMicros ?? 0,
    })
  }

  settleToolCall(reservationId: string, actualCostMicros: number): boolean {
    return this.budget.settle(reservationId, actualCostMicros)
  }

  releaseToolCall(reservationId: string): boolean {
    return this.budget.release(reservationId)
  }

  budgetSnapshot(sessionID: string): BudgetSnapshot {
    return this.budget.snapshot(sessionID)
  }

  receiptsForSession(sessionID: string): readonly DecisionReceipt[] {
    return this.store !== undefined
      ? this.store.listDecisions(sessionID)
      : this.memoryReceipts.filter((r) => r.sessionID === sessionID)
  }
}
