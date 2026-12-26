/** Native OpenCode V2 image analysis using the live model catalog and Zen auth. */

import type { LookupAddress } from 'node:dns'
import { lookup as dnsLookup } from 'node:dns/promises'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveActivePreset, visionBrokenOnGateway } from './presets.mjs'
import { isValidSessionId } from './session-guard.ts'
import { type UserLanguage, userLanguage } from './user-language.ts'
import {
  describeImagesNative,
  NATIVE_MAX_TOKENS,
  type NativeVisionFailure,
  type NativeVisionTarget,
  nativeVisionFailureMessage,
  resolveNativeVisionTarget,
  saveDataUrlImageSync,
  truncateUserText,
} from './vision.ts'

// Default native vision model. Must be a PAID OpenCode Go (zen/go) model: the
// free-tier MiMo (`opencode/mimo-v2.6-flash-free`) is rejected by the direct
// gateway with HTTP 403 ("free tier can only be used from within OpenCode"),
// and zen/v1 paid models require account access this plugin cannot assume. The
// go endpoint accepts the request once the Zen session header is present.
// NOTE: intentionally diverges from V1's DEFAULT_VISION_MODEL
// (`opencode-go/mimo-v2.5`) — V2 tracks the newer Zen Go MiMo 2.6 Flash family.
const DEFAULT_MODEL = 'opencode-go/mimo-v2.6-flash'
const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_REDIRECTS = 3
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
/** What the vision model is asked, in the language the user chose. */
const IMAGE_PROMPTS = {
  en: {
    describe:
      'Describe the attached image faithfully. Include content, visible text, layout and ' +
      'objects; say when you are unsure instead of guessing, and answer in clear English.',
    question: 'User question: ',
  },
  'pt-BR': {
    describe:
      'Descreva fielmente a imagem anexada. Inclua conteúdo, texto visível, layout e objetos; ' +
      'declare incerteza em vez de adivinhar e responda em português claro.',
    question: 'Pergunta do usuário: ',
  },
} as const

/** Describe prompt plus the user's question, which is capped and never re-scanned. */
export function buildV2ImagePrompt(
  userText?: string,
  language: UserLanguage = userLanguage(),
): string {
  const prompt = IMAGE_PROMPTS[language]
  const question = truncateUserText(userText ?? '')
  return question ? `${prompt.describe}\n${prompt.question}${question}` : prompt.describe
}

const IMAGE_URI_PATTERN = /\.(?:png|jpe?g|webp|gif)(?:[?#].*)?$/i

/**
 * Reference line for one attached image. A `data:` (inline/clipboard)
 * attachment has no path on disk — the bytes live only in the URI — so a path
 * based tool (`vision_describe`, the MCP) could never read it and the model
 * would fall back to guessing a path from the display name (observed as
 * `ENOENT: .../clipboard`). Materialize the bytes once to the shared
 * temp/LRU location and reference THAT path, so the native tool AND the MCP
 * receive a real file. The payload is never copied into the prompt text. Only
 * if materialization fails (no usable bytes) do we fall back to the previous
 * "URI omitted" form.
 */
function imageReference(uri: string, mime: string, name: string): string {
  if (!/^data:image\//i.test(uri)) {
    return `${JSON.stringify(name)} at ${JSON.stringify(uri)}`
  }
  const path = saveDataUrlImageSync(uri, mime)
  if (path) {
    // The payload is never repeated in text; the materialized temp path is
    // the reference (and is swept with the session's temp files).
    return `${JSON.stringify(name)} at ${JSON.stringify(path)}`
  }
  return `${JSON.stringify(name)} (inline attachment; data URI omitted)`
}

/**
 * Add model-visible instructions for image files on a V2 prompt admission.
 * Inline image bytes are deliberately never copied into persisted prompt text;
 * a `data:` attachment is materialized to a temp file and referenced by path
 * instead (see `imageReference`).
 * `userText` (the admission's prompt text, when available) is trimmed, capped
 * by `truncateUserText` and appended as the user's question for this turn so
 * the main model calibrates the inspection AND forwards it as the vision
 * tool's `prompt`. NOTE: the description cache keys on the full prompt, so the
 * same image asked with a new question gets a fresh describe — same image +
 * same question within the TTL reuses the stored description.
 * `sessionID` (the V2 `prompt` hook event's live session id, when valid under
 * the host session guard) is relayed as an MCP `session_id` instruction: the
 * MCP runs in a separate process the host hands no session id to, and the Zen
 * gateway rejects a sessionless call with HTTP 400 `MissingSessionID` (mirrors
 * `generateInjectionPrompt` on the V1 path).
 * The question and the session id are never logged.
 */
export function buildV2VisionPromptContext(
  files: unknown,
  userText?: string,
  sessionID?: string,
): string | undefined {
  if (!Array.isArray(files)) return undefined
  const images = files.flatMap((value, index) => {
    const file = asRecord(value)
    if (!file) return []
    const uri = typeof file?.uri === 'string' ? file.uri.trim() : ''
    if (!uri) return []
    const mime = typeof file?.mime === 'string' ? file.mime.toLowerCase() : ''
    const image =
      ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime) ||
      /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(uri) ||
      IMAGE_URI_PATTERN.test(uri)
    if (!image) return []
    const name =
      typeof file.filename === 'string'
        ? file.filename
        : typeof file.name === 'string'
          ? file.name
          : `imagem ${index + 1}`
    const reference = imageReference(uri, mime, name)
    return [reference]
  })
  if (images.length === 0) return undefined
  // Under-the-hood contract (user feedback, 2.0 cycle): the block is a
  // minimal relay, not an essay — inspect silently, route UI work to
  // @aphrodite, never revert based on an image.
  // Field feedback (beta.5): the relay block sat above the user's own text
  // on EVERY image paste — four lines of instructions the model does not
  // need spelled out. Now ONE marker line + ONE compact payload line
  // (refs · question · session relay · no-revert rule), nothing else.
  const payload = [`[Visual] ${images.join(' | ')}`]
  const question = truncateUserText(userText ?? '')
  if (question) {
    // JSON.stringify quotes/escapes the question so it cannot spoof the
    // surrounding instruction layout; the value is never re-expanded and
    // never logged.
    payload.push(`Q: ${JSON.stringify(question)}`)
  }
  // MCP session relay (see the doc comment above): JSON.stringify quotes the
  // id so it cannot spoof the surrounding instruction layout; never logged.
  if (isValidSessionId(sessionID)) {
    payload.push(`relay session_id=${JSON.stringify(sessionID)}`)
  }
  payload.push(
    'call vision_describe with the image path; handoff @aphrodite; an image never authorizes a revert',
  )
  return ['<!-- pantheon-visual-context -->', payload.join(' · ')].join('\n')
}

export interface V2VisionModel {
  id: string
  providerID: string
  enabled?: boolean
  status?: string
  input?: string[] | Record<string, boolean>
  capabilities?: {
    input?: string[] | Record<string, boolean>
  }
  /** Catalog cost (optional); `input: 0` marks a free-tier model. */
  cost?: { input?: unknown }
}

export interface V2VisionRuntime {
  model: { list: (input?: unknown) => Promise<unknown> }
}

export interface V2VisionToolContext {
  sessionID?: string
  directory?: string
  signal?: AbortSignal
}

export interface V2VisionToolDefinition {
  name: string
  description: string
  input: Record<string, unknown>
  output: Record<string, unknown>
  execute: (
    input: Record<string, unknown>,
    context: unknown,
  ) => Promise<{ output: string; title?: string; metadata?: Record<string, unknown> }>
}

type ImageAttachment = { uri: string; name: string }

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function modelList(value: unknown): V2VisionModel[] {
  const root = asRecord(value)
  const candidates = Array.isArray(value) ? value : (root?.data ?? root?.models)
  if (!Array.isArray(candidates)) return []
  return candidates.filter((item): item is V2VisionModel => {
    const model = asRecord(item)
    return typeof model?.id === 'string' && typeof model.providerID === 'string'
  })
}

function acceptsImages(model: V2VisionModel): boolean {
  const input = model.capabilities?.input ?? model.input
  if (Array.isArray(input)) return input.some((modality) => modality.toLowerCase() === 'image')
  return input?.image === true
}

const SIGHT_REFRESH_MS = 30_000

/** The model that answers a session, as the host's session and hooks name it. */
export function sessionModel(value: unknown): { providerID: string; id: string } | undefined {
  const model = asRecord(value)
  const id = model?.id ?? model?.modelID
  if (typeof id !== 'string' || typeof model?.providerID !== 'string') return undefined
  return { providerID: model.providerID, id }
}

/**
 * Whether a model sees images, from the host's own catalog: `undefined` when the
 * host does not list it. The list is read once and again, at most every 30
 * seconds, for a model it lacks.
 */
export function createModelSight(
  list: (() => Promise<unknown>) | undefined,
): (model: unknown) => Promise<boolean | undefined> {
  let known: Promise<V2VisionModel[]> | undefined
  let readAt = 0
  const read = (): Promise<V2VisionModel[]> => {
    readAt = Date.now()
    known = Promise.resolve()
      .then(() => list?.())
      .then(modelList, () => [])
    return known
  }
  return async (value) => {
    const wanted = sessionModel(value)
    if (wanted === undefined) return undefined
    const find = (models: V2VisionModel[]) =>
      models.find((model) => model.providerID === wanted.providerID && model.id === wanted.id)
    let found = find(await (known ?? read()))
    if (found === undefined && Date.now() - readAt > SIGHT_REFRESH_MS) found = find(await read())
    if (found === undefined || (found.capabilities?.input ?? found.input) === undefined) {
      return undefined
    }
    return acceptsImages(found) && !visionBrokenOnGateway(modelKey(found), found.providerID)
  }
}

function supportsZenVision(model: V2VisionModel): boolean {
  return model.providerID === 'opencode' || model.providerID.startsWith('opencode-go')
}

/**
 * Whether a catalog model is FREE-TIER. Free-tier Zen models are rejected by
 * the direct gateway with HTTP 403 ("free tier can only be used from within
 * OpenCode"), so they must never be picked on the native describe path. Two
 * conservative signals: the `-free` id suffix (the reliable marker) OR an
 * explicit `cost.input` of 0.
 */
function isFreeVisionModel(model: V2VisionModel): boolean {
  if (/-free$/i.test(model.id)) return true
  const input = model.cost?.input
  return typeof input === 'number' && input <= 0
}

function modelKey(model: Pick<V2VisionModel, 'providerID' | 'id'>): string {
  return `${model.providerID}/${model.id}`
}

function exactModelMatch(models: V2VisionModel[], requested: string): V2VisionModel | undefined {
  const slash = requested.indexOf('/')
  if (slash < 1) return models.find((model) => model.id === requested)
  const providerID = requested.slice(0, slash)
  const id = requested.slice(slash + 1)
  return models.find((model) => model.providerID === providerID && model.id === id)
}

/**
 * Select a native transport model. An explicit pin must be eligible for the
 * native Zen image path or selection fails; it is never silently substituted.
 * Free-tier exclusion (`-free` suffix / cost ≤ 0) applies only to automatic
 * discovery, preserving the user's choice when a free model is explicitly
 * pinned (the gateway can then return its actionable 403).
 */
export function selectV2VisionModel(
  available: unknown,
  preferred?: string,
): V2VisionModel | undefined {
  const capable = modelList(available).filter(
    (model) =>
      model.enabled !== false &&
      model.status !== 'deprecated' &&
      supportsZenVision(model) &&
      acceptsImages(model),
  )
  const pinned = preferred?.trim()
  if (pinned) {
    return exactModelMatch(capable, pinned)
  }
  const candidates = capable.filter((model) => !isFreeVisionModel(model))
  const defaultModel = exactModelMatch(candidates, DEFAULT_MODEL)
  if (defaultModel) return defaultModel
  return candidates.sort((left, right) => {
    const priority = (model: V2VisionModel): number => {
      const key = modelKey(model).toLowerCase()
      if (key === DEFAULT_MODEL) return 0
      // Prefer the Go endpoint (paid, session-header gated) over zen/v1.
      return model.providerID.startsWith('opencode-go')
        ? 1
        : model.providerID === 'opencode'
          ? 2
          : 3
    }
    return priority(left) - priority(right) || modelKey(left).localeCompare(modelKey(right))
  })[0]
}

function activePresetCandidates(directory: string): string[] {
  const home = process.env.HOME || homedir()
  const xdg = process.env.XDG_CONFIG_HOME || join(home, '.config')
  return [
    join(directory, '.pantheon', 'active-preset.json'),
    join(xdg, 'opencode', '.pantheon', 'active-preset.json'),
    join(home, '.opencode', '.pantheon', 'active-preset.json'),
  ]
}

async function configuredVisionModel(directory: string): Promise<string | undefined> {
  const home = process.env.HOME || homedir()
  const xdg = process.env.XDG_CONFIG_HOME || join(home, '.config')
  const paths = [
    join(directory, '.opencode', 'opencode-vision.json'),
    join(xdg, 'opencode', 'opencode-vision.json'),
  ]
  for (const path of paths) {
    try {
      const parsed = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
      if (typeof parsed.visionModel === 'string' && parsed.visionModel.trim()) {
        return parsed.visionModel.trim()
      }
    } catch {
      // A missing or malformed optional preference must not disable Vision.
    }
  }
  return undefined
}

async function preferredVisionModel(directory: string): Promise<string | undefined> {
  const envModel = process.env.PANTHEON_VISION_MODEL?.trim()
  if (envModel) return envModel
  const configModel = await configuredVisionModel(directory)
  if (configModel) return configModel
  try {
    return resolveActivePreset({
      env: process.env,
      candidates: activePresetCandidates(directory),
      logger: { warn: () => undefined },
    })?.vision?.model
  } catch {
    return undefined
  }
}

function imageMime(bytes: Buffer): string | undefined {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (
    bytes
      .subarray(0, 6)
      .toString('ascii')
      .match(/^GIF8[79]a$/)
  )
    return 'image/gif'
  if (
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  return undefined
}

function toImageAttachment(bytes: Buffer, name: string): ImageAttachment {
  if (bytes.length === 0) throw new Error('image is empty')
  if (bytes.length > MAX_IMAGE_BYTES)
    throw new Error('image exceeds OpenCode’s 20 MiB attachment limit')
  const mime = imageMime(bytes)
  if (!mime || !IMAGE_TYPES.has(mime)) {
    throw new Error('unsupported image; use PNG, JPEG, WebP, or GIF')
  }
  return { uri: `data:${mime};base64,${bytes.toString('base64')}`, name }
}

function parseDataUri(value: string): ImageAttachment {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]*={0,2})$/i.exec(value)
  if (!match?.[1] || match[2] === undefined) throw new Error('invalid base64 image data URI')
  if (match[2].length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3)) {
    throw new Error('image exceeds OpenCode’s 20 MiB attachment limit')
  }
  const bytes = Buffer.from(match[2], 'base64')
  if (bytes.toString('base64') !== match[2]) throw new Error('invalid base64 image data URI')
  return toImageAttachment(bytes, `image.${match[1].slice('image/'.length).replace('jpeg', 'jpg')}`)
}

function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a = 0, b = 0, c = 0] = address.split('.').map(Number)
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0)) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    )
  }
  if (isIP(address) !== 6) return false
  const normalized = address.toLowerCase()
  if (normalized.includes('.')) return false // IPv4-mapped and transition addresses are rejected.
  const first = Number.parseInt(normalized.split(':')[0] || '0', 16)
  return first >= 0x2000 && first <= 0x3fff && !normalized.startsWith('2001:db8:')
}

export function createPinnedLookup(record: LookupAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) callback(null, [record])
    else callback(null, record.address, record.family)
  }
}

async function pinnedPublicAddress(hostname: string): Promise<{ address: string; family: number }> {
  const bareHost =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
  const records = await dnsLookup(bareHost, { all: true, verbatim: true })
  if (records.length === 0 || records.some((record) => !isPublicAddress(record.address))) {
    throw new Error('remote image host must resolve only to public IP addresses')
  }
  const record = records[0]
  if (!record) throw new Error('remote image host did not resolve')
  return record
}

async function readRemoteImage(
  url: URL,
  signal: AbortSignal | undefined,
  redirects = 0,
  secureOrigin = url.protocol === 'https:',
): Promise<{ bytes: Buffer; name: string }> {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('only public HTTP(S) image URLs without credentials are supported')
  }
  if (secureOrigin && url.protocol !== 'https:')
    throw new Error('HTTPS image redirects cannot downgrade to HTTP')
  const pinned = await pinnedPublicAddress(url.hostname)
  const requestFn = url.protocol === 'https:' ? httpsRequest : httpRequest
  const response = await new Promise<{ status: number; location?: string; bytes: Buffer }>(
    (resolveResponse, reject) => {
      const request = requestFn(
        url,
        {
          method: 'GET',
          headers: { accept: 'image/png,image/jpeg,image/webp,image/gif' },
          lookup: createPinnedLookup(pinned),
          ...(signal ? { signal } : {}),
        },
        (incoming) => {
          const status = incoming.statusCode ?? 0
          const location = incoming.headers.location
          if (status >= 300 && status < 400 && location) {
            incoming.resume()
            resolveResponse({ status, location, bytes: Buffer.alloc(0) })
            return
          }
          const contentLength = Number(incoming.headers['content-length'] ?? 0)
          if (contentLength > MAX_IMAGE_BYTES) {
            incoming.destroy(new Error('image exceeds OpenCode’s 20 MiB attachment limit'))
            reject(new Error('image exceeds OpenCode’s 20 MiB attachment limit'))
            return
          }
          const chunks: Buffer[] = []
          let total = 0
          incoming.on('data', (chunk: Buffer | string) => {
            const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            total += data.length
            if (total > MAX_IMAGE_BYTES) {
              incoming.destroy(new Error('image exceeds OpenCode’s 20 MiB attachment limit'))
              reject(new Error('image exceeds OpenCode’s 20 MiB attachment limit'))
              return
            }
            chunks.push(data)
          })
          incoming.on('error', reject)
          incoming.on('end', () => resolveResponse({ status, bytes: Buffer.concat(chunks) }))
        },
      )
      request.setTimeout(15_000, () => request.destroy(new Error('image download timed out')))
      request.on('error', reject)
      request.end()
    },
  )
  if (response.location) {
    if (redirects >= MAX_REDIRECTS) throw new Error('remote image redirected too many times')
    return readRemoteImage(new URL(response.location, url), signal, redirects + 1, secureOrigin)
  }
  if (response.status !== 200) throw new Error(`image download returned HTTP ${response.status}`)
  const name = decodeURIComponent(url.pathname.split('/').at(-1) || 'image')
  return { bytes: response.bytes, name: name || 'image' }
}

async function imageAttachment(
  value: string,
  directory: string,
  signal?: AbortSignal,
): Promise<ImageAttachment> {
  const source = value.trim()
  if (!source) throw new Error('path must identify an image file, HTTP(S) URL, or base64 image URI')
  if (source.startsWith('data:')) return parseDataUri(source)
  let url: URL | undefined
  try {
    url = new URL(source)
  } catch {
    // A non-URL string is a local path.
  }
  if (url?.protocol === 'http:' || url?.protocol === 'https:') {
    const remote = await readRemoteImage(url, signal)
    return toImageAttachment(remote.bytes, remote.name)
  }
  let localPath: string
  if (url?.protocol === 'file:') {
    localPath = fileURLToPath(url)
  } else if (url) {
    throw new Error('only file, HTTP, HTTPS, and base64 image sources are supported')
  } else {
    const expanded = source.startsWith('~/') ? join(homedir(), source.slice(2)) : source
    localPath = resolve(directory, expanded)
  }
  let bytes: Buffer
  try {
    bytes = await readFile(localPath, signal ? { signal } : undefined)
  } catch (error) {
    // A clipboard/inline attachment has no path on disk: the model may pass the
    // display name as if it were a file (observed: `ENOENT .../clipboard`).
    // Surface an actionable message instead of the raw ENOENT.
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new Error(
        `image file not found: ${localPath}; pass an existing file path, file URL, public HTTP(S) URL, or base64 image data URI`,
      )
    }
    throw error
  }
  return toImageAttachment(bytes, localPath.split(/[\\/]/).at(-1) || 'image')
}

/**
 * Discover the active OpenCode session ID from environment or opencode.db.
 */
export function discoverActiveSessionId(directory?: string): string | undefined {
  for (const envVar of ['OPENCODE_SESSION_ID', 'SESSION_ID']) {
    const val = (process.env[envVar] ?? '').trim()
    if (isValidSessionId(val)) return val
  }
  try {
    const dataHome = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
    const dbPath = process.env.OPENCODE_DB || join(dataHome, 'opencode', 'opencode.db')
    if (!existsSync(dbPath)) return undefined
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sqlite = require('node:sqlite') as {
      DatabaseSync: new (
        path: string,
        options: { readOnly: boolean },
      ) => {
        prepare: (query: string) => {
          get: (...params: unknown[]) => Record<string, unknown> | undefined
        }
        close: () => void
      }
    }
    const db = new sqlite.DatabaseSync(dbPath, { readOnly: true })
    try {
      if (directory) {
        const row = db
          .prepare(
            'SELECT id FROM session_v2 WHERE directory = ? ORDER BY time_created DESC LIMIT 1',
          )
          .get(directory)
        if (row && isValidSessionId(row.id)) return String(row.id)
      }
      const fallbackRow = db
        .prepare('SELECT id FROM session_v2 ORDER BY time_created DESC LIMIT 1')
        .get()
      if (fallbackRow && isValidSessionId(fallbackRow.id)) return String(fallbackRow.id)
    } finally {
      db.close()
    }
  } catch {
    // Graceful fallback when node:sqlite is unavailable or db schema differs
  }
  return undefined
}

export function createV2VisionTool(runtime: V2VisionRuntime): V2VisionToolDefinition {
  return {
    name: 'vision_describe',
    description:
      'Analyze an image with an OpenCode Zen multimodal model confirmed by the current model catalog. ' +
      'Prefers the OpenCode Go MiMo 2.6 Flash model and falls back to another live image-capable Zen model. ' +
      'Free-tier models are excluded (the direct gateway rejects them). ' +
      'Accepts a local path, file URL, public HTTP(S) URL, or base64 image data URI.',
    input: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: {
          type: 'string',
          minLength: 1,
          description:
            'Required. Local image path, file URL, public HTTP(S) image URL, or base64 image data URI.',
        },
        image_path: { type: 'string', description: 'Same as path.' },
        image: { type: 'string', description: 'Same as path.' },
        prompt: { type: 'string', description: 'Optional image-analysis instruction.' },
      },
    },
    output: {},
    execute: async (input, rawContext) => {
      let stage = 'validate OpenCode session'
      try {
        const call = (asRecord(rawContext) ?? {}) as V2VisionToolContext
        let sessionID = isValidSessionId(call.sessionID) ? call.sessionID : undefined
        if (!sessionID) {
          sessionID = discoverActiveSessionId(call.directory || process.cwd())
        }
        if (!sessionID) {
          throw new Error(
            'a valid OpenCode session id is required; retry this tool from an active OpenCode session',
          )
        }
        // Agents guess these names before they have read the signature.
        const pathValue =
          [input.path, input.image_path, input.image].find(
            (value): value is string => typeof value === 'string' && value.trim() !== '',
          ) ?? ''
        if (pathValue === '') throw new Error('`path` is missing: give the image as `path`')
        const directory = call.directory || process.cwd()
        stage = 'load image'
        const image = await imageAttachment(pathValue, directory, call.signal)
        stage = 'read model catalog'
        const preferred = await preferredVisionModel(directory)
        const catalog = await runtime.model.list()
        const model = selectV2VisionModel(catalog, preferred)
        if (!model) {
          if (preferred?.trim()) {
            throw new Error(
              `explicitly configured Vision model "${preferred}" is unavailable or ineligible for the native OpenCode Zen image path; update or remove the explicit model pin (PANTHEON_VISION_MODEL, visionModel config, or active preset), or choose an enabled image-capable OpenCode Zen model`,
            )
          }
          throw new Error(
            'no available OpenCode Zen multimodal model accepts image input; connect OpenCode Zen and enable an image-capable model',
          )
        }
        stage = 'resolve OpenCode Zen authentication'
        const modelID = modelKey(model)
        const dataHome = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
        const target = await resolveNativeVisionTarget({
          preset: { vision: { model: modelID } },
          env: { ...process.env, PANTHEON_VISION_MODEL: modelID },
          authStatePath: join(dataHome, 'opencode'),
        })
        if (!target) {
          throw new Error(
            'OpenCode Zen authentication is missing; run `opencode auth login` ' +
              '(checked the auth store and the V2 credential database)',
          )
        }
        stage = 'send image to the selected multimodal model'
        // Attach the live session id: the Zen gateway rejects a sessionless
        // request (HTTP 400 MissingSessionID). describeImagesNative sends the
        // header ONLY for Zen targets, never to a non-Zen provider.
        const requestTarget: NativeVisionTarget = {
          ...target,
          sessionID,
        }
        let failure: NativeVisionFailure | undefined
        const output = await describeImagesNative(
          [{ url: image.uri }],
          requestTarget,
          typeof input.prompt === 'string' && input.prompt.trim()
            ? input.prompt.trim()
            : buildV2ImagePrompt(),
          NATIVE_MAX_TOKENS,
          call.signal,
          (details) => {
            failure = details
          },
        )
        if (!output?.trim()) {
          // Surface the gateway status / finish_reason (never the key or
          // payload) so a 400/401/403 or a max_tokens truncation is actionable.
          throw new Error(nativeVisionFailureMessage(failure, modelKey(model)))
        }
        return {
          output: output.trim(),
          title: `Vision · ${modelKey(model)}`,
          metadata: { model: modelKey(model), attachment: 'image' },
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'request failed'
        return {
          output: `Error: Pantheon Vision could not analyze the image during ${stage}: ${message}`,
        }
      }
    },
  }
}
