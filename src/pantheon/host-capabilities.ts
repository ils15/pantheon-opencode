/**
 * Structural capability shims for OpenCode 2.4.1–2.6.0 host APIs.
 *
 * Policy (deepwork `opencode-v26-alignment`, decision D01): feature-detect + fallback.
 * Every interface below is structural and optional so Pantheon type-checks against the
 * older pinned plugin declarations without importing 2.6-only types at runtime or
 * assuming the host actually exposes them. Presence helpers read the context
 * defensively and return `false` on old, partial, malformed or throwing contexts.
 *
 * Shapes recorded from the published 2.6.0 packages (deliberately NOT imported):
 * - `@opencode/plugin@2.6.0` `SessionDomain` adds `form` (`list|create|get|reply|cancel`)
 *   and the `"experimental.step"` session hook; `experimental.automation` is wired for
 *   `create|list|delete` (the client API also exposes `update`).
 * - `@opencode/schema@2.6.0` `Tool.Context` (the TOOL EXECUTION context passed
 *   to a registered tool's `execute(input, context)`) adds
 *   `tool.call(name, input)`. It is NOT on the plugin setup `ctx.tool`
 *   (`ToolDomain` = `transform`/`reload`/`list`/`hook`) and not on
 *   `execute.before`/`execute.after` hook events; tool descriptors gain
 *   `options.codemode` (boolean or an options object).
 * - `@opencode/plugin@2.6.0` `Host.Entrypoints.gui` becomes a union of a Psychoscript
 *   manifest (`{ format: "psychoscript", manifest }`) and a legacy CJS file
 *   (`{ format: "legacy-cjs", file }`).
 *
 * None of this module performs I/O or calls host methods; it only types the
 * capability surfaces and probes for their presence.
 */

export interface HostAppInfo {
  readonly name?: string
  readonly version?: string
  readonly channel?: string
  readonly [key: string]: unknown
}

// ─── session.form (OpenCode 2.6+) ────────────────────────────────────────

export type HostFormAnswerValue = string | number | boolean | readonly string[]
export type HostFormAnswer = Readonly<Record<string, HostFormAnswerValue>>

export interface HostFormOption {
  readonly value: string
  readonly label: string
  readonly description?: string
}

export interface HostFormField {
  readonly key: string
  readonly type?: string
  readonly title?: string
  readonly description?: string
  readonly required?: boolean
  readonly hidden?: boolean
  readonly options?: readonly HostFormOption[]
  readonly default?: HostFormAnswerValue
  readonly placeholder?: string
  readonly [key: string]: unknown
}

export interface HostFormInfo {
  readonly id: string
  readonly sessionID?: string
  readonly title?: string
  readonly metadata?: Record<string, unknown>
  readonly fields?: readonly HostFormField[]
}

export interface HostFormState {
  readonly status: 'pending' | 'answered' | 'cancelled' | string
  readonly answer?: HostFormAnswer
  readonly message?: string
}

export interface HostFormDetail extends HostFormInfo {
  readonly state?: HostFormState
}

export interface HostFormListInput {
  readonly sessionID: string
}

export interface HostFormCreateInput {
  readonly sessionID: string
  readonly id?: string | null
  readonly title: string
  readonly metadata?: Record<string, unknown>
  readonly fields: readonly HostFormField[]
}

export interface HostFormGetInput {
  readonly sessionID: string
  readonly formID: string
}

export interface HostFormReplyInput {
  readonly sessionID: string
  readonly formID: string
  readonly answer: HostFormAnswer
}

export interface HostFormCancelInput {
  readonly sessionID: string
  readonly formID: string
  readonly message?: string
}

/**
 * `ctx.session.form` as wired by the 2.6 promise plugin adapter. The 2.6 contract
 * names the read/reply methods `get` and `reply`; `read`/`answer` are accepted as
 * optional aliases so callers can also match the prose/spec vocabulary.
 */
export interface HostFormApi {
  readonly list?: (input: HostFormListInput) => Promise<readonly HostFormInfo[]>
  readonly create?: (input: HostFormCreateInput) => Promise<HostFormInfo>
  readonly get?: (input: HostFormGetInput) => Promise<HostFormDetail>
  readonly reply?: (input: HostFormReplyInput) => Promise<void>
  readonly cancel?: (input: HostFormCancelInput) => Promise<void>
  readonly read?: (input: HostFormGetInput) => Promise<HostFormDetail>
  readonly answer?: (input: HostFormReplyInput) => Promise<void>
}

// ─── session `experimental.step` hook (OpenCode 2.6+) ───────────────────

export interface HostStepHookEvent {
  readonly sessionID?: string
  /** First step since new input started work after the session went idle. */
  readonly first?: boolean
  readonly messages?: readonly {
    readonly text?: string
    readonly description?: string
    readonly metadata?: Record<string, unknown>
  }[]
}

export interface HostSessionHookRegistrar {
  readonly hook?: (
    name: string,
    handler: (event: unknown) => void | Promise<void>,
    options?: unknown,
  ) => Promise<unknown> | unknown
}

// ─── context.tool.call (tool execution context, OpenCode 2.6+) ──────────

/**
 * `context.tool` on the TOOL EXECUTION context (2.6 `Tool.Context`), i.e. the
 * `context` argument of a registered tool's `execute(input, context)`. This is
 * the only surface that carries `tool.call`; plugin setup `ctx.tool` is the
 * `ToolDomain` (`transform`/`reload`/`list`/`hook`) and hook events carry no
 * execution context.
 */
export interface HostToolCalls {
  /** Calls another registered tool with the same validation, hooks and permissions. */
  readonly call?: (name: string, input: unknown) => unknown
}

/** Structural view of the 2.6 tool execution context (`Tool.Context`). */
export interface HostToolExecutionContext {
  readonly tool?: HostToolCalls
}

/** Structural view of the plugin setup `ctx.tool` domain (no `call`). */
export interface HostSetupToolDomain {
  readonly transform?: (cb: (draft: unknown) => void) => Promise<unknown> | unknown
  readonly reload?: () => Promise<unknown> | unknown
  readonly list?: () => Promise<unknown> | unknown
  readonly hook?: (name: string, handler: (event: unknown) => unknown, options?: unknown) => unknown
}

// ─── ctx.experimental.automation (OpenCode 2.6+) ────────────────────────

export interface HostAutomationInfo {
  readonly id: string
  readonly name?: string
  readonly status?: string
  readonly trigger?: Record<string, unknown>
  readonly action?: Record<string, unknown>
  readonly [key: string]: unknown
}

export interface HostAutomationApi {
  readonly create?: (input: Record<string, unknown>) => Promise<unknown> | unknown
  readonly list?: (input?: Record<string, unknown>) => Promise<unknown> | unknown
  readonly delete?: (input: { readonly automationID: string }) => Promise<unknown> | unknown
  /** Present in the client API; not wired by the 2.6 plugin adapter (check before calling). */
  readonly update?: (input: Record<string, unknown>) => Promise<unknown> | unknown
}

// ─── plugin tool options.codemode (OpenCode 2.6+) ───────────────────────

export interface HostToolCodemodeOptions {
  readonly pinned?: boolean
  readonly description?: string
  readonly input?: unknown
  readonly output?: unknown
  /** Safe to interrupt at a Code Mode suspend and re-run with the same key. */
  readonly idempotent?: boolean
}

export interface HostToolOptions {
  readonly namespace?: string
  readonly permission?: string
  /** Boolean or object; legacy hosts ignore it. */
  readonly codemode?: boolean | HostToolCodemodeOptions
  /** @deprecated Use `codemode.pinned` (2.6). */
  readonly pinned?: boolean
}

// ─── model.list / host model catalog ────────────────────────────────────

export interface HostModelLimit {
  readonly context?: number
  readonly input?: number
  readonly output?: number
}

export interface HostModelInfo {
  readonly id?: string
  readonly providerID?: string
  readonly name?: string
  readonly limit?: HostModelLimit
  readonly capabilities?: Record<string, unknown>
  readonly input?: readonly string[] | Record<string, unknown>
  readonly cost?: Record<string, unknown>
  readonly enabled?: boolean
  readonly status?: string
  readonly [key: string]: unknown
}

export interface HostModelCatalogApi {
  readonly list?: (input?: unknown) => Promise<unknown> | unknown
}

// ─── Host.Entrypoints / GUI format (OpenCode 2.6) ───────────────────────

export type HostGuiEntrypoint =
  | {
      /** Psychoscript GUI plugin directory identified by its `plugin.toml` manifest file URL. */
      readonly format: 'psychoscript'
      readonly manifest: string
    }
  | {
      /** Legacy Electron CommonJS GUI bundle (`.cjs` or `.js`) file URL. */
      readonly format: 'legacy-cjs'
      readonly file: string
    }

export interface HostEntrypoints {
  readonly server?: string
  readonly tui?: string
  readonly rpc?: string
  readonly gui?: HostGuiEntrypoint
  /** Diagnostic message when a declared `./gui-experimental` export is invalid/unsupported. */
  readonly guiError?: string
}

// ─── combined plugin-context capability surface ─────────────────────────

export interface HostSessionCapability extends HostSessionHookRegistrar {
  readonly form?: HostFormApi
  readonly messages?: unknown
  readonly interrupt?: (input: { readonly sessionID?: string }) => unknown
}

export interface HostExperimentalCapability {
  readonly automation?: HostAutomationApi
  /** Presence marker accepted when a host advertises the step hook explicitly. */
  readonly step?: unknown
}

export interface HostPluginCapabilityContext {
  readonly app?: HostAppInfo
  readonly session?: HostSessionCapability
  readonly tool?: HostSetupToolDomain & { readonly [key: string]: unknown }
  readonly model?: HostModelCatalogApi
  readonly experimental?: HostExperimentalCapability
}

// ─── defensive reads & presence helpers ─────────────────────────────────

function safeRecord(value: unknown): Record<string, unknown> | undefined {
  try {
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

function safeGet(record: Record<string, unknown> | undefined, key: string): unknown {
  if (record === undefined) return undefined
  try {
    return record[key]
  } catch {
    return undefined
  }
}

function safePath(ctx: unknown, ...keys: readonly string[]): unknown {
  let current: unknown = ctx
  for (const key of keys) {
    const record = safeRecord(current)
    if (record === undefined) return undefined
    current = safeGet(record, key)
  }
  return current
}

function isFunction(value: unknown): boolean {
  return typeof value === 'function'
}

function parseHostVersion(value: unknown): readonly [number, number, number] | undefined {
  if (typeof value !== 'string') return undefined
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(value.trim())
  if (match === null) return undefined
  const [major, minor, patch] = match.slice(1, 4).map(Number)
  if (major === undefined || minor === undefined || patch === undefined) return undefined
  return [major, minor, patch]
}

function versionAtLeast(
  version: readonly [number, number, number],
  minimum: readonly [number, number, number],
): boolean {
  for (let index = 0; index < 3; index += 1) {
    const current = version[index] ?? 0
    const floor = minimum[index] ?? 0
    if (current !== floor) return current > floor
  }
  return true
}

function hasExplicitStepMarker(ctx: unknown): boolean {
  for (const marker of [safePath(ctx, 'experimental', 'step'), safePath(ctx, 'session', 'step')]) {
    if (marker !== undefined && marker !== null && marker !== false) return true
  }
  const hooks = safePath(ctx, 'session', 'hooks')
  if (Array.isArray(hooks)) return hooks.includes('experimental.step')
  const hookRecord = safeRecord(hooks)
  if (hookRecord === undefined) return false
  const entry = safeGet(hookRecord, 'experimental.step')
  return entry !== undefined && entry !== null && entry !== false
}

/**
 * True when `ctx.session.form` carries the 2.6 form API surface
 * (`list`, `create`, `cancel`, plus `get|read` and `reply|answer`).
 */
export function hasForm(ctx: unknown): boolean {
  const form = safeRecord(safePath(ctx, 'session', 'form'))
  if (form === undefined) return false
  const hasList = isFunction(safeGet(form, 'list'))
  const hasCreate = isFunction(safeGet(form, 'create'))
  const hasCancel = isFunction(safeGet(form, 'cancel'))
  const hasRead = isFunction(safeGet(form, 'get')) || isFunction(safeGet(form, 'read'))
  const hasAnswer = isFunction(safeGet(form, 'reply')) || isFunction(safeGet(form, 'answer'))
  return hasList && hasCreate && hasCancel && hasRead && hasAnswer
}

/**
 * True when the context can register the 2.6 `experimental.step` session hook.
 *
 * The host types the step hook only as a hook NAME on `session.hook`, not as a
 * capability object, so presence is inferred from an explicit marker when one is
 * exposed, otherwise from the host-reported `app.version >= 2.6.0`. Unknown
 * versions fail to `false`.
 */
export function hasStepHook(ctx: unknown): boolean {
  if (!isFunction(safePath(ctx, 'session', 'hook'))) return false
  if (hasExplicitStepMarker(ctx)) return true
  const version = parseHostVersion(safePath(ctx, 'app', 'version'))
  return version !== undefined && versionAtLeast(version, [2, 6, 0])
}

/**
 * True when `ctx.experimental.automation` exposes the methods the 2.6 plugin
 * adapter actually wires (`create`, `list`, `delete`). `update` is typed but
 * checked at the call site because the 2.6.0 plugin adapter does not pass it.
 */
export function hasAutomation(ctx: unknown): boolean {
  const automation = safeRecord(safePath(ctx, 'experimental', 'automation'))
  if (automation === undefined) return false
  return ['create', 'list', 'delete'].every((name) => isFunction(safeGet(automation, name)))
}

/**
 * True when a TOOL EXECUTION context exposes `context.tool.call(name, input)`.
 * Probe the execution context passed to `execute(input, context)` — never the
 * plugin setup `ctx.tool` (`ToolDomain`) or a hook event.
 */
export function hasToolCall(ctx: unknown): boolean {
  return isFunction(safePath(ctx, 'tool', 'call'))
}

/** True when the host exposes a callable model catalog via `ctx.model.list`. */
export function hasModelCatalog(ctx: unknown): boolean {
  return isFunction(safePath(ctx, 'model', 'list'))
}
