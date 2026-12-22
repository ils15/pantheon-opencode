/**
 * Pantheon V2 Plugin — full orchestration plugin for OpenCode V2.
 *
 * Registers:
 * - 4 unconditional self-sufficient tools via V2 tool.transform (hashline_edit,
 *   pantheon_cost, pantheon_model, pantheon_local_decision) plus up to 2 host-dependent ones: native
 *   `vision_describe` when the host exposes the V2 model catalog (it resolves
 *   OpenCode Zen auth and sends images directly to the selected multimodal
 *   model), and `pantheon_bounded_read` when the host exposes its permission
 *   and session APIs (root Zeus sessions only).
 *   `pantheon_local_decision` is advisory and rejects execution unless the
 *   host tool context identifies the caller as Zeus.
 *   The file-backed `goal_*` tools need no V1 infrastructure and ARE part of
 *   this surface (`src/pantheon/native-memory-tools.ts`).
 * - 5 event subscriptions (session.created, idle, deleted, error, compacted)
 * - Session hooks (prompt, context, compaction), plus the feature-detected
 *   OpenCode 2.6 `experimental.step` single step-hook adapter (B2)
 * - A tool `execute.before` hook that ENFORCES read-only sessions: the agent
 *   arrives on the host's event, a read-only agent (apollo/gaia) registers its
 *   session, and the shared `createEnforcementGuard` throws to deny
 *   `hashline_edit` / `pantheon_model` / `edit` / `write` / `bash` / `task`.
 *   See `registerV2ToolHooks`.
 * - The SAME `execute.before` hook runs scripts/hooks/scan-secrets.sh over the
 *   tool input and throws on exit 2 (high-confidence token match). This is the
 *   ONLY hard security block on the V2 surface. It is wired HERE, not delegated
 *   to `src/plugins/pantheon-hooks.ts`: opencode.json declares only
 *   `src/plugin` in `plugins`, so the V1 plugin never loads on a V2-only
 *   install and V1's identical block was inert by construction.

 * - A tool `execute.after` hook and a permission hook, with permission
 *   evaluation enforcing the caller/target matrix for Pantheon agents
 *
 * Every tool registered through `draft.add` MUST declare `output`, and its
 * `execute` MUST resolve to a value carrying `output`. The host enforces the
 * two as a pair — see `V2ToolDraft` for the exact contract.
 *
 * ## The host domains the SDK types do not carry
 *
 * `@opencode-ai/plugin` 1.18.33 types `PluginContext` as exactly:
 *   options · agent · aisdk · catalog · command · integration · plugin ·
 *   reference · skill
 * — no `tool`, `event`, `permission` or `session`. The pin does not carry
 * them, and the `latest` release (`1.19.4`, 2026-10-22) restructures the
 * package instead of typing them, so following the newest SDK release does
 * not resolve this: it is a STRUCTURAL DECLARATION task, not a pin
 * reconciliation.
 *
 * Every 2.x host this repository has MEASURED carries these domains, with the
 * shapes this module uses. The authority is the evidence table in
 * `docs/COMPATIBILITY.md` ("Verified versions"), which is a record of what was
 * exercised — NOT a complete list of 2.x: it holds 2.0.29, 2.0.30, 2.1.0,
 * 2.1.2, 2.1.3 and 2.3.2, and every other 2.x minor is expected to work
 * unmeasured. The measured exception is
 * OpenCode **2.0.22**, which is recorded there as known broken because it does
 * not expose `ctx.permission.assert`
 * (`bench/results/p05-permission-matrix-2026-10-22.md:169`) — so "measured on
 * 2.x" is not the same claim as "works on every 2.x host". Measured by
 * `tests/canary/plugin-tool-canary.test.mjs`, which loads
 * this file through the real loader and records `Object.keys(ctx)` from inside
 * the host:
 *
 *   agent aisdk app command event experimental generate integration location
 *   mcp model options permission plugin provider reference rpc session shell
 *   skill storage tool vcs websearch worktree
 *
 *   ctx.tool.transform        function
 *   ctx.tool.hook             function
 *   ctx.tool.list             function
 *   ctx.event.subscribe       function
 *   ctx.permission.hook       function
 *   ctx.session.hook          function
 *   ctx.catalog               absent
 *
 * `HostPluginContext` below declares exactly the minimum of that, and
 * `hostDomains` is the SINGLE documented cast that reaches them — replacing the
 * six repeated `as unknown as Record<string, unknown>` casts this file carried
 * (Phases 2, 3, 4, 5, 6 and 7 — every phase except Phase 1, which reads the
 * SDK-typed domains directly), each of which type-checked nothing at all. The
 * per-domain definition checks stay: `registerV2Tools` still returns `false`
 * and marks `tool-transform` when `ctx.tool.transform` is missing, and likewise
 * for the others. The cast is not a licence to assume: the canary above is what
 * proves the domains exist on a real host, and it fails if they stop existing.
 *
 * If the SDK ever exposes these host domains, replacing `hostDomains` with the real
 * type is a one-line change. Do NOT make that change while 1.18.x lacks them.
 *
 * The separate offline native Decisions scaffold is typed against
 * `@opencode/plugin@2.2.5`. It intentionally has no production call site and
 * does not claim native Decisions support for V1 or OpenCode V2.0/2.1. The
 * legacy plugin registrations are not migrated as part of that scaffold.
 *
 * V2_UNSUPPORTED_FEATURES distinguishes adapter limitations from observed
 * host-absent APIs; setup handles optional registrations on a best-effort basis.
 *
 * @module plugin
 */

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { realpath as realpathAsync } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  AgentDraft,
  CommandDraft,
  PluginContext,
  ReferenceDraft,
  SkillDraft,
} from '@opencode-ai/plugin/v2/promise'
import { define } from '@opencode-ai/plugin/v2/promise'
import { canonicalAgentName, LEGACY_AGENT_NAMES } from './pantheon/agent-names.mjs'
import {
  formatNonInteractiveApprovalError,
  isApprovedFormDecision,
  isNonInteractiveApprovalMode,
  requestApprovalViaForm,
} from './pantheon/approval-form.ts'
import { evaluateAutoPermission, shellCallDenial } from './pantheon/auto-permissions.ts'
import { type EffectiveOverrides, mergeOverrides } from './pantheon/behavior-overrides.ts'
import {
  BOUNDED_READ_TOOL,
  createV2BoundedReadTool,
  type V2BoundedReadOriginRegistry,
} from './pantheon/bounded-read.ts'
import { getSharedBus } from './pantheon/bus.ts'
import { wireCockpitBusRecorder } from './pantheon/cockpit-events.ts'
import { startCockpitServer } from './pantheon/cockpit-http.ts'
import { recordCommandInvocation } from './pantheon/command-autorouting.ts'
import { buildCompactionContext } from './pantheon/compaction-context.ts'
import {
  appendCompactionSystemBlocks,
  compactionCanaryEnabled,
  describeCompactionPayloadForCanary,
  parseCompactionPayload,
  resolveCompactionSessionID,
} from './pantheon/compaction-payload.ts'
import {
  CONTEXT_PRUNER_CONFIG_KEYS,
  describeContextPrunerConfigIssues,
  type PruneSite,
  type PruneStats,
  pruneMessages,
  resolveContextPrunerConfig,
} from './pantheon/context-pruner.ts'
import { createP7LoopPoint, p7LoopEnabledFromEnv } from './pantheon/decision-points/p7-loop.ts'
import {
  createP8Guardrail,
  p8GuardrailEnabledFromEnv,
} from './pantheon/decision-points/p8-guardrail.ts'
import { evaluateCompactionMemoryPoint } from './pantheon/decision-points/p9-memory-compaction.ts'
import { evaluateCatalogPoint } from './pantheon/decision-points/p11-catalog.ts'
import { DECISION_POINT_REGISTRY } from './pantheon/decision-points.ts'
import { observePromptSurface } from './pantheon/decision-prompt-surface.ts'
import { createTelemetrySink, type TelemetrySink } from './pantheon/decision-telemetry.ts'
import {
  discoverWorkflowManifests,
  renderWorkflowPrompt,
  type WorkflowManifest,
} from './pantheon/declarative-workflows.ts'
import {
  createEnforcementGuard,
  normalizeDelegationAgent,
  readOnlyRegistry,
  syncReadOnlySession,
  type ToolExecuteBeforeInput,
  type ToolExecuteBeforeOutput,
  zeusReadGuard,
} from './pantheon/delegation-enforce.ts'
import {
  type AuthoritativeSession,
  evaluateV2Delegation,
  PANTHEON_AGENTS,
  type V2PermissionEvent,
  V2SubagentOriginRegistry,
  v2ResourceTarget,
} from './pantheon/delegation-policy.ts'
import { evaluateEditGuardrail } from './pantheon/edit-guardrails.ts'
import { createV2ExecuteAfter, resolveV2SandboxConfig } from './pantheon/execute-after.ts'
import { checkFileLease } from './pantheon/file-leases.ts'
import { resolveGoalLoopConfig } from './pantheon/goal-loop-config.ts'
import { GoalLoopRunner } from './pantheon/goal-loop-runner.ts'
import { GoalStore } from './pantheon/goal-store.ts'
import { createGuardPathResolver } from './pantheon/guard-path.ts'
import {
  disposeGuiRpcBridge,
  GUI_RPC_ID,
  GUI_RPC_METHODS,
  registerGuiRpcBridge,
} from './pantheon/gui-rpc-bridge.ts'
import { runSecretScanInProcess } from './pantheon/hook-engine.ts'
import {
  createHostAutomationsBridge,
  createHostAutomationsToolDefinition,
  type HostAutomationsBridge,
} from './pantheon/host-automations-bridge.ts'
import type {
  HostAppInfo,
  HostAutomationApi,
  HostFormApi,
  HostToolCalls,
} from './pantheon/host-capabilities.ts'
import {
  askBeforeAgentForge,
  createAgentForgePermissionGate,
  createEditPermissionGate,
} from './pantheon/host-edit-permission.ts'
import { readHostModelCatalog } from './pantheon/host-model-catalog.ts'
import {
  assertSupportedPantheonInstall,
  MIN_SUPPORTED_HOST_VERSION,
} from './pantheon/install-guard.mjs'
import { createJTelemetryMirror } from './pantheon/j-telemetry-file.ts'
import {
  approvalInputHash,
  configureApprovalCheckpointStore,
  createApprovalCheckpoint,
  getApprovalCheckpointStore,
  hasApproval,
  isAffirmativeAnswer,
  j1ApprovalMarker,
  resolveApprovalAnswer,
} from './pantheon/j1-approvals.ts'
import type { V2JevDecisionRuntime } from './pantheon/jev-decision-tool.ts'
import { specialistCallerAllowlist } from './pantheon/jev-decision-tool.ts'
import {
  createJ3EscalationObserver,
  isSubagentDispatchEvent,
  j3EscalationEnabledFromEnv,
} from './pantheon/jev-escalation.ts'
import {
  createJ1RiskGateObserver,
  isRiskGateTarget,
  type J1Verdict,
  j1EnforceThresholdFromEnv,
  j1ModeFromEnv,
} from './pantheon/jev-risk-gate.ts'
import {
  ensureLegacyStoresMigratedOnce,
  resolveSafeGlobalConfigDir,
  resolveSafeNpmCacheHome,
} from './pantheon/legacy-store-migration.mjs'
import { DECISION_EGRESS_ACTION } from './pantheon/local-decision-egress-gate.ts'
import { applyDecisionRouterToPrompt } from './pantheon/local-decision-prompt.ts'
import {
  applyModelOverride,
  applyModelOverrides,
  type ModelOverride,
  readModelConfigurationDetailed,
} from './pantheon/model-overrides.ts'
import type { NativeDecisionRequest } from './pantheon/native-decisions.ts'
import { buildV2VisionPromptContext, type V2VisionRuntime } from './pantheon/native-vision.ts'
import { buildPlaybookContextBlock } from './pantheon/playbook-loop.ts'
import { PolicyGate } from './pantheon/policy-gates.ts'
import {
  createProjectAgentTargetPredicate,
  resolveDelegationTarget,
} from './pantheon/project-agent-resolver.ts'
import { buildPrefixCachedPrompt } from './pantheon/prompt-cache-order.ts'
import { evaluateReproductionGate } from './pantheon/reproduction-gate.ts'
import { getSharedBoard } from './pantheon/shared-board.ts'
import { createV2ShellHooks, type V2ShellRunner } from './pantheon/shell-hooks.ts'
import { checkShellWriteLease } from './pantheon/shell-write-guard.ts'
import {
  createStepHookAdapter,
  registerStepHook,
  type StepHandler,
  type StepHandlerEntry,
  type StepHookAdapter,
  type StepHookTelemetry,
} from './pantheon/step-hook-adapter.ts'
import { wireSwarmWatchdog } from './pantheon/swarm-watchdog.ts'
import {
  TODO_ENFORCER_DEFAULTS,
  TodoEnforcer,
  type TodoEnforcerChild,
  type TodoEnforcerClient,
  type TodoEnforcerMessage,
  type TodoLike,
  todoEnforcerEnabledFromEnv,
} from './pantheon/todo-enforcer.ts'
import { resolveSharedPantheonRoot } from './pantheon/tool-context.ts'
import { createV2ToolDefinitions, type V2ToolResult } from './pantheon/tools.ts'
import { UNSUPPORTED_FEATURE_SEED } from './pantheon/unsupported.mjs'
import {
  isNativeVisionSession,
  modelAcceptsImages,
  sanitizeVisionHistory,
} from './pantheon/vision.ts'
import { createPantheonWorktreeDefinition } from './pantheon/worktree-orchestrator.ts'
import type { HookPayload, HookResult } from './plugins/hook-runner.ts'

// ─── Unsupported Features Registry ───────────────────────────────────────

/**
 * Features not implemented by the current Pantheon V2 adapter or absent from
 * the observed host. A listed feature is not necessarily a host-absent API.
 * Additional features are appended during setup when a required API is missing.
 */
/**
 * Live unsupported-feature list: the shared seed plus anything `markUnsupported`
 * appends while this process talks to a real host.
 *
 * The seed lives in `src/pantheon/unsupported.mjs` — a plain-`.mjs` module —
 * so that the V2 installer and `scripts/doctor.mjs` report the SAME strings
 * without either of them having to import TypeScript. This array stays a
 * mutable copy rather than the shared seed itself: `markUnsupported` appends to
 * it, and the seed must stay frozen. `getUnsupportedFeatures()` still returns
 * this exact reference.
 */
export const V2_UNSUPPORTED_FEATURES: string[] = [...UNSUPPORTED_FEATURE_SEED]

// ─── Constants ───────────────────────────────────────────────────────────

const POLICY_MARKER = '<!-- pantheon-policy -->'
const POLICY = `${POLICY_MARKER}\nFollow Pantheon routing policy: delegate implementation work to the named specialist and do not claim work was performed without verification.`

/** 2.0.16 `system` on a session hook payload is `Array<SystemPart>`. */
interface SystemPart {
  type: 'text'
  text: string
}

function isTextPart(entry: unknown): entry is SystemPart {
  return (
    typeof entry === 'object' &&
    entry !== null &&
    typeof (entry as { text?: unknown }).text === 'string'
  )
}

/**
 * Extract text from a `system` entry. The host's own coercion accepts a bare
 * string, but the canonical 2.0.16 shape is `{ type: 'text', text }`; the
 * string branch is retained so the handler still works against a host that
 * sends primitives. Never throws.
 */
function systemEntryText(entry: unknown): string | null {
  try {
    if (typeof entry === 'string') return entry
    if (isTextPart(entry)) return entry.text
    return null
  } catch {
    return null
  }
}

function hasPolicyMarker(arr: unknown[]): boolean {
  try {
    return arr.some((s) => {
      const t = systemEntryText(s)
      return t?.includes(POLICY_MARKER) ?? false
    })
  } catch {
    return false
  }
}

/**
 * Normalize a `system` value to the 2.0.16 `Array<SystemPart>` shape.
 *
 * `SessionContext.system` is `Array<SystemPart>` where a part is
 * `{ type: 'text', text }`. A raw string (the whole value, or an element) is
 * not that shape, so it is upgraded: element strings become parts, and a bare
 * string value becomes a one-element part array. Non-array, non-string values
 * are returned unchanged.
 *
 * Returns the normalized array, or `null` when `system` is neither a string
 * nor an array (nothing to normalize).
 */
function normalizeSystemToParts(system: unknown): unknown[] | null {
  if (typeof system === 'string') {
    return [{ type: 'text', text: system } satisfies SystemPart]
  }
  if (!Array.isArray(system)) return null
  for (let i = 0; i < system.length; i++) {
    const entry = system[i]
    if (typeof entry === 'string') {
      system[i] = { type: 'text', text: entry } satisfies SystemPart
    }
  }
  return system
}

/** Set once, so a payload without a `system` channel warns once per process. */
let compactionChannelWarned = false

/** Set once, so a failed enforcer construction logs one line per process. */
let idleEnforcerFailureLogged = false

// Compaction payload parsing and system-block injection live in
// `pantheon/compaction-payload.ts`: total no-op on unknown shapes, both id
// carriers accepted, validation before mutation (A5 / D03).

/**
 * Add a feature to the unsupported list (idempotent).
 */
function markUnsupported(feature: string): void {
  if (!V2_UNSUPPORTED_FEATURES.includes(feature)) {
    V2_UNSUPPORTED_FEATURES.push(feature)
  }
}

// ─── Host context domains the SDK types do not carry ────────────────────

/**
 * The minimal shape of `ctx.tool` this module uses, as a live opencode 2.0.22
 * host provides it. `transform` registers the Pantheon tools, `hook` installs
 * the `execute.before`/`execute.after` guards, `list` is the host-built
 * descriptor dump the canary asserts on.
 */
interface V2ToolDomain {
  transform?: (cb: (draft: V2ToolDraft) => void) => Promise<unknown>
  hook?: (name: string, handler: (event: unknown) => void | Promise<void>) => Promise<unknown>
  list?: () => Promise<unknown>
  // NOTE: `ctx.tool` on the plugin setup context is the host `ToolDomain`
  // (`transform`/`reload`/`list`/`hook`). OpenCode 2.6's `tool.call(name, input)`
  // is NOT here: it lives on the TOOL EXECUTION context (`Tool.Context`),
  // i.e. the second argument of a registered tool's `execute(input, context)`
  // — see `V2ToolExecutionContext` and `host-native-actions.ts`. Do not add a
  // `call` member here.
}

/**
 * Structural view of the OpenCode 2.6 tool EXECUTION context (`Tool.Context`).
 * `tool.call` is only valid on this context (the `context` argument of a
 * registered tool's `execute`), never on plugin setup `ctx.tool` nor on
 * `execute.before`/`execute.after` hook events.
 */
interface V2ToolExecutionContext {
  readonly tool?: HostToolCalls
}

/** The minimal shape of `ctx.event`: one async-iterable subscription. */
interface V2EventDomain {
  subscribe?: (opts?: { signal?: AbortSignal }) => AsyncIterable<V2SessionEvent>
}

/**
 * The minimal shape of `ctx.permission`.
 *
 * The V2.0.25 live contract supplies an `evaluate` event with `resources`;
 * runtime validation remains defensive because SDK declarations omit this
 * domain and the host may evolve independently.
 */
interface V2PermissionDomain {
  assert?: (input: Record<string, unknown>) => Promise<unknown>
  hook?: (
    name: string,
    handler: (event: unknown, output?: unknown) => void | Promise<void>,
  ) => Promise<unknown>
}

/**
 * The minimal shape of `ctx.session` used by this module. `get` follows the V2
 * Promise API's object input (`{ sessionID }`); session hooks accept any string
 * and silently drop an unknown one, which is why the host-backed hook canary
 * exists.
 */
interface V2SessionDomain {
  hook?: (name: string, handler: (event: unknown) => void | Promise<void>) => Promise<unknown>
  get?: (input: { sessionID: string }) => Promise<unknown>
  synthetic?: (input: { sessionID: string; text: string; agent?: string }) => Promise<unknown>
  /** OpenCode 2.6+ structured approvals; absent on older hosts, always checked. */
  form?: HostFormApi
  /** OpenCode 2.6+ native stop path; preferred over `abort` when present. */
  interrupt?: (input: { readonly sessionID: string }) => Promise<unknown> | unknown
  /** Legacy stop path; kept as fallback for hosts without `interrupt`. */
  abort?: (input: { readonly sessionID: string }) => Promise<unknown>
  /** Observed session-domain method carrier; probed but never invoked during setup. */
  messages?: (input: unknown) => Promise<unknown>
}

interface V2WorktreeDomain {
  transform?: (cb: (draft: { add: (def: unknown) => void }) => void) => Promise<unknown>
}

interface V2LocationDomain {
  directory?: string
  project?: { id?: string }
}

interface V2ModelDomain {
  list?: V2VisionRuntime['model']['list']
}

interface V2GenerateDomain {
  text?: (input: { model: { providerID: string; id: string }; prompt: string }) => Promise<unknown>
}

/**
 * The host's experimental plugin domains. Only members this module reasons
 * about are declared; everything else stays unknown, and each member is
 * re-checked at the call site.
 *
 * - `generate.decisions` — the native Jev route. Feature-detected by
 *   `buildV2JevRuntime`; the tool is not registered without it, and the loss is
 *   reported as `jev-decision-tool`.
 *
 * HTTP interception is NOT an experimental domain. The host exposes it as a
 * SESSION hook — `ctx.session.hook('http.request', …)` — and the pinned
 * `@opencode/plugin` already types `http.request`/`http.response` on
 * `SessionHooks`, so there is nothing to declare on this boundary. 2.6.0
 * registers no handler, because nothing in Pantheon intercepts host HTTP
 * requests, and therefore marks no reduction: a `http-request-hook` marker for
 * a hook nothing calls would claim a loss the user does not have, the same
 * defect the phantom `goal-tools` marker was removed for. When a real caller is
 * added, add that marker in the SAME change as the caller.
 */
interface V2ExperimentalDomain {
  generate?: {
    decisions?: (request: NativeDecisionRequest) => Promise<unknown>
  }
  /** OpenCode 2.6+ host automation bridge (`create|list|delete` wired); optional. */
  automation?: HostAutomationApi
  /** Optional presence marker for the 2.6 `experimental.step` session hook. */
  step?: unknown
}

/** `PluginContext` plus the host domains 1.18.x omits. See the module header. */
interface HostPluginContext extends PluginContext {
  app?: HostAppInfo
  tool?: V2ToolDomain
  event?: V2EventDomain
  permission?: V2PermissionDomain
  session?: V2SessionDomain
  model?: V2ModelDomain
  generate?: V2GenerateDomain
  experimental?: V2ExperimentalDomain
  location?: V2LocationDomain
  worktree?: V2WorktreeDomain
}

/**
 * THE cast to the host's context. Every optional member stays optional and every
 * caller re-checks before use, so this narrows nothing away: it replaces five
 * anonymous `Record<string, unknown>` casts with one named, documented,
 * type-checked boundary.
 *
 * When the SDK ships these four domains, delete this function and use
 * `PluginContext` directly.
 */
function hostDomains(context: PluginContext): HostPluginContext {
  return context as HostPluginContext
}

/** What the live host was observed to expose, read once per `setup()`. */
interface HostCapabilityFacts {
  /**
   * `app.version` the host exported, or `undefined` when it exposed none.
   *
   * The plugin API (`@opencode-ai/plugin` 1.18.33 `PluginContext`) carries no
   * version field, so only the untyped `app` domain can supply it. When nothing
   * is exposed the install guard omits its host line and setup records
   * `host-version-unknown`: an unread version means the
   * `MIN_SUPPORTED_HOST_VERSION` floor is UNVERIFIABLE for this run, not that
   * it was met.
   */
  readonly appVersion: string | undefined
  /** Keys the host `session` domain carries (sorted; empty when it is absent). */
  readonly sessionKeys: readonly string[]
  /** True only when `session.messages` is actually a callable method. */
  readonly sessionMessages: boolean
}

/**
 * Read the host-facing facts the capability claims rest on.
 *
 * This exists so those claims are EVIDENCE-BACKED instead of assumed: the
 * step runner reads usage from `session.messages`, and the idle enforcer's
 * availability is decided by which methods the `session` domain really
 * carries. Only DATA carriers are read — a function-valued carrier is
 * `typeof`-checked, never called, because invoking an unmeasured host method
 * during setup is a worse failure than omitting a fact. Every read is guarded:
 * a host that exposes nothing yields `appVersion: undefined`, empty
 * `sessionKeys` and `sessionMessages: false`, never a thrown setup.
 */
function probeHostCapabilities(context: PluginContext): HostCapabilityFacts {
  const domains = hostDomains(context)
  let appVersion: string | undefined
  try {
    const app = domains.app
    if (app && typeof app === 'object') {
      const candidate = app.version
      if (typeof candidate === 'string') {
        const trimmed = candidate.trim()
        if (/^\d+\.\d+\.\d+/.test(trimmed)) appVersion = trimmed
      }
    }
  } catch {
    /* diagnostic only: never let the host probe affect setup */
  }

  let sessionKeys: readonly string[] = []
  let sessionMessages = false
  try {
    const session = domains.session
    if (session && typeof session === 'object') {
      sessionKeys = Object.keys(session).sort()
      sessionMessages = typeof session.messages === 'function'
    }
  } catch {
    /* diagnostic only: never let the host probe affect setup */
  }

  return { appVersion, sessionKeys, sessionMessages }
}

/**
 * Whether the capability-probe line already reached `hooks.log`. One line per
 * process: a hot-reload re-runs `setup()`, and repeat evidence is noise. The
 * line is additive instrumentation — no behaviour reads it, and nothing about
 * the run depends on it.
 */
let hostProbeLogged = false

/** Record the observed host facts once per process (best-effort, never throws). */
function recordHostProbe(facts: HostCapabilityFacts): void {
  if (hostProbeLogged) return
  hostProbeLogged = true
  const sessionKeys = facts.sessionKeys.length > 0 ? facts.sessionKeys.join(',') : '(none)'
  appendV2HookLog(
    `[host-probe] appVersion=${facts.appVersion ?? 'unreported'} ` +
      `session.messages=${facts.sessionMessages ? 'present' : 'absent'} ` +
      `sessionKeys=${sessionKeys}`,
  )
}

// ─── Idle todo enforcer ────────────────────────────────────────────────

/**
 * Module-level todo enforcer, set at plugin setup by
 * `installV2TodoEnforcer`. Event handlers receive no context, so it lives
 * here for the process lifetime. Stays `undefined` when the host session
 * domain lacks the methods the enforcer needs — reported via the
 * `idle-todo-enforcer` marker.
 */
let idleTodoEnforcer: TodoEnforcer | undefined

/**
 * Module-level goal-loop runner (PR6), set at setup only when
 * `options.goal_loop.enabled` is true. The V2 event subscription forwards
 * ONLY `session.execution.succeeded` to it (host-verified reliable;
 * `session.idle` measured 0/11 and is never a tick source). Stays
 * `undefined` when the loop is disabled — the fail-safe default.
 */
let activeGoalLoopRunner: GoalLoopRunner | undefined

/**
 * B2 — module-level `experimental.step` adapter created at plugin setup.
 * Exposed only through {@link getStepHookTelemetryForTests}; production reads
 * the adapter's own observation counts. Reset on every `setup()`.
 */
let activeStepHookAdapter: StepHookAdapter | undefined
let pluginStepHandlerCount = 0
let pluginStepHandlerLastSessionID: string | undefined

/**
 * C2 — module-level host automations bridge, created at setup only when the
 * host exposes `ctx.experimental.automation` create/list/delete. `undefined`
 * on legacy hosts, where nothing changes. Construction is I/O-free; sync and
 * import are triggered explicitly by the `pantheon_host_automations` tool
 * (registered in Phase 6 only when this bridge exists). Reset on every
 * `setup()` and on dispose.
 */
let activeHostAutomationsBridge: HostAutomationsBridge | undefined
let hostAutomationsProbeLogged = false

/** Test-only observation path for the C2 host automations bridge. */
export function getHostAutomationsBridgeForTests(): HostAutomationsBridge | undefined {
  return activeHostAutomationsBridge
}

/** Test-only observation path for the Phase 3.6 once-per-setup guidance log. */
export function getHostAutomationsProbeLoggedForTests(): boolean {
  return hostAutomationsProbeLogged
}

export interface PluginStepHookTelemetry extends StepHookTelemetry {
  readonly pluginHandlerCount: number
  readonly pluginHandlerLastSessionID: string | undefined
}

/** Test/doctor observation path for the B2 step-hook adapter (shape-only). */
export function getStepHookTelemetryForTests(): PluginStepHookTelemetry | undefined {
  if (activeStepHookAdapter === undefined) return undefined
  return {
    ...activeStepHookAdapter.telemetry(),
    pluginHandlerCount: pluginStepHandlerCount,
    pluginHandlerLastSessionID: pluginStepHandlerLastSessionID,
  }
}

/**
 * Whether the unverifiable-host-floor warning already reached `hooks.log`.
 * `markUnsupported` is idempotent for the LIST, but a hot-reload re-runs
 * `setup()`, and a warning repeated once per reload is noise. One line per
 * process is enough to make the advisory gate visible; the marker itself stays
 * in `getUnsupportedFeatures()` for as long as the process lives.
 */
let hostVersionUnknownLogged = false

/**
 * Named-behavior overrides loaded at setup (project `.pantheon/overrides.json`
 * wins over the global config dir's `pantheon-overrides.json`). Runtime gates
 * consult `isGateDisabled` before wiring; an override file that cannot be
 * read or parsed degrades to no overrides (built-in behavior), never to a
 * partial parse.
 */
let runtimeOverrides: EffectiveOverrides = {}
let runtimeOverridesLoadedForDir: string | undefined
let activeHostWorkspaceDir: string | undefined

function loadRuntimeOverrides(workspaceDir?: string): void {
  const effectiveDir = workspaceDir ?? activeHostWorkspaceDir ?? process.cwd()
  if (runtimeOverridesLoadedForDir === effectiveDir) return
  runtimeOverridesLoadedForDir = effectiveDir
  try {
    const read = (filePath: string): string | undefined => {
      try {
        return readFileSync(filePath, 'utf8')
      } catch {
        return undefined
      }
    }
    const globalRaw = read(path.join(resolveGlobalOverrideDir(), 'pantheon-overrides.json'))
    const projectRaw = read(path.join(effectiveDir, '.pantheon', 'overrides.json'))
    runtimeOverrides = mergeOverrides(globalRaw, projectRaw).entries
  } catch {
    runtimeOverrides = {}
  }
}

function resolveGlobalOverrideDir(): string {
  const env = process.env.XDG_CONFIG_HOME
  const base = env?.startsWith('/') ? env : path.join(process.env.HOME ?? '', '.config')
  return path.join(base, 'opencode')
}

/** True when a runtime gate behavior is disabled by override. */
function gateDisabled(behaviorId: string): boolean {
  return runtimeOverrides[behaviorId]?.action === 'disable'
}

/**
 * The subset of the host's `session` domain a `TodoEnforcerClient` needs.
 *
 * Declared structurally and checked at runtime instead of being added to
 * {@link V2SessionDomain} on faith: the measured 2.1.4 host exposes
 * `hook`/`get`/`list`/`create`/`remove`/`prompt`/`generate`/`interrupt` on that
 * domain. Its `prompt` takes `{ sessionID, text }` and is a DIFFERENT call from
 * V1's `promptAsync({ path, body: { agent?, model?, parts } })` — the enforcer's
 * agent/model inheritance has no V2 counterpart — and whether it exposes
 * `todo`/`messages`/`children` at all is not measured by the repository. The
 * check below therefore requires the V1 shape exactly: a client built on a
 * method that is absent (or on a same-named method with a different contract)
 * would throw inside the enforcer's fail-open guards and leave idle
 * continuation silently dead again — the exact defect this wiring closes.
 */
interface V2TodoSessionMethods {
  todo?: (input: { path: { id: string } }) => Promise<unknown>
  messages?: (input: { path: { id: string } }) => Promise<unknown>
  children?: (input: { path: { id: string } }) => Promise<unknown>
  promptAsync?: (input: { path: { id: string }; body: Record<string, unknown> }) => Promise<unknown>
}

const V2_TODO_CLIENT_METHODS = ['todo', 'messages', 'children', 'promptAsync'] as const

/**
 * Adapt the host's `session` domain to the {@link TodoEnforcerClient} the V1
 * enforcer instance expects, or `undefined` when the domain does not carry the
 * four methods. The input shape is V1's (`{ path: { id } }`) because the
 * enforcer is the V1 instance — this is an adapter, not a second enforcer.
 */
function createV2TodoEnforcerClient(
  session: V2SessionDomain | undefined,
): TodoEnforcerClient | undefined {
  if (session === undefined) return undefined
  const methods = session as V2TodoSessionMethods
  for (const method of V2_TODO_CLIENT_METHODS) {
    if (typeof methods[method] !== 'function') return undefined
  }
  // Every method is present: the guard above is the only place absence is
  // tolerated, so the assertions below cannot fire at runtime.
  const todo = methods.todo as NonNullable<V2TodoSessionMethods['todo']>
  const messages = methods.messages as NonNullable<V2TodoSessionMethods['messages']>
  const children = methods.children as NonNullable<V2TodoSessionMethods['children']>
  const promptAsync = methods.promptAsync as NonNullable<V2TodoSessionMethods['promptAsync']>
  return {
    session: {
      todo: (input) => todo.call(session, input) as Promise<TodoLike[]>,
      messages: (input) => messages.call(session, input) as Promise<TodoEnforcerMessage[]>,
      children: (input) => children.call(session, input) as Promise<TodoEnforcerChild[]>,
      promptAsync: (input) => promptAsync.call(session, input),
    },
  }
}

/**
 * Construct the idle-path singletons, V2-native (no V1 plugin): the shared
 * background-job board and the todo enforcer. The enforcer exists only when
 * the host session domain exposes the four methods it needs — otherwise the
 * `idle-todo-enforcer` reduction is marked and stays part of the seed.
 *
 * Stored module-level (event handlers get no context) and returned to
 * setup, so the compaction hook lists pending todos with the same instance.
 */
function installV2TodoEnforcer(context: PluginContext): TodoEnforcer | undefined {
  const todoClient = createV2TodoEnforcerClient(hostDomains(context).session)
  if (todoClient === undefined) markUnsupported('idle-todo-enforcer')
  const board = getSharedBoard()
  const todoEnforcer =
    todoClient === undefined
      ? undefined
      : new TodoEnforcer({
          client: todoClient,
          board,
          options: { ...TODO_ENFORCER_DEFAULTS, enabled: todoEnforcerEnabledFromEnv() },
        })
  idleTodoEnforcer = todoEnforcer
  return todoEnforcer
}

// ─── V2 Transform Functions ─────────────────────────────────────────────

/** Test-only override for the canonical roster; `undefined` reads the real file. */
let canonicalRosterOverride: Record<string, Record<string, unknown>> | undefined

export function setCanonicalRosterForTests(
  roster: Record<string, Record<string, unknown>> | null,
): void {
  canonicalRosterOverride = roster === null ? undefined : roster
}

function readCanonicalRoster(): Record<string, Record<string, unknown>> {
  if (canonicalRosterOverride !== undefined) return canonicalRosterOverride
  try {
    const candidates = [
      fileURLToPath(new URL('agents/roster.json', import.meta.url)),
      fileURLToPath(new URL('../agents/roster.json', import.meta.url)),
      fileURLToPath(new URL('../src/agents/roster.json', import.meta.url)),
      fileURLToPath(new URL('../../src/agents/roster.json', import.meta.url)),
      fileURLToPath(new URL('src/agents/roster.json', import.meta.url)),
      path.join(process.cwd(), 'src', 'agents', 'roster.json'),
    ]
    for (const p of candidates) {
      if (existsSync(p)) {
        const raw = readFileSync(p, 'utf8')
        const data = JSON.parse(raw) as { agents?: Record<string, Record<string, unknown>> }
        if (data && typeof data.agents === 'object') return data.agents
      }
    }
  } catch {}
  return {}
}

// V1-only agent IDs removed from the canonical roster. A host that previously
// ran Pantheon V1 can still expose these as registered agents; the V2 transform
// must remove them instead of leaving a mix of old and new specialists.
const LEGACY_AGENT_IDS = new Set([
  'artemis',
  'gaia',
  'hephaestus',
  'mnemosyne',
  'nyx',
  'prometheus',
  'talos',
])

/**
 * Defensive host/Console default detection for `draft.default('zeus')`.
 *
 * The pinned `AgentDraft` contract exposes only a setter (`default(id)`), not a
 * getter, so a 2.6 host that already merged an explicit Console workspace or
 * user/project `default_agent` gives us no documented way to read it back.
 * OpenCode 2.6.0 plugs the Console workspace config in as config documents and
 * applies `default_agent` through its own agent transform; calling
 * `draft.default('zeus')` unconditionally would clobber that explicit choice
 * (and older hosts' configured defaults).
 *
 * Detection is therefore deliberately conservative and fail-safe (it skips
 * mutation and preserves the host default):
 * - If the draft (or its optional `metadata`/`config`/`state` bag) exposes an
 *   optional `getDefault`/`getDefaultAgent` getter or a
 *   `defaultAgent`/`default_agent`/`currentDefault` field, trust it. A
 *   non-empty string means an explicit default exists (preserve it); an
 *   explicit nullish/empty value means no default is configured (safe to set
 *   Zeus).
 * - Otherwise, if the draft exposes an explicit fresh-install marker
 *   (`freshInstall`/`fresh_install === true`), set Zeus only when no explicit
 *   default value was reported.
 * - When neither signal exists, do NOT call `draft.default('zeus')`: an
 *   explicit host/Console default may be configured internally and unreadable
 *   through this API. Preserving the host default is the conservative choice.
 *   (Verified-on-real-host note lives in docs/COMPATIBILITY.md.)
 */
interface HostDefaultProbe {
  found: boolean
  explicit: boolean
  freshInstall: boolean
}

function readHostDefaultProbe(draft: AgentDraft): HostDefaultProbe {
  const probe: HostDefaultProbe = { found: false, explicit: false, freshInstall: false }
  try {
    const raw = draft as unknown as Record<string, unknown>
    const recordDefaultValue = (value: unknown): void => {
      if (typeof value === 'string') {
        probe.found = true
        if (value.trim().length > 0) probe.explicit = true
      } else if (value === undefined || value === null) {
        probe.found = true
      }
    }
    for (const getterName of ['getDefaultAgent', 'getDefault']) {
      const candidate = raw[getterName]
      if (typeof candidate === 'function') {
        try {
          recordDefaultValue((candidate as (this: unknown) => unknown).call(draft))
        } catch {
          /* fail-safe: a throwing optional probe yields no signal (preserve host default) */
        }
        break
      }
    }
    const inspectSource = (source: unknown): void => {
      if (typeof source !== 'object' || source === null) return
      const record = source as Record<string, unknown>
      for (const key of ['defaultAgent', 'default_agent', 'currentDefault']) {
        if (Object.hasOwn(record, key)) {
          recordDefaultValue(record[key])
        }
      }
      for (const key of ['freshInstall', 'fresh_install']) {
        if (Object.hasOwn(record, key) && record[key] === true) {
          probe.freshInstall = true
        }
      }
    }
    inspectSource(raw)
    for (const key of ['metadata', 'config', 'state']) {
      if (Object.hasOwn(raw, key)) inspectSource(raw[key])
    }
  } catch {
    /* fail-safe: malformed host draft keeps the conservative "preserve" result */
  }
  return probe
}

function shouldSetZeusDefault(draft: AgentDraft): boolean {
  const probe = readHostDefaultProbe(draft)
  if (probe.found) return !probe.explicit
  return probe.freshInstall
}

function transformAgents(draft: AgentDraft): void {
  // Beta 19192 guard (issue #92): draft may not have `list`, or list()
  // may return a non-iterable. Never throw — mark unsupported and return.
  let agents: Iterable<{ id: string }>
  try {
    const maybeList = (draft as unknown as { list?: unknown }).list
    if (typeof maybeList !== 'function') {
      markUnsupported('agent-transform-list')
      return
    }
    const result = (maybeList as (this: unknown) => unknown).call(draft)
    if (
      result == null ||
      typeof (result as { [Symbol.iterator]?: unknown })[Symbol.iterator] !== 'function'
    ) {
      markUnsupported('agent-transform-list')
      return
    }
    agents = result as Iterable<{ id: string }>
  } catch {
    markUnsupported('agent-transform-list')
    return
  }
  let configuredOverrides: Record<string, ModelOverride> = {}
  try {
    // OpenCode V2 host boundary (#583): `agent.transform` runs once at setup
    // without per-child dispatch arguments, `tool.hook('execute.before')` does
    // not guarantee model/variant override fields for native `subagent`, and
    // `permission.hook('evaluate')` checks target authorization only. There is
    // no V2 pre-child-launch hook that replaces a restored child session's
    // model or reports the dispatched model before transport. Use the detailed
    // reader here so read failures / partial rejections stay observable.
    const modelConfiguration = readModelConfigurationDetailed({
      candidates: [
        path.join(activeHostWorkspaceDir ?? process.cwd(), '.pantheon', 'active-preset.json'),
      ],
    })
    configuredOverrides = modelConfiguration.overrides
    if (
      modelConfiguration.readFailure ||
      modelConfiguration.rejected.length > 0 ||
      modelConfiguration.warnings.length > 0
    ) {
      // The server PluginContext has no documented user-visible notification
      // or logging channel; preserve the degradation for status diagnostics.
      markUnsupported('agent-model-overrides')
    }
  } catch {
    // Model configuration is optional. Preserve host models if it cannot be read.
    markUnsupported('agent-model-overrides')
  }
  try {
    const roster = readCanonicalRoster()
    const rosterIds = new Set(Object.keys(roster))
    // Old names stay selectable (`--agent hermes`) but never listed. An agent
    // the project or host already defines under the old name is not replaced.
    const provisioned = { ...roster }
    for (const [legacy, current] of Object.entries(LEGACY_AGENT_NAMES)) {
      const def = roster[current]
      if (def && !roster[legacy]) {
        provisioned[legacy] = {
          ...def,
          name: legacy,
          description: `Legacy name of ${current}; removed in 3.0.`,
          hidden: true,
        }
      }
    }
    if (rosterIds.size === 0) {
      // Missing or corrupt roster: all roster-driven behavior is skipped
      // (provisioning, overrides, default), so surface the degradation.
      markUnsupported('agent-transform-roster')
    }
    // Active-preset model overrides only ever touch Pantheon roster IDs. The
    // config reader already rejects unknown agent keys, but the roster is the
    // authority for what Pantheon owns on a Console/host draft.
    const rosterOverrides: Record<string, ModelOverride> = {}
    for (const [id, override] of Object.entries(configuredOverrides)) {
      if (rosterIds.has(id)) rosterOverrides[id] = override
    }
    if (Object.keys(rosterOverrides).length > 0) {
      try {
        applyModelOverrides(draft, rosterOverrides)
      } catch {
        markUnsupported('agent-model-overrides')
      }
    }
    const seenIds = new Set<string>()
    for (const agent of agents) {
      if (agent?.id) seenIds.add(agent.id)
    }

    // Drop V1-only agents still registered by a host that previously ran Pantheon.
    try {
      if (typeof draft.remove === 'function') {
        for (const agent of [...agents]) {
          if (agent?.id && LEGACY_AGENT_IDS.has(agent.id) && !(agent.id in roster)) {
            draft.remove(agent.id)
          }
        }
      }
    } catch {
      /* fail-open: older hosts may not expose agent removal */
    }

    // Auto-provision any missing Pantheon agents (for single-command plugin add installs)
    for (const [id, def] of Object.entries(provisioned)) {
      if (!seenIds.has(id) && typeof draft.update === 'function') {
        try {
          draft.update(id, (current: Record<string, unknown>) => {
            // If the host mock passed an existing different agent, do not mutate it
            if (current.id && current.id !== id) return
            current.id = id
            current.name = def.name ?? id
            current.description = def.description ?? ''
            current.mode = id === 'zeus' ? 'primary' : (def.mode ?? 'subagent')
            if (def.hidden === true) current.hidden = true
            if (def.temperature !== undefined) {
              current.temperature = def.temperature
              const req = current.request as { body?: Record<string, unknown> } | undefined
              if (req && typeof req === 'object' && req.body && typeof req.body === 'object') {
                req.body.temperature = def.temperature
              }
            }
            if (typeof def.reasoning_effort === 'string') {
              const req = current.request as { body?: Record<string, unknown> } | undefined
              if (req && typeof req === 'object' && req.body && typeof req.body === 'object') {
                req.body.reasoning_effort = def.reasoning_effort
              }
            }
            const override = rosterOverrides[canonicalAgentName(id)]
            if (override) {
              applyModelOverride(current as { id: string; model?: unknown }, override)
            }
            const body = typeof def.body === 'string' ? def.body.trim() : ''
            current.system = body
              ? buildPrefixCachedPrompt({ identity: body, currentTurn: POLICY }).prompt
              : POLICY
          })
        } catch {
          /* fail-open */
        }
      }
    }

    if (typeof draft.update === 'function') {
      for (const id of new Set([...seenIds, ...Object.keys(provisioned)])) {
        if (!rosterIds.has(canonicalAgentName(id))) continue
        try {
          draft.update(id, askBeforeAgentForge)
        } catch {
          /* fail-open: the tool's own request still applies the user's rules */
        }
      }
    }

    // Default agent is Zeus only when the roster actually includes Zeus and
    // the host/Console draft reports no explicit default (or carries a
    // fresh-install marker). See `shouldSetZeusDefault` for the conservative
    // detection rules.
    try {
      if (
        typeof draft.default === 'function' &&
        rosterIds.has('zeus') &&
        shouldSetZeusDefault(draft)
      ) {
        draft.default('zeus')
      }
    } catch {}

    // Only mutate Pantheon roster agents. Unknown Console/host agents are
    // preserved verbatim (fields, model, system, and presence).
    if (typeof draft.update === 'function') {
      for (const agent of agents) {
        if (!agent?.id || !rosterIds.has(canonicalAgentName(agent.id))) continue
        try {
          draft.update(agent.id, (current) => {
            // Beta 19192 hardening + SystemPart SKIP: `system` may be a non-string
            // (host shape drift, e.g. object). `?.` covers only null/undefined, not
            // wrong types — guard with typeof. String path preserved; empty/absent
            // degrades to POLICY; truthy non-string OBJECT is SKIPPED (preserve host
            // shape, avoid schema validation failure). Other primitives degrade to
            // POLICY. Never throw.
            try {
              const sys: unknown = (current as { system?: unknown }).system
              if (typeof sys === 'string' && sys.includes(POLICY_MARKER)) {
                // Policy already present — nothing to do.
              } else if (typeof sys === 'string' && sys) {
                // Append-only: Console/host system text stays verbatim.
                current.system = `${sys}\n\n${POLICY}`
              } else if (sys == null || sys === '') {
                current.system = POLICY
              } else if (typeof sys === 'object') {
                // Host object shape (e.g. SystemPart): SKIP instead of overwriting.
              } else {
                current.system = POLICY
              }
            } catch {
              // Fail-open: leave agent untouched on unexpected shape.
            }
            if (agent.id === 'zeus') current.mode = 'primary'
          })
        } catch {
          /* fail-open per agent */
        }
      }
    }
  } catch {
    markUnsupported('agent-transform')
  }
}

// `aliases` (optional) are NOT a host draft.add feature — see the spike note
// in transformCommands: each alias registers as its own delegating command.
const CANONICAL_SLASH_COMMANDS: ReadonlyArray<{
  name: string
  description: string
  aliases?: readonly string[]
}> = [
  {
    name: 'pantheon',
    description: 'Dispatch inline multi-specialist Council synthesis for architectural trade-offs',
  },
  {
    name: 'pantheon-deepwork',
    description: 'Execute multi-phase Deepwork plan with DAG checkpoints and verification gates',
  },
  {
    name: 'pantheon-teamwork',
    description:
      'Coordinated team work: one tracked plan, isolated workers and reviewed merges (alias: /teamwork)',
    aliases: ['teamwork'],
  },
  {
    name: 'pantheon-audit',
    description: 'Run zero-token heuristic static scan and Themis 3-layer security review',
    aliases: ['audit'],
  },
  {
    name: 'pantheon-focus',
    description: 'Manage persistent session goals and focus boundaries across compactions',
    aliases: ['focus'],
  },
  {
    name: 'pantheon-forge',
    description: 'Interactive wizard to detect repository stacks and forge tailored specialists',
    aliases: ['forge'],
  },
  {
    name: 'pantheon-model',
    description:
      'Inspect or configure per-agent model overrides in active-preset.json (deprecated front-end — prefer /pantheon-settings Models tab or the pantheon_model tool; this command still works)',
  },
  {
    name: 'pantheon-optimize',
    description:
      'Analyze and prune stale artifacts, worktrees, context overhead, and duplicate memories',
  },
  {
    name: 'pantheon-vision',
    description: 'Inspect or configure multimodal vision gateway and model status',
  },
]

function resolveCanonicalCommandsDir(): string | undefined {
  const candidates = [
    fileURLToPath(new URL('commands', import.meta.url)),
    fileURLToPath(new URL('../commands', import.meta.url)),
    fileURLToPath(new URL('../../commands', import.meta.url)),
    fileURLToPath(new URL('../src/commands', import.meta.url)),
    fileURLToPath(new URL('../../src/commands', import.meta.url)),
    fileURLToPath(new URL('src/commands', import.meta.url)),
    path.join(activeHostWorkspaceDir ?? process.cwd(), 'src', 'commands'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

function readCanonicalCommandTemplate(commandName: string, fallbackDescription: string): string {
  try {
    const dir = resolveCanonicalCommandsDir()
    if (dir) {
      const mdPath = path.join(dir, `${commandName}.md`)
      if (existsSync(mdPath)) {
        const raw = readFileSync(mdPath, 'utf8')
        const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim()
        if (body) return body
      }
    }
  } catch {
    /* fallback below */
  }
  return `${fallbackDescription}\n\n$ARGUMENTS`
}

function expandCommandTemplate(template: string, rawArgs: string): string {
  const args = rawArgs.trim()
  if (template.includes('$ARGUMENTS')) {
    return template.replaceAll('$ARGUMENTS', args).trim()
  }
  return args ? `${template}\n\n${args}`.trim() : template.trim()
}

// PR9 declarative workflows: builtin manifests live in src/workflows/*.json;
// project manifests in .opencode/workflows/*.json win on id. Discovery never
// throws into the command transform — invalid files are simply not registered
// here (the CI validate-workflows gate fails the build on them instead).
function discoverWorkflowManifestsForTransform(): ReadonlyMap<string, WorkflowManifest> {
  try {
    const builtinCandidates = [
      fileURLToPath(new URL('workflows', import.meta.url)),
      fileURLToPath(new URL('../workflows', import.meta.url)),
      path.join(activeHostWorkspaceDir ?? process.cwd(), 'src', 'workflows'),
    ]
    const builtinDir = builtinCandidates.find((candidate) => existsSync(candidate))
    const projectDir = path.join(activeHostWorkspaceDir ?? process.cwd(), '.opencode', 'workflows')
    return discoverWorkflowManifests({
      ...(builtinDir !== undefined ? { builtinDir } : {}),
      projectDir,
    }).manifests
  } catch {
    return new Map()
  }
}

function transformCommands(draft: CommandDraft, sessionDomain?: V2SessionDomain): void {
  // PR9 declarative workflows: discovered once per transform; workflow-backed
  // commands render the typed execution plan, everything else keeps legacy.
  const workflowManifests = discoverWorkflowManifestsForTransform()
  const sendCommandPrompt = async (
    invocation: unknown,
    buildText: (rawArgs: string) => string,
  ): Promise<void> => {
    const promptFn = (
      sessionDomain as { prompt?: (input: Record<string, unknown>) => Promise<unknown> }
    )?.prompt
    if (typeof promptFn !== 'function' || !invocation || typeof invocation !== 'object') {
      return
    }
    const inv = invocation as {
      sessionID?: string
      prompt?: Record<string, unknown> & { text?: string }
      delivery?: string
    }
    if (typeof inv.sessionID !== 'string' || !inv.sessionID) return
    const rawArgs = typeof inv.prompt?.text === 'string' ? inv.prompt.text : ''
    await promptFn.call(sessionDomain, {
      ...(inv.prompt ?? {}),
      sessionID: inv.sessionID,
      text: buildText(rawArgs),
      ...(inv.delivery !== undefined ? { delivery: inv.delivery } : {}),
    })
  }
  // OpenCode 2.2+ CommandEditor exposes `draft.add(definition)` to register
  // slash commands directly from the plugin (single-command install support).
  //
  // Alias spike (host-contract evidence, @opencode-ai/plugin 1.19.6): the
  // typed `CommandDraft` exposes only list/get/update/remove — no `add` and
  // no `aliases` field — and `CommandV2Info` is {name, template,
  // description?, agent?, model?, subtask?} with no aliases either. The
  // `draft.add` used below is an untyped runtime cast and accepts only
  // {name, description, execute}. Fallback: a server alias is registered as
  // its OWN draft.add entry delegating to the same template + execute (dual
  // registration via commands/*.md + draft.add — removing a name from
  // CANONICAL_SLASH_COMMANDS alone would not remove the command).
  try {
    const maybeAdd = (draft as unknown as { add?: (def: unknown) => void }).add
    if (typeof maybeAdd === 'function') {
      for (const cmd of CANONICAL_SLASH_COMMANDS) {
        const template = readCanonicalCommandTemplate(cmd.name, cmd.description)
        const execute = async (invocation?: unknown) => {
          // Usage counter: canonical name only — alias registrations share
          // this closure, so /teamwork counts as pantheon-teamwork. The
          // counter stores names/counts only, never arguments or prompt text.
          recordCommandInvocation(cmd.name)
          const promptFn = (
            sessionDomain as { prompt?: (input: Record<string, unknown>) => Promise<unknown> }
          )?.prompt
          if (typeof promptFn !== 'function' || !invocation || typeof invocation !== 'object') {
            return
          }
          const inv = invocation as {
            sessionID?: string
            prompt?: Record<string, unknown> & { text?: string }
            delivery?: string
          }
          if (typeof inv.sessionID !== 'string' || !inv.sessionID) return
          const rawArgs = typeof inv.prompt?.text === 'string' ? inv.prompt.text : ''
          // PR9: workflow-backed commands render the typed plan; all
          // other commands keep legacy $ARGUMENTS expansion unchanged.
          const workflow = workflowManifests.get(cmd.name)
          const text = workflow
            ? renderWorkflowPrompt(workflow, rawArgs).text
            : expandCommandTemplate(template, rawArgs)
          await promptFn.call(sessionDomain, {
            ...(inv.prompt ?? {}),
            sessionID: inv.sessionID,
            text,
            ...(inv.delivery !== undefined ? { delivery: inv.delivery } : {}),
          })
        }
        const registrations = [
          { name: cmd.name, description: cmd.description },
          ...(cmd.aliases ?? []).map((alias) => ({
            name: alias,
            description: `${cmd.description} (alias of /${cmd.name})`,
          })),
        ]
        for (const registration of registrations) {
          try {
            maybeAdd.call(draft, { ...registration, execute })
          } catch {
            /* ignore duplicate command registration */
          }
        }
      }
      // PR9: register discovered workflow manifests that are not canonical
      // commands (canonical /pantheon-teamwork already exists — never duplicated).
      for (const workflow of workflowManifests.values()) {
        if (CANONICAL_SLASH_COMMANDS.some((cmd) => cmd.name === workflow.id)) continue
        try {
          maybeAdd.call(draft, {
            name: workflow.id,
            description: workflow.description,
            execute: async (invocation?: unknown) => {
              await sendCommandPrompt(
                invocation,
                (rawArgs) => renderWorkflowPrompt(workflow, rawArgs).text,
              )
            },
          })
        } catch {
          /* ignore duplicate command registration */
        }
      }
    }
  } catch {
    /* optional 2.2+ command registration */
  }

  // Beta 19192 guard (issue #92): draft may not have `list`, or list()
  // may return a non-iterable. Never throw — mark unsupported and return.
  let commands: Iterable<{ name: string }>
  try {
    const maybeList = (draft as unknown as { list?: unknown }).list
    if (typeof maybeList !== 'function') {
      markUnsupported('command-transform-list')
      return
    }
    const result = (maybeList as (this: unknown) => unknown).call(draft)
    if (
      result == null ||
      typeof (result as { [Symbol.iterator]?: unknown })[Symbol.iterator] !== 'function'
    ) {
      markUnsupported('command-transform-list')
      return
    }
    commands = result as Iterable<{ name: string }>
  } catch {
    markUnsupported('command-transform-list')
    return
  }
  try {
    for (const command of commands) {
      if (command.name.startsWith('pantheon-')) {
        draft.update(command.name, (current) => {
          current.description ??= 'Pantheon orchestration command'
        })
      }
    }
  } catch {
    markUnsupported('command-transform')
  }
}

function transformReferences(draft: ReferenceDraft): void {
  const candidates = [
    fileURLToPath(new URL('../AGENTS.global.md', import.meta.url)),
    fileURLToPath(new URL('../../AGENTS.global.md', import.meta.url)),
    fileURLToPath(new URL('../../../AGENTS.global.md', import.meta.url)),
    fileURLToPath(new URL('../AGENTS.md', import.meta.url)),
    fileURLToPath(new URL('../../AGENTS.md', import.meta.url)),
    fileURLToPath(new URL('../../../AGENTS.md', import.meta.url)),
  ]
  const resolvedPath =
    candidates.find((p) => existsSync(p)) ?? fileURLToPath(new URL('../AGENTS.md', import.meta.url))
  draft.add('pantheon-agents', {
    type: 'local',
    path: resolvedPath,
    description: 'Pantheon agent and execution policy',
  })
}

function resolveCanonicalSkillsDir(): string | undefined {
  const candidates = [
    fileURLToPath(new URL('skills', import.meta.url)),
    fileURLToPath(new URL('../skills', import.meta.url)),
    fileURLToPath(new URL('../src/skills', import.meta.url)),
    fileURLToPath(new URL('../../src/skills', import.meta.url)),
    fileURLToPath(new URL('src/skills', import.meta.url)),
    path.join(activeHostWorkspaceDir ?? process.cwd(), 'src', 'skills'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

function parseSkillFrontmatter(
  content: string,
  fallbackId: string,
): {
  name: string
  description: string
} {
  let name = fallbackId
  let description = `Pantheon ${fallbackId} skill`
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const yaml = fmMatch?.[1]
  if (yaml) {
    const nameMatch = yaml.match(/^name:\s*["']?([^"'\r\n]+)["']?/m)
    if (nameMatch?.[1]) name = nameMatch[1].trim()
    const descMatch = yaml.match(/^description:\s*["']?([^"'\r\n]+)["']?/m)
    if (descMatch?.[1]) description = descMatch[1].trim()
  }
  return { name, description }
}

function transformSkills(draft: SkillDraft): void {
  const skillsDir = resolveCanonicalSkillsDir()
  if (!skillsDir) {
    markUnsupported('skill-transform')
    return
  }

  const editor = draft as unknown as {
    add?: (skill: {
      id: string
      name: string
      description?: string
      path: string
      content: string
    }) => void
    get?: (id: string) => unknown
    source?: (source: { type: 'directory'; path: string }) => void
  }

  if (typeof editor.add === 'function') {
    try {
      const entries = readdirSync(skillsDir, { withFileTypes: true }).sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      )
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const skillId = entry.name
        const skillMdPath = path.join(skillsDir, skillId, 'SKILL.md')
        if (!existsSync(skillMdPath)) continue
        try {
          // User/project skills already registered take precedence over bundled defaults.
          if (typeof editor.get === 'function' && editor.get(skillId)) continue
          const content = readFileSync(skillMdPath, 'utf8')
          const { name, description } = parseSkillFrontmatter(content, skillId)
          editor.add({
            id: skillId,
            name,
            description,
            path: skillMdPath,
            content,
          })
        } catch {
          /* ignore individual skill collision/malformed file */
        }
      }
      return
    } catch {
      markUnsupported('skill-transform')
      return
    }
  }

  if (typeof editor.source === 'function') {
    try {
      editor.source({ type: 'directory', path: skillsDir })
      return
    } catch {
      markUnsupported('skill-transform')
      return
    }
  }

  markUnsupported('skill-transform')
}

// ─── V2 Tool Registration ───────────────────────────────────────────────

/**
 * Construct the ONE Jev runtime the plugin threads everywhere: the explicit
 * `pantheon_jev_decide` tool and the J1 risk-score shadow observer both call
 * through this instance, so `decide` and `permissionAssert` are bound to their
 * owning host domains exactly once. `undefined` when the host lacks either the
 * native Decisions API or the model catalog (the route no longer consults the
 * catalog, but the tool registration contract still feature-detects both).
 */
function buildV2JevRuntime(host: ReturnType<typeof hostDomains>): V2JevDecisionRuntime | undefined {
  const specialistCallers = specialistCallerAllowlist(process.env.PANTHEON_JEV_SPECIALIST_CALLERS)
  const decisionsFn = host.experimental?.generate?.decisions
  const modelListFn = host.model?.list
  if (typeof decisionsFn !== 'function' || typeof modelListFn !== 'function') return undefined
  const decisionsOwner = host.experimental?.generate
  const decide = decisionsFn
  const listModels = modelListFn
  // The 2.2.5 host exposes ctx.skill as the SkillEditor (list()); the SDK
  // types this file sees declare skill as the registration hook, so the
  // runtime shape is read through one narrow, feature-detected cast.
  const skillDomain = (host as { skill?: { list?: () => unknown } }).skill
  const skillList = skillDomain?.list
  const permissionAssertFn = host.permission?.assert
  const permissionAssert =
    typeof permissionAssertFn === 'function'
      ? (input: Record<string, unknown>) => permissionAssertFn.call(host.permission, input)
      : undefined
  // The J4 output-quality review telemetry sink (jev-quality-score.ts): the
  // review mode of `pantheon_jev_decide` records ONE observer-style shadow
  // record per run (q-token or skip token) through the in-memory, bounded 0b
  // path (`createTelemetrySink`, no I/O), carrying `mode: 'shadow'`. The sink
  // is created per runtime build so it always matches the runtime that holds
  // it; the records are advisory and never read back by the tool path.
  const j4Sink = createTelemetrySink()
  j4TelemetrySink = j4Sink
  const j4Mirror = createJTelemetryMirror({ enabled: true })
  return {
    specialistCallers,
    autoRollover: process.env.PANTHEON_JEV_AUTO_ROLLOVER === '1',
    // Every host method is invoked with its owning domain as receiver: the
    // canary records `ctx.model.list()` (bound) succeeding on 2.2.5 while a
    // detached reference threw in the field and surfaced only as
    // CATALOG_UNAVAILABLE. Same discipline as permissionAssert above.
    listModels: () => listModels.call(host.model),
    decide: (request: NativeDecisionRequest) => decide.call(decisionsOwner, request),
    // Sync-or-async host skill list; absent/throwing falls back to the
    // catalog-only preset inside the tool.
    listSkills: async () => skillList?.call(skillDomain),
    ...(permissionAssert === undefined ? {} : { permissionAssert }),
    shadowSink: (record) => {
      const shadowRecord = { ...record, mode: 'shadow' }
      j4Sink.emit(shadowRecord)
      j4Mirror?.record(shadowRecord)
    },
  }
}

/**
 * Attempt to register Pantheon tools via V2 ctx.tool.transform.
 *
 * The V2 tool.transform API (when available) provides:
 *   draft.namespace({ name: "pantheon", description: "..." })
 *   draft.add({ name, description, input, output, execute })
 *
 * `output` is part of the required shape, not an optional extra: see
 * `V2ToolDraft` for the host contract that makes it mandatory.
 *
 * Returns true if tools were registered, false if the API is unavailable.
 */
interface V2InstanceLifecycle {
  readonly isDisposed: () => boolean
  readonly trackRegistration: (reg: unknown) => void
  readonly trackCleanup: (fn: CleanupFn) => void
  readonly dispose: () => void
}

function createV2InstanceLifecycle(): V2InstanceLifecycle {
  let disposed = false
  const cleanups: CleanupFn[] = []
  const trackCleanup = (fn: CleanupFn): void => {
    if (disposed) {
      try {
        fn()
      } catch {
        // Best-effort cleanup
      }
      return
    }
    cleanups.push(fn)
  }
  const trackRegistration = (reg: unknown): void => {
    if (reg === null || typeof reg !== 'object') return
    const disposeFn = (reg as { dispose?: unknown }).dispose
    if (typeof disposeFn !== 'function') return
    trackCleanup(() => {
      try {
        const res = (disposeFn as (this: unknown) => unknown).call(reg)
        if (res && typeof (res as Promise<unknown>).catch === 'function') {
          void (res as Promise<unknown>).catch(() => {})
        }
      } catch {
        // Best-effort registration disposal
      }
    })
  }
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    for (const cleanup of cleanups) {
      try {
        cleanup()
      } catch {
        // Best-effort cleanup
      }
    }
    cleanups.length = 0
  }
  return {
    isDisposed: () => disposed,
    trackRegistration,
    trackCleanup,
    dispose,
  }
}

async function registerV2Tools(
  context: PluginContext,
  boundedRead?: ReturnType<typeof createV2BoundedReadTool>['definition'],
  jevRuntime?: V2JevDecisionRuntime,
  lifecycle?: V2InstanceLifecycle,
): Promise<boolean> {
  const host = hostDomains(context)
  const toolCtx = host.tool

  if (!toolCtx?.transform) {
    return false
  }

  // Host model catalog snapshot (B3): feature-detected and fail-closed inside
  // `readHostModelCatalog` (absent/malformed/throwing hosts read as undefined).
  // Read ONCE per setup so per-turn tool calls never re-list models; the
  // snapshot lives with these tool definitions and refreshes with setup/host
  // reload. A usable catalog prices pantheon_cost from the host; without it
  // the existing models.dev fallback runs unchanged.
  const hostCatalog = await readHostModelCatalog(context)

  try {
    // Tool definitions carry their own `output` declaration; the draft requires
    // it, and the host rejects a definition whose result shape cannot satisfy
    // the declaration it makes.
    const model = host.model
    const modelListFn = model?.list
    const visionReady = typeof modelListFn === 'function'
    if (!visionReady) markUnsupported('vision-tool')
    const visionRuntime = visionReady ? ({ model } as V2VisionRuntime) : undefined
    // The native Jev tool needs BOTH the V2 model catalog (route resolution)
    // and the host's native Decisions API. A host without either simply does
    // not get the tool — same feature-detect discipline as vision_describe.
    const decisionsFn = host.experimental?.generate?.decisions
    const jevReady = visionReady && typeof decisionsFn === 'function'
    if (!jevReady) markUnsupported('jev-decision-tool')
    // The setup flow threads the ONE runtime instance it built (shared with
    // the J1 observer in the execute.before hook); this local fallback keeps a
    // direct registration call self-sufficient.
    const runtime = jevRuntime ?? (jevReady ? buildV2JevRuntime(host) : undefined)
    // P3 (complexity) declares `tool.invoke`; its construction site is the
    // local selector's execute, fed by that tool's own input schema. The sink
    // is the 0b record path (in-memory, bounded, I/O-free) and every record
    // carries `mode: 'shadow'` — the mode the registry declares.
    const p3Sink = createTelemetrySink()
    p3TelemetrySink = p3Sink
    const permissionAssert =
      typeof host.permission?.assert === 'function'
        ? host.permission.assert.bind(host.permission)
        : undefined
    const toolDefs = createV2ToolDefinitions(
      visionRuntime,
      {
        complexitySink: (record) => {
          p3Sink.emit({ ...record, mode: 'shadow' })
        },
        ...(host.session !== undefined ? { sessionDomain: host.session } : {}),
        editPermission: createEditPermissionGate(permissionAssert),
        agentForgePermission: createAgentForgePermissionGate(permissionAssert),
      },
      runtime,
      host.location?.directory,
      hostCatalog,
    )
    if (boundedRead !== undefined) toolDefs.push(boundedRead)
    if (activeHostAutomationsBridge !== undefined) {
      toolDefs.push(createHostAutomationsToolDefinition(activeHostAutomationsBridge))
    }

    // P11's record sink, created per registration (in-memory, bounded, I/O-free).
    const p11Sink = createTelemetrySink()
    p11TelemetrySink = p11Sink

    const registration = await toolCtx.transform((draft: V2ToolDraft) => {
      // Catalog grouping only. The host computes a tool's registration id as
      // `options.namespace === undefined ? name : `${namespace}_${name}``, and
      // `draft.namespace()` does NOT set `options.namespace` on later `add`
      // calls — so the tools stay `hashline_edit` / `pantheon_cost` /
      // `pantheon_model`, not `pantheon_*`. That bare name is what the
      // enforcement guard's blocked-tool list matches on; see
      // `adaptV2ExecuteBeforeEvent`.
      draft.namespace({ name: 'pantheon', description: 'Pantheon orchestration tools' })
      for (const def of toolDefs) {
        // Pantheon registers no `shell`: a plugin tool of that name replaces the
        // native one, and with it the host's permission rules and interrupt.
        // Never shadow host-provided native todowrite/todoread (which persist into
        // OpenCode's native Todo panel); register Pantheon's fallback only when
        // the host does not already ship them. Use `draft.get` (not `draft.list`)
        // so P11 reads `draft.list()` exactly once.
        if (
          (def.name === 'todowrite' || def.name === 'todoread') &&
          draft.get?.(def.name) !== undefined
        ) {
          continue
        }
        draft.add({
          name: def.name,
          description: def.description,
          input: def.input,
          // Required by the host contract: without this the tool fails on
          // every call with "Tool result declared output without an output
          // schema". Must stay paired with def.execute resolving to `output`.
          output: def.output,
          execute: def.execute,
        })
      }

      // P11 (catalog) shadow observation on the only measured catalogue
      // surface: the draft the host hands this callback — `{list, get,
      // namespace, add, update, remove}`, 20 host tools, 46 with MCP servers
      // registered (F-07). `ctx.catalog` is absent at every measured point
      // (F-05) and is not used. The adapter reads and nothing else: `list()` is
      // called, the six members are type-checked, and no add/update/remove is
      // ever invoked, so the registration above is the only mutation. Shadow
      // has no responder, so the record names the validated `choice` question
      // (`catalog.no.answer`) instead of inventing a selection. Runs after the
      // adds so the draft it reads is the one the host will keep.
      try {
        evaluateCatalogPoint(draft, (record) => {
          p11Sink.emit({ ...record, mode: 'shadow' })
        })
      } catch {
        // Observation must never fail the tool registration.
      }
    })
    lifecycle?.trackRegistration(registration)
    return true
  } catch {
    return false
  }
}

// ─── V2 Event Subscription ──────────────────────────────────────────────

/**
 * The P7 telemetry sink created by the most recent event subscription.
 *
 * P7 writes through the 0b record path (`createTelemetrySink`): in-memory,
 * bounded and I/O-free by design, so a test that asserts "the decision was
 * actually recorded" has to read the same collector the wiring wrote to.
 * Exported only for tests/pantheon/plugin-contract.test.ts — production has
 * no caller, and nothing in the plugin reads this back.
 */
export function getP7TelemetrySinkForTests(): TelemetrySink | undefined {
  return p7TelemetrySink
}

let p7TelemetrySink: TelemetrySink | undefined

/**
 * The P8 telemetry sink created by the most recent permission-hook
 * registration.
 *
 * P8 records every outcome it is responsible for — `guardrail.narrow`,
 * `guardrail.keep`, `guardrail.refusal`, `p8.write.rejected`,
 * `p8.write.delegation` and `p8.write.unconfirmed` — through the 0b record path
 * (`createTelemetrySink`, in-memory, bounded, I/O-free). A guardrail that
 * narrows without a record is indistinguishable from an inert one, which is
 * exactly the defect PH5-1 closed. Every record carries the P8 registry `mode`
 * (`off`), never `active`, and a `narrow` is recorded only when a re-read of
 * the event still holds it (N9/N10). Exported only for
 * tests/pantheon/plugin-contract.test.ts.
 */
export function getP8TelemetrySinkForTests(): TelemetrySink | undefined {
  return p8TelemetrySink
}

let p8TelemetrySink: TelemetrySink | undefined

/**
 * The prompt-surface telemetry sink created by the most recent prompt-hook
 * registration.
 *
 * P1 and P2 observe the same admission payload through `observePromptSurface`;
 * each shadow record is reduced through the 0b record path
 * (`createTelemetrySink`, in-memory, bounded, I/O-free) and carries
 * `mode: 'shadow'` — the registry mode both declare. Nothing in production
 * reads this collector back, so the write is only a claim if a reader can
 * assert it: this accessor is that reader, and
 * tests/pantheon/plugin-contract.test.ts is its only caller.
 */
export function getPromptSurfaceTelemetrySinkForTests(): TelemetrySink | undefined {
  return promptSurfaceTelemetrySink
}

let promptSurfaceTelemetrySink: TelemetrySink | undefined

/**
 * The P3 telemetry sink created by the most recent tool registration.
 *
 * P3 is constructed at `tool.invoke`: `pantheon_local_decision`'s execute calls
 * the adapter with the tool input, which carries `complexity` and `gateStatus`.
 * Records are reduced through the same in-memory 0b path and carry the P3
 * registry `mode` (`shadow`). Exported only for
 * tests/pantheon/plugin-contract.test.ts and the wiring audit.
 */
export function getP3TelemetrySinkForTests(): TelemetrySink | undefined {
  return p3TelemetrySink
}

let p3TelemetrySink: TelemetrySink | undefined

/**
 * The P9 telemetry sink created by the most recent compaction-hook
 * registration.
 *
 * P9 declares `session.hook('compaction')` and observes the MEASURED carrier
 * only: the top-level `sessionID` and the `system` part array (F-01, F-02).
 * Records go through the same in-memory, bounded 0b path and carry the P9
 * registry `mode` (`shadow`). Exported only for
 * tests/pantheon/plugin-contract.test.ts and the wiring audit.
 */
export function getP9TelemetrySinkForTests(): TelemetrySink | undefined {
  return p9TelemetrySink
}

let p9TelemetrySink: TelemetrySink | undefined

/**
 * The P11 telemetry sink created by the most recent tool registration.
 *
 * P11 declares `tool.transform` and reads the draft the host hands that
 * callback (F-07) — the only measured catalogue surface, since `ctx.catalog` is
 * absent (F-05). Records go through the in-memory, bounded 0b path and carry the
 * P11 registry `mode` (`shadow`). Exported only for
 * tests/pantheon/plugin-contract.test.ts and the wiring audit.
 */
export function getP11TelemetrySinkForTests(): TelemetrySink | undefined {
  return p11TelemetrySink
}

let p11TelemetrySink: TelemetrySink | undefined

/**
 * The J1 risk-score telemetry sink created by the most recent tool-hook
 * registration.
 *
 * J1 (the risk-score advisory gate, `jev-risk-gate.ts`) is NOT a registry
 * point: it is a flag-gated shadow observer on write/execute tool calls. The
 * sink exists only when `PANTHEON_J1_RISK_SCORE` is on AND the host runtime
 * exposes the native Decisions API, so flag-off leaves it undefined — the
 * zero-overhead contract. Records go through the in-memory, bounded 0b path
 * (`createTelemetrySink`, no I/O) and carry `mode: 'shadow'`; the observer is
 * fire-and-observe, so the tool call never waits on it. Exported only for
 * tests/pantheon/plugin-contract.test.ts.
 */
export function getJ1TelemetrySinkForTests(): TelemetrySink | undefined {
  return j1TelemetrySink
}

let j1TelemetrySink: TelemetrySink | undefined

/**
 * The J3 turn-complexity escalation telemetry sink created by the most recent
 * tool-hook registration.
 *
 * J3 (the escalation shadow classifier, `jev-escalation.ts`) is NOT a registry
 * point: it is a flag-gated shadow observer on delegate dispatches (the native
 * `subagent` tool). The sink exists only when `PANTHEON_J3_ESCALATION` is on
 * AND the host runtime exposes the native Decisions API, so flag-off leaves it
 * undefined — the zero-overhead contract. Records go through the in-memory,
 * bounded 0b path (`createTelemetrySink`, no I/O) and carry `mode: 'shadow'`;
 * the observer is fire-and-observe, so the dispatch never waits on it. The
 * recorded verdict never changes the dispatched model: the override mechanism
 * for the activation step lives in `jev-escalation.ts` and is unreachable from
 * this wiring. Exported only for tests/pantheon/plugin-contract.test.ts.
 */
export function getJ3TelemetrySinkForTests(): TelemetrySink | undefined {
  return j3TelemetrySink
}

let j3TelemetrySink: TelemetrySink | undefined

/**
 * The J4 output-quality review telemetry sink created by the most recent Jev
 * runtime build.
 *
 * J4 (the review mode of `pantheon_jev_decide`, `jev-quality-score.ts`) is
 * NOT a registry point and has no flag: the review runs only when Zeus
 * explicitly requests it, and the record (`point: 'J4'`, `mode: 'shadow'`,
 * `effect: 'none'`, reason token `q-<n>-review-<yes|no|na>` or a `skip-…`
 * token) is the whole effect — advisory, never read back by the tool path.
 * The sink is created inside `buildV2JevRuntime`, so it exists exactly when
 * the runtime (and with it the tool) exists. Exported only for
 * tests/pantheon/plugin-contract.test.ts.
 */
export function getJ4TelemetrySinkForTests(): TelemetrySink | undefined {
  return j4TelemetrySink
}

let j4TelemetrySink: TelemetrySink | undefined

/**
 * Attempt to subscribe to session events via V2 ctx.event.subscribe.
 *
 * The V2 event.subscribe API (when available) provides an async iterable:
 *   for await (const event of ctx.event.subscribe({ signal })) { ... }
 *
 * Returns a cleanup function, or undefined if the API is unavailable.
 */
function subscribeV2Events(
  context: PluginContext,
  onTurnEnd?: (sessionID: string) => void,
): (() => void) | undefined {
  const eventCtx = hostDomains(context).event

  if (!eventCtx?.subscribe) {
    return undefined
  }

  // P7 loop adapter (PLAN §5.1 branch 1, selected by PROBE-D §7). Constructed
  // here but inert unless PANTHEON_P7_LOOP is set: the flag is OFF by
  // default, and activation is Phase 4b — not this change. Observation is
  // synchronous and self-contained, so it cannot block the stream, cannot
  // throw into the dispatch, and does not alter the cleanup below.
  //
  // The sink is the 0b telemetry record path (`createTelemetrySink`, in-memory
  // and bounded, no I/O). Each shadow record is reduced to its own allowlisted
  // fields plus `mode: 'migration'` — the P7 registry mode — and nothing else:
  // the execution count is not on the allowlist, so it is not recorded, and no
  // prompt, response or user content can reach the record. A disabled adapter
  // never calls the sink, so flag-off still emits zero records.
  const telemetrySink = createTelemetrySink()
  p7TelemetrySink = telemetrySink
  const loopPoint = createP7LoopPoint({
    enabled: p7LoopEnabledFromEnv(),
    sink: (record) => {
      telemetrySink.emit({ ...record, mode: 'migration' })
    },
  })

  const controller = new AbortController()
  void (async () => {
    try {
      // biome-ignore lint/style/noNonNullAssertion: subscribe guaranteed by guard above
      for await (const event of eventCtx.subscribe!({ signal: controller.signal })) {
        await handleV2SessionEvent(event)
        try {
          loopPoint.observe(event)
        } catch {
          // The adapter contains its own failures; this keeps a future
          // regression out of the dispatch loop.
        }
        // KNOWN DEFECT, out of scope for Phase 4a: this branch and
        // `handleV2SessionEvent`'s `session.compacted` case key on types the
        // measured host never delivers — `session.idle` 0/11 runs and
        // `session.compacted` 0/11 (PROBE-C, F-12). The live turn-end signal
        // is `session.execution.succeeded`, observed above. The branches are
        // left untouched on purpose; removing them is a separate change.
        if (
          event.type === 'session.idle' ||
          event.type === 'session.deleted' ||
          event.type === 'session.execution.succeeded'
        ) {
          const properties = event.properties ?? {}
          const data = (event as { data?: Record<string, unknown> }).data ?? {}
          const info = properties.info
          const infoID =
            info !== null && typeof info === 'object' ? (info as { id?: unknown }).id : undefined
          const sessionID =
            typeof properties.sessionID === 'string'
              ? properties.sessionID
              : typeof data.sessionID === 'string'
                ? data.sessionID
                : typeof infoID === 'string'
                  ? infoID
                  : undefined
          if (sessionID) onTurnEnd?.(sessionID)
          // PR6 goal loop: ONLY the host-verified execution.succeeded signal
          // ticks the runner — never session.idle (0/11 measured, see the
          // KNOWN DEFECT note above). Fail-open: a runner fault must not
          // break the dispatch loop.
          if (event.type === 'session.execution.succeeded' && sessionID) {
            try {
              void activeGoalLoopRunner
                ?.handleExecutionSucceeded({
                  type: 'session.execution.succeeded',
                  sessionID,
                })
                .catch(() => {})
            } catch {
              /* fail-open: observation must never reach the dispatch loop */
            }
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return
      // Log but don't crash
      console.warn('[Pantheon V2] Event subscription error:', err)
    }
  })()

  return () => controller.abort()
}

/**
 * Route a V2 session event to the appropriate handler.
 */
async function handleV2SessionEvent(event: V2SessionEvent): Promise<void> {
  switch (event.type) {
    case 'session.created':
      await onSessionCreated(event)
      break
    case 'session.idle':
    case 'session.execution.succeeded':
      await onSessionIdle(event)
      break
    case 'session.deleted':
      await onSessionDeleted(event)
      break
    case 'session.error':
    case 'session.execution.failed':
    case 'session.step.failed':
      await onSessionError(event)
      break
    case 'session.compacted':
    case 'session.compaction.ended':
      await onSessionCompacted(event)
      break
    default:
      break
  }
}

/**
 * Record the v2.0.29 lifecycle event in the opt-in F4A canary. Runtime events
 * use a `{ id, created, type, data }` envelope; the child data carries
 * `sessionID`, `parentID` and `agent`. Admission itself does not depend on this
 * subscription: it checks the current permission source and `ctx.session.get`
 * synchronously, so resumed roots and children use the same path.
 */
async function onSessionCreated(event: V2SessionEvent): Promise<void> {
  const payload = event as V2SessionEvent & Record<string, unknown>
  const properties = event.properties ?? {}
  const data =
    event.data !== null && typeof event.data === 'object'
      ? (event.data as Record<string, unknown>)
      : {}
  const info = properties.info ?? data.info
  const sessionInfo =
    info !== null && typeof info === 'object' ? (info as Record<string, unknown>) : {}
  writeV2AdmissionProof('session.created', {
    eventKeys: Object.keys(payload),
    propertyKeys: Object.keys(properties),
    dataKeys: Object.keys(data),
    infoKeys: Object.keys(sessionInfo),
    id:
      sessionInfo.id ??
      sessionInfo.sessionID ??
      data.id ??
      data.sessionID ??
      properties.id ??
      properties.sessionID ??
      payload.sessionID ??
      null,
    parentID: sessionInfo.parentID ?? data.parentID ?? properties.parentID ?? null,
    agent: sessionInfo.agent ?? data.agent ?? properties.agent ?? null,
  })
}

async function onSessionIdle(_event: V2SessionEvent): Promise<void> {
  // Temp-image sweep on the V2-only path: DELIBERATELY DEFERRED.
  //
  // V1 unlinks a session's temp images on `session.idle`/`session.deleted`
  // (`cleanupSessionTempImages`, grace-guarded and refcounted). V2 cannot reuse
  // it: `saveDataUrlImageSync` (the V2 materialization path) receives no session
  // id, so there is no per-session `path → createdAt` map to sweep, and the
  // content-hash temp dir is refcounted ONLY on the V1 path. The one reusable
  // piece, `enforceTempFileCap`, is already invoked off every V2 save
  // (`saveDataUrlImageSync`), so disk usage is bounded without an idle pass —
  // re-running it here would be redundant, and a GLOBAL age-based unlink fired
  // by one session's idle could delete a file another live session still
  // references. Delivery is also best-effort: with no `ctx.event.subscribe`
  // the stream is unsupported (`markUnsupported('event-stream')`) and no idle
  // ever arrives. Implementing this safely needs V2-side session threading
  // first; until then it stays deferred rather than approximated.
  //
  // Idle continuation — todo enforcer dispatch. The enforcer is constructed
  // by THIS module at setup (installV2TodoEnforcer) when the host session
  // domain exposes the methods the enforcer uses.
  const sessionID = _event.properties?.sessionID as string | undefined
  if (!sessionID) return
  const enforcer = idleTodoEnforcer
  if (enforcer != null) {
    try {
      await enforcer.onIdle(sessionID)
    } catch {
      // Fail-open: the enforcer never breaks the session.
    }
  }
}

/**
 * Session-deleted handler: drop the read-only registration.
 *
 * `readOnlyRegistry` is a process-wide singleton and the `execute.before` hook
 * populates it on every delegated `apollo`/`gaia` call. V1 prunes it on
 * `session.deleted` (`src/plugin.ts`); V2 did not, so on a long-lived host
 * every finished investigation session stayed registered for the life of the
 * process — a slow leak, and a stale entry that would keep denying tools if
 * the id were ever reused.
 *
 * This mirrors V1: unregister the session, which drops its agent entry with it
 * (the registry stores one `ReadOnlyEntry` per session id). V1 also clears a
 * `sessionAgents` map here; V2 has no such map and needs no equivalent, since
 * it reads the active agent off the event instead of caching it.
 *
 * The id is read from `properties.sessionID` — the field the sibling
 * `session.idle` handler already uses — falling back to V1's
 * `properties.info.id`. Both spellings are accepted because the V2 SDK types
 * `session.deleted` as `{ sessionID, info }` and a miss here is a silent leak,
 * which is precisely the bug this handler exists to close.
 *
 * A payload with NEITHER spelling is fail-open, and unavoidably so: unregistering
 * is what needs the id, so an id that cannot be resolved cannot be cleaned up
 * and the entry survives. The docstring used to leave that as a documented
 * silent branch; it now warns on the way out, because the only other symptom of
 * a renamed field is a registry that grows for the life of the process.
 */
async function onSessionDeleted(event: V2SessionEvent): Promise<void> {
  const properties = event.properties
  if (properties === undefined) return
  const info = properties.info
  const sessionID =
    typeof properties.sessionID === 'string'
      ? properties.sessionID
      : info !== null && typeof info === 'object'
        ? (info as { id?: unknown }).id
        : undefined
  if (typeof sessionID !== 'string' || sessionID === '') {
    // Fail-open by necessity, loud by choice: the entry for this session (if
    // any) cannot be identified, so it stays registered. Same `console.warn`
    // channel as the event-subscription error above — this module has no
    // logger, and a diagnostic nobody reads on stderr is still a silent leak.
    console.warn(
      '[Pantheon V2] session.deleted carried no session id ' +
        '(neither properties.sessionID nor properties.info.id); ' +
        'its read-only registration cannot be pruned and will persist.',
    )
    return
  }
  readOnlyRegistry.unregister(sessionID)
}

/**
 * Session-error handler: no V2-side implementation.
 *
 * The board error transition lives in V1's event hook, which is not loaded on
 * a V2-only install. There is nothing to do here — deliberately, rather than
 * describing behaviour this handler does not have.
 */
async function onSessionError(_event: V2SessionEvent): Promise<void> {}

/**
 * Session-compacted handler: no V2-side implementation.
 *
 * Todo preservation and compaction context build live in the V1 path
 * (`todo-preserve.ts`, driven by V1's compaction hook), which is not loaded on
 * a V2-only install.
 */
async function onSessionCompacted(_event: V2SessionEvent): Promise<void> {}

// ─── V2 Session Hooks ───────────────────────────────────────────────────

/** One entry per no-op reason and session/site; successful passes retain each saving. */
const pruneSkipSessions = new Set<string>()
const PRUNE_SKIP_SESSIONS_MAX = 256

function logContextPrune(stats: PruneStats, sessionID: unknown): void {
  if (stats.changed) {
    appendV2HookLog(
      `[context-pruner] site=${stats.site} messages=${stats.messagesTouched} ` +
        `parts=${stats.partsPruned} est_tokens_saved=${stats.estimatedTokensSaved}`,
    )
    return
  }
  if (
    stats.skipReason === null ||
    stats.skipReason === 'not-array' ||
    stats.skipReason === 'malformed'
  ) {
    return
  }

  const session = typeof sessionID === 'string' && sessionID !== '' ? sessionID : 'unknown'
  const key = `${stats.site}:${session}:${stats.skipReason}`
  if (pruneSkipSessions.has(key)) return
  if (pruneSkipSessions.size >= PRUNE_SKIP_SESSIONS_MAX) pruneSkipSessions.clear()
  pruneSkipSessions.add(key)
  appendV2HookLog(
    `[context-pruner] site=${stats.site} skip=${stats.skipReason} ` +
      `messages=${stats.messagesTouched} parts=${stats.partsPruned} ` +
      `est_tokens_saved=${stats.estimatedTokensSaved}`,
  )
}

/**
 * Fail-open diagnostics: at most ONE line per session, whatever the engine
 * threw or however malformed the payload was. Bounded so a long-lived host
 * cannot accumulate session ids forever.
 */
const pruneFailureSessions = new Set<string>()
const PRUNE_FAILURE_SESSIONS_MAX = 256

function logPruneFailureOnce(sessionID: unknown, site: PruneSite, error: unknown): void {
  const session = typeof sessionID === 'string' && sessionID !== '' ? sessionID : ''
  const key = session !== '' ? session : `${site}:unknown`
  if (pruneFailureSessions.has(key)) return
  if (pruneFailureSessions.size >= PRUNE_FAILURE_SESSIONS_MAX) pruneFailureSessions.clear()
  pruneFailureSessions.add(key)
  const message = error instanceof Error ? error.message : String(error)
  appendV2HookLog(`[context-pruner] failed open site=${site} session=${key}: ${message}`)
}

/**
 * A compaction payload whose `messages` is absent or misnamed is a shape drift,
 * not a normal no-op: the feature is always-on at that site, so silence would
 * hide the drift forever. Report `not-array`/`malformed` with the same
 * once-per-session channel as a thrown failure. The `context` caller invokes
 * this only when the feature is enabled.
 */
function logPruneShapeIssue(stats: PruneStats, sessionID: unknown, site: PruneSite): void {
  if (stats.skipReason !== 'not-array' && stats.skipReason !== 'malformed') return
  const detail =
    stats.skipReason === 'not-array'
      ? 'not-array: payload.messages is not an array; input left unchanged'
      : 'malformed: unexpected message shape; input left unchanged'
  logPruneFailureOnce(sessionID, site, new Error(detail))
}

/**
 * Config typos are otherwise invisible: `keepTurn: 7` resolves to the default 4
 * and the operator believes it applied. Warn ONCE per process, name the
 * ignored keys and the accepted keys, and keep the fail-open resolution.
 */
let contextPrunerConfigWarned = false

function warnContextPrunerConfigOnce(options: unknown): void {
  if (contextPrunerConfigWarned) return
  try {
    const issues = describeContextPrunerConfigIssues(options)
    if (issues.length === 0) return
    contextPrunerConfigWarned = true
    appendV2HookLog(
      `[context-pruner] ignored invalid context_pruner config: ${issues.join('; ')}; ` +
        `accepted keys: ${CONTEXT_PRUNER_CONFIG_KEYS.join(', ')}`,
    )
  } catch {
    // A validator must never break setup; silence is the only safe fallback.
    contextPrunerConfigWarned = true
  }
}

/**
 * Empty description cache for {@link sanitizeVisionHistory}.
 *
 * V1 fills this from the vision handler (per-part text captured at
 * `chat.message` time). V2 has no equivalent cache, so the sanitizer falls back
 * to its own placeholder text for every image part — which is the contract that
 * matters: an image never reaches the provider as image content.
 */
const V2_VISION_HISTORY_TEXT: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map()

/**
 * Register session hooks via V2 ctx.session.hook.
 *
 * The V2 session.hook API (when available) provides:
 *   ctx.session.hook("prompt", handler)  — message admission
 *   ctx.session.hook("context", handler) — system context injection
 *   ctx.session.hook("compaction", handler) — registered in setup Phase 7
 *
 * Returns true if any hooks were registered.
 */
async function registerV2SessionHooks(
  context: PluginContext,
  lifecycle?: V2InstanceLifecycle,
): Promise<boolean> {
  // Config validity is independent of hook availability; warn before the early
  // return so a typo is visible even on a host that registers no session hook.
  warnContextPrunerConfigOnce(context.options)
  const host = hostDomains(context)
  const sessionCtx = host.session

  if (!sessionCtx?.hook) {
    return false
  }

  // Resolved once, mirroring `resolveV2SandboxConfig(context.options)`: the
  // per-request context prune is opt-in because it invalidates the provider
  // prompt cache and has no measured cost baseline. The compaction site below
  // applies the rules unconditionally.
  const prunerConfig = resolveContextPrunerConfig(context.options)

  let registered = false

  try {
    // "context" hook — inject routing policy + compaction state
    const contextReg = await sessionCtx.hook('context', (event: unknown) => {
      if (lifecycle?.isDisposed()) return
      try {
        // Opt-in lifetime proof for the host-backed hook canary (MODE=real).
        // Inert unless PANTHEON_HOOK_CANARY_LIFETIME_PROOF is set.
        if (process.env.PANTHEON_HOOK_CANARY_LIFETIME_PROOF) {
          try {
            appendFileSync(
              process.env.PANTHEON_HOOK_CANARY_LIFETIME_PROOF,
              'plugin:session.hook:context\n',
            )
          } catch {
            // Best-effort instrumentation.
          }
        }
        // 2.0.16 payload is `{ system: Array<SystemPart> }`. Normalize any
        // string entries to `{ type: 'text', text }` parts and append the
        // policy as a part. Junk entries are ignored; a non-array,
        // non-string system is left untouched. Never throws (fail-open).
        const ctx = event as
          | { system?: unknown; messages?: unknown; sessionID?: unknown }
          | null
          | undefined
        if (ctx == null) return
        const normalized = normalizeSystemToParts(ctx.system)
        if (normalized != null) {
          // A bare string is replaced by its part array; an array is mutated in
          // place (the host may read the original reference).
          if (typeof ctx.system === 'string') ctx.system = normalized
          if (!hasPolicyMarker(normalized)) {
            normalized.push({ type: 'text', text: POLICY } satisfies SystemPart)
          }
        }
        // Vision history sanitization (V1
        // `experimental.chat.messages.transform` parity, #266). Image parts are
        // replaced with their cached description, or with the same placeholder
        // V1 uses, BEFORE a text-only provider serializer can turn them into
        // `image_url` content. The host's `context` payload carries the
        // provider-bound `messages` array and honors mutations per request, so
        // this is the same seam V1's transform occupies.
        //
        // The description map is empty on V2 by construction: descriptions are
        // cached by the V1 vision handler, which has no V2 counterpart (V2
        // materializes the image and asks the model to call `vision_describe`).
        // Every image part therefore becomes the placeholder — the safety
        // property V1's transform exists for — never a raw image.
        try {
          sanitizeVisionHistory({ messages: ctx.messages }, V2_VISION_HISTORY_TEXT)
        } catch (error) {
          logPruneFailureOnce(ctx.sessionID, 'context', error)
        }
        // Opt-in DCP: same engine as the compaction site, but per-request
        // pruning invalidates the prompt cache, so it runs only when
        // `context_pruner.enabled` is explicitly true. Disabled = the hook is
        // byte-for-byte the previous behaviour. The named-behavior override
        // `gate-context-pruner` disables it entirely (2.0 overrides layer).
        loadRuntimeOverrides()
        if (prunerConfig.enabled && !gateDisabled('gate-context-pruner')) {
          try {
            const stats = pruneMessages(ctx.messages, prunerConfig, 'context')
            logContextPrune(stats, ctx.sessionID)
            logPruneShapeIssue(stats, ctx.sessionID, 'context')
          } catch (error) {
            logPruneFailureOnce(ctx.sessionID, 'context', error)
          }
        }
      } catch {
        // Fail-open: never throw to the host.
      }
    })
    lifecycle?.trackRegistration(contextReg)
    registered = true
  } catch {
    // Context hook not supported
  }

  try {
    // Prompt-surface shadow points (P1 and P2) share this payload. P3 moved to
    // `tool.invoke`, where its input actually carries a complexity vector; P6
    // and P10 are unwired because no measured surface carries their inputs.
    // The sink is in-memory and bounded, exactly like P7/P8; it is created per
    // registration so one setup cannot observe another's records.
    const promptSurfaceSink = createTelemetrySink()
    promptSurfaceTelemetrySink = promptSurfaceSink
    // "prompt" hook — preserve attached image references and add model-visible
    // instructions so Zeus can inspect visual context and pass it to the
    // implementation specialist before editing.
    const promptReg = await sessionCtx.hook('prompt', async (event: unknown) => {
      if (lifecycle?.isDisposed()) return
      try {
        // 2.0.29 host payload: `{ sessionID, messageID, prompt: { text,
        // files, agents, skills }, metadata, delivery }`. The session id is
        // top-level (verified against the host's `SessionPrompt.prepare`), so a
        // data: attachment's panic-free moment also relays it to the MCP.
        const admission = event as {
          sessionID?: unknown
          messageID?: unknown
          prompt?: { text?: unknown; files?: unknown; skills?: unknown }
        } | null
        const prompt = admission?.prompt
        if (!prompt || typeof prompt.text !== 'string') return
        const userRequest = prompt.text
        if (!prompt.text.includes('<!-- pantheon-visual-context -->')) {
          const sessionID =
            typeof admission?.sessionID === 'string' && admission.sessionID.trim() !== ''
              ? admission.sessionID
              : undefined
          // Native-vision sessions get ZERO injected text (field feedback
          // beta.5: "zero coisas" — the image flows to the model directly and
          // the relay block sat above the user's own words). The relay stays
          // ONLY for intercepted (non-native) sessions, where it is the
          // model's only bridge to the materialized file. Classification:
          // the chat.message hook's per-session set, plus a direct session
          // lookup when the host exposes one (first prompt of a session).
          const nativeByLookup = await (async () => {
            if (sessionID === undefined) return false
            try {
              const lookup = sessionCtx.get?.call(sessionCtx, { sessionID })
              const session = lookup instanceof Promise ? await lookup : (lookup as unknown)
              const model = (session as { model?: unknown } | undefined)?.model as
                | { providerID?: string; modelID?: string }
                | undefined
              if (!model || typeof model.modelID !== 'string') return false
              return modelAcceptsImages(model as never, model.providerID)
            } catch {
              return false
            }
          })()
          if (sessionID !== undefined && !isNativeVisionSession(sessionID) && !nativeByLookup) {
            const visualContext = buildV2VisionPromptContext(prompt.files, prompt.text, sessionID)
            if (visualContext) prompt.text = `${prompt.text}\n\n${visualContext}`
          }
        }

        // Local deterministic recommendations are advisory only. This path
        // never consults provider consent/credentials or invokes remote egress.
        await applyDecisionRouterToPrompt(admission, userRequest)

        // When the OpenCode 2.2+ host exposes keyed session instructions,
        // publish the Pantheon policy marker via `instructions.entry.put`
        // so it stays KV-cache friendly.
        try {
          const sid = (admission as { sessionID?: unknown } | null)?.sessionID
          const instrEntry = (
            sessionCtx as unknown as {
              instructions?: {
                entry?: { put?: (arg: { sessionID: string; key: string; text: string }) => unknown }
              }
            }
          ).instructions?.entry
          if (typeof sid === 'string' && typeof instrEntry?.put === 'function') {
            await instrEntry.put({
              sessionID: sid,
              key: 'pantheon.policy',
              text: POLICY,
            })
          }
        } catch {
          /* optional host capability */
        }

        // Shadow observation only. The projection carries `prompt.agents` and
        // `prompt.skills` and nothing else, so no prompt text or file bytes
        // reach a record; observeShadow clones and freezes it, so admission is
        // not mutated. A failure here is contained by the outer catch and never
        // reaches the host.
        observePromptSurface(admission, (record) => {
          promptSurfaceSink.emit({ ...record, mode: 'shadow' })
        })
      } catch {
        // Fail-open: malformed/unsupported prompt shapes must not block input.
      }
    })
    lifecycle?.trackRegistration(promptReg)
    registered = true
  } catch {
    // Prompt hook not supported
  }

  return registered
}

// ─── V2 Secret Scan ─────────────────────────────────────────────────────

/**
 * High-confidence secret token formats — MIRRORS `SECRET_MASK_RE` in
 * src/plugins/pantheon-hooks.ts (V1) and `HIGH_CONFIDENCE_PATTERNS` in
 * scripts/hooks/scan-secrets.sh.
 *
 * Duplicated rather than imported because the V1 module is a separate plugin
 * that is NOT loaded on a V2-only install (see the module header), and pulling
 * it in for one regex would resurrect exactly the V1-hook coupling V2 exists to
 * remove. The drift risk is real and is asserted by a test in
 * tests/pantheon/plugin-contract.test.ts.
 *
 * Applied to every log line this module writes, so a hook trail can never
 * contain a raw credential. Header/KEY names (the Bifrost header alone,
 * `api_key=...`) are deliberately NOT matched: they are not secret values.
 */
const SECRET_MASK_RE =
  /(sk-bf-[A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9_]{36,}|glpat-[A-Za-z0-9_-]{20}|sk-[a-zA-Z0-9]{20,}|sk_live_[a-zA-Z0-9]{20,}|sk_test_[a-zA-Z0-9]{20,}|xox[baprs]-[0-9]{10,13}-[0-9]{10,13}-[a-zA-Z0-9]{24}|bearer\s+[a-zA-Z0-9_.-]{20,}|eyJ[A-Za-z0-9_-]*\.eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*)/gi

/** Replace every high-confidence secret match with '****'. */
function maskSecret(text: string): string {
  return text.replace(SECRET_MASK_RE, '****')
}

/**
 * Message thrown when scan-secrets.sh exits 2 (a high-confidence token match).
 *
 * This is the only deliberate throw on the V2 surface. opencode's
 * Plugin.trigger has no catch around hook invocations, so the rejection
 * propagates and fails the tool's execute promise BEFORE the tool body runs —
 * the same hard block V1 has (src/plugins/pantheon-hooks.ts
 * `SECRET_BLOCK_MESSAGE`), which was inert on a V2-only install because
 * pantheon-hooks.ts is never loaded there (opencode.json `plugins` declares only
 * `src/plugin`).
 *
 * English, like every other message this module emits: this string surfaces in
 * the user's session as the tool error, so it is read by whoever hit the block,
 * not by the code that raised it. A Portuguese release note elsewhere in the
 * repo is not a reason for the runtime message to be Portuguese too.
 */
const SECRET_BLOCK_MESSAGE =
  '[plugin] Blocked: high-confidence secret detected in tool input — see .pantheon/logs/hooks.log'

/**
 * Message thrown when the secret scanner cannot produce a trustworthy verdict —
 * the script is missing/unexecutable, the child timed out or was killed, the
 * payload could not be serialized, the report was malformed, or the exit status
 * was unexpected.
 *
 * This is a deliberate fail-CLOSED denial. The previous handler blocked only
 * `code === 2` and treated every other outcome as advisory — but the runner
 * reports a missing script, a spawn failure and a payload-serialization failure
 * as `code: 1` too (src/plugins/hook-runner.ts), so a broken scanner read as a
 * clean advisory and the tool ran, silently disabling the only hard secret block
 * on the V2 surface.
 *
 * English and user-facing, like {@link SECRET_BLOCK_MESSAGE}. It carries no
 * scanner output on purpose: a scan that failed mid-flight may still be holding
 * the raw payload, and the denial must not become the leak it exists to prevent.
 */
const SECRET_SCAN_UNAVAILABLE_MESSAGE =
  '[plugin] Blocked: the secret scanner could not complete, so this tool call was denied (fail-closed) — see .pantheon/logs/hooks.log'

/**
 * Append one masked, ISO-stamped line to .pantheon/logs/hooks.log under the
 * working directory, and return whether it landed.
 *
 * V1's `reportFailure` also writes to `client.app.log` and shows a TUI toast.
 * The V2 `PluginContext` exposes NEITHER (it is
 * `{options, agent, aisdk, catalog, command, integration, plugin, reference,
 * skill}` — no `client`, no `directory`), so this module has only the file
 * channel. That is a real reduction in observability versus V1, stated here
 * rather than implied. Best-effort by contract: a logging failure must never
 * take down the session.
 */
function appendV2HookLog(line: string): boolean {
  const masked = maskSecret(line)
  if (masked === '') return false
  const stamp = new Date().toISOString()
  // Multi-line scanner stderr would otherwise produce continuation lines with
  // no timestamp (V1's P0-5 fix) — one message becomes N timestamped lines.
  const body = masked
    .split('\n')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => `[${stamp}] ${part}`)
    .join('\n')
  if (body === '') return false
  try {
    const dir = path.join(process.cwd(), '.pantheon', 'logs')
    mkdirSync(dir, { recursive: true })
    appendFileSync(path.join(dir, 'hooks.log'), `${body}\n`, 'utf8')
    return true
  } catch {
    return false
  }
}

// ─── BENCH Hook Timing (beta-10 latency slice, Phase 0) ────────────────

/**
 * BENCH INSTRUMENTATION — observation only, zero behavior change.
 *
 * The beta-10 latency slice measures the V2 tool hook chain. These helpers
 * record the start/end of `execute.before` and `execute.after` per tool call
 * and append one single-line `[bench]` entry per hook end to the EXISTING
 * hooks.log channel (same appendV2HookLog path as every other line: masked,
 * stamped, best-effort, never throwing). The lines are consumed by
 * bench/lib/hooklog.mjs.
 *
 * Deliberate properties:
 *   - the log call happens in `finally`, so denied calls (read-only guard,
 *     secret block) are timed too, and the denial still propagates unchanged
 *   - the join key is the host callID (`event.id`); a TTL-bounded map prunes
 *     stale entries so a background/never-after call cannot leak memory
 *   - `since_before_ms=unavailable` when no before record exists — the bench
 *     contract never lets "unavailable" be encoded as 0
 */

/** Entries older than this are pruned (a task tool result may never fire after). */
const BENCH_TIMING_TTL_MS = 5 * 60_000
/** Hard cap — mirrors the V1 delegationStarts bound. */
const BENCH_TIMING_MAX = 256

const benchTimings = new Map<string, number>()

function pruneBenchTimings(now: number): void {
  for (const [callID, startedAt] of benchTimings) {
    if (now - startedAt > BENCH_TIMING_TTL_MS) benchTimings.delete(callID)
  }
  while (benchTimings.size >= BENCH_TIMING_MAX) {
    let oldestID: string | null = null
    let oldestAt = Number.POSITIVE_INFINITY
    for (const [id, at] of benchTimings) {
      if (at < oldestAt) {
        oldestAt = at
        oldestID = id
      }
    }
    if (oldestID === null) break
    benchTimings.delete(oldestID)
  }
}

/** Read `{tool, id}` off a V2 tool event without assuming its exact shape. */
function benchEventIdentity(event: unknown): { tool: string; callID: string } {
  if (event === null || typeof event !== 'object') return { tool: '', callID: '' }
  const payload = event as { tool?: unknown; id?: unknown }
  return {
    tool: typeof payload.tool === 'string' ? payload.tool : '',
    callID: typeof payload.id === 'string' ? payload.id : '',
  }
}

/**
 * Append one `[bench]` timing line for a finished hook phase. Best-effort and
 * exception-free by construction (appendV2HookLog never throws).
 */
function logBenchHookTiming(phase: 'before' | 'after', event: unknown, startedAt: number): void {
  try {
    const { tool, callID } = benchEventIdentity(event)
    const endedAt = Date.now()
    if (phase === 'before') {
      if (callID !== '') {
        benchTimings.set(callID, startedAt)
        pruneBenchTimings(startedAt)
      }
      appendV2HookLog(
        `[bench] tool.execute.before end tool=${tool} callID=${callID} ` +
          `started_at=${new Date(startedAt).toISOString()} duration_ms=${endedAt - startedAt}`,
      )
      return
    }
    const beforeAt = callID !== '' ? benchTimings.get(callID) : undefined
    if (beforeAt !== undefined) benchTimings.delete(callID)
    const sinceBefore = beforeAt === undefined ? 'unavailable' : String(endedAt - beforeAt)
    appendV2HookLog(
      `[bench] tool.execute.after end tool=${tool} callID=${callID} ` +
        `duration_ms=${endedAt - startedAt} since_before_ms=${sinceBefore}`,
    )
  } catch {
    // Instrumentation must never affect the hook chain.
  }
}

// ─── V2 Secret-Scan Verdict ─────────────────────────────────────────────

/**
 * The scanner's own report marker, written to stderr on every non-clean run
 * (exit 1 advisory, exit 2 block). It is the discriminator between a genuine
 * low-confidence advisory and a runner infrastructure failure, BOTH of which
 * surface as `code === 1`: the runner's own failures (missing/unexecutable
 * script, spawn error, payload-serialization error) resolve a structured
 * `HookResult` with `code: 1` and no scan report, while the real scanner's
 * advisory always carries this marker. Requiring it means a scanner that stops
 * reporting fails toward a denial, never toward a silent allow.
 */
const SECRET_SCAN_MARKER = '[SECRET SCAN]'

/** Sanitized failure classes — logged in place of raw scanner output. */
type SecretScanFailureReason =
  | 'scanner-timeout'
  | 'scanner-signal'
  | 'scanner-spawn-failure'
  | 'scanner-serialization-failure'
  | 'scanner-malformed-output'
  | 'scanner-unexpected-exit'

type SecretScanDecision =
  | { action: 'allow' }
  | { action: 'advisory' }
  | { action: 'block' }
  | { action: 'fail-closed'; reason: SecretScanFailureReason }

/**
 * The runner's own infrastructure-failure messages (see hook-runner.ts), matched
 * at the start of stderr where the runner is the only writer. Matching a prefix
 * rather than a substring keeps a scan report that merely happens to quote one
 * of these phrases from flipping a valid advisory into a denial.
 */
const SCANNER_INFRA_FAILURES: ReadonlyArray<[string, SecretScanFailureReason]> = [
  ['payload serialization failed:', 'scanner-serialization-failure'],
  ['spawn failed:', 'scanner-spawn-failure'],
  ['hook script failed to spawn:', 'scanner-spawn-failure'],
]

/**
 * Classify one secret-scan {@link HookResult} into an enforcement decision.
 *
 * fail-closed by construction: `allow` and `advisory` are reachable only from a
 * result that is unambiguously a completed scanner run. Everything else —
 * timeout, signal, spawn/serialization failure, missing report, unknown or
 * unexpected exit status — denies. `advisory` additionally requires the
 * scanner's own report marker, which is what separates an exit-1 advisory from
 * the runner's exit-1 infrastructure failure.
 *
 * `block` covers the high-confidence match (exit 2); the caller turns it into
 * the user-facing block.
 */
function evaluateSecretScanResult(scan: HookResult): SecretScanDecision {
  if (scan.timedOut) return { action: 'fail-closed', reason: 'scanner-timeout' }
  if (scan.signal !== null) return { action: 'fail-closed', reason: 'scanner-signal' }
  if (!Number.isInteger(scan.code)) {
    return { action: 'fail-closed', reason: 'scanner-malformed-output' }
  }
  for (const [signature, reason] of SCANNER_INFRA_FAILURES) {
    if (scan.stderr.startsWith(signature)) return { action: 'fail-closed', reason }
  }
  if (scan.code === 0) return { action: 'allow' }
  if (scan.code === 2) return { action: 'block' }
  if (scan.code === 1) {
    return scan.stderr.includes(SECRET_SCAN_MARKER)
      ? { action: 'advisory' }
      : { action: 'fail-closed', reason: 'scanner-malformed-output' }
  }
  return { action: 'fail-closed', reason: 'scanner-unexpected-exit' }
}

/** Invocation of the secret scan used by the tool guard. */
type SecretScanRunner = (payload: HookPayload) => Promise<HookResult>

/**
 * The scan runs IN-PROCESS (src/pantheon/hook-engine.ts, same patterns and
 * exit-code contract as the former scripts/hooks/scan-secrets.sh) so a tool
 * call no longer spawns a bash child. The runner signature and the classifier
 * below are unchanged; {@link setV2SecretScanRunnerForTests} still injects
 * structured results the in-process path cannot produce on its own.
 */
const defaultSecretScanRunner: SecretScanRunner = async (payload) => runSecretScanInProcess(payload)

let secretScanRunner: SecretScanRunner = defaultSecretScanRunner

/**
 * Test seam — override (or, with `null`, restore) the V2 secret-scan runner.
 *
 * Exported only for tests/pantheon/plugin-contract.test.ts, which injects
 * structured {@link HookResult}s (missing scanner, timeout, malformed output)
 * that the real script cannot be made to produce on demand. There is no
 * production caller; the shipped handler always uses `defaultSecretScanRunner`.
 */
export function setV2SecretScanRunnerForTests(runner: SecretScanRunner | null): void {
  secretScanRunner = runner ?? defaultSecretScanRunner
}

// ─── V2 Tool Hooks ──────────────────────────────────────────────────────

/**
 * The `tool.execute.before` event as the host dispatches it (opencode 2.0.22).
 *
 * Transcribed from the host's tool service:
 *
 *   trigger("tool", "execute.before", { tool, sessionID, agent, messageID, id, input })
 *
 * Two shape differences from V1's positional `(input, output)` pair, both
 * handled by {@link adaptV2ExecuteBeforeEvent}: the host passes ONE payload
 * object, and the tool arguments live on `input` where V1 called them
 * `output.args`.
 *
 * `agent` is a required field of the host's tool context
 * (`ToolInvocation.context = { sessionID, agent, messageID, id }`), so the
 * active agent arrives on the very event the enforcement guard needs. V1 had to
 * learn it from a separate `chat.params` hook and keep a session→agent map; V2
 * does not have to, and neither does this module.
 */
interface V2ToolExecuteBeforeEvent {
  tool?: unknown
  sessionID?: unknown
  messageID?: unknown
  agent?: unknown
  id?: unknown
  input?: unknown
}

/**
 * Read-only enforcement for the V2 tool surface.
 *
 * The same factory, the same `DEFAULT_BLOCKED_TOOLS` and the same read-only set
 * that V1 uses, so the two surfaces cannot drift on what counts as a mutating
 * tool — `hashline_edit` and `pantheon_model` are denied here for exactly the
 * reason they are denied in V1.
 *
 * Deliberately NOT passed `getSessionAgent` / `isRootSession` / `isChildSession`.
 * There are TWO distinct reasons, and conflating them is what produced a wrong
 * causal chain here once already — keep them apart:
 *
 * 1. MISSING `getSessionAgent` (wiring). This is what would deny every
 *    `task()` call. V2 learns the active agent from the `execute.before` event
 *    itself and keeps no session→agent map, so there is no lookup to hand the
 *    guard. The guard would call `isDelegationAllowed(undefined, target)`,
 *    which returns `false`, and throw "caller agent is unavailable" — for
 *    every caller, including Zeus. Note what is NOT happening: an unseeded
 *    `isRootSession` would *pass* the root gate (`isRoot` reports `true` for an
 *    unknown session), so the hierarchy is not what denies here.
 *
 * 2. UNWIRED HIERARCHY (design). `SessionHierarchyRegistry` is what gates
 *    exactly two things, and nothing else: the depth-2 child deny
 *    (`isChildSession`) and the root-session gate (`isRootSession`). Left
 *    unseeded, `isChild` is `false` for every session, so depth-2 would never
 *    fire on a genuine child — a hierarchy that cannot tell a child from a root
 *    is not a trustworthy input to either check.
 *
 *    "Unwired", not "impossible": the V2 `session.created` event carries
 *    `properties.info: Session` including `parentID?`, the same field V1 seeds
 *    from on the same event, so one line in `onSessionCreated` would seed live
 *    sessions (see its docstring). What has no V2 equivalent is V1's SECOND
 *    source, the `client.session.list()` startup seed — V2's `PluginContext`
 *    exposes no `client`. Whether a live 2.0.22 host populates `info.parentID`
 *    is UNVERIFIED; no canary reads an event payload. So the correct summary is
 *    "seeded for nothing", not "unseedable", and the guard's omission is right
 *    today for the weaker reason that nothing seeds it at all.
 *
 * Omitting all three skips the branch wholesale: the guard only enters it when
 * `options?.isRootSession !== undefined`. `task` is still denied inside a
 * read-only session via the blocked-tool list, so the read-only half of depth-2
 * holds for apollo/gaia.
 *
 * The caller/target half is NOT this guard's job on V2, and that is a division
 * of labour rather than a gap: V2 delegates through the native `subagent` tool
 * and its `permission.hook('evaluate')` handler, which calls
 * `evaluateV2Delegation` — the matrix (zeus → anyone; athena/brontes → apollo)
 * plus the same depth-2 rule, expressed as "a caller session that carries a
 * `parentID` is denied". Both are proved in
 * tests/pantheon/plugin-contract.test.ts and
 * tests/pantheon/delegation-policy.test.ts.
 *
 * The Zeus read guard is a SEPARATE call in the same `execute.before` handler
 * (issue #264), fed from the same event `agent`; it is not part of this guard.
 */
const v2EnforcementGuard = createEnforcementGuard({
  getReadOnlySessions: () => readOnlyRegistry.sessionIDs(),
})

/**
 * Admission predicate for non-canonical delegation targets (valid project
 * agents in `<root>/.opencode/agents/`). The root is read at decision time
 * from the host location the plugin was set up with, falling back to the
 * process cwd — the same root the rest of the plugin anchors on. Resolution
 * is fail-closed (see project-agent-resolver.ts) and touches the filesystem
 * only for non-canonical, non-denylisted targets.
 */
const isAllowedProjectAgentTarget = createProjectAgentTargetPredicate(
  () => activeHostWorkspaceDir ?? process.cwd(),
)

/**
 * Project a V2 `execute.before` event onto the two-argument shape
 * `createEnforcementGuard` was built for.
 *
 * `tool` is the host's registration id, computed as
 * `options.namespace === undefined ? name : `${namespace}_${name}``. Pantheon
 * declares a namespace for catalog grouping but sets `options.namespace` on no
 * tool, so the id is the bare name (`hashline_edit`) and the blocked-tool match
 * fires. A tool that opted into `options.namespace` would gain a prefix and stop
 * matching — the integration test in tests/pantheon/plugin-contract.test.ts
 * drives the real registration path and asserts on the registered names, so
 * that drift fails a test instead of silently disabling enforcement.
 *
 * A missing `sessionID` maps to the empty key: the registry lookup then matches
 * the event's own (absent) identity, so a blocked tool in a read-only session is
 * still denied. Fail-closed on the one axis that matters.
 */
function adaptV2ExecuteBeforeEvent(event: unknown): {
  input: ToolExecuteBeforeInput
  output: ToolExecuteBeforeOutput
  agent: unknown
} {
  const payload = (event ?? {}) as V2ToolExecuteBeforeEvent
  return {
    input: {
      tool: typeof payload.tool === 'string' ? payload.tool : '',
      sessionID: typeof payload.sessionID === 'string' ? payload.sessionID : '',
      callID: typeof payload.id === 'string' ? payload.id : '',
    },
    output: { args: payload.input },
    agent: payload.agent,
  }
}

/**
 * Test seam — override (or, with `null`, restore) the V2 shell-hook runner.
 *
 * Exported only for tests/pantheon/plugin-contract.test.ts, which asserts
 * that the REGISTERED `execute.before`/`execute.after` handlers invoke the
 * formatter and the delegation audit scripts. Spawning the real scripts would
 * make the assertion depend on the shell, not on the wiring; the scripts
 * themselves are covered by tests/pantheon/shell-hooks.test.ts.
 */
export function setV2ShellRunnerForTests(runner: V2ShellRunner | null): void {
  shellRunnerOverride = runner ?? undefined
}

let shellRunnerOverride: V2ShellRunner | undefined

/**
 * Test seam — clear the module-level idle todo enforcer.
 *
 * Exported only for tests/pantheon/plugin-contract.test.ts, which must
 * start from "no enforcer" when asserting the construction path.
 */
export function resetV2IdleEnforcerForTests(): void {
  idleTodoEnforcer = undefined
}

/** Extract agent/call metadata when a V2 tool hook fires for `task` or `subagent`. */
function extractSubagentLifecycleInfo(
  event: unknown,
):
  | { tool: string; agent: string; sessionID?: string; callID?: string; description?: string }
  | undefined {
  if (event === null || typeof event !== 'object') return undefined
  const record = event as {
    tool?: unknown
    input?: unknown
    sessionID?: unknown
    callID?: unknown
    id?: unknown
  }
  const tool = typeof record.tool === 'string' ? record.tool.trim().toLowerCase() : ''
  if (tool !== 'task' && tool !== 'subagent') return undefined
  const input =
    record.input !== null && typeof record.input === 'object'
      ? (record.input as Record<string, unknown>)
      : {}
  const rawAgent =
    typeof input.agent === 'string'
      ? input.agent
      : typeof input.subagent_type === 'string'
        ? input.subagent_type
        : 'subagent'
  const agent = rawAgent.trim().toLowerCase() || 'subagent'
  const sessionID =
    typeof record.sessionID === 'string' && record.sessionID ? record.sessionID : undefined
  const callID =
    typeof record.callID === 'string' && record.callID
      ? record.callID
      : typeof record.id === 'string' && record.id
        ? record.id
        : undefined
  const description =
    typeof input.description === 'string' && input.description.trim()
      ? input.description.trim().slice(0, 120)
      : undefined
  return {
    tool,
    agent,
    ...(sessionID ? { sessionID } : {}),
    ...(callID ? { callID } : {}),
    ...(description ? { description } : {}),
  }
}

/**
 * Register tool execution hooks via V2 ctx.tool.hook.
 *
 * The V2 tool.hook API (when available) provides:
 *   ctx.tool.hook("execute.before", handler) — pre-execution guard
 *   ctx.tool.hook("execute.after", handler)  — post-execution augment
 *
 * Returns true if any hooks were registered.
 */
async function registerV2ToolHooks(
  context: PluginContext,
  subagentOrigins: V2SubagentOriginRegistry,
  boundedReadOrigins?: V2BoundedReadOriginRegistry,
  jevRuntime?: V2JevDecisionRuntime,
  lifecycle?: V2InstanceLifecycle,
): Promise<{ registered: boolean; beforeRegistered: boolean }> {
  const host = hostDomains(context)
  const toolCtx = host.tool

  if (!toolCtx?.hook) {
    return { registered: false, beforeRegistered: false }
  }

  // V1 shell-hook parity (#266): formatter on every after-event, delegation
  // audit start/stop. Both scripts are environment-independent, so they are
  // invoked through the same runner the secret scan uses.
  const shellHooks = createV2ShellHooks({
    ...(shellRunnerOverride === undefined ? {} : { run: shellRunnerOverride }),
    onUnkeyed: appendV2HookLog,
  })

  // J1 risk-score advisory gate (jev-risk-gate.ts). Constructed ONLY when
  // PANTHEON_J1_RISK_SCORE is on AND the host runtime exposes the native
  // Decisions API (the same instance `pantheon_jev_decide` uses), so flag-off
  // is a hard zero: no sink, no observer, no per-call work. When enabled, the
  // observer runs the SAME gate chain as the explicit tool (config, consent,
  // ledger reservation, permission kill-switch) and records shadow records
  // only — it is fired WITHOUT await inside the before-handler (fire-and-
  // observe), self-bounds at 2s with an AbortController, and never retries.
  const j1Mode = j1ModeFromEnv()
  loadRuntimeOverrides()
  const j1OverrideOff = gateDisabled('gate-j1-risk-gate')
  if (j1OverrideOff) {
    appendV2HookLog(
      '[gate-j1-risk-gate] disabled by override — the J1 risk gate is off this session',
    )
  }
  let j1Observer: ((event: unknown) => Promise<J1Verdict | undefined>) | undefined
  if (jevRuntime !== undefined && j1Mode !== 'off' && !j1OverrideOff) {
    const j1Sink = createTelemetrySink()
    j1TelemetrySink = j1Sink
    j1Observer = createJ1RiskGateObserver({
      runtime: jevRuntime,
      mode: j1Mode,
      threshold: j1EnforceThresholdFromEnv(),
      sink: (record) => {
        j1Sink.emit({ ...record, mode: j1Mode === 'enforce' ? 'enforce' : 'shadow' })
      },
    })
  }

  // J3 turn-complexity escalation (jev-escalation.ts) — SHADOW. Constructed
  // ONLY when PANTHEON_J3_ESCALATION is on AND the host runtime exposes the
  // native Decisions API (the same instance `pantheon_jev_decide` uses), so
  // flag-off is a hard zero: no sink, no observer, no per-dispatch work. When
  // enabled, the observer classifies ONE delegate dispatch (the native
  // `subagent` tool) through the SAME gate chain as the explicit tool and
  // records shadow records only — fired WITHOUT await inside the before-
  // handler (fire-and-observe), self-bounded at 2s with an AbortController,
  // never retried. The verdict NEVER changes the dispatched model in this
  // phase: the per-agent override mechanism for activation lives in
  // jev-escalation.ts and this wiring has no path to it (asserted
  // structurally by the contract test below — the override function's name
  // must not appear in this file at all).
  let j3Observer: ((event: unknown) => Promise<void>) | undefined
  if (jevRuntime !== undefined && j3EscalationEnabledFromEnv()) {
    const j3Sink = createTelemetrySink()
    j3TelemetrySink = j3Sink
    const j3Mirror = createJTelemetryMirror({ enabled: true })
    j3Observer = createJ3EscalationObserver({
      runtime: jevRuntime,
      sink: (record) => {
        const shadowRecord = { ...record, mode: 'shadow' }
        j3Sink.emit(shadowRecord)
        j3Mirror?.record(shadowRecord)
      },
    })
  }

  // Symlink resolution for the Zeus read guard (#272). The predicate is pure,
  // so the filesystem work happens at this call site, rooted at the project
  // directory the host reports. Same mechanism as V1's (src/plugin.ts) so the
  // two registration paths stay consistent.
  const resolveGuardPath = createGuardPathResolver(host.location?.directory || process.cwd())

  let registered = false
  let beforeRegistered = false

  try {
    // "execute.before" — read-only enforcement. Throwing from this handler
    // DENIES the tool call and the host surfaces the message to the session,
    // which is how the guard blocks a mutating tool in a read-only session.
    //
    // This is the enforcement point for the V2 surface, not a delegation to
    // V1: `src/plugin.ts` is not loaded when only `plugin` is configured
    // (opencode.json `plugins`), so the V1 `tool.execute.before` hook does not
    // exist in that process. The guard below is instantiated here and consulted
    // here; without it the tools registered by registerV2Tools would be a live
    // write path in every session, including read-only ones.
    // OpenCode 2.6 `tool.hook('execute.before', handler)` passes only `(event)`
    // — hook payloads do not carry `Tool.Context.tool.call`, so approval
    // fallthroughs use the model-facing `question` handoff below.
    const beforeHandler = async (event: unknown): Promise<void> => {
      if (lifecycle?.isDisposed()) return
      const benchStartedAt = Date.now()
      const { input, output, agent } = adaptV2ExecuteBeforeEvent(event)
      try {
        // V2's equivalent of V1's `chat.params` trigger: the host puts the active
        // agent on the event itself, so registering here needs no separate hook
        // and no session→agent map. A non-read-only (or absent) agent revokes the
        // registration, which also covers an in-session agent switch.
        syncReadOnlySession(readOnlyRegistry, input.sessionID, agent)
        // Zeus read guard (issue #264). V1 wires this from its `chat.params`
        // session→agent map (`src/plugin.ts`); V2 has no such map because the
        // host puts the active agent on THIS event, so the guard is fed from
        // the event's `agent` field — the same identity the read-only
        // registry above already trusts.
        //
        // Fail-closed on casing: `zeusReadGuard` compares the agent with an
        // exact `!== 'zeus'`, so a host that reports `Zeus` would silently
        // disable the guard. Normalizing through the shared
        // `normalizeDelegationAgent` keeps the comparison meaningful without
        // changing the predicate V1 uses.
        //
        // Runs BEFORE the read-only guard, matching V1's chain order. Both
        // throw to deny; neither is inside the scanner's try/catch, so a
        // denial keeps propagating to the host. The resolver is V1's too:
        // every TARGET path is also checked in its SYMLINK-RESOLVED form
        // (#272), and a resolution failure denies.
        zeusReadGuard(input.tool, output.args, normalizeDelegationAgent(agent), resolveGuardPath)
        // Deliberately OUTSIDE the try/catch below: a read-only denial must keep
        // propagating to the host, not be swallowed as a scanner failure.
        await v2EnforcementGuard(input, output)
        // Non-interactive Gate 1 protection: OpenCode cancels `question` with
        // "Continue without an answer", which lets headless runs silently treat
        // unanswered gates as approved. Fail fast instead.
        if (input.tool === 'question' && isNonInteractiveApprovalMode()) {
          throw new Error(
            `${formatNonInteractiveApprovalError('question')} — DO NOT proceed as if approved; stop and report the pending decision or plan state from disk.`,
          )
        }

        // High-confidence secret scan (scripts/hooks/scan-secrets.sh). This is the
        // ONLY hard block on the V2 surface, and it exists here — rather than via
        // `src/plugins/pantheon-hooks.ts` — because that module is a separate
        // plugin that is never loaded on a V2-only install: opencode.json
        // `plugins` declares only `src/plugin`. V1's scan-secrets block was
        // therefore inert by construction, not by misconfiguration.
        //
        // exit 0 → allow. exit 1 with a valid scanner report → advisory, logged
        // only. exit 2 (high-confidence match) → deny. A scanner that does NOT
        // produce a trustworthy verdict — missing/unexecutable script, timeout,
        // killed child, spawn/serialization failure, malformed or unexpected
        // output — is fail-CLOSED: this pending tool call is denied, the session
        // is not. (runHook resolves a structured result instead of rejecting, so
        // the exit-code-only reading below cannot lean on an exception.)
        let blockError: Error | null = null
        try {
          const payload: HookPayload = {
            tool_name: input.tool,
            tool_input: output.args ?? {},
            agent_id: typeof agent === 'string' ? agent : '',
            session_id: input.sessionID,
          }
          const scan = await secretScanRunner(payload)
          const decision = evaluateSecretScanResult(scan)
          if (decision.action === 'block') {
            appendV2HookLog(SECRET_BLOCK_MESSAGE)
            appendV2HookLog(scan.stderr)
            blockError = new Error(SECRET_BLOCK_MESSAGE)
          } else if (decision.action === 'advisory') {
            // Advisory: log only, never block.
            appendV2HookLog(scan.stderr)
          } else if (decision.action === 'fail-closed') {
            // Sanitized failure category only — never the scanner's raw stderr,
            // which on a failure path is unverified and may carry the very
            // payload the scan exists to keep out of logs.
            appendV2HookLog(`${SECRET_SCAN_UNAVAILABLE_MESSAGE} (${decision.reason})`)
            blockError = new Error(SECRET_SCAN_UNAVAILABLE_MESSAGE)
          }
        } catch {
          // The runner is contracted to resolve a structured result, so this only
          // guards an unexpected throw (including a future change to the runner).
          // A scanner that cannot run is fail-CLOSED: deny this call rather than
          // let it through with no scan at all.
          appendV2HookLog(SECRET_SCAN_UNAVAILABLE_MESSAGE)
          blockError = new Error(SECRET_SCAN_UNAVAILABLE_MESSAGE)
        }
        if (blockError !== null) throw blockError

        // Guard edit escape hatches (suppression comments & lint/tsconfig edits)
        // before allowing mutating edit tools through. Explicit user approval
        // via `question` (`guardrail-approval-<hash12>`) unlocks the exact edit.
        const guardrailVerdict = evaluateEditGuardrail(input.tool, output.args)
        if (!guardrailVerdict.allowed) {
          const gSessionID = typeof input.sessionID === 'string' ? input.sessionID : ''
          const gHash = guardrailVerdict.approvalHash ?? ''
          if (!(gSessionID !== '' && gHash !== '' && hasApproval(gSessionID, gHash))) {
            const guardrailMarker =
              guardrailVerdict.approvalMarker ??
              (gHash !== '' ? `guardrail-approval-${gHash.slice(0, 12)}` : 'guardrail-approval')
            if (isNonInteractiveApprovalMode()) {
              throw new Error(formatNonInteractiveApprovalError(guardrailMarker))
            }
            // Durable pending checkpoint (PR13), minted before the deny so the
            // user's later answer consumes a record that survives restarts.
            // Best-effort: the deny below is fail-closed either way.
            try {
              if (gSessionID !== '' && gHash !== '') {
                createApprovalCheckpoint({
                  sessionID: gSessionID,
                  actionHash: gHash,
                  tool: input.tool,
                })
              }
            } catch {
              /* corrupt/unavailable store still denies */
            }
            // OpenCode 2.6+ structured approval: ask through the host form when
            // available. The helper never throws — any unavailable/error comes
            // back as `fallthrough` and the existing `question` handoff below
            // runs unchanged. Only an explicit affirmative answer approves.
            const gFormResult =
              gSessionID !== '' && gHash !== ''
                ? await requestApprovalViaForm(host, {
                    sessionID: gSessionID,
                    actionHash: gHash,
                    kind: 'guardrail',
                    marker:
                      guardrailVerdict.approvalMarker ?? `guardrail-approval-${gHash.slice(0, 12)}`,
                    tool: input.tool,
                    ...(guardrailVerdict.message !== undefined
                      ? { description: guardrailVerdict.message }
                      : {}),
                  })
                : undefined
            if (gFormResult !== undefined && gFormResult.fallthrough === false) {
              if (!isApprovedFormDecision(gFormResult)) {
                throw new Error(
                  `[guardrail] aprovação não concedida pelo formulário do host ` +
                    `(${gFormResult.decision}): ${guardrailVerdict.message ?? 'edição bloqueada'}`,
                )
              }
              const resolved = resolveApprovalAnswer(gSessionID, gHash)
              if (!resolved.allowed) throw new Error(guardrailVerdict.message)
              // Approved via form: continue past the guardrail for this call.
            } else {
              throw new Error(guardrailVerdict.message)
            }
          }
        }
        const reproAgent = agent !== undefined ? normalizeDelegationAgent(agent) : undefined
        const reproVerdict = evaluateReproductionGate({
          cwd: activeHostWorkspaceDir ?? process.cwd(),
          tool: input.tool,
          ...(reproAgent ? { agent: reproAgent } : {}),
          ...(output.args !== null && typeof output.args === 'object' && !Array.isArray(output.args)
            ? { args: output.args as Record<string, unknown> }
            : {}),
        })
        if (!reproVerdict.allowed) {
          throw new Error(reproVerdict.message)
        }
        if (
          input.tool === 'edit' ||
          input.tool === 'write' ||
          input.tool === 'hashline_edit' ||
          input.tool === 'patch' ||
          input.tool === 'ast_rewrite'
        ) {
          const leaseArgs = (output.args ?? {}) as Record<string, unknown>
          const rawTarget =
            leaseArgs.filePath ?? leaseArgs.file_path ?? leaseArgs.file ?? leaseArgs.path ?? ''
          if (typeof rawTarget === 'string' && rawTarget.trim() !== '') {
            const leaseVerdict = checkFileLease(input.sessionID, rawTarget)
            if (!leaseVerdict.allowed) {
              throw new Error(leaseVerdict.reason ?? 'File lease violation')
            }
          }
        } else if (input.tool === 'bash' || input.tool === 'shell') {
          const shellArgs = (output.args ?? {}) as Record<string, unknown>
          const rawCommand = shellArgs.command ?? shellArgs.cmd ?? ''
          const shellDenial = shellCallDenial(
            typeof agent === 'string' ? agent : undefined,
            typeof rawCommand === 'string' ? rawCommand : '',
          )
          if (shellDenial !== undefined) throw new Error(shellDenial)
          if (typeof rawCommand === 'string' && rawCommand.trim() !== '') {
            const shellLeaseVerdict = checkShellWriteLease(input.sessionID, rawCommand)
            if (!shellLeaseVerdict.allowed) {
              throw new Error(shellLeaseVerdict.reason ?? 'File lease violation')
            }
          }
        }
        const boundedReadOrigin = boundedReadOrigins?.capture(event)
        const eventTool = (event as V2ToolExecuteBeforeEvent | null)?.tool
        if (eventTool === BOUNDED_READ_TOOL && boundedReadOrigin === undefined) {
          throw new Error('BOUND_READ_UNAUTHORIZED')
        }
        if (boundedReadOrigin !== undefined) {
          writeV2AdmissionProof('tool.execute.before bounded-read', {
            sessionID: boundedReadOrigin.sessionID,
            messageID: boundedReadOrigin.messageID,
            callID: boundedReadOrigin.callID,
            agent: boundedReadOrigin.agent,
          })
        }
        const origin = subagentOrigins.capture(event)
        if (origin !== undefined) {
          writeV2AdmissionProof('tool.execute.before', { ...origin })
        }
        // J1 risk-score shadow observation. Deliberately AFTER every guard: a
        // denied call must not spend decision budget. Fire-and-observe — the
        // promise is deliberately NOT awaited, so the hook's latency is
        // unchanged; the observer self-bounds at 2s (AbortController),
        // contains its own failures, records at most one shadow record per
        // event, and never blocks, retries, or queues. Undefined (no-op) when
        // the flag is off — the only cost of the flag-on check below is the
        // truthiness read.
        if (j1Observer !== undefined && isRiskGateTarget((event as { tool?: unknown }).tool)) {
          // Ladder semantics: shadow/warn stay fire-and-observe (latency
          // unchanged); ENFORCE awaits (bounded 2s) and DENIES via throw —
          // the host surfaces the thrown message in the session, which is the
          // block's visible form. Unavailability never denies (fail-open by
          // design: a dead budget must not brick every shell call).
          if (j1Mode === 'enforce') {
            // The approval path (field beta.21: "exigir uma aprovação explícita
            // para execução" — a deny must be askable, not destructive): an
            // approved retry of the EXACT call (session + input hash, TTL
            // bounded) passes without re-asking.
            const enforceEvent = event as { tool?: unknown; input?: unknown; sessionID?: unknown }
            const sessionID =
              typeof enforceEvent.sessionID === 'string' ? enforceEvent.sessionID : ''
            const inputHash = approvalInputHash(enforceEvent.input)
            if (sessionID !== '' && hasApproval(sessionID, inputHash)) {
              // Approved by the user: execute — and still observe (the
              // approved execution is exactly the record the baseline wants).
              void j1Observer(event)
              return
            }
            const verdict = (await j1Observer(event)) as J1Verdict | undefined
            if (verdict?.block === true) {
              const j1Marker = j1ApprovalMarker(inputHash)
              if (isNonInteractiveApprovalMode()) {
                throw new Error(formatNonInteractiveApprovalError(j1Marker))
              }
              // The block is an APPROVAL REQUEST (not an error to route
              // around): ask the user through the `question` tool with the
              // marker below; an affirmative answer mints a hash-pinned,
              // TTL-bounded approval and the retry passes. Never echo the
              // tool input here — the arguments may carry the very secret
              // the risk score flagged; the agent owns its own rendering.
              // Durable pending checkpoint first (PR13): the answer to this
              // request will consume it, even across a restart. Best-effort —
              // the throw below denies regardless of store health.
              try {
                if (sessionID !== '') {
                  createApprovalCheckpoint({
                    sessionID,
                    actionHash: inputHash,
                    ...(typeof enforceEvent.tool === 'string' ? { tool: enforceEvent.tool } : {}),
                  })
                }
              } catch {
                /* corrupt/unavailable store still denies */
              }
              // OpenCode 2.6+ structured approval: ask through the host form
              // first when available; `fallthrough` keeps the question handoff
              // below byte-for-byte. Never echo the tool input (may hold the
              // flagged secret); only the tool name and risk score are shown.
              const j1FormResult =
                sessionID !== ''
                  ? await requestApprovalViaForm(host, {
                      sessionID,
                      actionHash: inputHash,
                      kind: 'j1',
                      marker: j1Marker,
                      title: 'Aprovação necessária: chamada de alto risco (J1)',
                      description:
                        `Risco ${verdict.riskScore?.toFixed(2)} >= threshold. ` +
                        `Ferramenta: ${typeof enforceEvent.tool === 'string' ? enforceEvent.tool : 'desconhecida'}. ` +
                        'Aprovar esta exata chamada?',
                      ...(typeof enforceEvent.tool === 'string' ? { tool: enforceEvent.tool } : {}),
                    })
                  : undefined
              if (j1FormResult !== undefined && j1FormResult.fallthrough === false) {
                if (isApprovedFormDecision(j1FormResult)) {
                  const resolved = resolveApprovalAnswer(sessionID, inputHash)
                  if (resolved.allowed) {
                    // Approved via form: allow this exact call now; the
                    // hash-pinned approval also covers an identical retry.
                    return
                  }
                }
                throw new Error(
                  `[J1 enforce] risco ${verdict.riskScore?.toFixed(2)} >= threshold — ` +
                    `aprovação não concedida pelo formulário do host (${j1FormResult.decision}); ` +
                    'siga sem o passo arriscado ou entregue a execução manual ao usuário.',
                )
              }
              throw new Error(
                `[J1 enforce] risco ${verdict.riskScore?.toFixed(2)} >= threshold ` +
                  `— APROVAÇÃO EXPLÍCITA NECESSÁRIA: use a tool question com o nome ` +
                  `"${j1Marker}" perguntando ao USUÁRIO se aprova esta exata chamada ` +
                  '(apresente a ferramenta e o que ela faria, sem executá-la nem contorná-la). ' +
                  'Se ele aprovar, reintente a MESMA chamada — ela passará. Se ele recusar, siga sem o ' +
                  'passo arriscado ou entregue a execução manual a ele.',
              )
            }
          } else {
            void j1Observer(event)
          }
        }
        // J3 turn-complexity shadow classification. Same fire-and-observe
        // discipline as J1: the dispatch's latency is unchanged, the observer
        // self-bounds at 2s, contains its own failures, records at most one
        // shadow record per dispatch, and never blocks, retries, or queues.
        // The recorded verdict NEVER changes the dispatched model (shadow
        // contract); undefined (no-op) when the flag is off.
        if (
          j3Observer !== undefined &&
          isSubagentDispatchEvent(event, isAllowedProjectAgentTarget)
        ) {
          void j3Observer(event)
        }
        // Delegation audit START record (#266). Deliberately AFTER every guard
        // and the secret scan: a denied call must not leave a start record with
        // no matching stop. The formatter/stop halves run in `execute.after`.
        await shellHooks.before(event)
        const subagentInfo = extractSubagentLifecycleInfo(event)
        if (subagentInfo !== undefined) {
          getSharedBus().emit('subagent:start', {
            ...subagentInfo,
            timestamp: Date.now(),
          })
        }
      } finally {
        // BENCH instrumentation — observation only; runs on the deny paths too.
        logBenchHookTiming('before', event, benchStartedAt)
      }
    }
    const beforeReg = await toolCtx.hook('execute.before', beforeHandler)
    lifecycle?.trackRegistration(beforeReg)
    registered = true
    beforeRegistered = true
  } catch {
    // Tool before-hook not supported
  }

  try {
    // "execute.after" — the V1 parity chain (task-result-guard →
    // context-sandbox → read-enhancer) rebuilt on the V2 event shape.
    //
    // This IS behaviour, not a registration point: on a V2-only install the V1
    // `pantheon-hooks` plugin is not loaded, so this handler is the only thing
    // that truncates oversized output and tags `read` with hashline refs.
    // The sandbox config comes from `ctx.options.context_sandbox` (the V2 copy
    // the installer writes — V2.0.25 drops the V1 top-level key), resolved with
    // the same resolver V1 uses.
    const v2ExecuteAfter = createV2ExecuteAfter({
      sandbox: resolveV2SandboxConfig(context.options),
      cwd: () => activeHostWorkspaceDir ?? process.cwd(),
    })
    const afterReg = await toolCtx.hook('execute.after', async (event: unknown) => {
      if (lifecycle?.isDisposed()) return
      const benchStartedAt = Date.now()
      try {
        subagentOrigins.forget(event)
        boundedReadOrigins?.forget(event)
        // J1 approval minter: the user's affirmative answer to a
        // `j1-approval-<hash12>` question mints the hash-pinned, TTL-bounded
        // approval the enforce gate checks. Only the OBSERVED host result can
        // mint — the agent cannot fabricate an answer.
        // Mint explicit human approvals from `question` tool responses for both
        // J1 risk-gate and edit-guardrail escape-hatch requests.
        try {
          const after = (event ?? {}) as {
            tool?: unknown
            sessionID?: unknown
            output?: unknown
            input?: unknown
          }
          if (after.tool === 'question') {
            const sessionID = typeof after.sessionID === 'string' ? after.sessionID : ''
            const serialized = JSON.stringify(after.output ?? {}) ?? ''
            if (sessionID !== '') {
              if (j1Mode === 'enforce') {
                const j1Match = serialized.match(/j1-approval-([0-9a-f]{12})/)
                const j1Hash = j1Match?.[1]
                if (
                  j1Hash !== undefined &&
                  isAffirmativeAnswer(`j1-approval-${j1Hash}`, serialized)
                ) {
                  // Consume the durable pending checkpoint (or mint the legacy
                  // approval when none was recorded); corrupt store denies.
                  resolveApprovalAnswer(sessionID, j1Hash)
                }
              }
              const grMatch = serialized.match(/guardrail-approval-([0-9a-f]{12})/)
              const grHash = grMatch?.[1]
              if (
                grHash !== undefined &&
                isAffirmativeAnswer(`guardrail-approval-${grHash}`, serialized)
              ) {
                resolveApprovalAnswer(sessionID, grHash)
              }
            }
          }
        } catch {
          // The minter is best-effort; a parse failure just means no approval (fail-closed).
        }
        await v2ExecuteAfter(event)
        // Formatter + delegation audit STOP (#266). Awaited for the same
        // reason V1 awaits it: the log record should exist before the tool
        // result is surfaced. Failures are swallowed inside the module.
        await shellHooks.after(event)
        const subagentInfo = extractSubagentLifecycleInfo(event)
        if (subagentInfo !== undefined) {
          const afterRecord = (event ?? {}) as { error?: unknown }
          getSharedBus().emit('subagent:stop', {
            ...subagentInfo,
            status: afterRecord.error ? 'error' : 'completed',
            timestamp: Date.now(),
          })
        }
      } finally {
        // BENCH instrumentation — observation only; the awaited call means the
        // duration covers the whole parity chain, not just its dispatch.
        logBenchHookTiming('after', event, benchStartedAt)
      }
    })
    lifecycle?.trackRegistration(afterReg)
    registered = true
  } catch {
    // Tool after-hook not supported
  }

  return { registered, beforeRegistered }
}

// ─── V2 Permission Hook ─────────────────────────────────────────────────

/**
 * Read `event.effect` after P8 wrote to it, for the record.
 *
 * A hostile getter reads as `null`, which can only downgrade a recorded
 * `narrow` to `keep`, never upgrade one — the failure direction is "the record
 * claims less", never "the record claims an effect the event does not hold".
 */
function readPermissionEffect(event: unknown): string | null {
  try {
    if (event === null || typeof event !== 'object') return null
    const effect = (event as { readonly effect?: unknown }).effect
    return typeof effect === 'string' ? effect : null
  } catch {
    return null
  }
}

/**
 * Register permission hook via V2 ctx.permission.hook.
 *
 * The V2 permission.hook API (when available) provides:
 *   ctx.permission.hook("evaluate", handler) — host permission evaluation
 * The handler receives one mutable PermissionEvaluation event; decisions are
 * written to event.effect/event.message (there is no separate V1-style output).
 *
 * Returns true if the hook was registered.
 */
async function registerV2PermissionHook(
  context: PluginContext,
  subagentOrigins: V2SubagentOriginRegistry,
  lifecycle?: V2InstanceLifecycle,
): Promise<boolean> {
  const domains = hostDomains(context)
  const permCtx = domains.permission

  if (!permCtx?.hook) {
    markUnsupported('permission-hook')
    return false
  }

  // P8 guardrail (PLAN §5 P8, Phase 5). Constructed once at registration and
  // inert by default: `PANTHEON_P8_GUARDRAIL` is absent in a default
  // install, and absent means disabled — this ships no behavioural change.
  // Enabled, it may only replace a wider effect with `deny`; it is synchronous,
  // never throws, and never runs for `decision.egress` or an existing deny.
  // Its outcome is recorded through the 0b telemetry path (in-memory, bounded,
  // I/O-free) so a narrow, a refusal and a rejected write are observable; the
  // disabled guardrail emits nothing.
  const p8Guardrail = createP8Guardrail({ enabled: p8GuardrailEnabledFromEnv() })
  const p8Sink = createTelemetrySink()
  p8TelemetrySink = p8Sink
  // The record's `mode` mirrors the P8 registry entry — `off` today — instead
  // of asserting `active` (N10a). A record may never advertise an activation
  // the registry and C8 deny, and deriving the value from the registry means
  // the two cannot drift apart again. `mode` describes the point's declared
  // mode; `decision`/`reason` carry the observation.
  const p8RegistryMode = DECISION_POINT_REGISTRY.find((point) => point.id === 'P8')?.mode ?? 'off'
  /**
   * Record one P8 outcome.
   *
   * `event` is re-read immediately before emitting: `narrowed`/`wrote` are the
   * guardrail's own post-write read, and a `Proxy` whose descriptor trap lies
   * can make that read and the next one disagree (N9). A `narrow` is therefore
   * recorded only when the event still holds `deny`; otherwise the record
   * states the effect that is actually there (`guardrail.keep` with
   * `p8.write.unconfirmed`), so sink and proof cannot contradict each other.
   */
  const recordP8 = (result: ReturnType<typeof p8Guardrail.apply>, event: unknown): void => {
    if (!p8Guardrail.enabled) return
    try {
      const unconfirmed = result.narrowed && readPermissionEffect(event) !== 'deny'
      p8Sink.emit({
        point: 'P8',
        decision: unconfirmed ? 'guardrail.keep' : result.decision,
        reason: unconfirmed ? 'p8.write.unconfirmed' : result.reason,
        mode: p8RegistryMode,
      })
    } catch {
      // Telemetry is best-effort and must not affect permission flow.
    }
  }

  try {
    const permReg = await permCtx.hook('evaluate', async (rawEvent: unknown) => {
      if (lifecycle?.isDisposed()) return
      const event = rawEvent as V2PermissionEvent | null
      const effectBefore = event?.effect
      let origin: ReturnType<V2SubagentOriginRegistry['consume']>
      let decision: string | null = null
      let callerSessionParentID: unknown
      const writeProof = (): void => {
        const proofPath = process.env.PANTHEON_HOOK_CANARY_PERMISSION_PROOF
        if (!proofPath || !event || !Array.isArray(event.resources)) return
        try {
          appendFileSync(
            proofPath,
            `permission.evaluate ${JSON.stringify({
              action: event.action,
              resources: event.resources,
              agent: event.agent,
              sessionID: event.sessionID,
              callerSessionParentID: callerSessionParentID ?? null,
              source: event.source,
              matchedOrigin: origin ?? null,
              decision,
              effect: event.effect,
              message: event.message,
              eventFields: ['action', 'resources', 'agent', 'sessionID', 'source', 'effect'].filter(
                (key) => Object.hasOwn(event, key),
              ),
              effectBefore: effectBefore ?? null,
              effectAfter: event.effect ?? null,
            })}\n`,
          )
        } catch {
          // Instrumentation is best-effort and must not affect permission flow.
        }
      }
      const deny = (reason: string): void => {
        if (event === null || typeof event !== 'object') {
          throw new Error(
            `permission event is unavailable; denying V2 permission evaluation (${reason})`,
          )
        }
        event.effect = 'deny'
        event.message = `Pantheon delegation denied: ${reason}`
        if (event.effect !== 'deny') {
          throw new Error(
            `permission event is not mutable; denying V2 permission evaluation (${reason})`,
          )
        }
        writeProof()
      }

      if (event?.effect === 'deny') {
        writeProof()
        return // explicit host deny is final
      }
      if (event == null) {
        deny('permission event is missing')
        return
      }
      // `decision.egress` is Pantheon's own custom action. It is NOT decided
      // here: the user-level config/consent is the source of truth, and the
      // host's own permission rules are the kill-switch (see
      // local-decision-egress-gate). The v2.2.0 canary observed this hook runs
      // on the allow path of `permission.assert` and is skipped for an explicit
      // deny, so egress must never depend on it. Leaving the effect untouched
      // preserves whatever the host decided.
      if (event.action === DECISION_EGRESS_ACTION) {
        writeProof()
        return
      }
      if (!Array.isArray(event.resources)) {
        deny('permission resources are missing or malformed')
        return
      }
      if (event.resources.length === 0) {
        const action = typeof event.action === 'string' ? event.action.trim() : ''
        if (action === '' || action === 'subagent' || action === 'task') {
          deny('permission resources are missing or malformed')
          return
        }
      }
      const targets = event.resources.map(v2ResourceTarget)
      if (targets.some((target) => target === undefined)) {
        deny('permission resource target is malformed')
        return
      }
      // A vouched custom project agent counts as a managed target too, so its
      // origin is consumed and the shared policy evaluates the dispatch
      // instead of falling into the empty-managed-set deny.
      const hasPantheonTarget = targets.some(
        (target) => PANTHEON_AGENTS.has(target ?? '') || isAllowedProjectAgentTarget(target ?? ''),
      )
      let session: AuthoritativeSession | undefined
      if (hasPantheonTarget) {
        origin = subagentOrigins.consume(event)
        if (origin === undefined) {
          deny('matching host subagent tool origin is missing or stale')
          return
        }
        const sessionID = typeof event.sessionID === 'string' ? event.sessionID.trim() : ''
        if (!sessionID) {
          deny('caller session ID is missing')
          return
        }

        const sessionDomain = domains.session
        if (!sessionDomain || typeof sessionDomain.get !== 'function') {
          deny('session lookup API is unavailable')
          return
        }

        let retrieved: unknown
        try {
          retrieved = await sessionDomain.get({ sessionID })
        } catch {
          deny('caller session lookup failed')
          return
        }
        if (retrieved === null || retrieved === undefined) {
          deny('caller session was not found')
          return
        }
        if (typeof retrieved !== 'object' || Array.isArray(retrieved)) {
          deny('caller session lookup returned invalid data')
          return
        }
        session = retrieved as AuthoritativeSession
        callerSessionParentID = session.parentID
      }

      // Native-only resources remain under host policy. If a Pantheon target
      // appears anywhere, the shared policy evaluates the complete resource set.
      decision = evaluateV2Delegation(event, session, event.effect, origin, {
        isAllowedNonCanonicalTarget: isAllowedProjectAgentTarget,
      })

      // P8 (Phase 5): read the effect left in place and, only when the flag is
      // on and a declared rule matches, replace it with `deny`. Off by default,
      // synchronous, contained — it cannot grant, delay or throw into admission.
      //
      // Apply BEFORE recording (PH5-1): `writeProof` reads `event.effect`, so a
      // proof written first recorded `effectAfter: allow` for an event P8 then
      // narrowed. The order below is apply → final effect → record, and the
      // record carries the post-apply effect plus the guardrail outcome.
      //
      // Record only after the effect is final (N10b). `deny()` below rewrites
      // the effect, and a record emitted before it would describe a state the
      // handler never leaves behind; when the delegation policy already denies,
      // the deny is the policy's, so P8 claims no narrowing at all — it changed
      // nothing about that outcome. `deny()` also throws on an immutable event,
      // and a record emitted after a throw would describe an unreached state.
      const p8Result = p8Guardrail.apply(event)
      if (decision === 'deny') {
        const root = activeHostWorkspaceDir ?? process.cwd()
        const targetReasons = targets
          .map((t) => {
            const res = resolveDelegationTarget(root, t)
            return res.allowed ? undefined : `${t}:${res.reason}`
          })
          .filter((entry): entry is string => entry !== undefined)
        const diag = [
          `caller=${origin?.caller ?? String(event.agent ?? 'unknown')}`,
          `target=${targets.join(',')}`,
          ...(targetReasons.length > 0 ? [`resolve=${targetReasons.join(',')}`] : []),
          ...(callerSessionParentID !== undefined && callerSessionParentID !== null
            ? [`parentID=${String(callerSessionParentID)}`]
            : []),
        ].join(' ')
        appendV2HookLog(`[delegation-deny] ${diag} session=${String(event.sessionID ?? '')}`)
        deny(`caller or target is not allowed by delegation policy (${diag})`)
        return
      }

      // Auto-Permissions: Evaluate safe workspace actions if the event is not denied
      if (event.effect !== 'deny') {
        evaluateAutoPermission(event, { cwd: domains.location?.directory || process.cwd() })
      }

      writeProof()
      recordP8(p8Result, event)
    })
    lifecycle?.trackRegistration(permReg)
    return true
  } catch {
    markUnsupported('permission-hook')
    return false
  }
}

// ─── Tool Definition Factory ─────────────────────────────────────────────

/**
 * Minimal structural view of the V2 tool draft.
 *
 * `output` is REQUIRED. The host (opencode 2.0.22) enforces a biconditional on
 * a tool's declared `output` and the value its `execute` resolves to:
 * `def.output === undefined` together with `'output' in result` throws
 * "Tool result declared output without an output schema", and a declared
 * `output` whose result omits the key throws "Tool did not return its
 * declared output". A missing declaration therefore fails every call, so the
 * field is mandatory here rather than optional.
 */
interface V2ToolDraft {
  list?(): ReadonlyArray<{ id?: string; name?: string }>
  get?(id: string): unknown
  namespace(config: { name: string; description: string }): void
  add(tool: {
    name: string
    description: string
    input: Record<string, unknown>
    output: Record<string, unknown>
    // `context` is the host TOOL EXECUTION context (`V2ToolExecutionContext`
    // on 2.6, exposing `context.tool.call`). It is not the setup ctx.
    execute: (
      input: Record<string, unknown>,
      context: V2ToolExecutionContext,
    ) => Promise<V2ToolResult>
  }): void
}

export type { V2ToolDef, V2ToolResult } from './pantheon/tools.ts'

// ─── Plugin Definition ───────────────────────────────────────────────────

/** Event type from V2 event stream. */
interface V2SessionEvent {
  type: string
  properties?: Record<string, unknown>
  data?: unknown
}

/** Opt-in trace used by the isolated F4A canary; never logs prompts or inputs. */
function writeV2AdmissionProof(label: string, detail: Record<string, unknown>): void {
  const proofPath = process.env.PANTHEON_HOOK_CANARY_PERMISSION_PROOF
  if (!proofPath) return
  try {
    appendFileSync(proofPath, `${label} ${JSON.stringify(detail)}\n`)
  } catch {
    // Proof is best-effort and must not affect admission behavior.
  }
}

async function prepareV2BoundedRead(
  context: PluginContext,
): Promise<ReturnType<typeof createV2BoundedReadTool> | undefined> {
  const host = hostDomains(context)
  const directory = host.location?.directory
  const projectID = host.location?.project?.id
  const session = host.session
  const permission = host.permission
  if (
    typeof directory !== 'string' ||
    directory.trim() === '' ||
    typeof projectID !== 'string' ||
    projectID.trim() === '' ||
    typeof session?.get !== 'function' ||
    typeof permission?.assert !== 'function' ||
    typeof host.event?.subscribe !== 'function' ||
    typeof host.tool?.transform !== 'function' ||
    typeof host.tool?.hook !== 'function'
  ) {
    markUnsupported('bounded-read')
    return undefined
  }

  const rootDirectory = await realpathAsync(directory).catch(() => undefined)
  if (rootDirectory === undefined) {
    markUnsupported('bounded-read')
    return undefined
  }

  return createV2BoundedReadTool({
    rootDirectory,
    projectID,
    getSession: (sessionID) => {
      if (typeof session.get !== 'function') throw new Error('session lookup unavailable')
      return session.get.call(session, { sessionID })
    },
    assertPermission: (request) => {
      if (typeof permission.assert !== 'function') throw new Error('permission API unavailable')
      return permission.assert.call(permission, request)
    },
    scanContent: async ({ content, agent, sessionID, callID }) => {
      try {
        const scan = await secretScanRunner({
          tool_name: BOUNDED_READ_TOOL,
          tool_input: { content },
          agent_id: agent,
          session_id: sessionID,
        })
        const decision = evaluateSecretScanResult(scan)
        if (decision.action === 'allow') return 'allow'
        const reason = decision.action === 'fail-closed' ? decision.reason : 'content-match'
        appendV2HookLog(
          `[SECRET SCAN] bounded read withheld session=${sessionID} callID=${callID} reason=${reason}`,
        )
        return decision.action === 'fail-closed' ? 'unavailable' : 'deny'
      } catch {
        appendV2HookLog(
          `[SECRET SCAN] bounded read withheld session=${sessionID} callID=${callID} reason=scanner-failure`,
        )
        return 'unavailable'
      }
    },
  })
}

/** Cleanup function type. */
type CleanupFn = () => void

/** Active cleanup handlers for the plugin lifecycle. */
const activeCleanups: CleanupFn[] = []

export const plugin = define({
  id: 'pantheon-opencode',

  async setup(context: PluginContext): Promise<void> {
    // ─── Phase -2: install-shape guard (V1 package loaded by mistake) ────
    // Runs before any host call. A below-minimum or V1-shaped tree otherwise
    // surfaces as a missing TUI panel plus `Session.AgentNotFoundError: Agent
    // not found: "zeus"` — a message that names neither the package, nor the
    // version, nor the fix.
    //
    // The HOST half of the gate is ADVISORY by design. A host that reports a
    // version below `MIN_SUPPORTED_HOST_VERSION` is refused exactly as before;
    // a host that reports NO version is let through, because refusing to load
    // over a plumbing field the host may simply not expose would brick working
    // installs. The unverifiable gate is recorded as a reduction instead of
    // being silently assumed to pass, so `getUnsupportedFeatures()` (and every
    // reporter reading it) shows that the floor could not be checked.
    // The capability probe records what this host actually exposes — the
    // version the floor is checked against, whether `session.messages` (the
    // step runner's usage source) is really present, and which keys the
    // `session` domain carries — so those claims are evidence, not assumptions.
    // Positioned before the guard so the facts survive a refusal.
    const hostFacts = probeHostCapabilities(context)
    recordHostProbe(hostFacts)
    // B2: per-setup step-adapter state (hot reload must observe afresh).
    activeStepHookAdapter = undefined
    pluginStepHandlerCount = 0
    pluginStepHandlerLastSessionID = undefined
    activeHostAutomationsBridge = undefined
    hostAutomationsProbeLogged = false
    const hostVersion = hostFacts.appVersion
    if (hostVersion === undefined) {
      markUnsupported('host-version-unknown')
      if (!hostVersionUnknownLogged) {
        hostVersionUnknownLogged = true
        appendV2HookLog(
          `[host-gate] the host reported no version; the OpenCode >= ${MIN_SUPPORTED_HOST_VERSION} floor is unverifiable for this run`,
        )
      }
    }
    assertSupportedPantheonInstall(hostVersion ? { hostVersion } : {})

    // ─── Phase -1: Legacy store migration & stale purge (plugin-native) ──
    const setupHost = hostDomains(context)
    const hostLocationDir = setupHost.location?.directory
    const npmHomeDir = resolveSafeNpmCacheHome()
    activeHostWorkspaceDir = hostLocationDir || undefined
    loadRuntimeOverrides(hostLocationDir)
    const safeGlobalConfigDir = resolveSafeGlobalConfigDir()
    let migrationReport: ReturnType<typeof ensureLegacyStoresMigratedOnce> = null
    if (hostLocationDir) {
      try {
        migrationReport = ensureLegacyStoresMigratedOnce(hostLocationDir, {
          ...(safeGlobalConfigDir ? { globalConfigDir: safeGlobalConfigDir } : {}),
          ...(npmHomeDir ? { homeDir: npmHomeDir } : {}),
          cleanCopiedInstallArtifacts: true,
        })
      } catch {
        /* fail-open: never block plugin startup */
      }
    } else if (safeGlobalConfigDir) {
      try {
        migrationReport = ensureLegacyStoresMigratedOnce(safeGlobalConfigDir, {
          isGlobalConfig: true,
          ...(npmHomeDir ? { homeDir: npmHomeDir } : {}),
          cleanCopiedInstallArtifacts: true,
        })
      } catch {
        /* fail-open: never block plugin startup */
      }
    }
    if (migrationReport && migrationReport.staleFilesDeleted.length > 0) {
      appendV2HookLog(
        `[legacy-migration] Auto-cleaned ${migrationReport.staleFilesDeleted.length} legacy MCP/plugin/copied artifact(s)` +
          (migrationReport.memoriesMigrated > 0
            ? ` (migrated ${migrationReport.memoriesMigrated} memory record(s))`
            : ''),
      )
    }

    // ─── Phase 0: idle todo enforcer ─────────────────────────────────────
    // First, because the event subscription below can deliver `session.idle`
    // as soon as it starts: an enforcer installed after it would lose the
    // first idle of the process.
    //
    // Guarded, because an unguarded throw here would reject `setup()` and
    // remove every later registration with it. A degraded run is better
    // than none, and the degradation is reported instead of invisible.
    let idleEnforcer: TodoEnforcer | undefined
    try {
      idleEnforcer = installV2TodoEnforcer(context)
    } catch (error) {
      idleEnforcer = undefined
      idleTodoEnforcer = undefined
      markUnsupported('idle-todo-enforcer')
      if (!idleEnforcerFailureLogged) {
        idleEnforcerFailureLogged = true
        const reason = error instanceof Error ? error.message : String(error)
        appendV2HookLog(
          '[idle-todo-enforcer] construction failed; continuing without ' +
            'idle continuation and todo context: ' +
            reason,
        )
      }
    }

    const lifecycle = createV2InstanceLifecycle()

    // ─── Phase 0.5: opt-in headless cockpit (S5 / D01) ────────────────
    // `PANTHEON_COCKPIT=1` is the only switch. Configuration errors (bad port,
    // non-loopback host) are FATAL and propagate out of setup: an explicitly
    // enabled cockpit must never bind something else or silently stay down.
    // Disabled is the default and creates no server object at all.
    const cockpit = startCockpitServer({
      workspaceDir: hostLocationDir ?? process.cwd(),
      log: (line) => {
        appendV2HookLog(`[cockpit] ${line}`)
      },
    })
    if (cockpit !== null) {
      void cockpit.ready.catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error)
        appendV2HookLog(
          `[cockpit] failed to bind on ${cockpit.config.host}:${cockpit.config.port}: ${detail}`,
        )
        // This failure is asynchronous (EADDRINUSE), so it cannot abort setup.
        // It must still be visible where the operator launched `opencode`.
        process.stderr.write(`pantheon: cockpit failed to start: ${detail}\n`)
      })
      const stopCockpit = () => {
        void cockpit.close().catch(() => {
          /* best-effort: shutdown must never throw */
        })
      }
      activeCleanups.push(stopCockpit)
      lifecycle.trackCleanup(stopCockpit)
    }

    // ─── Phase 0.6: Pantheon GUI server RPC bridge (C1b-RPC) ──────────
    // Feature-detected: hosts exposing `context.rpc.register` (the OpenCode
    // `@opencode/plugin` RpcDomain) receive the `pantheon.bridge` methods the
    // Psychoscript Cockpit client calls via `Server.RpcAsync`. Legacy hosts
    // without the domain are a silent no-op. Registration is disposed on
    // reload/dispose; a setup failure can never abort plugin startup.
    const guiRpc = await registerGuiRpcBridge(context, {
      workspaceDir: hostLocationDir ?? process.cwd(),
      log: (line) => {
        appendV2HookLog(`[gui-rpc] ${line}`)
      },
    }).catch(() => ({
      registered: false,
      reason: 'registration-failed',
      dispose: async () => {},
    }))
    if (guiRpc.registered) {
      appendV2HookLog(`[gui-rpc] registered ${GUI_RPC_ID} (${GUI_RPC_METHODS.join(', ')})`)
    }
    const stopGuiRpc = () => {
      void guiRpc.dispose().catch(() => {
        /* best-effort: shutdown must never throw */
      })
    }
    activeCleanups.push(stopGuiRpc)
    lifecycle.trackCleanup(stopGuiRpc)

    // ─── Phase 1: V2 Transforms (isolated per-domain, best-effort) ────
    // Each transform registration is individually wrapped and settled via Promise.allSettled:
    // a rejection marks only that transform unsupported
    // and does not reject setup() or prevent later hook registrations.
    // See issue #92.
    //
    // Pantheon's Phase 1/config transform registrations cover agent, command,
    // reference, and skill; ctx.tool.transform is attempted separately in Phase 6.
    // ctx.integration is present on a live 2.0.22 host and is not registered here;
    // ctx.catalog is absent. That is a Pantheon scope choice, not a host gap.
    // Phase 1 registers against the SDK-typed `context.agent` / `.command` /
    // `.reference` / `.skill` directly; the host domains the SDK omits are reached
    // only through `hostDomains` (see the module header).
    const phase1Transforms: Array<{ feature: string; register: () => Promise<unknown> }> = [
      { feature: 'agent-transform', register: () => context.agent.transform(transformAgents) },
      {
        feature: 'command-transform',
        register: () =>
          context.command.transform((draft) => transformCommands(draft, setupHost.session)),
      },
      {
        feature: 'reference-transform',
        register: () => context.reference.transform(transformReferences),
      },
      {
        feature: 'skill-transform',
        register: () =>
          typeof context.skill?.transform === 'function'
            ? context.skill.transform(transformSkills)
            : Promise.reject(new Error('skill domain unavailable')),
      },
    ]
    const phase1Results = await Promise.allSettled(
      phase1Transforms.map((t) => Promise.resolve().then(() => t.register())),
    )
    phase1Results.forEach((result, index) => {
      // biome-ignore lint/style/noNonNullAssertion: index always in bounds — parallel arrays
      const feature = phase1Transforms[index]!.feature
      if (result.status === 'rejected') {
        markUnsupported(feature)
      } else {
        lifecycle.trackRegistration(result.value)
      }
    })

    const subagentOrigins = new V2SubagentOriginRegistry({
      isAllowedNonCanonicalTarget: isAllowedProjectAgentTarget,
    })
    const boundedRead = await prepareV2BoundedRead(context).catch(() => undefined)
    if (boundedRead === undefined) markUnsupported('bounded-read')

    // ─── Phase 2: V2 Permission Hook (best-effort) ───────────────────
    // Registered before the event subscription and session hooks so the
    // delegation matrix is enforced before any turn runs. Egress never depends
    // on this hook: the user-level config plus the host's own rules gate it.
    await registerV2PermissionHook(context, subagentOrigins, lifecycle).catch(() => false)

    // ─── Phase 3: V2 Event Subscription (best-effort) ────────────────
    const eventCleanup = subscribeV2Events(context, boundedRead?.clearSession)
    if (eventCleanup) {
      let eventCleaned = false
      const safeEventCleanup = () => {
        if (eventCleaned) return
        eventCleaned = true
        eventCleanup()
      }
      activeCleanups.push(safeEventCleanup)
      lifecycle.trackCleanup(safeEventCleanup)
    } else {
      markUnsupported('event-stream')
    }

    // ─── Phase 3.5: Goal Loop runner (PR6, opt-in) ────────────────────
    // Constructed only when `options.goal_loop.enabled`. The runner consumes
    // `maxContinuations`/`cooldownMs` and ticks on the host-verified
    // `session.execution.succeeded` signal (forwarded in subscribeV2Events);
    // `session.idle` is never a tick source. The continuation prompt uses the
    // same V1 `session.promptAsync` seam the todo enforcer requires; on hosts
    // without it the handler reports an error and the runner's stagnation
    // breaker disarms the session after two identical cycles (fail-safe).
    // Budget reserves/settles through a PR17 PolicyGate sharing the PR13
    // approval store — the gate stays the single session-counter owner.
    const setupGoalLoopConfig = resolveGoalLoopConfig(context.options)
    if (setupGoalLoopConfig.enabled) {
      const runnerGoalStore = new GoalStore({
        dir: hostLocationDir ? path.join(hostLocationDir, '.pantheon', 'goals') : '.pantheon/goals',
      })
      const runnerApprovalStore = hostLocationDir
        ? getApprovalCheckpointStore({ workspaceDir: hostLocationDir })
        : getApprovalCheckpointStore()
      activeGoalLoopRunner = new GoalLoopRunner({
        config: setupGoalLoopConfig,
        store: runnerGoalStore,
        approvalStore: runnerApprovalStore,
        policyGate: new PolicyGate({ store: runnerApprovalStore }),
        // 2.6 stop bridge: wall-clock timeouts and stagnation stops prefer
        // `session.interrupt`, falling back to `session.abort` (the runner's
        // helper never throws). Absent on legacy hosts -> loop-local stop.
        ...(setupHost.session !== undefined ? { sessionDomain: setupHost.session } : {}),
        onContinuation: async ({ sessionID, goal }) => {
          const sessionDomain = setupHost.session
          if (sessionDomain === undefined) {
            return { error: 'goal_loop_host_prompt_unavailable' }
          }
          const methods = sessionDomain as V2TodoSessionMethods
          if (typeof methods.promptAsync !== 'function') {
            return { error: 'goal_loop_host_prompt_unavailable' }
          }
          await methods.promptAsync.call(sessionDomain, {
            path: { id: sessionID },
            body: {
              parts: [
                {
                  type: 'text',
                  text:
                    `Continue working on your active goal: ${goal.objective}. ` +
                    'Advance it by one concrete step; if it is complete, say so explicitly.',
                },
              ],
            },
          })
          return {}
        },
      })
      const stopGoalLoop = () => {
        activeGoalLoopRunner?.dispose()
        activeGoalLoopRunner = undefined
      }
      activeCleanups.push(stopGoalLoop)
      lifecycle.trackCleanup(stopGoalLoop)
    }

    // ─── Phase 3.6: OpenCode 2.6+ host automations bridge (feature-detect) ──
    // Optional capability (C2 / D01): absent on legacy hosts, where nothing
    // changes and Pantheon's TriggerScheduler keeps its legacy behavior for
    // every entry. The host owns `/automation` and its automation tools, so
    // Pantheon never registers a conflicting slash command. Construction is
    // I/O-free and never auto-creates automations; the explicit trigger is
    // the `pantheon_host_automations` tool registered in Phase 6 (`status`
    // default, `sync`, `import`), only when the host exposes the API.
    // Discovery guidance is logged once per setup lifecycle (reset on reload
    // and dispose) only when create/list/delete are present.
    activeHostAutomationsBridge = createHostAutomationsBridge({
      context,
      workspaceDir: hostLocationDir ?? process.cwd(),
    })
    if (activeHostAutomationsBridge !== undefined && !hostAutomationsProbeLogged) {
      hostAutomationsProbeLogged = true
      const guidance = activeHostAutomationsBridge.guidance()
      if (guidance !== undefined) appendV2HookLog(`[host-automations] ${guidance}`)
    }
    const resetHostAutomationsBridge = () => {
      activeHostAutomationsBridge = undefined
      hostAutomationsProbeLogged = false
    }
    lifecycle.trackCleanup(resetHostAutomationsBridge)
    activeCleanups.push(resetHostAutomationsBridge)

    // ─── Phase 4: V2 Session Hooks (best-effort) ─────────────────────
    const sessionHooksRegistered = await registerV2SessionHooks(context, lifecycle).catch(
      () => false,
    )
    if (!sessionHooksRegistered) {
      markUnsupported('session-hooks')
    }

    // ─── Phase 4b: OpenCode 2.6 `experimental.step` single step adapter ──
    // Feature-detected (explicit marker preferred; app.version >= 2.6.0 is a
    // TENTATIVE heuristic) and observational: the hook only becomes `active`
    // after the host actually fires it. Legacy hooks above are always kept and
    // never gated by an unproven hook, so a 2.6 host whose step hook never
    // fires behaves exactly like the legacy path. All per-step handlers share
    // ONE adapter/deduplicator (per-step key) so a legacy event and the step
    // hook cannot double-count the same step. The only handler wired today is
    // the shape-only observation counter: J1/J3/reproduction are per-tool-call
    // gates, and goal-loop/todo continuation are turn-boundary actions that
    // must not run mid-step, so they stay on the verified legacy triggers.
    const stepHandler: StepHandler = (step) => {
      pluginStepHandlerCount += 1
      pluginStepHandlerLastSessionID = step.sessionID
    }
    const stepHandlers: readonly StepHandlerEntry[] = [
      { name: 'step-observation', handler: stepHandler },
    ]
    const stepAdapter = createStepHookAdapter({ handlers: stepHandlers })
    activeStepHookAdapter = stepAdapter
    const stepHookRegistration = await registerStepHook({
      context,
      adapter: stepAdapter,
      isDisposed: () => lifecycle.isDisposed(),
      trackRegistration: (registration) => lifecycle.trackRegistration(registration),
      onLog: appendV2HookLog,
      recordCanary: () => {
        if (!process.env.PANTHEON_HOOK_CANARY_LIFETIME_PROOF) return
        try {
          appendFileSync(
            process.env.PANTHEON_HOOK_CANARY_LIFETIME_PROOF,
            'plugin:session.hook:experimental.step\n',
          )
        } catch {
          // Proof is best-effort: never let instrumentation break the host.
        }
      },
    }).catch(() => undefined)
    if (stepHookRegistration === undefined || !stepHookRegistration.registered) {
      // Additive optional capability: absence is not a reduction (the legacy
      // hooks above still carry every behavior they carried before).
      appendV2HookLog(
        `[step-hook] experimental.step not registered; legacy hooks remain active ` +
          `(source=${stepHookRegistration?.detection.source ?? 'absent'})`,
      )
    }

    // ─── Phase 5: V2 Tool Hooks (best-effort) ────────────────────────
    // The Jev runtime is built ONCE here and threaded to both consumers — the
    // tool registration (Phase 6) and the J1 risk-score observer inside the
    // execute.before hook — so `decide` and `permissionAssert` are bound to
    // their owning host domains exactly once. Pure construction over the host
    // domains: nothing is marked unsupported here; Phase 6 keeps that job.
    const jevRuntime = buildV2JevRuntime(hostDomains(context))
    const toolHookResult = await registerV2ToolHooks(
      context,
      subagentOrigins,
      boundedRead?.origins,
      jevRuntime,
      lifecycle,
    ).catch(() => ({ registered: false, beforeRegistered: false }))
    if (!toolHookResult.registered) {
      markUnsupported('tool-execute-hooks')
    }

    // ─── Phase 6: V2 Tool Registration (best-effort) ─────────────────
    const boundedReadDefinition = toolHookResult.beforeRegistered
      ? boundedRead?.definition
      : undefined
    if (boundedRead !== undefined && boundedReadDefinition === undefined) {
      markUnsupported('bounded-read')
    }
    const toolsRegistered = await registerV2Tools(
      context,
      boundedReadDefinition,
      jevRuntime,
      lifecycle,
    ).catch(() => false)
    if (!toolsRegistered) markUnsupported('tool-transform')

    if (typeof setupHost.worktree?.transform === 'function') {
      try {
        const worktreeReg = await setupHost.worktree.transform((draft) => {
          draft.add(createPantheonWorktreeDefinition())
        })
        lifecycle.trackRegistration(worktreeReg)
      } catch {
        markUnsupported('worktree-transform')
      }
    }

    if (hostLocationDir) {
      // Durable approval checkpoints live under the shared .pantheon/ledger
      // of this workspace (PR13); decisions surface in the cockpit stream.
      configureApprovalCheckpointStore({ workspaceDir: hostLocationDir })
      const stopRecorder = wireCockpitBusRecorder(hostLocationDir)
      const stopWatchdog = wireSwarmWatchdog(hostLocationDir)
      let busStopped = false
      const safeBusCleanup = () => {
        if (busStopped) return
        busStopped = true
        stopRecorder()
        stopWatchdog()
      }
      activeCleanups.push(safeBusCleanup)
      lifecycle.trackCleanup(safeBusCleanup)
    }

    // ─── Phase 7: V2 Compaction Hook (best-effort) ───────────────────
    const compactionCtx = setupHost.session
    if (compactionCtx?.hook) {
      // File-based goal store, constructed once: the compaction context needs
      // active goals per session, and the store needs no host API (same
      // `.pantheon/goals` directory V1 uses).
      const goalStore = new GoalStore({
        dir: hostLocationDir ? path.join(hostLocationDir, '.pantheon', 'goals') : '.pantheon/goals',
      })
      // P9's record sink, created per registration (in-memory, bounded,
      // I/O-free) so one setup cannot observe another's records.
      const p9Sink = createTelemetrySink()
      p9TelemetrySink = p9Sink
      try {
        // 2.0.16 `SessionHooks` key is `compaction` (the migration doc maps
        // `experimental.session.compacting` → `ctx.session.hook("compaction")`).
        // `compacting` is not a valid key: the registry accepts any string and
        // silently drops unknown names, so the old name was a permanent no-op.
        // Proven by the canary's negative control.
        const compactionReg = await compactionCtx.hook('compaction', async (event: unknown) => {
          if (lifecycle.isDisposed()) return
          try {
            // Opt-in lifetime proof for the host-backed hook canary
            // (tests/pantheon/plugin-hook-canary.test.mjs, MODE=real). It is
            // inert unless PANTHEON_HOOK_CANARY_LIFETIME_PROOF is set, so
            // production behaviour is unchanged. This exists because a rename to
            // `compacting` was a silent no-op for an unknown length of time: the
            // canary can now observe that THIS registration fired.
            if (process.env.PANTHEON_HOOK_CANARY_LIFETIME_PROOF) {
              try {
                appendFileSync(
                  process.env.PANTHEON_HOOK_CANARY_LIFETIME_PROOF,
                  'plugin:session.hook:compaction\n',
                )
              } catch {
                // Proof is best-effort: never let instrumentation break the host.
              }
            }

            // Env-gated measurement canary (A5 / D03). Inert unless
            // PANTHEON_COMPACTION_CANARY is truthy. Records payload SHAPE only
            // (keys, carrier types, counts) so the real 2.6.0 payload can be
            // re-measured manually; values and secrets are never logged. Runs
            // BEFORE shape validation so unknown Fold/idle events are measured
            // too — that is exactly what the canary exists to observe.
            if (compactionCanaryEnabled()) {
              try {
                appendV2HookLog(`[compaction-canary] ${describeCompactionPayloadForCanary(event)}`)
              } catch {
                // Measurement is best-effort: never disrupt host compaction.
              }
            }

            // DCP dynamic context pruning (V2 only). This hook receives the
            // provider-bound array exactly before the summarization request,
            // and mutations are honored per request — the persisted session is
            // untouched. Apply the rules by default: it only changes what feeds
            // the summary. Never set `input.result`: the model must summarize
            // the pruned history, not be replaced by a canned summary.
            //
            // The host's compaction payload is
            // `{ session, agent, model, tools, system, messages, … }` — the id
            // is on `session.id` (2.1.4) or top-level `sessionID` (2.2.5+);
            // both carriers are accepted, and a payload whose shape is unknown
            // (missing/non-array `messages`, object `system`, Fold/idle event)
            // is a TOTAL no-op: nothing is pruned, injected, or logged.
            const payloadView = parseCompactionPayload(event)
            if (payloadView === null) return
            const payload = payloadView.payload
            const sessionID = payloadView.sessionID

            // P9 (compaction) shadow observation, on the MEASURED carrier only.
            // The 2.2.5 compaction payload carries a TOP-LEVEL `sessionID` and
            // no nested `session` object at all (PROBE-A, 11/11 runs), so the
            // event is handed to the adapter as-is and it reads
            // `payload.sessionID` — never `session.id`, which is absent there.
            // A payload that carries only a nested id therefore produces NO
            // decision (fail-closed) rather than being keyed by a carrier the
            // host was never observed to send. This runs BEFORE the pruner and
            // the context injection below, so `systemPartCount` describes the
            // host payload and not the blocks Pantheon appends; the adapter
            // clones what it reads and pushes nothing itself, so the injected
            // context is unchanged — shadow is the record, nothing else.
            // Child-session compaction is measured and needs no separate path:
            // PROBE-G §3.1 fired this hook on a real child 3/3 with the CHILD
            // sessionID at top level and the same payload shape (7 keys, no
            // nested `session`, `system` array of 4). Compaction with
            // `reason:"overflow"` was NOT inducible in 6 error shapes (PROBE-G
            // §3.2 — the host retried and completed, and the one
            // failure-recovery compaction was persisted as `reason:"auto"`), so
            // that path remains unmeasured and is not designed for here.
            try {
              evaluateCompactionMemoryPoint({ payload }, (record) => {
                p9Sink.emit({ ...record, mode: 'shadow' })
              })
            } catch {
              // Observation must never reach the compaction request.
            }
            const prunerConfig = resolveContextPrunerConfig(context.options)
            // `goal_loop.enabled` decides whether open goals are folded into the
            // compaction context here. `maxContinuations`/`cooldownMs` are
            // consumed by the PR6 GoalLoopRunner (Phase 3.5 above), which ticks
            // on `session.execution.succeeded` — so the settings Autonomy rows
            // persist numbers the runner enforces.
            const goalLoopConfig = resolveGoalLoopConfig(context.options)
            loadRuntimeOverrides()
            if (gateDisabled('gate-context-pruner')) {
              logPruneFailureOnce(
                sessionID,
                'compaction',
                new Error('gate-context-pruner override'),
              )
            } else {
              const stats = pruneMessages(payloadView.messages, prunerConfig, 'compaction')
              logContextPrune(stats, sessionID)
              logPruneShapeIssue(stats, sessionID, 'compaction')
            }

            // Compaction context (V1 `experimental.session.compacting`
            // parity, #266). The SAME builder V1 uses — directive +
            // `<mission_context>` — pushed into the payload's `system` array,
            // which is the only text sink the V2 compaction hook exposes
            // (`context` is the session-hook name in V1, not a field here).
            //
            // The `<todo_context>` section is present only when setup built a real
            // enforcer (host session domain exposes the todo listing), and `<tool_ceiling>` has no V2 producer at all — both
            // reductions are declared in the capability seed instead of
            // silently missing.
            const blocks = await buildCompactionContext({
              ...(sessionID === undefined ? {} : { sessionID }),
              // ACE playbook loop (PR4): bounded curated rules ride the
              // dynamic compaction context only — never the static prefix.
              playbooks: {
                enabled: true,
                load: async () =>
                  buildPlaybookContextBlock(
                    resolveSharedPantheonRoot(hostLocationDir || process.cwd()),
                    {},
                  ),
              },
              goals: {
                // Enabled via `options.goal_loop.enabled` (beta.6): the Wave 3
                // mechanics were hard-disabled by a constant since shipping;
                // the settings window's Autonomy tab now writes this option.
                enabled: goalLoopConfig.enabled,
                list: (id: string) => goalStore.list(id),
              },
              ...(idleEnforcer === undefined
                ? {}
                : {
                    todos: {
                      // V1's own source: `TodoEnforcer.listPendingTodos`.
                      enabled: todoEnforcerEnabledFromEnv(),
                      list: (id: string) => idleEnforcer.listPendingTodos(id),
                    },
                  }),
            })
            if (blocks.length > 0 && !appendCompactionSystemBlocks(payload, blocks)) {
              // The payload carried no usable `system`. Diagnostic once per
              // process: a silent miss here would look like "no goals".
              if (!compactionChannelWarned) {
                compactionChannelWarned = true
                appendV2HookLog(
                  '[compaction-context] payload.system is not a string or array; ' +
                    'compaction context could not be injected',
                )
              }
            }
          } catch (error) {
            // Fail-open: any unexpected shape or engine failure must not kill
            // the compaction request. One diagnostic line per session maximum.
            try {
              logPruneFailureOnce(resolveCompactionSessionID(event), 'compaction', error)
            } catch {
              // Total fail-safe: even diagnostics must never disrupt compaction.
            }
          }
        })
        lifecycle.trackRegistration(compactionReg)
      } catch {
        markUnsupported('compaction-hook')
      }
    } else {
      markUnsupported('compaction-hook')
    }
    // OpenCode 2.x (@opencode/plugin@2.2.5) accepts a Cleanup function returned
    // by setup() and invokes it on hot-reload; @opencode-ai/plugin@1.18.33 types
    // setup() as returning Promise<void>, so cast cleanly at the boundary.
    return lifecycle.dispose as unknown as undefined
  },
})

// ─── Cleanup and dispose ─────────────────────────────────────────────

/**
 * Cleanup — call from the host dispose lifecycle, tests, or the process
 * exit handler to tear down V2 event subscriptions.
 */
export function v2Dispose(): void {
  activeHostAutomationsBridge = undefined
  hostAutomationsProbeLogged = false
  void disposeGuiRpcBridge().catch(() => {
    /* best-effort: RPC registration dispose must never throw */
  })
  for (const cleanup of activeCleanups) {
    try {
      cleanup()
    } catch {
      // Best-effort cleanup
    }
  }
  activeCleanups.length = 0
}

/**
 * The current list of unsupported V2 features.
 *
 * Read by the installer and by `doctor` (both via the shared seed in
 * `src/pantheon/unsupported.mjs`) so the markers a user is shown are the
 * same ones this returns, rather than a hand-copied duplicate.
 *
 * This returns the LIVE array: the shared seed plus whatever `markUnsupported`
 * appended while this process talked to a real host.
 */
export function getUnsupportedFeatures(): readonly string[] {
  return V2_UNSUPPORTED_FEATURES
}

export const UNSUPPORTED_FEATURES = V2_UNSUPPORTED_FEATURES
export const disposePlugin = v2Dispose
export const resetIdleEnforcerForTests = resetV2IdleEnforcerForTests
export const setSecretScanRunnerForTests = setV2SecretScanRunnerForTests
export const setShellRunnerForTests = setV2ShellRunnerForTests

export default plugin
