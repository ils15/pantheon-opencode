import { createHash, randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { readFile, unlink } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TextPart } from '@opencode-ai/sdk'
import type { ResolvedPreset } from './presets.mjs'
import {
  CAPABILITY_TABLE,
  hasVision,
  resolveActivePreset,
  visionBrokenOnGateway,
} from './presets.mjs'
import { userLanguage } from './user-language.ts'

// ─── Constants ────────────────────────────────────────────────────────────

const TEMP_DIR_NAME = 'pantheon-vision'

/**
 * Temp images younger than this survive a `session.idle` fired between
 * auto-continue turns; abandoned files are swept by the next idle.
 */
export const TEMP_FILE_GRACE_MS = 120_000

/**
 * Global cap on temp images in `/tmp/pantheon-vision`. When the LRU registry
 * (see `enforceTempFileCap`) exceeds this, the least-recently-used files older
 * than TEMP_FILE_GRACE_MS are unlinked — never a young file that an active
 * turn may still reference.
 */
export const TEMP_MAX_FILES = 200

const MIME_TO_EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

// ─── Native vision (provider-direct, OpenAI-compatible) ─────────────────────
// `vision_describe` calls the multimodal model directly through an
// OpenAI-compatible endpoint and returns its text description.
//
// Model + endpoint come from the host catalog (GET /config/providers) when no
// explicit model is configured; the Zen endpoints stay as the no-catalog
// fallback. anthropic/openai vision works only when their catalog entries
// declare an OpenAI-compatible wire format (see NATIVE_VISION_NPM_ALLOWLIST).

const DEFAULT_VISION_MODEL = 'opencode-go/mimo-v2.5'
const ZEN_BASE_URL = 'https://opencode.ai/zen/v1'
const ZEN_GO_BASE_URL = 'https://opencode.ai/zen/go/v1'
const NATIVE_PROMPTS = {
  en: 'Describe this image faithfully and in detail (visible text, colors, layout, objects).',
  'pt-BR': 'Descreva fielmente esta imagem em detalhes (texto visível, cores, layout, objetos).',
} as const
const REMOVED_IMAGE_TEXTS = {
  en: 'This model does not see images, so this one was left out. If you need what it shows, call vision_describe({ path, prompt }) once with everything you want to know.',
  'pt-BR':
    'Este modelo não vê imagens, então esta ficou de fora. Se precisar do que ela mostra, chame vision_describe({ path, prompt }) uma vez, com tudo o que quer saber.',
} as const
/**
 * Base timeout for the native vision gateway call (small/unknown payloads).
 * 60s, not 20s: the vision model is a REASONING model (mimo-v2.6-flash) and a
 * measured round-trip for a ~380 KB image spends 1.0k–1.2k tokens on reasoning
 * alone, completing in 20–30s. A 20s base aborted legitimate completed
 * descriptions as `network`/timeout (observed at exactly 20000ms). The per-MB
 * term below still scales larger payloads; THIS base carries the reasoning
 * overhead that no payload term captures.
 */
const NATIVE_TIMEOUT_MS = 60_000
/** Extra timeout per whole MB of image payload (linear scaling from the base). */
const NATIVE_TIMEOUT_PER_MB_MS = 10_000
/** Hard ceiling for the native vision gateway call (showlotus reference: 300s). */
const NATIVE_TIMEOUT_MAX_MS = 300_000
const BYTES_PER_MB = 1024 * 1024
/**
 * Completion-token ceiling for the native vision call. The model spends this
 * budget on REASONING tokens FIRST: measured 1023 reasoning tokens against a
 * 1024 cap (content came back null with finish_reason "length"), while 2048
 * finished normally (`stop`) with a complete description. The former 500
 * truncated EVERY reasoning call. Exported so the V2 tool surface shares one
 * value instead of hard-coding its own copy.
 */
export const NATIVE_MAX_TOKENS = 2048

/**
 * Dynamic timeout for a native vision call, scaled by the payload size
 * (adapted from showlotus/opencode-image-vision's 120s→300s scheme to this
 * codebase's 60s base): base for small/unknown payloads, +10s per whole MB,
 * hard-capped at 300s. Large base64 uploads take measurably longer to
 * reach/read on the gateway side, and the previous fixed 20s budget dropped
 * legitimate large-image descriptions as timeouts.
 */
export function computeNativeTimeoutMs(totalBytes: number): number {
  const bytes = Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : 0
  const mb = Math.floor(bytes / BYTES_PER_MB)
  return Math.min(NATIVE_TIMEOUT_MAX_MS, NATIVE_TIMEOUT_MS + mb * NATIVE_TIMEOUT_PER_MB_MS)
}

/**
 * Approximate decoded byte size of every payload in the call, summed.
 * Data URIs are measured by their base64 length (×3/4); remote http(s) URLs
 * contribute 0 — their size is unknown without a network round-trip, so they
 * get the base budget (fail-safe, not optimistic).
 */
function estimateNativePayloadsBytes(payloads: readonly NativeImagePayload[]): number {
  let total = 0
  for (const payload of payloads) {
    const match = /^data:[^;,]+;base64,([A-Za-z0-9+/=]+)$/.exec(payload.url)
    total += match ? Math.ceil(((match[1]?.length ?? 0) * 3) / 4) : 0
  }
  return total
}

// ─── Types ─────────────────────────────────────────────────────────────────

type VisionConfig = {
  visionModel?: string
}

export type ModelInfo = { providerID: string; modelID: string }

export type NativeVisionTarget = {
  modelID: string
  baseURL: string
  apiKey: string
  /**
   * OpenCode session id, sent as the `x-opencode-session` header — and ONLY on
   * Zen endpoints (`https://opencode.ai/zen/...`). The Zen gateway rejects a
   * request without it (HTTP 400 `MissingSessionID`). Optional: callers attach
   * it at the request site (`{ ...target, sessionID }`); a target without it
   * never carries the header. Non-Zen providers must never receive it.
   */
  sessionID?: string
}

/**
 * Non-sensitive reason a native describe produced no text. Carries ONLY the
 * HTTP status and the model's `finish_reason` (never the key, payload, or
 * gateway body) so a caller can build an actionable error without leaking
 * anything.
 */
export type NativeVisionFailure = {
  reason: 'http' | 'network' | 'timeout' | 'empty' | 'cancelled'
  status?: number
  /**
   * OpenAI-compatible `finish_reason` (e.g. `length` when a reasoning model was
   * cut off by `max_tokens`) — surfaced so a "no text" failure becomes
   * actionable instead of opaque.
   */
  finishReason?: string
  /**
   * The budget that elapsed when OUR dynamic timer aborted the request. Set
   * only for `reason: 'timeout'`; a genuine transport drop stays `network`, so
   * a timed-out reasoning call no longer reads as a vague "network error".
   */
  timeoutMs?: number
}

type NativeVisionEndpoint = { modelID: string; baseURL: string }

// ─── Model catalog (host discovery, GET /config/providers) ──────────────────
// Defensive subset of the SDK `Model`/`Provider` shapes (see
// node_modules/@opencode-ai/sdk/dist/gen/types.gen.d.ts). Parsed with optional
// chaining — a malformed catalog entry is skipped, never a crash.

/**
 * npm provider packages whose wire format is OpenAI-compatible
 * (`POST {base}/chat/completions` with `image_url` content parts) — the only
 * shape `describeImagesNative` speaks. `@ai-sdk/openai-compatible` is what
 * opencode's Zen providers use; `@ai-sdk/openai` is the same wire format.
 * Packages like `@ai-sdk/anthropic` are NOT compatible and must never be
 * picked by discovery (Q2 conservative allowlist).
 */
const NATIVE_VISION_NPM_ALLOWLIST: ReadonlySet<string> = new Set([
  '@ai-sdk/openai-compatible',
  '@ai-sdk/openai',
])

/**
 * Legacy Zen auth-store provider IDs. Zen endpoints ONLY — a non-Zen provider
 * resolved through the npm allowlist must use its own auth-store entry, never
 * these. The historical Zen order is kept as a fallback for Zen models.
 */
const LEGACY_VISION_AUTH_PROVIDER_IDS: readonly string[] = ['opencode-go', 'opencode']

/**
 * Whether `providerID` is an OpenCode-hosted (Zen) provider. Only Zen providers
 * may use the shared credential sources — the `PANTHEON_OPENCODE_API_KEY` /
 * `OPENCODE_API_KEY` env keys and the legacy `opencode-go` / `opencode` auth
 * entries. A non-Zen provider (discovered or explicit) must resolve its OWN
 * auth-store entry, else the native path returns null and the image falls
 * through the tool→local chain.
 */
function isZenProvider(providerID: string): boolean {
  return providerID === 'opencode' || providerID.startsWith('opencode-go')
}

/** Provider prefix of a qualified `provider/model` id (the id itself if bare). */
function providerOf(modelID: string): string {
  const slash = modelID.indexOf('/')
  return slash === -1 ? modelID : modelID.slice(0, slash)
}

/**
 * Whether a resolved native target points at an OpenCode Zen endpoint. The
 * gateway host is the security boundary for the `x-opencode-session` header
 * (the header travels to `baseURL`, not to the model id): the session identity
 * must reach `https://opencode.ai/zen/...` and NOTHING else. A target qualifies
 * only when BOTH the model's provider is Zen AND the base URL is a Zen
 * endpoint — a mismatch degrades to "no header" (the gateway then answers with
 * its actionable HTTP 400, never a cross-provider leak).
 */
export function isZenNativeTarget(
  target: Pick<NativeVisionTarget, 'modelID' | 'baseURL'>,
): boolean {
  if (!isZenProvider(providerOf(target.modelID))) return false
  return /^https:\/\/opencode\.ai\/zen\//i.test(target.baseURL)
}

/**
 * Build an actionable, non-sensitive message for a failed native describe.
 * Maps the gateway status/`finish_reason` to the known Zen failures —
 * 400 `MissingSessionID` (session header absent), 403 (free-tier model usable
 * only from inside OpenCode, or the account has no paid access), 401
 * (credential/model) — separates OUR budget expiring (`timeout`) from a genuine
 * transport drop (`network`), and surfaces `finish_reason` when the model
 * returned no text (e.g. `length` = truncated by `max_tokens`). An EXTERNAL
 * cancellation (`cancelled`, e.g. a `ToolContext.signal` abort) gets a neutral
 * message with no "retry" guidance — the abort was deliberate, not transient.
 * Never includes the credential, image payload, or session id.
 */
export function nativeVisionFailureMessage(
  failure: NativeVisionFailure | undefined,
  modelID: string,
): string {
  if (failure?.reason === 'timeout') {
    const budget = failure.timeoutMs ? ` after ${Math.round(failure.timeoutMs / 1000)}s` : ''
    return `the multimodal model request timed out${budget}: go on without this picture and check what you can by measuring; say in the answer what nobody looked at`
  }
  if (failure?.reason === 'cancelled') {
    return 'the multimodal model request was cancelled before it completed'
  }
  if (failure?.reason === 'network') {
    return 'the multimodal model request failed (network error): the connection was dropped before the description completed — try once more, then go on without it'
  }
  const status = failure?.reason === 'http' ? failure.status : undefined
  if (status === 400) {
    return 'the Zen gateway rejected the request (HTTP 400 MissingSessionID): the x-opencode-session header is missing — the request must carry a real OpenCode session id'
  }
  if (status === 401) {
    return `the OpenCode Zen gateway rejected the credential (HTTP 401); verify the credential and that ${modelID} supports image input on its endpoint`
  }
  if (status === 403) {
    return `the OpenCode Zen gateway denied access (HTTP 403) to ${modelID}: the model may be free-tier (usable only from inside OpenCode) or this account has no paid access to it`
  }
  if (status !== undefined) {
    return `the Zen gateway rejected the request (HTTP ${status}) for ${modelID}`
  }
  if (failure?.reason === 'empty') {
    const finish = failure.finishReason
    if (finish === 'length') {
      return 'the model returned no text (finish_reason: length) — the response was truncated by max_tokens; raise max_tokens or choose a non-reasoning image model'
    }
    if (finish) {
      return `the model returned no text (finish_reason: ${finish})`
    }
    return 'the multimodal model returned no text'
  }
  return 'the multimodal model returned no text or the request failed'
}

/**
 * Check whether a provider is text-only by examining CAPABILITY_TABLE.
 * A provider is text-only if ALL provider-qualified entries (prefix starting
 * with `providerID/`) have `vision: false`. If no provider-qualified entries
 * exist, the provider is unknown → returns false (fail-open).
 */
export function providerIsTextOnly(providerID: string): boolean {
  const providerEntries = CAPABILITY_TABLE.filter((entry) =>
    entry.prefix.startsWith(`${providerID}/`),
  )
  if (providerEntries.length === 0) return false
  return providerEntries.every((entry) => !entry.vision)
}

/** Return whether OpenCode's current model is known to accept image input. */
export function modelAcceptsImages(model: ModelInfo | undefined, providerID?: string): boolean {
  if (!model) {
    // Fail-closed for known text-only providers
    if (providerID && providerIsTextOnly(providerID)) return false
    return true
  }
  try {
    const id = `${model.providerID}/${model.modelID}`
    // Provider/gateway-aware: a model can be vision-capable per models.dev
    // yet BROKEN on its runtime gateway (qwen3.7-plus on opencode-go returns
    // HTTP 500 on image turns). Such models are treated as text-only so the
    // image is intercepted and routed to the multimodal fallback instead of
    // being sent directly to the gateway.
    return hasVision(id) && !visionBrokenOnGateway(id, model.providerID)
  } catch {
    // Unknown providers/models should retain OpenCode's native behavior.
    return true
  }
}

type NativeImagePayload = { url: string }

// ─── Catalog parsing & discovery ───────────────────────────────────────────

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

type CatalogEntry = {
  /** Qualified id: `providerID/modelID`. */
  modelID: string
  providerID: string
  image: boolean
  url: string | null
  npm: string | null
  costInput: number | null
  deprecated: boolean
}

/** Parse one catalog model defensively; null when the entry has no usable id. */
function parseCatalogEntry(raw: Record<string, unknown>, providerID: string): CatalogEntry | null {
  const id = typeof raw.id === 'string' && raw.id.trim() !== '' ? raw.id.trim() : null
  if (!id) return null
  const entryProvider =
    typeof raw.providerID === 'string' && raw.providerID.trim() !== ''
      ? raw.providerID.trim()
      : providerID
  if (!entryProvider) return null
  const api = asRecord(raw.api)
  const url = typeof api?.url === 'string' && api.url.trim() !== '' ? api.url.trim() : null
  const npm = typeof api?.npm === 'string' && api.npm.trim() !== '' ? api.npm.trim() : null
  const input = asRecord(asRecord(raw.capabilities)?.input)
  const cost = asRecord(raw.cost)
  return {
    modelID: `${entryProvider}/${id}`,
    providerID: entryProvider,
    image: input?.image === true,
    url,
    npm,
    costInput: typeof cost?.input === 'number' && Number.isFinite(cost.input) ? cost.input : null,
    deprecated: raw.status === 'deprecated',
  }
}

/**
 * Flatten a catalog payload into entries. Accepts the canonical
 * `{ providers: [{ id, models: { [id]: Model } }] }` shape and, defensively,
 * a top-level `{ models: Model[] }` array.
 */
function catalogEntries(catalog: unknown): CatalogEntry[] {
  const root = asRecord(catalog)
  if (!root) return []
  const entries: CatalogEntry[] = []
  if (Array.isArray(root.providers)) {
    for (const provider of root.providers) {
      const p = asRecord(provider)
      if (!p) continue
      const pid = typeof p.id === 'string' ? p.id : ''
      const models = asRecord(p.models)
      if (!models) continue
      for (const model of Object.values(models)) {
        const m = asRecord(model)
        if (!m) continue
        const entry = parseCatalogEntry(m, pid)
        if (entry) entries.push(entry)
      }
    }
  }
  if (Array.isArray(root.models)) {
    for (const model of root.models) {
      const m = asRecord(model)
      if (!m) continue
      const entry = parseCatalogEntry(m, '')
      if (entry) entries.push(entry)
    }
  }
  return entries
}

/**
 * Whether the provider speaks an OpenAI-compatible wire format the native
 * vision call can use: the known Zen providers, or an npm package on the
 * conservative allowlist. Unknown/incompatible → false.
 */
function providerSupportsNativeVision(providerID: string, npm: string | null): boolean {
  if (isZenProvider(providerID)) return true
  return npm !== null && NATIVE_VISION_NPM_ALLOWLIST.has(npm)
}

/**
 * Whether a catalog entry is FREE-TIER. Free-tier Zen models are rejected by
 * the direct gateway (HTTP 403 "free tier can only be used from within
 * OpenCode"), so they must never be picked on the native describe path. Two
 * conservative signals: an explicit `cost.input <= 0`, OR a `-free` id suffix.
 * `<= 0` (not `=== 0`) matches V2's `isFreeVisionModel` so a malformed negative
 * cost can never be treated as paid on one path and free on the other.
 */
function catalogEntryIsFree(entry: CatalogEntry): boolean {
  return (entry.costInput !== null && entry.costInput <= 0) || /-free$/i.test(entry.modelID)
}

/**
 * Pick the vision model from a host catalog: image-capable, wire-compatible,
 * not deprecated, and NOT free-tier (cheapest first, ties broken
 * lexicographically for determinism). Free-tier models are excluded because the
 * direct gateway cannot use them. Returns the qualified model ID and its
 * catalog base URL, or null when nothing qualifies (callers then use
 * DEFAULT_VISION_MODEL with the legacy Zen endpoint).
 */
export function discoverVisionModel(catalog: unknown): { modelID: string; baseURL: string } | null {
  const candidates = catalogEntries(catalog).filter(
    (entry) =>
      entry.image &&
      !entry.deprecated &&
      !catalogEntryIsFree(entry) &&
      providerSupportsNativeVision(entry.providerID, entry.npm) &&
      entry.url !== null &&
      /^https?:\/\//i.test(entry.url),
  )
  if (candidates.length === 0) return null
  candidates.sort((left, right) => {
    const price = (entry: CatalogEntry): number =>
      entry.costInput === null ? Number.POSITIVE_INFINITY : entry.costInput
    return price(left) - price(right) || left.modelID.localeCompare(right.modelID)
  })
  const pick = candidates[0]
  return pick?.url ? { modelID: pick.modelID, baseURL: pick.url } : null
}

/**
 * Catalog base URL for an EXPLICITLY configured model, honoring the same
 * compatibility gate. Returns null when the model is absent from the catalog
 * or its entry is unusable — the caller then applies the legacy Zen mapping
 * (the catalog never gates a Zen model that the old code already supported).
 */
function catalogEndpointFor(modelID: string, catalog: unknown): string | null {
  const slash = modelID.indexOf('/')
  if (slash < 1) return null
  for (const entry of catalogEntries(catalog)) {
    if (entry.modelID !== modelID) continue
    if (!providerSupportsNativeVision(entry.providerID, entry.npm)) return null
    return entry.url !== null && /^https?:\/\//i.test(entry.url) ? entry.url : null
  }
  return null
}

/**
 * Historical hardcoded Zen endpoint mapping (opencode-go* → zen/go/v1,
 * opencode → zen/v1, else null). Fallback only — used when there is no
 * catalog (or the model is not in it) so existing setups keep working.
 */
function legacyZenBaseURL(modelID: string): string | null {
  const providerID = modelID.slice(0, modelID.indexOf('/'))
  if (providerID.startsWith('opencode-go')) return ZEN_GO_BASE_URL
  if (providerID === 'opencode') return ZEN_BASE_URL
  return null
}

// ─── OpenCode auth store (fallback credential source) ────────────────────
// `opencode auth login` stores provider tokens in <data dir>/auth.json on V1
// and in a `credential` table inside <data dir>/opencode.db on V2. The vision
// plugin reads BOTH stores so a connected user needs no exported env var, and
// so every vision path (plugin native, MCP, picker) resolves the same
// credential. Mirrors the usage-bar pattern (src/plugins/tui) but stays local
// to this module — no TUI imports.

function defaultAuthStateDir(): string {
  // Honor XDG_DATA_HOME so a relocated data root resolves the same auth store
  // (auth.json) and V2 credential db (opencode.db) as the plugin and the MCP.
  // Mirrors native-vision.ts; OPENCODE_DB still names the exact db file.
  const dataHome = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
  return join(dataHome, 'opencode')
}

/**
 * Path to the OpenCode V2 credential database. `OPENCODE_DB` names the exact
 * file when the host relocated it (e.g. a sandbox with its own db); otherwise
 * the default `<data dir>/opencode.db` sibling of `auth.json` is used.
 */
function v2CredentialDbPath(stateDir: string, env: Record<string, string | undefined>): string {
  const override = env.OPENCODE_DB?.trim()
  return override ? override : join(stateDir, 'opencode.db')
}

/**
 * Credential field names accepted in an OpenCode auth entry. V1 OAuth entries
 * carry `access`; V1/V2 API-key entries carry `key`/`apiKey`. Mirrors the
 * Pantheon Vision MCP's `_extract_key` so the native path sees the same
 * credential shapes as the tool path.
 */
const AUTH_TOKEN_FIELDS: readonly string[] = [
  'access',
  'key',
  'apiKey',
  'api_key',
  'token',
  'accessToken',
  'access_token',
]

/**
 * Extract a usable token from an OpenCode credential value (a raw string or a
 * JSON object), skipping an expired OAuth entry. Returns null when no field
 * carries a non-empty token. The token is never logged.
 */
function extractAuthToken(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() === '' ? null : value
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const expires = record.expires
  if (typeof expires === 'number' && expires > 0 && Date.now() >= expires) return null
  for (const field of AUTH_TOKEN_FIELDS) {
    const candidate = record[field]
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate
  }
  return null
}

/**
 * Extract a token from a V2 `credential.value` cell: the cell is JSON text
 * (e.g. `{"type":"key","key":"..."}` or an OAuth blob), so it is parsed first.
 * A non-JSON or unusable value yields null. The token is never logged.
 */
function extractCredentialCellToken(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    return extractAuthToken(JSON.parse(value))
  } catch {
    return null // not JSON → not a usable credential cell
  }
}

/**
 * Read a provider token from the OpenCode V2 SQLite credential store
 * (`<data dir>/opencode.db`, table `credential`). OpenCode V2 moved credentials
 * out of `auth.json`; a V2 host has no JSON file, so an auth.json-only read left
 * the native path unresolvable even though the MCP (which reads this table) and
 * the picker both worked.
 *
 * Best-effort and READ-ONLY (`mode=ro`): a missing `node:sqlite` builtin, a
 * missing/locked database, or a missing row yields null and the caller falls
 * back to the tool→local chain. Rows are tried in `providerIDs` order; the
 * stored value is never logged.
 */
async function readV2CredentialToken(
  providerIDs: readonly string[],
  stateDir: string,
  env: Record<string, string | undefined>,
): Promise<string | null> {
  const dbPath = v2CredentialDbPath(stateDir, env)
  if (!existsSync(dbPath)) return null
  let sqlite: typeof import('node:sqlite') | undefined
  try {
    sqlite = await import('node:sqlite')
  } catch {
    return null // runtime without node:sqlite → no V2 store to read
  }
  const DatabaseSync = sqlite.DatabaseSync
  if (typeof DatabaseSync !== 'function') return null
  let db: import('node:sqlite').DatabaseSync | undefined
  try {
    db = new DatabaseSync(`file:${dbPath}?mode=ro`, { readOnly: true })
    const statement = db.prepare(
      'SELECT value FROM credential WHERE integration_id = ? AND active = 1 LIMIT 1',
    )
    for (const id of providerIDs) {
      const row = statement.get(id) as { value?: unknown } | undefined
      const token = extractCredentialCellToken(row?.value)
      if (token) return token
    }
    return null
  } catch {
    return null // missing table / locked / corrupt → no crash
  } finally {
    try {
      db?.close()
    } catch {
      // best-effort close
    }
  }
}

/**
 * Read a provider token from opencode's credential stores.
 *
 * `statePath` is the opencode data dir (default `$XDG_DATA_HOME/opencode`, else
 * `~/.local/share/opencode`). The
 * V1 `auth.json` inside it maps provider IDs to `{ access | key, expires }`;
 * the V2 `opencode.db` (or the file named by `OPENCODE_DB`) holds the same
 * secrets in a `credential` table. The V1 file is read first (it is absent on a
 * V2 host), then the V2 store.
 *
 * Returns the first non-expired token across `providerIDs`, or null when both
 * stores are missing/corrupted or no entry has a usable token.
 * The token is never logged.
 */
export async function readOpencodeAuthToken(
  providerIDs: readonly string[],
  statePath?: string,
  env: Record<string, string | undefined> = process.env,
): Promise<string | null> {
  const stateDir = statePath ?? defaultAuthStateDir()
  const raw = await readFile(join(stateDir, 'auth.json'), 'utf8').catch(() => null)
  if (raw !== null) {
    let auth: Record<string, unknown> | null = null
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        auth = parsed as Record<string, unknown>
      }
    } catch {
      auth = null // corrupted → treat as absent, then try the V2 store
    }
    if (auth) {
      for (const id of providerIDs) {
        const token = extractAuthToken(auth[id])
        if (token) return token
      }
    }
  }
  return readV2CredentialToken(providerIDs, stateDir, env)
}

export function activePresetCandidates(): string[] {
  const home = process.env.HOME ?? ''
  const xdg = process.env.XDG_CONFIG_HOME ?? `${home}/.config`
  return [
    `${process.cwd()}/.pantheon/active-preset.json`,
    `${xdg}/opencode/.pantheon/active-preset.json`,
    `${home}/.opencode/.pantheon/active-preset.json`,
  ]
}

function syntheticPartId(): string {
  return `prt${randomUUID()}`
}

function getExtensionForMime(mime: string): string {
  return MIME_TO_EXTENSION[mime.toLowerCase()] ?? 'png'
}

// ─── Temp-image LRU (global disk cap) ─────────────────────────────────────
// Content-hash filenames mean identical re-pasted images share one file; the
// LRU registry keeps the total on disk bounded. Insertion order = recency:
// touching a path deletes + re-sets it so the oldest entries sit at the front.

/** LRU registry: temp image path → last touch time. Exposed for tests. */
export const tempFileLRU = new Map<string, number>()

/** Mark a temp file as recently used (recency = map insertion order). */
export function touchTempFile(path: string, now: number = Date.now()): void {
  tempFileLRU.delete(path)
  tempFileLRU.set(path, now)
}

/** Drop a temp file from the registry (after it has been unlinked). */
export function forgetTempFile(path: string): void {
  tempFileLRU.delete(path)
}

/**
 * Enforce the global temp-file cap: when the registry exceeds `maxFiles`,
 * unlink the least-recently-used files — but NEVER a file younger than
 * `graceMs`, because an active auto-continue turn may still reference it.
 * The temp directory itself is never removed (other sessions/processes may
 * share it). Returns how many files were evicted.
 */
export async function enforceTempFileCap(
  maxFiles: number = TEMP_MAX_FILES,
  graceMs: number = TEMP_FILE_GRACE_MS,
  now: number = Date.now(),
): Promise<number> {
  let evicted = 0
  for (const [path, touchedAt] of tempFileLRU) {
    if (tempFileLRU.size <= maxFiles) break
    if (now - touchedAt <= graceMs) continue
    tempFileLRU.delete(path)
    try {
      await unlink(path)
    } catch {
      // Best effort.
    }
    evicted += 1
  }
  return evicted
}

// ─── Temp-dir reconciliation (restart orphans) ────────────────────────────
// The LRU registry is process memory: after a host restart it starts EMPTY,
// so `enforceTempFileCap` cannot see — and can never evict — the content-hash
// images a previous process left on disk (the V2 path has no session threading
// to sweep them; see the deferred-idle note in plugin.ts). Reconciliation
// makes those orphans VISIBLE again without inventing a new deletion policy:
// adoption only adds registry entries, and eviction still goes through the
// existing cap + grace. The one provably-safe unlink is a stray
// `<hash>.<ext>.tmp-<pid>` from `writeFileAtomicSync` — crash detritus that is
// never a valid file — still age-guarded so a concurrent write in ANOTHER live
// process survives. The directory itself is still never blanket-removed.

/** Filename shape written by `writeTempImageSync` (sha256 hex + known ext). */
const TEMP_IMAGE_NAME = /^[0-9a-f]{64}\.(?:png|jpe?g|webp|gif)$/

/** Crash stray from `writeFileAtomicSync`: `<hash>.<ext>.tmp-<pid>`. */
const TEMP_STRAY_NAME = /^[0-9a-f]{64}\.(?:png|jpe?g|webp|gif)\.tmp-\d+$/

function defaultTempDir(): string {
  return join(tmpdir(), TEMP_DIR_NAME)
}

/**
 * Register on-disk content-hash images from previous processes into the LRU,
 * keyed by their on-disk mtime as recency — so the OLDEST file is inserted
 * FIRST (insertion order = eviction order) and the next cap enforcement
 * evicts restart orphans before files this process actually touched. Entries
 * already in the registry are never clobbered: a live entry keeps the recency
 * this process gave it regardless of how old the file looks on disk.
 * Returns how many files were adopted. Never throws.
 */
export function adoptOrphanTempImages(
  dir: string = defaultTempDir(),
  now: number = Date.now(),
): number {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return 0 // dir absent — nothing to adopt
  }
  const candidates: { path: string; mtimeMs: number }[] = []
  for (const name of names) {
    if (!TEMP_IMAGE_NAME.test(name)) continue
    const path = join(dir, name)
    if (tempFileLRU.has(path)) continue
    try {
      candidates.push({ path, mtimeMs: statSync(path).mtimeMs })
    } catch {
      // Vanished between readdir and stat — nothing to adopt.
    }
  }
  candidates.sort((a, b) => a.mtimeMs - b.mtimeMs)
  for (const { path, mtimeMs } of candidates) {
    tempFileLRU.set(path, Math.min(mtimeMs, now))
  }
  return candidates.length
}

/**
 * Unlink crash strays (`<hash>.<ext>.tmp-<pid>`) older than `graceMs`. A
 * young stray belongs to a write in flight — possibly in ANOTHER live
 * process — so age is the only safe signal. Real content-hash images are
 * never touched. Returns how many strays were unlinked. Never throws.
 */
export function sweepStrayTempWrites(
  dir: string = defaultTempDir(),
  now: number = Date.now(),
  graceMs: number = TEMP_FILE_GRACE_MS,
): number {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return 0
  }
  let swept = 0
  for (const name of names) {
    if (!TEMP_STRAY_NAME.test(name)) continue
    const path = join(dir, name)
    try {
      if (now - statSync(path).mtimeMs <= graceMs) continue
      unlinkSync(path)
      swept += 1
    } catch {
      // Best effort: vanished concurrently, or unlink refused — leave it.
    }
  }
  return swept
}

/** Dirs already reconciled this process (one pass per dir, then no-op). */
const reconciledDirs = new Set<string>()

/**
 * Run adoption + stray sweep once per directory per process. Called off the
 * first temp write so a restarted host re-bounds its temp dir without a
 * startup hook; every pass is read/stat/unlink on one small directory.
 */
export function reconcileTempImagesOnce(dir: string = defaultTempDir()): {
  adopted: number
  swept: number
} {
  if (reconciledDirs.has(dir)) return { adopted: 0, swept: 0 }
  reconciledDirs.add(dir)
  return { adopted: adoptOrphanTempImages(dir), swept: sweepStrayTempWrites(dir) }
}

/**
 * Decode a base64 image data URI to its bytes. The regex accepts OPTIONAL
 * parameters between the mime type and the `;base64` marker (e.g.
 * `data:image/png;charset=utf-8;base64,…`), so a URI a browser or clipboard
 * decorates with parameters still decodes. The declared mime and its parameters
 * are ignored: callers pass the authoritative mime separately (an explicit
 * filename/mime wins over the data URI's own declaration). Never throws;
 * returns null for malformed input or an empty payload.
 */
function decodeDataUrlImage(dataUrl: string): Buffer | null {
  const match = /^data:([^;,]+)(?:;[^;,]*)*;base64,(.+)$/s.exec(dataUrl)
  if (!match) return null
  const data = Buffer.from(match[2] ?? '', 'base64')
  if (data.length === 0) return null
  return data
}

/**
 * Atomically write `data` to `filePath` via a sibling temp file + rename.
 *
 * The temp file lives in the SAME directory, so `rename` is an atomic
 * same-filesystem replace that overwrites any existing destination. A crash
 * mid-write can therefore leave at most a stray `<name>.tmp-<pid>` file —
 * never a truncated destination that a later content-hash dedup would trust.
 * Private mode 0600 is forced AFTER creation to beat a permissive umask.
 */
function writeFileAtomicSync(filePath: string, data: Buffer): void {
  const tempPath = `${filePath}.tmp-${process.pid}`
  try {
    writeFileSync(tempPath, data, { mode: 0o600 })
    chmodSync(tempPath, 0o600)
    renameSync(tempPath, filePath)
  } catch (err) {
    try {
      unlinkSync(tempPath)
    } catch {
      // The temp file may not exist yet (the write failed first) — best effort.
    }
    throw err
  }
}

/** Whether `filePath` already holds exactly `data` (dedup fast path). */
function fileHasContent(filePath: string, data: Buffer): boolean {
  try {
    return readFileSync(filePath).equals(data)
  } catch {
    return false
  }
}

/**
 * Write decoded image bytes to the shared temp dir under a content-hash
 * filename (dedup: identical re-pasted images reuse one file), with private
 * modes forced AFTER creation. The write is ATOMIC (sibling temp + rename) so
 * an interrupted process can never leave a truncated file that a later dedup
 * would reuse as valid. Registers the path as most-recently-used in the LRU
 * registry. Screenshots may hold sensitive content, so modes are 0700/0600
 * regardless of a permissive umask; the bytes are never logged.
 */
export function writeTempImageSync(data: Buffer, mime: string): string {
  // First write this process makes: adopt previous-process orphans into the
  // LRU and sweep crash strays, so the disk cap keeps its meaning across a
  // restart. Best-effort — the write itself must never be blocked by it.
  try {
    reconcileTempImagesOnce()
  } catch {
    // Fail-open.
  }
  const dir = join(tmpdir(), TEMP_DIR_NAME)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  const filePath = join(dir, `${hashContent(data)}.${getExtensionForMime(mime)}`)
  // Dedup: a content-hash name whose bytes already match is the object every
  // other session expects — skip the rewrite. Different bytes under the same
  // name (or an unreadable/truncated leftover) are healed by the atomic write.
  if (!fileHasContent(filePath, data)) writeFileAtomicSync(filePath, data)
  chmodSync(filePath, 0o600)
  touchTempFile(filePath)
  return filePath
}

/**
 * Synchronous sibling of `saveDataUrlImage` for callers that run inside a
 * synchronous host hook — namely the V2 `prompt` admission, which must hand a
 * path-based vision tool/MCP a real reference for an inline (clipboard)
 * attachment whose bytes exist only in memory as a data URI. Bytes go to the
 * SAME temp dir + LRU registry, so V1 and V2 attachment cleanup share one
 * mechanism. The global cap is enforced best-effort (a sync caller cannot await
 * it): the eviction runs off the returned tick and never rejects.
 */
export function saveDataUrlImageSync(dataUrl: string, mime: string): string | null {
  const data = decodeDataUrlImage(dataUrl)
  if (!data) return null
  const filePath = writeTempImageSync(data, mime)
  void enforceTempFileCap().catch(() => undefined)
  return filePath
}

// ─── Native vision (provider-direct) ───────────────────────────────────────

/** First non-empty (trimmed) value across the priority list, else `fallback`. */
function firstNonEmpty(fallback: string, ...values: Array<string | undefined>): string {
  for (const value of values) {
    const trimmed = value?.trim()
    if (trimmed) return trimmed
  }
  return fallback
}

/**
 * Resolve the native vision endpoint: model ID + base URL (no key I/O).
 *
 * Model precedence: env PANTHEON_VISION_MODEL > config file `visionModel` >
 * active preset `vision.model` > catalog discovery > DEFAULT_VISION_MODEL.
 * When an explicit model is set, its base URL comes from the catalog entry
 * (`api.url`) when present, else the legacy Zen mapping. Discovery (no
 * explicit model) only picks wire-compatible image-capable models and uses
 * their `api.url`; with no qualifying entry it falls back to
 * DEFAULT_VISION_MODEL + Zen. Returns null when the model's provider has no
 * usable endpoint (unknown providers without a catalog — anthropic/openai
 * stay phase 2).
 */
function resolveNativeVisionEndpoint(
  preset: Pick<ResolvedPreset, 'vision'> | null | undefined,
  env: Record<string, string | undefined>,
  configVisionModel?: string,
  catalog?: unknown,
): NativeVisionEndpoint | null {
  const resolved = preset ?? resolveActivePreset({ env, candidates: activePresetCandidates() })
  // Explicit model wins over discovery; empty string = nothing configured.
  const explicitModel = firstNonEmpty(
    '',
    env.PANTHEON_VISION_MODEL,
    configVisionModel,
    resolved?.vision?.model,
  )
  if (explicitModel) {
    const baseURL = catalogEndpointFor(explicitModel, catalog) ?? legacyZenBaseURL(explicitModel)
    if (!baseURL) return null
    return { modelID: explicitModel, baseURL }
  }
  const discovered = discoverVisionModel(catalog)
  if (discovered) return discovered
  const modelID = DEFAULT_VISION_MODEL
  const baseURL = legacyZenBaseURL(modelID)
  if (!baseURL) return null
  return { modelID, baseURL }
}

/**
 * Full native-vision resolution: model + endpoint (env > config > preset > catalog discovery
 * > DEFAULT), then the API key.
 *
 * Credential precedence:
 * - Zen endpoints (`opencode` / `opencode-go*`): the env keys
 *   (`PANTHEON_OPENCODE_API_KEY` ?? `OPENCODE_API_KEY`) first, then the auth
 *   store (`auth.json` on V1, the V2 `opencode.db` credential table) — the
 *   resolved provider entry first, then the legacy Zen entries (`opencode-go`,
 *   then `opencode`) — so connected users don't need to export anything.
 * - Non-Zen endpoints (discovered or explicit via the npm allowlist): ONLY the
 *   resolved provider's own auth-store entry. The shared env keys and the legacy
 *   Zen entries are never attached to a non-Zen base URL; absent an own
 *   credential this returns null and the caller falls back to the tool→local
 *   chain (no cross-provider credential leak).
 *
 * `catalog` enables host-catalog discovery; without it the behavior is exactly
 * the pre-discovery one. Returns null when the model has no usable endpoint or
 * no usable key exists.
 */
export async function resolveNativeVisionTarget(
  input: {
    preset?: Pick<ResolvedPreset, 'vision'> | null
    env?: Record<string, string | undefined>
    config?: VisionConfig | null
    authStatePath?: string
    catalog?: unknown
  } = {},
): Promise<NativeVisionTarget | null> {
  const env = input.env ?? process.env
  const endpoint = resolveNativeVisionEndpoint(
    input.preset,
    env,
    input.config?.visionModel,
    input.catalog,
  )
  if (!endpoint) return null
  const resolvedProvider = endpoint.modelID.slice(0, endpoint.modelID.indexOf('/'))
  const zen = isZenProvider(resolvedProvider)
  if (zen) {
    const envKey = env.PANTHEON_OPENCODE_API_KEY ?? env.OPENCODE_API_KEY
    if (envKey && envKey.trim() !== '') return { ...endpoint, apiKey: envKey }
  }
  // Own provider entry always; the legacy Zen entries ONLY for a Zen endpoint.
  const authProviderIDs = [
    ...new Set(zen ? [resolvedProvider, ...LEGACY_VISION_AUTH_PROVIDER_IDS] : [resolvedProvider]),
  ].filter((id) => Boolean(id))
  const authToken = await readOpencodeAuthToken(authProviderIDs, input.authStatePath, env)
  if (!authToken) return null
  return { ...endpoint, apiKey: authToken }
}

/**
 * Strip the provider prefix from a model ID before sending it to the Zen
 * gateway. The endpoint URL already encodes the provider (see
 * `resolveNativeVisionEndpoint`), and a qualified model ID such as
 * `opencode-go/mimo-v2.5` is rejected by the gateway with a 401
 * ("Model ... is not supported"). Models without a `/` are returned unchanged.
 */
export function stripProviderPrefix(modelID: string): string {
  const slash = modelID.lastIndexOf('/')
  return slash === -1 ? modelID : modelID.slice(slash + 1)
}

/**
 * Call the multimodal model directly (OpenAI-compatible /chat/completions on
 * the opencode Zen endpoint). Returns the raw description text, or null on any
 * failure (HTTP error, network error, timeout, empty content). The image never reaches the main
 * provider: it is sent only here and replaced by the returned text.
 *
 * `prompt` overrides the default describe prompt (e.g. OCR extraction);
 * `maxTokens` caps the completion (OCR needs more headroom); `signal` links
 * an external abort (e.g. the plugin-tool ToolContext.abort) to the request.
 *
 * When `target.sessionID` is set AND the target is Zen (`isZenNativeTarget`),
 * the request carries the `x-opencode-session` header — the Zen gateway rejects
 * a sessionless request with HTTP 400 `MissingSessionID`. The header is NEVER
 * sent to a non-Zen provider (no cross-provider session leak).
 *
 * The abort budget is DYNAMIC (see `computeNativeTimeoutMs`): it scales with
 * the total decoded size of `payloads` so large images are not dropped as
 * timeouts by the fixed base budget.
 */
export async function describeImagesNative(
  payloads: readonly NativeImagePayload[],
  target: NativeVisionTarget,
  prompt: string = NATIVE_PROMPTS[userLanguage()],
  maxTokens: number = NATIVE_MAX_TOKENS,
  signal?: AbortSignal,
  onFailure?: (failure: NativeVisionFailure) => void,
): Promise<string | null> {
  const report = (failure: NativeVisionFailure): void => {
    try {
      onFailure?.(failure)
    } catch {
      // A diagnostic sink must never break the describe result.
    }
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${target.apiKey}`,
  }
  // Zen-only session header: the gateway requires it for `opencode-go*` and
  // `opencode` models, and a non-Zen host must never see the session identity.
  if (target.sessionID && isZenNativeTarget(target)) {
    headers['x-opencode-session'] = target.sessionID
  }
  const controller = new AbortController()
  const budgetMs = computeNativeTimeoutMs(estimateNativePayloadsBytes(payloads))
  // Track WHICH abort fired: our budget expiring (a timeout the caller can act
  // on), an EXTERNAL cancellation (a deliberate `ToolContext.signal` abort), or
  // a genuine transport drop. Collapsing all three into `network` is what made
  // a timed-out reasoning call read as the vague "network error" the agent then
  // paraphrased — and is what made an external cancellation advertise a bogus
  // "retry". External cancellation wins: it is deliberate, never transient.
  let timedOut = false
  let cancelled = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, budgetMs)
  const onExternalAbort = () => {
    cancelled = true
    controller.abort()
  }
  if (signal) {
    if (signal.aborted) {
      cancelled = true
      controller.abort()
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }
  try {
    const response = await fetch(`${target.baseURL}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: stripProviderPrefix(target.modelID),
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              ...payloads.map((payload) => ({
                type: 'image_url',
                image_url: { url: payload.url },
              })),
            ],
          },
        ],
        max_tokens: maxTokens,
      }),
      signal: controller.signal,
    })
    if (!response.ok) {
      report({ reason: 'http', status: response.status })
      return null
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string }; finish_reason?: string }>
    }
    const choice = data.choices?.[0]
    const content = choice?.message?.content
    if (typeof content !== 'string' || content.trim() === '') {
      // Surface finish_reason (e.g. `length`) so a reasoning model cut off by
      // max_tokens yields an actionable message instead of a bare "no text".
      report({
        reason: 'empty',
        ...(typeof choice?.finish_reason === 'string'
          ? { finishReason: choice.finish_reason }
          : {}),
      })
      return null
    }
    return content.trim()
  } catch {
    // Our dynamic budget elapsed → `timeout` (with the budget for the message);
    // an external abort → `cancelled` (deliberate, no "retry" guidance);
    // anything else (connection reset, TLS, JSON parse) → `network`.
    report(
      cancelled
        ? { reason: 'cancelled' }
        : timedOut
          ? { reason: 'timeout', timeoutMs: budgetMs }
          : { reason: 'network' },
    )
    return null
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onExternalAbort)
  }
}

/** sha256 hex of arbitrary content (prompt, data-URI, mime+bytes). */
export function hashContent(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

/**
 * Payload bound for the user's question interpolated into vision prompts:
 * prompts longer than this are clipped (with an ellipsis marker) so a long
 * turn never bloats the gateway request. Exported because the V2 path
 * (native-vision.ts) applies the same cap to its own describe prompt.
 */
export const MAX_PROMPT_USER_TEXT_CHARS = 2000

/**
 * Trim and cap the user's question at `maxChars` characters TOTAL, appending a
 * single "…" when clipped (the marker counts against the cap, so the result is
 * never longer than `maxChars`). The cap applies to the raw text BEFORE XML
 * escaping (escaping happens at the interpolation site). Empty/whitespace
 * input yields '' so callers keep their generic-prompt placeholder.
 * Never logged — the question is prompt content, not telemetry.
 */
export function truncateUserText(
  text: string,
  maxChars: number = MAX_PROMPT_USER_TEXT_CHARS,
): string {
  const trimmed = text.trim()
  if (trimmed.length <= maxChars) return trimmed
  const marker = '…'
  return `${trimmed.slice(0, Math.max(0, maxChars - marker.length))}${marker}`
}

// ─── Temp image lifecycle ──────────────────────────────────────────────────

type VisionHistoryMessage = {
  info?: { sessionID?: string; id?: string }
  sessionID?: string
  id?: string
  parts?: unknown
  content?: unknown
  [key: string]: unknown
}

function syntheticHistoryPart(message: VisionHistoryMessage, text: string): TextPart {
  return {
    id: syntheticPartId(),
    sessionID: message.info?.sessionID ?? '',
    messageID: message.info?.id ?? '',
    type: 'text',
    text,
    synthetic: true,
  }
}

/**
 * Result of a recursive sanitize pass: the (possibly rebuilt) value plus
 * whether anything at or below it actually changed. Unchanged subtrees keep
 * the ORIGINAL value by reference so host-owned instances (objects carrying
 * methods like `.inline()`, class instances, etc.) are never replaced by
 * plain-object copies — deep-copying them strips prototypes and crashes the
 * host when it later calls methods on what should still be its own objects.
 */
type SanitizeResult = { value: unknown; changed: boolean }

/** Whether a request carries a picture, looked for as deep as {@link sanitizeVisionHistory} does. */
export function hasImageParts(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasImageParts)
  if (value === null || typeof value !== 'object') return false
  const { type, mime } = value as { type?: unknown; mime?: unknown }
  if (type === 'image_url' || type === 'image') return true
  if (type === 'file' && typeof mime === 'string' && /^image\//i.test(mime)) return true
  return Object.values(value).some(hasImageParts)
}

/**
 * Remove image-bearing parts before a provider serializer can turn them into
 * image_url content. This hook is deliberately synchronous in spirit: it only
 * reuses text cached by chat.message and never calls a vision tool/model.
 */
export function sanitizeVisionHistory(
  output: { messages?: unknown },
  sessionVisionText: ReadonlyMap<string, ReadonlyMap<string, string>>,
  nativeVisionSessions: ReadonlySet<string> = new Set(),
): void {
  if (!Array.isArray(output.messages)) return

  for (const message of output.messages) {
    if (!message || typeof message !== 'object') continue
    const historyMessage = message as VisionHistoryMessage
    const sessionID = historyMessage.info?.sessionID ?? historyMessage.sessionID ?? ''
    if (nativeVisionSessions.has(sessionID)) continue
    const descriptions = sessionVisionText.get(sessionID)
    const sanitize = (value: unknown, inParts: boolean): SanitizeResult => {
      // Lazily-copied array: the original array is returned by reference
      // until the first changed child forces a rebuild.
      if (Array.isArray(value)) {
        let items: unknown[] | null = null
        for (let i = 0; i < value.length; i++) {
          const result = sanitize(value[i], inParts)
          if (!result.changed && !items) continue
          items ??= value.slice(0, i)
          items.push(result.value)
        }
        return items ? { value: items, changed: true } : { value, changed: false }
      }
      if (!value || typeof value !== 'object') return { value, changed: false }

      const raw = value as { type?: unknown; id?: unknown; mime?: unknown }
      const isImageUrl = raw.type === 'image_url'
      // AI-SDK provider-bound parts use `{ type: 'image', ... }` rather than
      // the `image_url`/`file` shapes; without this branch such a part reached
      // the provider untouched, which is the failure this sanitizer exists to
      // prevent.
      const isImagePart = raw.type === 'image'
      const isImageFile =
        raw.type === 'file' &&
        typeof raw.mime === 'string' &&
        raw.mime.toLowerCase().startsWith('image/')
      if (isImageUrl || isImagePart || isImageFile) {
        const partID = typeof raw.id === 'string' ? raw.id : ''
        const text = descriptions?.get(partID) ?? REMOVED_IMAGE_TEXTS[userLanguage()]
        return {
          value: inParts ? syntheticHistoryPart(historyMessage, text) : { type: 'text', text },
          changed: true,
        }
      }

      // Lazily-copied object: untouched subtrees keep their original value —
      // including host class instances and objects with methods — so nothing
      // loses its prototype unless a nested image part must be replaced.
      const entries = Object.entries(value)
      let copy: Record<string, unknown> | null = null
      for (let i = 0; i < entries.length; i++) {
        const [key, child] = entries[i] as [string, unknown]
        const result = sanitize(child, key === 'parts')
        if (!result.changed && !copy) continue
        copy ??= Object.fromEntries(entries.slice(0, i))
        copy[key] = result.value
      }
      return copy ? { value: copy, changed: true } : { value, changed: false }
    }

    const sanitized = sanitize(historyMessage, false)
    if (!sanitized.changed) continue
    for (const [key, value] of Object.entries(sanitized.value as VisionHistoryMessage)) {
      historyMessage[key] = value
    }
  }
}
