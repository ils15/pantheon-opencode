'use strict'

/**
 * Pantheon Cockpit client bridge (Psychoscript window half).
 *
 * Read path: GET the loopback headless cockpit envelope (`pantheon.cockpit.v1`)
 * from Pantheon's existing `src/pantheon/cockpit-http.ts` endpoint through the
 * host `Http.FetchAsync` service (`network` capability). The reply is
 * normalized into bounded, plain-data shapes before any render sees it.
 *
 * RPC path: enabled when `cockpitRpc: true` (the Cockpit window default;
 * `createBridge` defaults `cockpitRpc` to false when called standalone).
 * `Server.RpcAsync("pantheon.bridge", method, input, { directory })` requires
 * the host `server-rpc` capability declared in `plugin.toml`, and writes fail
 * closed until the `pantheon.bridge` registration probe succeeds.
 * `server-write` would also satisfy the call but grants far more; do not use it.
 */

const { validateArtifactFilePath } = require('./paths')

const COCKPIT_SCHEMA = 'pantheon.cockpit.v1'
const DEFAULT_COCKPIT_PORT = 4747
const COCKPIT_TOKEN_HEADER = 'x-pantheon-cockpit-token'
const BRIDGE_RPC_ID = 'pantheon.bridge'
const BRIDGE_METHODS = Object.freeze([
  'snapshot',
  'postBoardMessage',
  'saveSettings',
  'readSettings',
  'applySettings',
  'runAction',
])
const READ_ONLY_ACTIONS = Object.freeze(['read-artifact', 'read-memory-search'])
const LOOPBACK_HOSTS = Object.freeze(['127.0.0.1', '::1', 'localhost'])
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const MAX_BOARD_BODY_LENGTH = 8000
const MAX_MEMORY_QUERY_LENGTH = 256
const MAX_MEMORY_RESULTS = 50
const SAFE_CHANNEL_RE = /^[A-Za-z0-9._:-]{1,64}$/
const VALID_BOARD_TAGS = Object.freeze([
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
])
const GUI_SETTINGS_KEYS = Object.freeze(['tab', 'locale', 'full'])
const SETTINGS_SECTIONS = Object.freeze([
  'gates',
  'decisionRouter',
  'presets',
  'tui',
  'autonomy',
  'j1',
  'updates',
  'changelog',
  'doctor',
  'about',
])
const APPLY_SETTINGS_KEYS = Object.freeze([
  'gates',
  'decisionRouter',
  'presets',
  'tui',
  'autonomy',
  'updates',
])
const VALID_TABS = Object.freeze(['team', 'board', 'runs', 'flightdeck', 'artifacts', 'settings'])
const VALID_LOCALES = Object.freeze(['auto', 'en', 'pt'])
const SERVER_SETTINGS_STORAGE_KEY = 'pantheon.gui.settings'

const LIMITS = Object.freeze({
  text: 20000,
  smallText: 1024,
  shortText: 256,
  steps: 500,
  messages: 200,
  threads: 200,
  channels: 200,
  headers: 200,
  graphList: 500,
  waves: 200,
  waveItems: 500,
  dangling: 200,
  mentions: 50,
  files: 200,
  deps: 100,
})

function hasControlChars(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

function errorText(error) {
  if (!error) return 'unknown error'
  if (typeof error === 'string') return error
  if (typeof error.message === 'string' && error.message.length > 0) return error.message
  return String(error)
}

function parseJson(text) {
  if (typeof text !== 'string' || text.length === 0) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function normalizeOptions(raw) {
  const options = raw && typeof raw === 'object' ? raw : {}
  let port = DEFAULT_COCKPIT_PORT
  const rawPort = options.cockpitPort
  if (typeof rawPort === 'number' && Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535) {
    port = rawPort
  } else if (typeof rawPort === 'string' && /^[0-9]+$/.test(rawPort.trim())) {
    const parsed = Number(rawPort.trim())
    if (parsed > 0 && parsed <= 65535) port = parsed
  }
  let host = '127.0.0.1'
  if (typeof options.cockpitHost === 'string' && LOOPBACK_HOSTS.includes(options.cockpitHost)) {
    host = options.cockpitHost
  }
  let token
  let tokenRejected = false
  if (typeof options.cockpitToken === 'string' && options.cockpitToken.length > 0) {
    if (hasControlChars(options.cockpitToken) || options.cockpitToken.trim().length === 0) {
      tokenRejected = true
    } else {
      token = options.cockpitToken
    }
  }
  const transport =
    options.transport === 'rpc' || options.transport === 'http' ? options.transport : 'auto'
  return {
    port,
    host,
    token,
    tokenRejected,
    transport,
    rpc: options.cockpitRpc === true,
  }
}

function baseUrlOf(config) {
  const host = config.host === '::1' ? '[::1]' : config.host
  return `http://${host}:${config.port}`
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function safeGet(target, key) {
  if (!isPlainObject(target) && !Array.isArray(target)) return undefined
  try {
    return target[key]
  } catch {
    return undefined
  }
}

function safeArray(value, limit) {
  if (!Array.isArray(value)) return []
  const out = []
  try {
    const count = Math.min(value.length, limit)
    for (let index = 0; index < count; index += 1) {
      try {
        out.push(value[index])
      } catch {
        // Skip an index whose getter throws.
      }
    }
  } catch {
    return []
  }
  return out
}

function stringField(value, maxLength, fallback) {
  try {
    if (typeof value === 'string') {
      return value.length > maxLength ? value.slice(0, maxLength) : value
    }
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  } catch {
    return fallback
  }
  return fallback
}

function optionalString(value, maxLength) {
  const text = stringField(value, maxLength, undefined)
  return text === undefined || text.length === 0 ? undefined : text
}

function finiteNumber(value) {
  try {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  } catch {
    return undefined
  }
}

function nonNegInt(value) {
  const number = finiteNumber(value)
  return number === undefined || number < 0 ? undefined : Math.floor(number)
}

function booleanField(value) {
  try {
    return value === true
  } catch {
    return false
  }
}

function withOptional(target, key, value) {
  if (value !== undefined) target[key] = value
  return target
}

function stringList(value, maxItems, maxLength = LIMITS.shortText) {
  const out = []
  for (const item of safeArray(value, maxItems)) {
    try {
      if (typeof item === 'string' && item.length > 0) {
        out.push(item.length > maxLength ? item.slice(0, maxLength) : item)
      }
    } catch {
      // Skip an item whose getter throws.
    }
  }
  return out
}

function normalizeStep(raw) {
  if (!isPlainObject(raw)) return null
  const stepKey = optionalString(safeGet(raw, 'stepKey'), 128)
  if (stepKey === undefined) return null
  const step = {
    stepKey,
    state: optionalString(safeGet(raw, 'state'), 64) || 'unknown',
    agent: optionalString(safeGet(raw, 'agent'), 128) || 'unknown',
    dependsOn: stringList(safeGet(raw, 'dependsOn'), LIMITS.deps, 128),
    blockedBy: stringList(safeGet(raw, 'blockedBy'), LIMITS.deps, 128),
    objectiveLength: nonNegInt(safeGet(raw, 'objectiveLength')) ?? 0,
    lastMutationAt: finiteNumber(safeGet(raw, 'lastMutationAt')) ?? null,
    lastVerifiedAt: finiteNumber(safeGet(raw, 'lastVerifiedAt')) ?? null,
    updatedAt: stringField(safeGet(raw, 'updatedAt'), 64, '') || '',
    mutatedFileCount: nonNegInt(safeGet(raw, 'mutatedFileCount')) ?? 0,
  }
  withOptional(step, 'objective', optionalString(safeGet(raw, 'objective'), LIMITS.text))
  withOptional(step, 'taskType', optionalString(safeGet(raw, 'taskType'), 64))
  withOptional(step, 'cascadeReason', optionalString(safeGet(raw, 'cascadeReason'), LIMITS.text))
  withOptional(step, 'cascadeReasonLength', nonNegInt(safeGet(raw, 'cascadeReasonLength')))
  withOptional(step, 'verificationAttempts', nonNegInt(safeGet(raw, 'verificationAttempts')))
  withOptional(step, 'verificationFailures', nonNegInt(safeGet(raw, 'verificationFailures')))
  withOptional(step, 'verificationExitCode', finiteNumber(safeGet(raw, 'verificationExitCode')))
  withOptional(step, 'hops', nonNegInt(safeGet(raw, 'hops')))
  const rawTokensIn = safeGet(raw, 'tokensIn')
  if (rawTokensIn === null) step.tokensIn = null
  else withOptional(step, 'tokensIn', nonNegInt(rawTokensIn))
  const rawTokensOut = safeGet(raw, 'tokensOut')
  if (rawTokensOut === null) step.tokensOut = null
  else withOptional(step, 'tokensOut', nonNegInt(rawTokensOut))
  withOptional(step, 'blockReason', optionalString(safeGet(raw, 'blockReason'), LIMITS.text))
  withOptional(step, 'waitingOn', optionalString(safeGet(raw, 'waitingOn'), 128))
  withOptional(step, 'owner', optionalString(safeGet(raw, 'owner'), 128))
  withOptional(step, 'receiptId', optionalString(safeGet(raw, 'receiptId'), 256))
  withOptional(step, 'mutatedFiles', stringList(safeGet(raw, 'mutatedFiles'), LIMITS.files, 512))
  withOptional(
    step,
    'verificationCommand',
    optionalString(safeGet(raw, 'verificationCommand'), LIMITS.text),
  )
  withOptional(
    step,
    'reproductionCommand',
    optionalString(safeGet(raw, 'reproductionCommand'), LIMITS.text),
  )
  withOptional(step, 'reproductionExitCode', finiteNumber(safeGet(raw, 'reproductionExitCode')))
  withOptional(step, 'baselineTree', optionalString(safeGet(raw, 'baselineTree'), 128))
  withOptional(step, 'baselineRef', optionalString(safeGet(raw, 'baselineRef'), 256))
  return step
}

function normalizeDangling(raw) {
  if (typeof raw === 'string') {
    const text = optionalString(raw, 128)
    return text ? { from: text, to: '' } : null
  }
  if (!isPlainObject(raw)) return null
  const rawFrom = safeGet(raw, 'from')
  const rawTo = safeGet(raw, 'to')
  const from = typeof rawFrom === 'string' ? optionalString(rawFrom, 128) : undefined
  const to = typeof rawTo === 'string' ? optionalString(rawTo, 128) : undefined
  return from !== undefined || to !== undefined ? { from: from || '?', to: to || '' } : null
}

function normalizeUnmet(raw) {
  const out = {}
  if (!isPlainObject(raw)) return out
  let keys
  try {
    keys = Object.keys(raw)
  } catch {
    return out
  }
  let count = 0
  for (const key of keys) {
    if (count >= LIMITS.graphList || DANGEROUS_KEYS.has(key)) continue
    const text = optionalString(key, 128)
    if (text === undefined) continue
    out[text] = stringList(safeGet(raw, key), LIMITS.deps, 128)
    count += 1
  }
  return out
}

function normalizeGraph(raw) {
  const graph = isPlainObject(raw) ? raw : {}
  const waves = []
  for (const wave of safeArray(safeGet(graph, 'waves'), LIMITS.waves)) {
    waves.push(stringList(wave, LIMITS.waveItems, 128))
  }
  const cycles = []
  for (const cycle of safeArray(safeGet(graph, 'cycles'), LIMITS.waves)) {
    const items = stringList(cycle, LIMITS.waveItems, 128)
    if (items.length > 0) cycles.push(items)
  }
  const dangling = []
  for (const item of safeArray(safeGet(graph, 'dangling'), LIMITS.dangling)) {
    const normalized = normalizeDangling(item)
    if (normalized) dangling.push(normalized)
  }
  return {
    waves,
    cycles,
    ready: stringList(safeGet(graph, 'ready'), LIMITS.graphList, 128),
    unmet: normalizeUnmet(safeGet(graph, 'unmet')),
    dangling,
    unplaced: stringList(safeGet(graph, 'unplaced'), LIMITS.graphList, 128),
  }
}

function normalizeChannelHeader(raw) {
  if (!isPlainObject(raw)) return null
  const channel = optionalString(safeGet(raw, 'channel'), 128)
  if (channel === undefined) return null
  const header = {
    channel,
    threadId: optionalString(safeGet(raw, 'threadId'), 128) || 'main',
    updatedAt: finiteNumber(safeGet(raw, 'updatedAt')) ?? 0,
  }
  withOptional(header, 'goal', optionalString(safeGet(raw, 'goal'), LIMITS.text))
  withOptional(header, 'goalLength', nonNegInt(safeGet(raw, 'goalLength')))
  withOptional(header, 'workstream', optionalString(safeGet(raw, 'workstream'), LIMITS.text))
  withOptional(header, 'workstreamLength', nonNegInt(safeGet(raw, 'workstreamLength')))
  return header
}

function normalizeThread(raw) {
  if (!isPlainObject(raw)) return null
  const channel = optionalString(safeGet(raw, 'channel'), 128)
  const threadId = optionalString(safeGet(raw, 'threadId'), 128)
  if (channel === undefined && threadId === undefined) return null
  const thread = {
    channel: channel || 'general',
    threadId: threadId || 'main',
    headSeq: nonNegInt(safeGet(raw, 'headSeq')) ?? 0,
    messageCount: nonNegInt(safeGet(raw, 'messageCount')) ?? 0,
    updatedAt: finiteNumber(safeGet(raw, 'updatedAt')) ?? 0,
  }
  withOptional(thread, 'goal', optionalString(safeGet(raw, 'goal'), LIMITS.text))
  withOptional(thread, 'goalLength', nonNegInt(safeGet(raw, 'goalLength')))
  withOptional(thread, 'workstream', optionalString(safeGet(raw, 'workstream'), LIMITS.text))
  withOptional(thread, 'workstreamLength', nonNegInt(safeGet(raw, 'workstreamLength')))
  withOptional(thread, 'lastTag', optionalString(safeGet(raw, 'lastTag'), 64))
  return thread
}

function normalizeMessage(raw) {
  if (!isPlainObject(raw)) return null
  const seq = finiteNumber(safeGet(raw, 'seq'))
  if (seq === undefined) return null
  const message = {
    seq,
    timestamp: finiteNumber(safeGet(raw, 'timestamp')) ?? 0,
    channel: optionalString(safeGet(raw, 'channel'), 128) || 'general',
    threadId: optionalString(safeGet(raw, 'threadId'), 128) || 'main',
    from: optionalString(safeGet(raw, 'from'), 128) || 'unknown',
    mentions: stringList(safeGet(raw, 'mentions'), LIMITS.mentions, 128),
    bodyLength: nonNegInt(safeGet(raw, 'bodyLength')) ?? 0,
  }
  withOptional(message, 'replyToSeq', finiteNumber(safeGet(raw, 'replyToSeq')))
  withOptional(message, 'tag', optionalString(safeGet(raw, 'tag'), 64))
  withOptional(message, 'stepKey', optionalString(safeGet(raw, 'stepKey'), 128))
  withOptional(message, 'body', optionalString(safeGet(raw, 'body'), LIMITS.text))
  withOptional(message, 'goal', optionalString(safeGet(raw, 'goal'), LIMITS.text))
  withOptional(message, 'goalLength', nonNegInt(safeGet(raw, 'goalLength')))
  withOptional(message, 'workstream', optionalString(safeGet(raw, 'workstream'), LIMITS.smallText))
  withOptional(message, 'workstreamLength', nonNegInt(safeGet(raw, 'workstreamLength')))
  return message
}

function normalizeBoard(raw) {
  const board = isPlainObject(raw) ? raw : {}
  const channelHeaders = []
  for (const header of safeArray(safeGet(board, 'channelHeaders'), LIMITS.headers)) {
    const normalized = normalizeChannelHeader(header)
    if (normalized) channelHeaders.push(normalized)
  }
  const threads = []
  for (const thread of safeArray(safeGet(board, 'threads'), LIMITS.threads)) {
    const normalized = normalizeThread(thread)
    if (normalized) threads.push(normalized)
  }
  const messages = []
  for (const message of safeArray(safeGet(board, 'messages'), LIMITS.messages)) {
    const normalized = normalizeMessage(message)
    if (normalized) messages.push(normalized)
  }
  return {
    head: nonNegInt(safeGet(board, 'head')) ?? 0,
    channels: stringList(safeGet(board, 'channels'), LIMITS.channels, 128),
    channelHeaders,
    threads,
    messages,
    messageLimit: nonNegInt(safeGet(board, 'messageLimit')) ?? 0,
    bodiesRedacted: booleanField(safeGet(board, 'bodiesRedacted')),
  }
}

function normalizeReviewVerdict(raw) {
  if (!isPlainObject(raw)) return null
  const out = {}
  withOptional(out, 'verdict', optionalString(safeGet(raw, 'verdict'), 64))
  withOptional(out, 'summary', optionalString(safeGet(raw, 'summary'), LIMITS.text))
  withOptional(out, 'detail', optionalString(safeGet(raw, 'detail'), LIMITS.text))
  withOptional(out, 'agent', optionalString(safeGet(raw, 'agent'), 128))
  withOptional(out, 'targetAgent', optionalString(safeGet(raw, 'targetAgent'), 128))
  withOptional(out, 'severity', optionalString(safeGet(raw, 'severity'), 32))
  withOptional(out, 'timestamp', finiteNumber(safeGet(raw, 'timestamp')))
  withOptional(out, 'remediationState', optionalString(safeGet(raw, 'remediationState'), 64))
  withOptional(out, 'remediationAttempt', nonNegInt(safeGet(raw, 'remediationAttempt')))
  withOptional(out, 'maxRemediations', nonNegInt(safeGet(raw, 'maxRemediations')))
  const syntheticTriggered = safeGet(raw, 'syntheticTriggered')
  if (typeof syntheticTriggered === 'boolean') out.syntheticTriggered = syntheticTriggered
  const canApprove = safeGet(raw, 'canApprove')
  if (typeof canApprove === 'boolean') out.canApprove = canApprove
  const intentMismatch = safeGet(raw, 'intentMismatch')
  if (intentMismatch === true) out.intentMismatch = true
  withOptional(out, 'blockReason', optionalString(safeGet(raw, 'blockReason'), LIMITS.text))
  withOptional(out, 'controlMode', optionalString(safeGet(raw, 'controlMode'), 64))
  return Object.keys(out).length > 0 ? out : null
}

function nullableFiniteNumber(value) {
  const number = finiteNumber(value)
  return number === undefined || number < 0 ? null : number
}

function normalizeJTelemetry(raw) {
  if (!isPlainObject(raw)) return undefined
  const total = nonNegInt(safeGet(raw, 'total')) ?? 0
  const blocks = nonNegInt(safeGet(raw, 'blocks')) ?? 0
  const warns = nonNegInt(safeGet(raw, 'warns')) ?? 0
  const shadows = nonNegInt(safeGet(raw, 'shadows')) ?? 0
  const avgLatencyMs = nullableFiniteNumber(safeGet(raw, 'avgLatencyMs'))
  const totalCostUsd = nullableFiniteNumber(safeGet(raw, 'totalCostUsd'))
  const byGate = {}
  const rawByGate = safeGet(raw, 'byGate')
  if (isPlainObject(rawByGate)) {
    let keys = []
    try {
      keys = Object.keys(rawByGate)
    } catch {
      keys = []
    }
    let count = 0
    for (const key of keys) {
      if (count >= 50 || DANGEROUS_KEYS.has(key)) continue
      const safeKey = optionalString(key, 64)
      if (!safeKey) continue
      const entry = safeGet(rawByGate, key)
      if (isPlainObject(entry)) {
        byGate[safeKey] = {
          total: nonNegInt(safeGet(entry, 'total')) ?? 0,
          blocks: nonNegInt(safeGet(entry, 'blocks')) ?? 0,
          warns: nonNegInt(safeGet(entry, 'warns')) ?? 0,
          shadows: nonNegInt(safeGet(entry, 'shadows')) ?? 0,
        }
      } else {
        byGate[safeKey] = nonNegInt(entry) ?? 0
      }
      count += 1
    }
  }
  const recent = []
  for (const item of safeArray(safeGet(raw, 'recent'), 50)) {
    if (!isPlainObject(item)) continue
    const entry = {}
    withOptional(entry, 'gate', optionalString(safeGet(item, 'gate'), 64))
    withOptional(entry, 'decision', optionalString(safeGet(item, 'decision'), 64))
    withOptional(entry, 'mode', optionalString(safeGet(item, 'mode'), 32))
    withOptional(entry, 'latencyMs', nullableFiniteNumber(safeGet(item, 'latencyMs')))
    withOptional(entry, 'costUsd', nullableFiniteNumber(safeGet(item, 'costUsd')))
    withOptional(entry, 'timestamp', optionalString(safeGet(item, 'timestamp'), 64))
    withOptional(entry, 'reason', optionalString(safeGet(item, 'reason'), 256))
    if (Object.keys(entry).length > 0) recent.push(entry)
  }
  return { total, blocks, warns, shadows, avgLatencyMs, totalCostUsd, byGate, recent }
}

function normalizeCosts(raw) {
  if (!isPlainObject(raw)) return undefined
  const rawSource = optionalString(safeGet(raw, 'source'), 32)
  const source = rawSource === 'ledger' ? 'ledger' : 'unreported'
  return {
    todayUsd: nullableFiniteNumber(safeGet(raw, 'todayUsd')),
    monthUsd: nullableFiniteNumber(safeGet(raw, 'monthUsd')),
    dailyCapUsd: nullableFiniteNumber(safeGet(raw, 'dailyCapUsd')),
    monthlyCapUsd: nullableFiniteNumber(safeGet(raw, 'monthlyCapUsd')),
    perCallCapUsd: nullableFiniteNumber(safeGet(raw, 'perCallCapUsd')),
    source,
  }
}

/** Build a bounded plain-data snapshot from any untrusted envelope shape. */
function normalizeSnapshot(data) {
  if (!isPlainObject(data)) throw new Error('snapshot must be a JSON object')
  if (safeGet(data, 'schema') !== COCKPIT_SCHEMA) {
    throw new Error(`expected schema ${JSON.stringify(COCKPIT_SCHEMA)}`)
  }
  const steps = []
  for (const step of safeArray(safeGet(data, 'steps'), LIMITS.steps)) {
    const normalized = normalizeStep(step)
    if (normalized) steps.push(normalized)
  }
  const rawOrch = isPlainObject(safeGet(data, 'orchestration'))
    ? safeGet(data, 'orchestration')
    : {}
  const orchestration = { hops: nonNegInt(safeGet(rawOrch, 'hops')) ?? 0 }
  const orchTokensIn = safeGet(rawOrch, 'tokensIn')
  if (orchTokensIn === null) orchestration.tokensIn = null
  else withOptional(orchestration, 'tokensIn', nonNegInt(orchTokensIn))
  const orchTokensOut = safeGet(rawOrch, 'tokensOut')
  if (orchTokensOut === null) orchestration.tokensOut = null
  else withOptional(orchestration, 'tokensOut', nonNegInt(orchTokensOut))
  const reviewVerdicts = []
  for (const rv of safeArray(safeGet(data, 'reviewVerdicts'), 50)) {
    const normalized = normalizeReviewVerdict(rv)
    if (normalized) reviewVerdicts.push(normalized)
  }
  const jTelemetry = normalizeJTelemetry(safeGet(data, 'jTelemetry'))
  const costs = normalizeCosts(safeGet(data, 'costs'))
  const deepwork = safeGet(data, 'deepwork')
  const waterfall = safeGet(data, 'waterfall')
  const approvals = safeGet(data, 'approvals')
  return {
    schema: COCKPIT_SCHEMA,
    version: optionalString(safeGet(data, 'version'), 64) || 'unknown',
    kind: optionalString(safeGet(data, 'kind'), 64) || 'headless',
    source: optionalString(safeGet(data, 'source'), 64) || 'on-disk',
    parity: optionalString(safeGet(data, 'parity'), 128) || 'not-tui-snapshot',
    generatedAt: stringField(safeGet(data, 'generatedAt'), 64, '') || '',
    stepsCorrupt: booleanField(safeGet(data, 'stepsCorrupt')),
    steps,
    graph: normalizeGraph(safeGet(data, 'graph')),
    orchestration,
    board: normalizeBoard(safeGet(data, 'board')),
    ...(reviewVerdicts.length > 0 ? { reviewVerdicts } : {}),
    ...(jTelemetry !== undefined ? { jTelemetry } : {}),
    ...(costs !== undefined ? { costs } : {}),
    ...(isPlainObject(deepwork) ? { deepwork } : {}),
    ...(isPlainObject(waterfall) ? { waterfall } : {}),
    ...(Array.isArray(approvals) ? { approvals: approvals.slice(0, 50) } : {}),
  }
}

function normalizeSettingsPayload(raw) {
  if (!isPlainObject(raw)) return null
  const out = {}
  let keys = []
  try {
    keys = Object.keys(raw)
  } catch {
    return null
  }
  for (const key of keys) {
    if (DANGEROUS_KEYS.has(key)) continue
    const val = safeGet(raw, key)
    if (val === undefined) continue
    if (SETTINGS_SECTIONS.includes(key)) {
      if (
        isPlainObject(val) ||
        Array.isArray(val) ||
        typeof val === 'string' ||
        typeof val === 'number' ||
        typeof val === 'boolean' ||
        val === null
      ) {
        out[key] = val
      }
    } else if (
      typeof val === 'string' ||
      typeof val === 'number' ||
      typeof val === 'boolean' ||
      val === null
    ) {
      out[key] = val
    } else if (Array.isArray(val)) {
      out[key] = val.slice(0, 50)
    } else if (isPlainObject(val)) {
      out[key] = val
    }
  }
  return out
}

function buildDiagnosticsText(input) {
  const ctx = isPlainObject(input) ? input : {}
  const info = isPlainObject(ctx.info) ? ctx.info : {}
  const snapshotState = isPlainObject(ctx.snapshotState) ? ctx.snapshotState : {}
  const snapshot = isPlainObject(snapshotState.snapshot) ? snapshotState.snapshot : null
  const artifacts = isPlainObject(ctx.artifacts) ? ctx.artifacts : {}
  const artifactItems = Array.isArray(artifacts.items) ? artifacts.items : []
  const prefs = isPlainObject(ctx.prefs) ? ctx.prefs : {}
  const fetchedAt = finiteNumber(snapshotState.fetchedAt) ?? 0
  const fetchedLabel =
    fetchedAt > 0
      ? (() => {
          try {
            return new Date(fetchedAt).toISOString()
          } catch {
            return String(fetchedAt)
          }
        })()
      : 'never'
  return [
    'Pantheon Cockpit diagnostics (Psychoscript GUI contract 1.22)',
    `Schema: ${stringField(info.schema, 64, COCKPIT_SCHEMA)}`,
    `Endpoint: ${stringField(info.baseUrl, 128, ['http://', '127.0.0.1', ':', String(DEFAULT_COCKPIT_PORT)].join(''))} (host ${stringField(info.host, 64, '127.0.0.1')}, port ${stringField(info.port, 16, String(DEFAULT_COCKPIT_PORT))}, transport ${stringField(info.transport, 32, 'auto')})`,
    'Capabilities: network, server-rpc (host server-rpc capability is the only gate for RPC writes, no Pantheon-level auth; server-write is never requested)',
    `RPC: ${stringField(info.rpcId, 64, BRIDGE_RPC_ID)} server registration exists with feature-detect (no-op on old hosts) · option ${info.rpcEnabled === true ? 'enabled' : 'disabled'} · transport ${info.rpcTransport === true ? 'Server.RpcAsync present' : 'unavailable'} · probe ${info.rpcReady === true ? 'ready' : info.rpcChecked === true ? 'failed' : 'not run'}`,
    `RPC status: ${stringField(info.rpcStatusError, 512, 'none') || 'none'}`,
    `Token: ${info.tokenRejected === true ? 'rejected (control characters)' : info.tokenConfigured === true ? 'configured (value never shown)' : 'not configured'}`,
    `Snapshot: ${stringField(snapshotState.status, 32, 'idle')}${
      snapshot
        ? ` · v${stringField(snapshot.version, 64, '?')} · ${stringField(snapshot.kind, 64, '?')}/${stringField(snapshot.source, 64, '?')} · parity ${stringField(snapshot.parity, 128, '?')} · generated ${stringField(snapshot.generatedAt, 64, 'n/a') || 'n/a'}`
        : ''
    }`,
    `Fetched: ${fetchedLabel}`,
    `Error: ${stringField(snapshotState.error, 512, 'none') || 'none'}`,
    `Theme: ${stringField(ctx.theme, 64, '') || 'host default'} · Locale: ${stringField(ctx.locale, 16, 'en')}`,
    `Artifacts: ${stringField(artifacts.status, 32, 'idle')} (${artifactItems.length})`,
    'Storage split: window preferences live in the host Store (prefs); server settings are a separate copy in pantheon.gui.settings via RPC saveSettings, which this window does not read back',
    `Privacy: full snapshot ${prefs.full === true ? 'on (?full=1)' : 'off'}`,
    'Diagnostics contain no secrets; the cockpit token is only reported as configured/not set.',
  ].join('\n')
}

function validateSnapshot(data, baseUrl) {
  try {
    const snapshot = normalizeSnapshot(data)
    return { ok: true, snapshot }
  } catch (error) {
    return {
      ok: false,
      code: 'invalid_schema',
      source: 'http',
      baseUrl,
      message: `Pantheon cockpit endpoint ${baseUrl} did not return a valid ${COCKPIT_SCHEMA} envelope (${errorText(error)}).`,
    }
  }
}

function normalizeHttpResponse(raw, baseUrl) {
  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      code: 'http_unavailable',
      status: 0,
      source: 'http',
      baseUrl,
      message:
        `Pantheon cockpit endpoint ${baseUrl} returned no response. ` +
        'Enable the loopback cockpit with PANTHEON_COCKPIT=1 (matching PANTHEON_COCKPIT_PORT/PANTHEON_COCKPIT_TOKEN) or ensure the Pantheon server RPC bridge is registered.',
    }
  }
  const status = safeGet(raw, 'status')
  const statusCode = typeof status === 'number' && Number.isFinite(status) ? status : 0
  if (safeGet(raw, 'ok') === true) {
    const jsonValue = safeGet(raw, 'json')
    const textValue = safeGet(raw, 'text')
    const data = jsonValue !== undefined ? jsonValue : parseJson(textValue)
    return { ok: true, status: statusCode || 200, data, source: 'http', baseUrl }
  }
  const rawError = safeGet(raw, 'error')
  const reason =
    typeof rawError === 'string' && rawError.length > 0
      ? rawError
      : statusCode > 0
        ? `HTTP ${statusCode}`
        : 'unreachable'
  let message =
    `Pantheon cockpit endpoint ${baseUrl} is unavailable (${reason}). ` +
    'Enable the loopback cockpit with PANTHEON_COCKPIT=1 (matching PANTHEON_COCKPIT_PORT/PANTHEON_COCKPIT_TOKEN) or ensure the Pantheon server RPC bridge is registered.'
  let code = 'http_error'
  if (statusCode === 0) code = 'unreachable'
  else if (statusCode === 401) {
    code = 'unauthorized'
    message = `Pantheon cockpit endpoint ${baseUrl} rejected the request (HTTP 401). Set the plugin option cockpitToken to match PANTHEON_COCKPIT_TOKEN.`
  } else if (statusCode === 404) code = 'not_found'
  else if (statusCode === 421) {
    code = 'misdirected_host'
    message = `Pantheon cockpit endpoint ${baseUrl} rejected the Host header (HTTP 421). Use a loopback host configured with PANTHEON_COCKPIT_HOST.`
  }
  return { ok: false, code, status: statusCode, source: 'http', baseUrl, message }
}

function createBridge(services) {
  const input = services && typeof services === 'object' ? services : {}
  const http = input.http || null
  const server = input.server || null
  const getDirectory = typeof input.getDirectory === 'function' ? input.getDirectory : null
  const config = normalizeOptions(input.options)
  const optionDirectory =
    input.options &&
    typeof input.options === 'object' &&
    typeof input.options.directory === 'string'
      ? input.options.directory
      : ''
  const baseUrl = baseUrlOf(config)
  let rpcStatus = { checked: false, ready: false, error: null }

  function resolveDirectory() {
    let raw = ''
    if (getDirectory) {
      try {
        const value = getDirectory()
        if (typeof value === 'string') raw = value
      } catch {
        raw = ''
      }
    }
    if (!raw && optionDirectory) raw = optionDirectory
    const trimmed = typeof raw === 'string' ? raw.trim() : ''
    if (trimmed.length === 0 || hasControlChars(trimmed)) return undefined
    return trimmed
  }

  function rpcTransportAvailable() {
    return Boolean(server && typeof server.RpcAsync === 'function')
  }

  function rpcGateError() {
    if (!config.rpc) {
      return {
        ok: false,
        code: 'rpc_disabled',
        source: 'rpc',
        message:
          'Pantheon server RPC is disabled in bridge options (cockpitRpc is not true). Enable cockpitRpc=true with host server-rpc capability approval and a passing bridge probe.',
      }
    }
    if (!rpcTransportAvailable()) {
      return {
        ok: false,
        code: 'rpc_unavailable',
        source: 'rpc',
        message: 'Server.RpcAsync is not available in this host.',
      }
    }
    if (!rpcStatus.ready) {
      return {
        ok: false,
        code: 'rpc_not_registered',
        source: 'rpc',
        message:
          rpcStatus.error ||
          'Pantheon server RPC bridge registration/health check has not succeeded; writes stay disabled.',
      }
    }
    return null
  }

  function info() {
    return {
      schema: COCKPIT_SCHEMA,
      baseUrl,
      port: config.port,
      host: config.host,
      transport: config.transport,
      rpcId: BRIDGE_RPC_ID,
      rpcEnabled: config.rpc,
      rpcTransport: rpcTransportAvailable(),
      rpcChecked: rpcStatus.checked,
      rpcReady: rpcStatus.ready,
      rpcStatusError: rpcStatus.error,
      tokenConfigured: config.token !== undefined,
      tokenRejected: config.tokenRejected,
      readOnlyActions: READ_ONLY_ACTIONS.slice(),
    }
  }

  async function fetchSnapshotHttp(full) {
    if (config.tokenRejected) {
      return {
        ok: false,
        code: 'invalid_token',
        status: 0,
        source: 'http',
        baseUrl,
        message:
          'Plugin option cockpitToken contains control characters or only whitespace and was rejected; no request was sent.',
      }
    }
    if (!http || typeof http.FetchAsync !== 'function') {
      return {
        ok: false,
        code: 'http_unavailable',
        status: 0,
        source: 'http',
        baseUrl,
        message:
          'The host Http service is not available in this window. ' +
          'Enable the loopback cockpit with PANTHEON_COCKPIT=1 or ensure the Pantheon server RPC bridge is registered.',
      }
    }
    const headers = { accept: 'application/json' }
    if (config.token !== undefined) headers[COCKPIT_TOKEN_HEADER] = config.token
    const params = []
    if (full) params.push('full=1')
    const directory = resolveDirectory()
    if (directory) params.push(`directory=${encodeURIComponent(directory)}`)
    const url = `${baseUrl}/snapshot${params.length > 0 ? `?${params.join('&')}` : ''}`
    try {
      const raw = await http.FetchAsync({
        url,
        method: 'GET',
        headers,
        timeout: 15,
      })
      const response = normalizeHttpResponse(raw, baseUrl)
      if (!response.ok) return response
      const checked = validateSnapshot(response.data, baseUrl)
      if (!checked.ok) {
        return {
          ...checked,
          status: response.status,
          source: response.source,
          baseUrl,
        }
      }
      return {
        ok: true,
        status: response.status,
        snapshot: checked.snapshot,
        source: 'http',
        baseUrl,
      }
    } catch (error) {
      return {
        ok: false,
        code: 'http_exception',
        status: 0,
        source: 'http',
        baseUrl,
        message: `Pantheon cockpit request to ${baseUrl} failed: ${errorText(error)}`,
      }
    }
  }

  async function rpcCall(method, payload) {
    let raw
    try {
      const directory = resolveDirectory()
      const rpcInput = payload === undefined ? {} : payload
      raw = directory
        ? await server.RpcAsync(BRIDGE_RPC_ID, method, rpcInput, { directory })
        : await server.RpcAsync(BRIDGE_RPC_ID, method, rpcInput)
    } catch (error) {
      return {
        ok: false,
        code: 'rpc_exception',
        source: 'rpc',
        message: `Pantheon server RPC ${BRIDGE_RPC_ID}.${method} failed: ${errorText(error)}`,
      }
    }
    try {
      if (!raw || typeof raw !== 'object') {
        return {
          ok: false,
          code: 'rpc_invalid_response',
          source: 'rpc',
          message: `Pantheon server RPC ${BRIDGE_RPC_ID}.${method} returned no response.`,
        }
      }
      const statusValue = safeGet(raw, 'status')
      const status =
        typeof statusValue === 'number' && Number.isFinite(statusValue) ? statusValue : 0
      if (safeGet(raw, 'ok') !== true) {
        const rawError = safeGet(raw, 'error')
        const reason =
          typeof rawError === 'string' && rawError.length > 0
            ? status > 0
              ? `HTTP ${status}: ${rawError}`
              : rawError
            : status > 0
              ? `HTTP ${status}`
              : 'request failed'
        return {
          ok: false,
          code: status === 403 ? 'forbidden' : 'rpc_failed',
          status,
          source: 'rpc',
          message: `Pantheon server RPC ${BRIDGE_RPC_ID}.${method} failed (${reason}).`,
        }
      }
      const jsonValue = safeGet(raw, 'json')
      const textValue = safeGet(raw, 'text')
      const outer = jsonValue !== undefined ? jsonValue : parseJson(textValue)
      // OpenCode v2.6.7 server.rpc wraps handler output in `{ output: <handlerReturn> }`.
      const unwrapped =
        isPlainObject(outer) && Object.hasOwn(outer, 'output') ? safeGet(outer, 'output') : outer
      // gui-rpc-bridge wraps handler replies in `{ ok, status, json?, error? }`.
      if (
        isPlainObject(unwrapped) &&
        typeof safeGet(unwrapped, 'ok') === 'boolean' &&
        typeof safeGet(unwrapped, 'status') === 'number' &&
        Number.isFinite(safeGet(unwrapped, 'status'))
      ) {
        const innerOk = safeGet(unwrapped, 'ok')
        const innerStatus = safeGet(unwrapped, 'status')
        if (!innerOk) {
          const innerError = safeGet(unwrapped, 'error')
          const reason =
            typeof innerError === 'string' && innerError.length > 0
              ? innerStatus > 0
                ? `HTTP ${innerStatus}: ${innerError}`
                : innerError
              : innerStatus > 0
                ? `HTTP ${innerStatus}`
                : 'request failed'
          return {
            ok: false,
            code: innerStatus === 403 ? 'forbidden' : 'rpc_failed',
            status: innerStatus,
            source: 'rpc',
            message: `Pantheon server RPC ${BRIDGE_RPC_ID}.${method} failed (${reason}).`,
          }
        }
        const innerJson = safeGet(unwrapped, 'json')
        const innerText = safeGet(unwrapped, 'text')
        const innerData = innerJson !== undefined ? innerJson : parseJson(innerText)
        return {
          ok: true,
          status: innerStatus || status || 200,
          data: innerData,
          json: innerData,
          source: 'rpc',
        }
      }
      return { ok: true, status: status || 200, data: unwrapped, json: unwrapped, source: 'rpc' }
    } catch (error) {
      return {
        ok: false,
        code: 'rpc_invalid_response',
        source: 'rpc',
        message: `Pantheon server RPC ${BRIDGE_RPC_ID}.${method} response could not be read: ${errorText(error)}`,
      }
    }
  }

  async function probeRpc(request) {
    const full = Boolean(request && request.full === true)
    if (!config.rpc) {
      rpcStatus = {
        checked: true,
        ready: false,
        error:
          'Pantheon server RPC is disabled in bridge options (cockpitRpc is not true). Enable cockpitRpc=true with host server-rpc capability approval.',
      }
      return { ok: false, code: 'rpc_disabled', source: 'rpc', message: rpcStatus.error }
    }
    if (!rpcTransportAvailable()) {
      rpcStatus = {
        checked: true,
        ready: false,
        error: 'Server.RpcAsync is not available in this host.',
      }
      return { ok: false, code: 'rpc_unavailable', source: 'rpc', message: rpcStatus.error }
    }
    const result = await rpcCall('snapshot', { full })
    if (!result.ok) {
      rpcStatus = { checked: true, ready: false, error: result.message }
      return { ...result, code: 'rpc_not_registered' }
    }
    const checked = validateSnapshot(result.data, `${BRIDGE_RPC_ID}:snapshot`)
    if (!checked.ok) {
      rpcStatus = { checked: true, ready: false, error: checked.message }
      return { ok: false, code: 'rpc_not_registered', source: 'rpc', message: checked.message }
    }
    rpcStatus = { checked: true, ready: true, error: null }
    return {
      ok: true,
      status: result.status,
      snapshot: checked.snapshot,
      full,
      source: 'rpc',
    }
  }

  async function snapshot(request) {
    const full = Boolean(request && request.full === true)
    if (config.transport === 'rpc' && config.rpc) {
      const probe = await probeRpc({ full })
      if (probe.ok) {
        return { ok: true, status: probe.status, snapshot: probe.snapshot, source: 'rpc' }
      }
      const httpResult = await fetchSnapshotHttp(full)
      return httpResult.ok ? httpResult : { ...probe, http: httpResult }
    }
    const httpResult = await fetchSnapshotHttp(full)
    if (httpResult.ok) return httpResult
    if (config.transport === 'http' || !config.rpc) return httpResult
    const probe = await probeRpc({ full })
    if (probe.ok) {
      return { ok: true, status: probe.status, snapshot: probe.snapshot, source: 'rpc' }
    }
    return { ...httpResult, rpc: probe }
  }

  async function postBoardMessage(request) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      return {
        ok: false,
        code: 'invalid_input',
        source: 'rpc',
        message: 'Board message payload must be an object.',
      }
    }
    const keys = Object.keys(request)
    if (keys.some((key) => !['body', 'channel', 'tag'].includes(key))) {
      return {
        ok: false,
        code: 'invalid_input',
        source: 'rpc',
        message: 'Unknown board message field.',
      }
    }
    const body = typeof request.body === 'string' ? request.body.trim() : ''
    if (body.length === 0 || body.length > MAX_BOARD_BODY_LENGTH) {
      return {
        ok: false,
        code: 'invalid_input',
        source: 'rpc',
        message: `Board message body must be between 1 and ${MAX_BOARD_BODY_LENGTH} characters.`,
      }
    }
    const payload = { body }
    if (request.channel !== undefined) {
      if (typeof request.channel !== 'string') {
        return {
          ok: false,
          code: 'invalid_input',
          source: 'rpc',
          message: 'Board channel must be a string.',
        }
      }
      const channel = request.channel.trim()
      if (!SAFE_CHANNEL_RE.test(channel)) {
        return {
          ok: false,
          code: 'invalid_input',
          source: 'rpc',
          message: 'Board channel is invalid.',
        }
      }
      payload.channel = channel
    }
    if (request.tag !== undefined) {
      if (typeof request.tag !== 'string' || !VALID_BOARD_TAGS.includes(request.tag)) {
        return { ok: false, code: 'invalid_input', source: 'rpc', message: 'Board tag is invalid.' }
      }
      payload.tag = request.tag
    }
    const gate = rpcGateError()
    if (gate) return gate
    return rpcCall('postBoardMessage', payload)
  }

  async function saveSettings(request) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      return {
        ok: false,
        code: 'invalid_input',
        source: 'rpc',
        message: 'Settings payload must be an object.',
      }
    }
    const keys = Object.keys(request)
    if (keys.length === 0) {
      return {
        ok: false,
        code: 'invalid_input',
        source: 'rpc',
        message: 'Settings payload is empty.',
      }
    }
    if (keys.some((key) => !GUI_SETTINGS_KEYS.includes(key))) {
      return {
        ok: false,
        code: 'unknown_setting_key',
        source: 'rpc',
        message:
          'Only tab, locale and full may be saved through the server settings RPC; window prefs stay in the host Store.',
      }
    }
    const patch = {}
    for (const key of keys) {
      const value = request[key]
      if (key === 'tab') {
        if (typeof value !== 'string' || !VALID_TABS.includes(value)) {
          return { ok: false, code: 'invalid_input', source: 'rpc', message: 'Invalid tab value.' }
        }
        patch.tab = value
      } else if (key === 'locale') {
        if (typeof value !== 'string' || !VALID_LOCALES.includes(value)) {
          return {
            ok: false,
            code: 'invalid_input',
            source: 'rpc',
            message: 'Invalid locale value.',
          }
        }
        patch.locale = value
      } else if (key === 'full') {
        if (typeof value !== 'boolean') {
          return { ok: false, code: 'invalid_input', source: 'rpc', message: 'Invalid full value.' }
        }
        patch.full = value
      }
    }
    const gate = rpcGateError()
    if (gate) return gate
    return rpcCall('saveSettings', patch)
  }

  function sanitizeMemorySearchInput(request) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      return { ok: false, message: 'Memory search input must be an object.' }
    }
    const keys = Object.keys(request)
    if (keys.some((key) => !['query', 'namespace', 'top_k'].includes(key))) {
      return { ok: false, message: 'Unknown memory search field.' }
    }
    if (typeof request.query !== 'string') {
      return { ok: false, message: 'Memory search query is required.' }
    }
    const query = request.query.trim()
    if (query.length === 0 || query.length > MAX_MEMORY_QUERY_LENGTH) {
      return { ok: false, message: 'Memory search query is invalid.' }
    }
    const payload = { query }
    if (request.namespace !== undefined) {
      if (typeof request.namespace !== 'string') {
        return { ok: false, message: 'Memory search namespace must be a string.' }
      }
      const namespace = request.namespace.trim()
      if (namespace.length > 128 || hasControlChars(namespace)) {
        return { ok: false, message: 'Memory search namespace is invalid.' }
      }
      if (namespace.length > 0) payload.namespace = namespace
    }
    if (request.top_k !== undefined) {
      if (
        typeof request.top_k !== 'number' ||
        !Number.isFinite(request.top_k) ||
        request.top_k <= 0
      ) {
        return { ok: false, message: 'Memory search top_k is invalid.' }
      }
      payload.top_k = Math.min(Math.max(Math.floor(request.top_k), 1), MAX_MEMORY_RESULTS)
    }
    return { ok: true, payload }
  }

  async function runAction(action, request) {
    if (typeof action !== 'string' || !READ_ONLY_ACTIONS.includes(action)) {
      return {
        ok: false,
        code: 'action_not_allowed',
        source: 'rpc',
        message: `Action ${JSON.stringify(action)} is not an allowed read-only Cockpit action.`,
      }
    }
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      return {
        ok: false,
        code: 'invalid_input',
        source: 'rpc',
        message: 'Action input must be an object.',
      }
    }
    let payload
    if (action === 'read-artifact') {
      const keys = Object.keys(request)
      if (keys.some((key) => key !== 'path')) {
        return {
          ok: false,
          code: 'invalid_input',
          source: 'rpc',
          message: 'Unknown read-artifact field.',
        }
      }
      const checked = validateArtifactFilePath(request.path)
      if (!checked.ok) {
        return {
          ok: false,
          code: 'invalid_path',
          source: 'rpc',
          message: `Refused artifact path: ${checked.error}.`,
        }
      }
      payload = { path: checked.path }
    } else {
      const checked = sanitizeMemorySearchInput(request)
      if (!checked.ok) {
        return { ok: false, code: 'invalid_input', source: 'rpc', message: checked.message }
      }
      payload = checked.payload
    }
    const gate = rpcGateError()
    if (gate) return gate
    return rpcCall('runAction', { action, input: payload })
  }

  async function fetchSettingsHttp() {
    if (config.tokenRejected) {
      return {
        ok: false,
        code: 'invalid_token',
        status: 0,
        source: 'http',
        baseUrl,
        message:
          'Plugin option cockpitToken contains control characters or only whitespace and was rejected; no request was sent.',
      }
    }
    if (!http || typeof http.FetchAsync !== 'function') {
      return {
        ok: false,
        code: 'http_unavailable',
        status: 0,
        source: 'http',
        baseUrl,
        message: 'Http.FetchAsync is not available in this host.',
      }
    }
    const headers = { accept: 'application/json' }
    if (config.token !== undefined) headers[COCKPIT_TOKEN_HEADER] = config.token
    const directory = resolveDirectory()
    const settingsUrl = `${baseUrl}/settings${directory ? `?directory=${encodeURIComponent(directory)}` : ''}`
    try {
      const raw = await http.FetchAsync({
        url: settingsUrl,
        method: 'GET',
        headers,
        timeout: 15,
      })
      const response = normalizeHttpResponse(raw, baseUrl)
      if (!response.ok) return response
      const normalized = normalizeSettingsPayload(response.data)
      if (!normalized) {
        return {
          ok: false,
          code: 'invalid_response',
          status: response.status,
          source: 'http',
          baseUrl,
          message: 'Pantheon settings response was not a JSON object.',
        }
      }
      return {
        ok: true,
        status: response.status || 200,
        data: normalized,
        json: normalized,
        source: 'http',
        readOnly: true,
      }
    } catch (error) {
      return {
        ok: false,
        code: 'http_exception',
        status: 0,
        source: 'http',
        baseUrl,
        message: `Pantheon settings request to ${baseUrl} failed: ${errorText(error)}`,
      }
    }
  }

  async function readSettings() {
    const gate = rpcGateError()
    if (!gate) {
      const rpcResult = await rpcCall('readSettings', {})
      if (rpcResult?.ok) {
        const raw = rpcResult.json ?? rpcResult.data
        const normalized = normalizeSettingsPayload(raw) ?? raw
        return { ...rpcResult, data: normalized, json: normalized }
      }
    }
    return fetchSettingsHttp()
  }

  async function applySettings(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return {
        ok: false,
        code: 'invalid_input',
        source: 'rpc',
        message: 'Settings patch must be an object.',
      }
    }
    const keys = Object.keys(patch)
    if (keys.length === 0 || keys.some((key) => !APPLY_SETTINGS_KEYS.includes(key))) {
      return {
        ok: false,
        code: 'invalid_input',
        source: 'rpc',
        message: `Settings patch must contain only allowed sections: ${APPLY_SETTINGS_KEYS.join(', ')}.`,
      }
    }
    const gate = rpcGateError()
    if (gate) return gate
    const rpcResult = await rpcCall('applySettings', patch)
    if (rpcResult?.ok) {
      const raw = rpcResult.json ?? rpcResult.data
      const normalized = normalizeSettingsPayload(raw) ?? raw
      return { ...rpcResult, data: normalized, json: normalized }
    }
    return rpcResult
  }

  return {
    info,
    probeRpc,
    snapshot,
    postBoardMessage,
    saveSettings,
    readSettings,
    applySettings,
    runAction,
  }
}

module.exports = {
  COCKPIT_SCHEMA,
  DEFAULT_COCKPIT_PORT,
  COCKPIT_TOKEN_HEADER,
  BRIDGE_RPC_ID,
  BRIDGE_METHODS,
  READ_ONLY_ACTIONS,
  GUI_SETTINGS_KEYS,
  SETTINGS_SECTIONS,
  APPLY_SETTINGS_KEYS,
  SERVER_SETTINGS_STORAGE_KEY,
  MAX_BOARD_BODY_LENGTH,
  VALID_BOARD_TAGS,
  LIMITS,
  normalizeOptions,
  normalizeSnapshot,
  normalizeSettingsPayload,
  buildDiagnosticsText,
  validateSnapshot,
  createBridge,
}
