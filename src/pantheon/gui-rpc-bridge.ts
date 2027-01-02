/**
 * Pantheon server-part RPC bridge for the Psychoscript Cockpit GUI
 * (`C1b-RPC`; deepwork `opencode-v26-alignment`).
 *
 * VERIFIED SERVER CONTRACT (`@opencode/plugin@2.6.x` promise types + adapter,
 * OpenCode `v2.6.7` binary embeds `Plugin.Rpc.fromEffect` / `Rpc.register`):
 * - the server plugin receives `context.rpc` built via
 *   `Object.assign(clientFn, { register })` (`typeof context.rpc === 'function'`,
 *   or an object carrying `register` in test doubles), where
 *   `register(definition, handlers): Promise<Registration>` and `Registration`
 *   exposes `dispose()`.
 * - `Rpc` maintains an independent registry per `Location` (`directory`), so
 *   registrations are tracked per normalized workspace directory rather than
 *   through a process-wide singleton.
 * - a definition is `Rpc.PortableDefinition` (`@opencode/schema/rpc`):
 *   `{ id, methods: { [name]: { input, output, errors? } }, events: {} }`,
 *   where `input`/`output` are StandardSchemaV1 or plain JSON Schema objects.
 *   `Rpc.define(definition)` only validates reserved `rpc.*` error names and
 *   returns the same object, so constructing the portable definition directly
 *   keeps this module dependency-free.
 * - a handler is `(input, context) => Promise<output>`.
 *
 * CLIENT CONTRACT (`src/plugins/tui/gui/bridge.js`):
 * - `Server.RpcAsync("pantheon.bridge", method, input, { directory })` calls
 *   one of the server handlers: `snapshot`, `postBoardMessage`,
 *   `saveSettings`, `readSettings`, `applySettings`, `runAction`,
 *   `controlMission`, `providerUsage`.
 * - this module returns the portable envelope `{ ok: true, status, json }` or
 *   `{ ok: false, status, error }`. On OpenCode `v2.6.7`, the server HTTP RPC
 *   handler wraps handler output as `{ output: <handlerReturn> }` and the
 *   Desktop host returns `{ ok, status, json: { output: <handlerReturn> }, text, error }`,
 *   which `bridge.js` unwraps.
 *
 * SECURITY POSTURE:
 * - feature-detected: on hosts without `context.rpc.register` registration is a
 *   no-op (legacy hosts keep working, no throw). This module performs no
 *   explicit I/O at import; note that it imports `cockpit-http.ts`, whose
 *   module init reads `package.json` for its version constant.
 * - `snapshot` reuses `buildHeadlessSnapshot` (redacted unless `full === true`).
 * - `postBoardMessage` validates and delegates to `appendBoardMessage`; sender
 *   is fixed to `user` (the client cannot spoof `from`).
 * - `saveSettings` accepts only the Cockpit GUI allowlist (`tab`, `locale`,
 *   `full`), validates shapes, and persists through the host plugin storage
 *   domain (`context.storage.get/set`). Unknown keys are rejected.
 * - Schema and handler agree on trimmed values: `postBoardMessage` rejects
 *   untrimmed `body`/`channel` (the window client trims before sending), so
 *   schema `maxLength`/`pattern` bounds apply to the exact strings the handler
 *   accepts. `read-memory-search.top_k` is relaxed at the schema layer
 *   (`exclusiveMinimum: 0`, no `maximum`); the handler clamps positive values
 *   to `[1, MAX_MEMORY_RESULTS]`.
 * - `runAction` enforces a server-side read-only allowlist
 *   (`read-artifact`, `read-memory-search`). Artifact reads are confined to
 *   the workspace root (`resolveSafeToolPath`) AND to the Pantheon artifact
 *   roots + `.md`/`.markdown` extension (same policy as the window client),
 *   checked on BOTH the requested path and the resolved realpath (intra-
 *   workspace symlinks cannot escape the artifact roots), opened once with
 *   `O_NOFOLLOW`, fstat-verified regular, non-hardlinked (`nlink === 1`) and
 *   size-capped, and read with a bounded fd read (no path re-open / TOCTOU).
 *   Memory search opens
 *   the unified store read-only (`DatabaseSync(..., { readOnly: true })`) and
 *   uses parameterized queries.
 * - `providerUsage` returns only numbers, times and fixed names; logins stay in
 *   `provider-usage.ts`, which sends each one to its own provider and nowhere else.
 * - every handler contains hostile getters, sync throws and rejected promises
 *   and returns a structured failure envelope — nothing throws to the host.
 *
 * @module pantheon/gui-rpc-bridge
 */

import { constants, existsSync, realpathSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ARTIFACT_FILE_EXTENSIONS, ARTIFACT_ROOTS } from '../plugins/tui/gui/paths.js'
import { enableAutomaticUpdates } from '../plugins/tui/src/enable-automatic-updates.ts'
import {
  pauseMission,
  readMission,
  requestMissionCancel,
  resumeMissionIfPausedAt,
} from '../plugins/tui/src/mission-state.ts'
import {
  appendBoardMessage as appendBoardMessageDefault,
  type BoardMessage,
  type BoardMessageTag,
  isBoardMessageTag,
} from './board-messages.ts'
import { buildHeadlessSnapshot, COCKPIT_SCHEMA } from './cockpit-http.ts'
import { recoverPendingEphemeralBatch } from './ephemeral-merge.ts'
import {
  applyGuiSettingsPatch,
  type GuiSettingsSnapshot,
  readGuiSettingsSnapshot,
} from './gui-settings-adapter.ts'
import { type ProviderUsageAnswer, providerUsageFor } from './provider-usage.ts'
import { resolveSafeToolPath, resolveSharedPantheonRoot } from './tool-context.ts'

export const GUI_RPC_ID = 'pantheon.bridge'
export const GUI_RPC_METHODS = Object.freeze([
  'snapshot',
  'postBoardMessage',
  'saveSettings',
  'readSettings',
  'applySettings',
  'runAction',
  'controlMission',
  'providerUsage',
] as const)
export const MISSION_COMMANDS = Object.freeze(['pause', 'resume', 'stop'] as const)
export const READ_ONLY_ACTIONS = Object.freeze(['read-artifact', 'read-memory-search'] as const)
export const GUI_SETTINGS_KEYS = Object.freeze(['tab', 'locale', 'full'] as const)
export const GUI_SETTINGS_STORAGE_KEY = 'pantheon.gui.settings'
export const MAX_BOARD_BODY_LENGTH = 8_000
export const MAX_ARTIFACT_PATH_LENGTH = 512
export const MAX_ARTIFACT_BYTES = 512 * 1024
export const MAX_MEMORY_QUERY_LENGTH = 256
export const MAX_MEMORY_RESULTS = 50
export const DEFAULT_MEMORY_RESULTS = 10
/**
 * Server-side artifact policy, re-exported from the canonical definition in
 * `src/plugins/tui/gui/paths.js` so the client guard and server-side RPC
 * boundary share a single source of truth.
 */
export { ARTIFACT_FILE_EXTENSIONS, ARTIFACT_ROOTS }
export const BOARD_TAGS = Object.freeze([
  'claim',
  'handoff',
  'question',
  'rebuttal',
  'consensus',
  'deadlock',
  'done',
  'blocker',
  'alert',
  'note',
] as const)

const VALID_TAB_VALUES = Object.freeze([
  'team',
  'board',
  'runs',
  'flightdeck',
  'artifacts',
  'settings',
] as const)
const VALID_LOCALE_VALUES = Object.freeze(['auto', 'en', 'pt'] as const)
const VALID_TABS: ReadonlySet<string> = new Set(VALID_TAB_VALUES)
const VALID_LOCALES: ReadonlySet<string> = new Set(VALID_LOCALE_VALUES)
const SAFE_CHANNEL_RE = /^[A-Za-z0-9._:-]{1,64}$/
const O_NOFOLLOW_FLAG = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0
function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}
const READ_ONLY_ACTION_SET: ReadonlySet<string> = new Set(READ_ONLY_ACTIONS)
const GUI_SETTINGS_KEY_SET: ReadonlySet<string> = new Set(GUI_SETTINGS_KEYS)
const SNAPSHOT_KEYS: ReadonlySet<string> = new Set(['full'])
const ALLOWED_APPLY_SETTINGS_KEYS: ReadonlySet<string> = new Set([
  'gates',
  'decisionRouter',
  'presets',
  'tui',
  'autonomy',
  'updates',
])
const MISSION_KEYS: ReadonlySet<string> = new Set(['command', 'sessionID'])
const STOP_WAIT_MS = 3_000
const SAFE_SESSION_RE = /^[A-Za-z0-9_-]{1,128}$/
const BOARD_KEYS: ReadonlySet<string> = new Set(['body', 'channel', 'tag'])
const RUN_ACTION_KEYS: ReadonlySet<string> = new Set(['action', 'input'])
const ARTIFACT_KEYS: ReadonlySet<string> = new Set(['path'])
const MEMORY_SEARCH_KEYS: ReadonlySet<string> = new Set(['query', 'namespace', 'top_k'])
const NOT_EXPIRED_SQL = '(expires_at IS NULL OR expires_at > ?)'

export interface RpcEnvelopeSuccess {
  readonly ok: true
  readonly status: number
  readonly json: unknown
}
export interface RpcEnvelopeFailure {
  readonly ok: false
  readonly status: number
  readonly error: string
}
export type RpcEnvelope = RpcEnvelopeSuccess | RpcEnvelopeFailure

export interface GuiRpcMethodDefinition {
  readonly input: Record<string, unknown>
  readonly output: Record<string, unknown>
}

export interface GuiRpcDefinition {
  readonly id: string
  readonly methods: Readonly<Record<string, GuiRpcMethodDefinition>>
  readonly events: Readonly<Record<string, never>>
}

export interface GuiSettingsStore {
  get(): Promise<unknown> | unknown
  set(value: Record<string, unknown>): Promise<void> | void
}

export interface MemorySearchInput {
  readonly query: string
  readonly namespace?: string
  readonly limit: number
}

export interface MemorySearchHit {
  readonly namespace: string
  readonly key: string
  readonly value: string
  readonly metadata: string | null
  readonly created_at: string
  readonly score?: number
}

export interface MemorySearchResult {
  readonly count: number
  readonly results: readonly MemorySearchHit[]
}

export type GuiRpcHandler = (input: unknown, context?: unknown) => Promise<RpcEnvelope>

export interface GuiRpcHandlers {
  readonly snapshot: GuiRpcHandler
  readonly postBoardMessage: GuiRpcHandler
  readonly saveSettings: GuiRpcHandler
  readonly readSettings: GuiRpcHandler
  readonly applySettings: GuiRpcHandler
  readonly runAction: GuiRpcHandler
  readonly controlMission: GuiRpcHandler
  readonly providerUsage: GuiRpcHandler
}

export interface GuiRpcHandlerDependencies {
  readonly workspaceDir: string
  readonly settingsStore?: GuiSettingsStore
  readonly enableAutomaticUpdates?: (workspaceDir: string) => Promise<void>
  readonly readSettings?: (
    workspaceDir: string,
  ) => Promise<GuiSettingsSnapshot> | GuiSettingsSnapshot
  readonly applySettings?: (
    workspaceDir: string,
    patch: unknown,
  ) =>
    | Promise<{ ok: true; snapshot: GuiSettingsSnapshot } | { ok: false; error: string }>
    | { ok: true; snapshot: GuiSettingsSnapshot }
    | { ok: false; error: string }
  readonly buildSnapshot?: (workspaceDir: string, options: { readonly full?: boolean }) => unknown
  readonly appendBoardMessage?: (
    workspaceDir: string,
    input: {
      readonly from: string
      readonly body: string
      readonly channel?: string
      readonly tag?: BoardMessageTag
    },
  ) => Promise<BoardMessage> | BoardMessage
  readonly searchMemory?: (
    workspaceDir: string,
    input: MemorySearchInput,
  ) => Promise<MemorySearchResult> | MemorySearchResult
  readonly providerUsage?: () => Promise<ProviderUsageAnswer>
}

export interface GuiRpcBridgeHandle {
  readonly registered: boolean
  readonly reason?: string
  readonly definition?: GuiRpcDefinition
  readonly handlers?: GuiRpcHandlers
  readonly dispose: () => Promise<void>
}

type FieldRead = { readonly ok: true; readonly value: unknown } | { readonly ok: false }
type KeyCheck = 'ok' | 'hostile' | 'unknown'

function okEnvelope(json: unknown): RpcEnvelopeSuccess {
  return { ok: true, status: 200, json }
}

function errorEnvelope(status: number, error: string): RpcEnvelopeFailure {
  return { ok: false, status, error }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  try {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  } catch {
    return false
  }
}

function ownKeys(record: Record<string, unknown>): readonly string[] | undefined {
  try {
    return Object.keys(record)
  } catch {
    return undefined
  }
}

function readField(record: Record<string, unknown>, key: string): FieldRead {
  try {
    return { ok: true, value: record[key] }
  } catch {
    return { ok: false }
  }
}

function checkKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>): KeyCheck {
  const keys = ownKeys(record)
  if (keys === undefined) return 'hostile'
  for (const key of keys) {
    if (!allowed.has(key)) return 'unknown'
  }
  return 'ok'
}

function isErrno(error: unknown, code: string): boolean {
  try {
    return (
      typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code
    )
  } catch {
    return false
  }
}

/**
 * Portable JSON-Schema RPC definition for `pantheon.bridge`.
 *
 * Kept as a fresh plain object per registration session (portable definitions
 * are validated by `Rpc.register`; no runtime dependency on `@opencode/schema`).
 */
export function createGuiRpcDefinition(): GuiRpcDefinition {
  const artifactInputSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['path'],
    properties: {
      path: { type: 'string', minLength: 1, maxLength: MAX_ARTIFACT_PATH_LENGTH },
    },
  }
  const memoryInputSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['query'],
    properties: {
      query: { type: 'string', minLength: 1, maxLength: MAX_MEMORY_QUERY_LENGTH },
      namespace: { type: 'string', maxLength: 128 },
      // Handler clamps positive values to [1, MAX_MEMORY_RESULTS].
      top_k: { type: 'number', exclusiveMinimum: 0 },
    },
  }
  return {
    id: GUI_RPC_ID,
    methods: {
      snapshot: {
        input: {
          type: 'object',
          properties: { full: { type: 'boolean' } },
          additionalProperties: false,
        },
        output: { type: 'object' },
      },
      postBoardMessage: {
        input: {
          type: 'object',
          properties: {
            // Must already be trimmed (first/last char non-whitespace), matching
            // the handler's trimmed-value contract.
            body: {
              type: 'string',
              minLength: 1,
              maxLength: MAX_BOARD_BODY_LENGTH,
              pattern: '^\\S(?:[\\s\\S]*\\S)?$',
            },
            channel: {
              type: 'string',
              maxLength: 64,
              pattern: '^[A-Za-z0-9._:-]+$',
            },
            tag: { type: 'string', enum: [...BOARD_TAGS] },
          },
          required: ['body'],
          additionalProperties: false,
        },
        output: { type: 'object' },
      },
      saveSettings: {
        input: {
          type: 'object',
          properties: {
            tab: { type: 'string', enum: [...VALID_TAB_VALUES] },
            locale: { type: 'string', enum: [...VALID_LOCALE_VALUES] },
            full: { type: 'boolean' },
          },
          additionalProperties: false,
          minProperties: 1,
        },
        output: { type: 'object' },
      },
      readSettings: {
        input: {
          type: 'object',
          additionalProperties: false,
        },
        output: { type: 'object' },
      },
      applySettings: {
        input: {
          type: 'object',
          properties: {
            gates: { type: 'object' },
            decisionRouter: { type: 'object' },
            presets: { type: 'object' },
            tui: { type: 'object' },
            autonomy: { type: 'object' },
            updates: { type: 'object' },
          },
          additionalProperties: false,
          minProperties: 1,
        },
        output: { type: 'object' },
      },
      runAction: {
        input: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: [...READ_ONLY_ACTIONS] },
            input: { type: 'object' },
          },
          required: ['action', 'input'],
          additionalProperties: false,
          oneOf: [
            {
              properties: {
                action: { type: 'string', enum: ['read-artifact'] },
                input: artifactInputSchema,
              },
            },
            {
              properties: {
                action: { type: 'string', enum: ['read-memory-search'] },
                input: memoryInputSchema,
              },
            },
          ],
        },
        output: { type: 'object' },
      },
      controlMission: {
        input: {
          type: 'object',
          properties: {
            command: { type: 'string', enum: [...MISSION_COMMANDS] },
            // OpenCode 2.6 rejects RPC schema patterns before dispatch.
            // The handler applies SAFE_SESSION_RE to every supplied ID.
            sessionID: { type: 'string', maxLength: 128 },
          },
          required: ['command'],
          additionalProperties: false,
        },
        output: { type: 'object' },
      },
      providerUsage: {
        input: {
          type: 'object',
          additionalProperties: false,
        },
        output: { type: 'object' },
      },
    },
    events: {},
  }
}

function createSnapshotHandler(deps: GuiRpcHandlerDependencies): GuiRpcHandler {
  const buildSnapshot = deps.buildSnapshot ?? ((dir, opts) => buildHeadlessSnapshot(dir, opts))
  return async (rawInput: unknown): Promise<RpcEnvelope> => {
    try {
      let full = false
      if (rawInput !== undefined && rawInput !== null) {
        if (!isRecord(rawInput)) return errorEnvelope(400, 'invalid_input')
        const keys = checkKeys(rawInput, SNAPSHOT_KEYS)
        if (keys !== 'ok') return errorEnvelope(400, 'invalid_input')
        const own = ownKeys(rawInput) ?? []
        if (own.includes('full')) {
          const read = readField(rawInput, 'full')
          if (!read.ok) return errorEnvelope(400, 'invalid_input')
          if (read.value !== undefined && typeof read.value !== 'boolean') {
            return errorEnvelope(400, 'invalid_input')
          }
          full = read.value === true
        }
      }
      const snapshot = buildSnapshot(deps.workspaceDir, { full })
      if (!isRecord(snapshot)) return errorEnvelope(500, 'snapshot_failed')
      return okEnvelope(snapshot)
    } catch {
      return errorEnvelope(500, 'snapshot_failed')
    }
  }
}

function createPostBoardMessageHandler(deps: GuiRpcHandlerDependencies): GuiRpcHandler {
  const append = deps.appendBoardMessage ?? appendBoardMessageDefault
  return async (rawInput: unknown): Promise<RpcEnvelope> => {
    try {
      if (!isRecord(rawInput)) return errorEnvelope(400, 'invalid_input')
      if (checkKeys(rawInput, BOARD_KEYS) !== 'ok') return errorEnvelope(400, 'invalid_input')
      const keys = ownKeys(rawInput) ?? []
      const bodyRead = readField(rawInput, 'body')
      if (!bodyRead.ok || typeof bodyRead.value !== 'string') {
        return errorEnvelope(400, 'invalid_input')
      }
      // Schema and handler agree: values must already be trimmed (the window
      // client trims before sending), so schema bounds match the handler.
      const body = bodyRead.value
      if (body.length === 0 || body.length > MAX_BOARD_BODY_LENGTH || body !== body.trim()) {
        return errorEnvelope(400, 'invalid_input')
      }
      let channel: string | undefined
      if (keys.includes('channel')) {
        const channelRead = readField(rawInput, 'channel')
        if (!channelRead.ok) return errorEnvelope(400, 'invalid_input')
        if (channelRead.value !== undefined) {
          if (typeof channelRead.value !== 'string') return errorEnvelope(400, 'invalid_input')
          if (
            channelRead.value !== channelRead.value.trim() ||
            !SAFE_CHANNEL_RE.test(channelRead.value)
          ) {
            return errorEnvelope(400, 'invalid_input')
          }
          channel = channelRead.value
        }
      }
      let tag: BoardMessageTag | undefined
      if (keys.includes('tag')) {
        const tagRead = readField(rawInput, 'tag')
        if (!tagRead.ok) return errorEnvelope(400, 'invalid_input')
        if (tagRead.value !== undefined) {
          if (!isBoardMessageTag(tagRead.value)) return errorEnvelope(400, 'invalid_input')
          tag = tagRead.value
        }
      }
      const message = await append(deps.workspaceDir, {
        from: 'user',
        body,
        ...(channel === undefined ? {} : { channel }),
        ...(tag === undefined ? {} : { tag }),
      })
      return okEnvelope({ ok: true, message })
    } catch {
      return errorEnvelope(500, 'board_write_failed')
    }
  }
}

function validatePatchValue(
  key: string,
  value: unknown,
): { readonly ok: true; readonly value: string | boolean } | { readonly ok: false } {
  if (key === 'tab') {
    if (typeof value !== 'string' || !VALID_TABS.has(value)) return { ok: false }
    return { ok: true, value }
  }
  if (key === 'locale') {
    if (typeof value !== 'string' || !VALID_LOCALES.has(value)) return { ok: false }
    return { ok: true, value }
  }
  if (key === 'full') {
    if (typeof value !== 'boolean') return { ok: false }
    return { ok: true, value }
  }
  return { ok: false }
}

function sanitizeStoredSettings(stored: Record<string, unknown>): Record<string, string | boolean> {
  const sanitized: Record<string, string | boolean> = {}
  const keys = ownKeys(stored)
  if (keys === undefined) return sanitized
  for (const key of GUI_SETTINGS_KEYS) {
    if (!keys.includes(key)) continue
    const read = readField(stored, key)
    if (!read.ok) continue
    const checked = validatePatchValue(key, read.value)
    if (checked.ok) sanitized[key] = checked.value
  }
  return sanitized
}

function createSaveSettingsHandler(deps: GuiRpcHandlerDependencies): GuiRpcHandler {
  return async (rawInput: unknown): Promise<RpcEnvelope> => {
    try {
      if (!isRecord(rawInput)) return errorEnvelope(400, 'invalid_input')
      if (checkKeys(rawInput, GUI_SETTINGS_KEY_SET) !== 'ok') {
        return errorEnvelope(400, 'unknown_setting_key')
      }
      const keys = ownKeys(rawInput) ?? []
      if (keys.length === 0) return errorEnvelope(400, 'invalid_input')
      const patch: Record<string, string | boolean> = {}
      for (const key of keys) {
        const read = readField(rawInput, key)
        if (!read.ok) return errorEnvelope(400, 'invalid_input')
        const checked = validatePatchValue(key, read.value)
        if (!checked.ok) return errorEnvelope(400, 'invalid_input')
        patch[key] = checked.value
      }
      if (deps.settingsStore === undefined) {
        return errorEnvelope(503, 'settings_store_unavailable')
      }
      let stored: unknown
      try {
        stored = await deps.settingsStore.get()
      } catch {
        return errorEnvelope(503, 'settings_store_unavailable')
      }
      const current = isRecord(stored) ? sanitizeStoredSettings(stored) : {}
      const next: Record<string, string | boolean> = { ...current, ...patch }
      try {
        await deps.settingsStore.set(next)
      } catch {
        return errorEnvelope(500, 'settings_save_failed')
      }
      return okEnvelope({ ok: true, settings: next })
    } catch {
      return errorEnvelope(500, 'settings_save_failed')
    }
  }
}

/** Strict prefix-boundary check on a normalized workspace-relative path. */
function isAllowedArtifactFilePath(normalized: string): boolean {
  if (!ARTIFACT_ROOTS.some((root) => normalized.startsWith(`${root}/`))) return false
  const lower = normalized.toLowerCase()
  return ARTIFACT_FILE_EXTENSIONS.some((extension) => lower.endsWith(extension))
}

/**
 * Workspace-relative POSIX path of a resolved target, or `undefined` when it
 * escapes the (realpath'd) workspace root. Used to re-apply the artifact root
 * policy to the RESOLVED target so intra-workspace symlinks cannot point an
 * allowed-root path at `.env`, arbitrary files, or other roots.
 */
function resolvedWorkspaceRelativePath(
  workspaceReal: string,
  resolved: string,
): string | undefined {
  const rel = relative(workspaceReal, resolved)
  if (rel.length === 0 || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return undefined
  }
  return rel.split(sep).join('/')
}

function parseArtifactPath(
  value: unknown,
):
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly status: number; readonly error: string } {
  if (typeof value !== 'string') return { ok: false, status: 400, error: 'invalid_input' }
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_ARTIFACT_PATH_LENGTH) {
    return { ok: false, status: 400, error: 'invalid_input' }
  }
  if (hasControlCharacters(trimmed)) return { ok: false, status: 400, error: 'invalid_input' }
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    trimmed.startsWith('~') ||
    /^[A-Za-z]:/.test(trimmed) ||
    trimmed.includes('\\')
  ) {
    return { ok: false, status: 403, error: 'path_denied' }
  }
  const parts = trimmed.split('/')
  if (parts.some((part) => part.length === 0 || part === '.' || part === '..')) {
    return { ok: false, status: 403, error: 'path_denied' }
  }
  const normalized = parts.join('/')
  if (!isAllowedArtifactFilePath(normalized)) {
    return { ok: false, status: 403, error: 'path_denied' }
  }
  return { ok: true, path: normalized }
}

type ArtifactReadResult =
  | {
      readonly ok: true
      readonly path: string
      readonly content: string
      readonly bytes: number
      readonly lineCount: number
    }
  | { readonly ok: false; readonly status: number; readonly error: string }

async function readArtifactFromWorkspace(
  workspaceDir: string,
  relativePath: string,
): Promise<ArtifactReadResult> {
  let workspaceReal: string
  try {
    workspaceReal = realpathSync(resolve(workspaceDir))
  } catch (error) {
    if (isErrno(error, 'ENOENT') || isErrno(error, 'ENOTDIR')) {
      return { ok: false, status: 500, error: 'workspace_unavailable' }
    }
    return { ok: false, status: 403, error: 'path_denied' }
  }
  let resolved: string
  try {
    resolved = resolveSafeToolPath(workspaceDir, relativePath)
  } catch (error) {
    if (isErrno(error, 'ENOENT') || isErrno(error, 'ENOTDIR')) {
      return { ok: false, status: 500, error: 'workspace_unavailable' }
    }
    return { ok: false, status: 403, error: 'path_denied' }
  }
  // Re-apply the artifact root + extension policy to the RESOLVED target
  // (resolveSafeToolPath realpaths existing files), so an intra-workspace
  // symlink under an allowed root cannot point at `.env`, another root, or a
  // non-markdown file. Reject before ever opening the target.
  const resolvedRelative = resolvedWorkspaceRelativePath(workspaceReal, resolved)
  if (resolvedRelative === undefined || !isAllowedArtifactFilePath(resolvedRelative)) {
    return { ok: false, status: 403, error: 'path_denied' }
  }
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    try {
      handle = await open(resolved, constants.O_RDONLY | O_NOFOLLOW_FLAG)
    } catch (error) {
      if (isErrno(error, 'ENOENT') || isErrno(error, 'ENOTDIR')) {
        return { ok: false, status: 404, error: 'artifact_not_found' }
      }
      return { ok: false, status: 403, error: 'path_denied' }
    }
    const info = await handle.stat()
    if (!info.isFile()) return { ok: false, status: 400, error: 'artifact_unreadable' }
    // Conservative hard-link defense: an artifact inside an allowed root that
    // is hard-linked to a secret file (e.g. `.env`) has nlink > 1 and is denied.
    if (info.nlink > 1) return { ok: false, status: 403, error: 'path_denied' }
    if (info.size > MAX_ARTIFACT_BYTES) {
      return { ok: false, status: 413, error: 'artifact_too_large' }
    }
    const buffer = Buffer.allocUnsafe(MAX_ARTIFACT_BYTES + 1)
    let total = 0
    while (total < buffer.length) {
      const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total)
      if (bytesRead === 0) break
      total += bytesRead
    }
    if (total > MAX_ARTIFACT_BYTES) {
      return { ok: false, status: 413, error: 'artifact_too_large' }
    }
    const content = buffer.subarray(0, total).toString('utf8')
    return {
      ok: true,
      path: relativePath,
      content,
      bytes: total,
      lineCount: content.length === 0 ? 0 : content.split(/\r?\n/).length,
    }
  } catch (error) {
    if (isErrno(error, 'ENOENT') || isErrno(error, 'ENOTDIR')) {
      return { ok: false, status: 404, error: 'artifact_not_found' }
    }
    return { ok: false, status: 403, error: 'path_denied' }
  } finally {
    try {
      await handle?.close()
    } catch {
      /* best-effort close */
    }
  }
}

function parseMemorySearchInput(
  rawInput: Record<string, unknown>,
): { readonly ok: true; readonly input: MemorySearchInput } | { readonly ok: false } {
  if (checkKeys(rawInput, MEMORY_SEARCH_KEYS) !== 'ok') return { ok: false }
  const keys = ownKeys(rawInput) ?? []
  if (!keys.includes('query')) return { ok: false }
  const queryRead = readField(rawInput, 'query')
  if (!queryRead.ok || typeof queryRead.value !== 'string') return { ok: false }
  const query = queryRead.value.trim()
  if (query.length === 0 || query.length > MAX_MEMORY_QUERY_LENGTH) return { ok: false }
  let namespace: string | undefined
  if (keys.includes('namespace')) {
    const read = readField(rawInput, 'namespace')
    if (!read.ok) return { ok: false }
    if (read.value !== undefined) {
      if (typeof read.value !== 'string') return { ok: false }
      const trimmed = read.value.trim()
      if (trimmed.length > 128 || hasControlCharacters(trimmed)) return { ok: false }
      if (trimmed.length > 0) namespace = trimmed
    }
  }
  let limit = DEFAULT_MEMORY_RESULTS
  if (keys.includes('top_k')) {
    const read = readField(rawInput, 'top_k')
    if (!read.ok) return { ok: false }
    if (read.value !== undefined) {
      if (typeof read.value !== 'number' || !Number.isFinite(read.value) || read.value <= 0) {
        return { ok: false }
      }
      limit = Math.min(Math.max(Math.floor(read.value), 1), MAX_MEMORY_RESULTS)
    }
  }
  return {
    ok: true,
    input: { query, limit, ...(namespace === undefined ? {} : { namespace }) },
  }
}

function searchLocalMemory(workspaceDir: string, input: MemorySearchInput): MemorySearchResult {
  const sharedRoot = resolveSharedPantheonRoot(workspaceDir)
  const dbPath = join(sharedRoot, '.pantheon', 'memory', 'memory.db')
  if (!existsSync(dbPath)) return { count: 0, results: [] }

  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const nowIso = new Date().toISOString()
    const tokens = input.query
      .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
      .trim()
      .split(/\s+/)
      .filter((token) => token.length >= 2)

    let rows: Record<string, unknown>[] = []
    let matchedFts = false
    if (tokens.length > 0) {
      try {
        const ftsExpr = tokens.map((token) => `"${token.replace(/"/g, '""')}"*`).join(' OR ')
        let ftsSql = `
          SELECT m.namespace, m.key, m.value, m.metadata, m.created_at, bm25(memories_fts) AS score
          FROM memories_fts
          JOIN memories m ON m.id = memories_fts.rowid
          WHERE memories_fts MATCH ? AND (m.expires_at IS NULL OR m.expires_at > ?)
        `
        const ftsParams: Array<string | number> = [ftsExpr, nowIso]
        if (input.namespace !== undefined) {
          ftsSql += ' AND m.namespace = ?'
          ftsParams.push(input.namespace)
        }
        ftsSql += ' ORDER BY score LIMIT ?'
        ftsParams.push(input.limit)
        rows = db.prepare(ftsSql).all(...ftsParams) as Record<string, unknown>[]
        if (rows.length > 0) matchedFts = true
      } catch {
        /* fallback to LIKE below */
      }
    }

    if (!matchedFts) {
      const escaped = input.query.replace(/[\\%_]/g, '\\$&')
      let sql = `
        SELECT namespace, key, value, metadata, created_at
        FROM memories
        WHERE (value LIKE ? ESCAPE '\\' OR key LIKE ? ESCAPE '\\')
          AND ${NOT_EXPIRED_SQL}
      `
      const params: Array<string | number> = [`%${escaped}%`, `%${escaped}%`, nowIso]
      if (input.namespace !== undefined) {
        sql += ' AND namespace = ?'
        params.push(input.namespace)
      }
      sql += ' ORDER BY id DESC LIMIT ?'
      params.push(input.limit)
      rows = db.prepare(sql).all(...params) as Record<string, unknown>[]
    }

    const results: MemorySearchHit[] = rows.map((row) => ({
      namespace: typeof row.namespace === 'string' ? row.namespace : '',
      key: typeof row.key === 'string' ? row.key : '',
      value: typeof row.value === 'string' ? row.value : '',
      metadata: typeof row.metadata === 'string' ? row.metadata : null,
      created_at: typeof row.created_at === 'string' ? row.created_at : '',
      ...(typeof row.score === 'number' ? { score: row.score } : {}),
    }))
    return { count: results.length, results }
  } finally {
    try {
      db?.close()
    } catch {
      /* best-effort close */
    }
  }
}

function createRunActionHandler(deps: GuiRpcHandlerDependencies): GuiRpcHandler {
  const searchMemory = deps.searchMemory ?? searchLocalMemory
  return async (rawInput: unknown): Promise<RpcEnvelope> => {
    try {
      if (!isRecord(rawInput)) return errorEnvelope(400, 'invalid_input')
      if (checkKeys(rawInput, RUN_ACTION_KEYS) !== 'ok') {
        return errorEnvelope(400, 'invalid_input')
      }
      const keys = ownKeys(rawInput) ?? []
      const actionRead = readField(rawInput, 'action')
      if (!actionRead.ok || typeof actionRead.value !== 'string') {
        return errorEnvelope(400, 'invalid_input')
      }
      const action = actionRead.value
      if (!READ_ONLY_ACTION_SET.has(action)) {
        return errorEnvelope(403, 'action_not_allowed')
      }
      let inner: Record<string, unknown> = {}
      if (keys.includes('input')) {
        const inputRead = readField(rawInput, 'input')
        if (!inputRead.ok) return errorEnvelope(400, 'invalid_input')
        if (inputRead.value !== undefined) {
          if (!isRecord(inputRead.value)) return errorEnvelope(400, 'invalid_input')
          inner = inputRead.value
        }
      }

      if (action === 'read-artifact') {
        if (checkKeys(inner, ARTIFACT_KEYS) !== 'ok') return errorEnvelope(400, 'invalid_input')
        const innerKeys = ownKeys(inner) ?? []
        if (!innerKeys.includes('path')) return errorEnvelope(400, 'invalid_input')
        const pathRead = readField(inner, 'path')
        if (!pathRead.ok) return errorEnvelope(400, 'invalid_input')
        const parsed = parseArtifactPath(pathRead.value)
        if (!parsed.ok) return errorEnvelope(parsed.status, parsed.error)
        const artifact = await readArtifactFromWorkspace(deps.workspaceDir, parsed.path)
        if (!artifact.ok) return errorEnvelope(artifact.status, artifact.error)
        return okEnvelope({
          ok: true,
          path: artifact.path,
          content: artifact.content,
          bytes: artifact.bytes,
          lineCount: artifact.lineCount,
        })
      }

      if (action === 'read-memory-search') {
        const parsed = parseMemorySearchInput(inner)
        if (!parsed.ok) return errorEnvelope(400, 'invalid_input')
        let result: MemorySearchResult
        try {
          result = await searchMemory(deps.workspaceDir, parsed.input)
        } catch {
          return errorEnvelope(500, 'memory_search_failed')
        }
        if (
          !isRecord(result) ||
          typeof result.count !== 'number' ||
          !Array.isArray(result.results)
        ) {
          return errorEnvelope(500, 'memory_search_failed')
        }
        return okEnvelope({ ok: true, count: result.count, results: result.results })
      }

      return errorEnvelope(403, 'action_not_allowed')
    } catch {
      return errorEnvelope(500, 'action_failed')
    }
  }
}

/** Pause, resume or stop the workers. The server's mission control carries a stop out. */
function createControlMissionHandler(deps: GuiRpcHandlerDependencies): GuiRpcHandler {
  return async (rawInput: unknown): Promise<RpcEnvelope> => {
    if (!isRecord(rawInput) || checkKeys(rawInput, MISSION_KEYS) !== 'ok') {
      return errorEnvelope(400, 'invalid_input')
    }
    const command = readField(rawInput, 'command')
    const session = readField(rawInput, 'sessionID')
    const sessionID = session.ok ? session.value : undefined
    if (sessionID !== undefined) {
      if (typeof sessionID !== 'string' || !SAFE_SESSION_RE.test(sessionID)) {
        return errorEnvelope(400, 'invalid_input')
      }
    }
    const root = resolveSharedPantheonRoot(deps.workspaceDir)
    try {
      if (command.ok && command.value === 'pause') pauseMission(root, 'user')
      else if (command.ok && command.value === 'resume') {
        const pausedAt = readMission(root).paused?.at
        if (!pausedAt) return okEnvelope({ ok: true })
        // Resolve a durable batch checkpoint before allowing workers to start.
        // Recovery is scoped to this GUI's workspace and owns all ledger writes.
        const recovery = await recoverPendingEphemeralBatch(deps.workspaceDir)
        if (recovery.state === 'manual_recovery') {
          return errorEnvelope(409, 'pending_batch_manual_recovery')
        }
        if (!resumeMissionIfPausedAt(root, 'user', pausedAt)) {
          return errorEnvelope(409, 'mission_changed_during_resume')
        }
      } else if (command.ok && command.value === 'stop') {
        requestMissionCancel(root, 'user', sessionID)
        // Mission control picks it up within a second; answer with the result.
        const deadline = Date.now() + STOP_WAIT_MS
        while (readMission(root).cancel?.doneAt === undefined && Date.now() < deadline) {
          await new Promise((wake) => setTimeout(wake, 100))
        }
      } else return errorEnvelope(400, 'invalid_input')
      return okEnvelope({ ok: true })
    } catch {
      return errorEnvelope(500, 'mission_write_failed')
    }
  }
}

function wrapHandler(method: string, handler: GuiRpcHandler): GuiRpcHandler {
  return async (input: unknown, context?: unknown): Promise<RpcEnvelope> => {
    try {
      return await handler(input, context)
    } catch {
      return errorEnvelope(500, `${method}_failed`)
    }
  }
}

function createReadSettingsHandler(deps: GuiRpcHandlerDependencies): GuiRpcHandler {
  return async () => {
    const reader =
      deps.readSettings ?? ((workspaceDir: string) => readGuiSettingsSnapshot({ workspaceDir }))
    const snapshot = await reader(deps.workspaceDir)
    return okEnvelope(snapshot)
  }
}

function createApplySettingsHandler(deps: GuiRpcHandlerDependencies): GuiRpcHandler {
  return async (input: unknown) => {
    if (!isRecord(input)) {
      return errorEnvelope(400, 'invalid_settings_patch')
    }
    if (checkKeys(input, ALLOWED_APPLY_SETTINGS_KEYS) !== 'ok') {
      return errorEnvelope(400, 'invalid_settings_patch')
    }
    const keys = ownKeys(input) ?? []
    if (keys.length === 0) {
      return errorEnvelope(400, 'invalid_settings_patch')
    }
    const updates = input.updates
    if (isRecord(updates) && updates.action === 'enable-auto-update') {
      if (keys.length !== 1 || ownKeys(updates)?.length !== 1) {
        return errorEnvelope(400, 'invalid_settings_patch')
      }
      try {
        await (deps.enableAutomaticUpdates ?? enableAutomaticUpdates)(deps.workspaceDir)
      } catch {
        return errorEnvelope(502, 'automatic_update_setup_failed')
      }
      const reader =
        deps.readSettings ?? ((workspaceDir: string) => readGuiSettingsSnapshot({ workspaceDir }))
      return okEnvelope(await reader(deps.workspaceDir))
    }
    const applier =
      deps.applySettings ??
      ((workspaceDir: string, patch: unknown) => applyGuiSettingsPatch(patch, { workspaceDir }))
    const result = await applier(deps.workspaceDir, input)
    if (!result.ok) {
      return errorEnvelope(400, result.error)
    }
    return okEnvelope(result.snapshot)
  }
}

/** Build the server handlers. All dependencies are injectable for tests. */
export function createGuiRpcHandlers(deps: GuiRpcHandlerDependencies): GuiRpcHandlers {
  return {
    snapshot: wrapHandler('snapshot', createSnapshotHandler(deps)),
    postBoardMessage: wrapHandler('postBoardMessage', createPostBoardMessageHandler(deps)),
    saveSettings: wrapHandler('saveSettings', createSaveSettingsHandler(deps)),
    readSettings: wrapHandler('readSettings', createReadSettingsHandler(deps)),
    applySettings: wrapHandler('applySettings', createApplySettingsHandler(deps)),
    runAction: wrapHandler('runAction', createRunActionHandler(deps)),
    controlMission: wrapHandler('controlMission', createControlMissionHandler(deps)),
    providerUsage: wrapHandler('providerUsage', async () =>
      okEnvelope((await deps.providerUsage?.()) ?? { providers: [], pending: false }),
    ),
  }
}

type StorageLike = { get?: unknown; set?: unknown }

function settingsStoreFromContext(context: unknown): GuiSettingsStore | undefined {
  try {
    if (!isRecord(context)) return undefined
    const storage = context.storage
    if (!isRecord(storage)) return undefined
    const get = (storage as StorageLike).get
    const set = (storage as StorageLike).set
    if (typeof get !== 'function' || typeof set !== 'function') return undefined
    return {
      get: () =>
        (get as (this: unknown, key: string) => unknown).call(storage, GUI_SETTINGS_STORAGE_KEY),
      set: (value) => {
        ;(set as (this: unknown, key: string, value: unknown) => unknown).call(
          storage,
          GUI_SETTINGS_STORAGE_KEY,
          value,
        )
      },
    }
  } catch {
    return undefined
  }
}

type RpcRegisterLike = (definition: GuiRpcDefinition, handlers: GuiRpcHandlers) => unknown

function rpcRegisterFromContext(context: unknown): RpcRegisterLike | undefined {
  try {
    if (!isRecord(context)) return undefined
    const rpc = context.rpc
    // In OpenCode 2.6.x, `context.rpc` is created via `Object.assign(clientFn, { register })`,
    // so `typeof rpc === 'function'` on real hosts (and an object in test doubles).
    if ((typeof rpc !== 'object' && typeof rpc !== 'function') || rpc === null) return undefined
    const register = (rpc as { register?: unknown }).register
    if (typeof register !== 'function') return undefined
    return (definition, handlers) =>
      (register as (this: unknown, definition: unknown, handlers: unknown) => unknown).call(
        rpc,
        definition,
        handlers,
      )
  } catch {
    return undefined
  }
}

interface RegistrationLike {
  dispose?: unknown
}

function normalizeWorkspaceKey(workspaceDir: string): string {
  const normalized = resolve(workspaceDir.trim())
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

const activeRegistrations = new Map<string, { readonly dispose: () => Promise<void> }>()

/**
 * Dispose registered GUI RPC bridge(s). Never throws.
 *
 * When `workspaceDir` is provided, only that workspace's registration is
 * disposed (leaving other workspaces intact). With no argument, every
 * registered workspace bridge in the process is disposed.
 */
export async function disposeGuiRpcBridge(workspaceDir?: string): Promise<void> {
  if (workspaceDir !== undefined) {
    const key = normalizeWorkspaceKey(workspaceDir)
    const current = activeRegistrations.get(key)
    if (current === undefined) return
    activeRegistrations.delete(key)
    try {
      await current.dispose()
    } catch {
      /* best-effort */
    }
    return
  }
  const entries = [...activeRegistrations.values()]
  activeRegistrations.clear()
  if (entries.length === 0) return
  await Promise.allSettled(
    entries.map(async (entry) => {
      try {
        await entry.dispose()
      } catch {
        /* best-effort */
      }
    }),
  )
}

export interface RegisterGuiRpcOptions {
  readonly workspaceDir?: string
  readonly settingsStore?: GuiSettingsStore
  readonly readSettings?: (
    workspaceDir: string,
  ) => Promise<GuiSettingsSnapshot> | GuiSettingsSnapshot
  readonly applySettings?: (
    workspaceDir: string,
    patch: unknown,
  ) =>
    | Promise<{ ok: true; snapshot: GuiSettingsSnapshot } | { ok: false; error: string }>
    | { ok: true; snapshot: GuiSettingsSnapshot }
    | { ok: false; error: string }
  readonly log?: (line: string) => void
}

function safeLog(log: RegisterGuiRpcOptions['log'], line: string): void {
  if (typeof log !== 'function') return
  try {
    log(line)
  } catch {
    /* diagnostics must never affect registration */
  }
}

/**
 * Register `pantheon.bridge` on a host server plugin context.
 *
 * Idempotent per workspace: a previous registration for the SAME workspace is
 * disposed before the new one is installed (hot reload), while registrations
 * for other open workspaces remain active. On hosts without
 * `context.rpc.register` this is a no-op with `registered: false` and never
 * throws.
 */
export async function registerGuiRpcBridge(
  context: unknown,
  options: RegisterGuiRpcOptions = {},
): Promise<GuiRpcBridgeHandle> {
  const workspaceDir =
    typeof options.workspaceDir === 'string' && options.workspaceDir.trim().length > 0
      ? options.workspaceDir.trim()
      : process.cwd()
  const workspaceKey = normalizeWorkspaceKey(workspaceDir)
  await disposeGuiRpcBridge(workspaceDir)
  const rpcRegister = rpcRegisterFromContext(context)
  if (rpcRegister === undefined) {
    return {
      registered: false,
      reason: 'rpc-domain-unavailable',
      dispose: async () => {},
    }
  }
  const settingsStore = options.settingsStore ?? settingsStoreFromContext(context)
  const definition = createGuiRpcDefinition()
  const handlers = createGuiRpcHandlers({
    workspaceDir,
    providerUsage: providerUsageFor(context),
    ...(settingsStore === undefined ? {} : { settingsStore }),
    ...(options.readSettings === undefined ? {} : { readSettings: options.readSettings }),
    ...(options.applySettings === undefined ? {} : { applySettings: options.applySettings }),
  })

  let registration: unknown
  try {
    registration = await rpcRegister(definition, handlers)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    safeLog(options.log, `registration failed: ${detail}`)
    return {
      registered: false,
      reason: 'registration-failed',
      definition,
      handlers,
      dispose: async () => {},
    }
  }
  if (!isRecord(registration)) {
    return {
      registered: false,
      reason: 'registration-invalid',
      definition,
      handlers,
      dispose: async () => {},
    }
  }

  let disposed = false
  const dispose = async (): Promise<void> => {
    if (disposed) return
    disposed = true
    if (activeRegistrations.get(workspaceKey)?.dispose === dispose) {
      activeRegistrations.delete(workspaceKey)
    }
    try {
      const registrationDispose = (registration as RegistrationLike).dispose
      if (typeof registrationDispose === 'function') {
        const result = (registrationDispose as (this: unknown) => unknown).call(registration)
        if (isThenable(result)) await result
      }
    } catch {
      /* best-effort */
    }
  }
  const handle: GuiRpcBridgeHandle = {
    registered: true,
    definition,
    handlers,
    dispose,
  }
  activeRegistrations.set(workspaceKey, { dispose })
  return handle
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  try {
    return (
      typeof value === 'object' &&
      value !== null &&
      typeof (value as { then?: unknown }).then === 'function'
    )
  } catch {
    return false
  }
}

/** Envelope/schema helper exported for tests and diagnostics. */
export const GUI_COCKPIT_SCHEMA = COCKPIT_SCHEMA
