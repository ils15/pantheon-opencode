/**
 * provider-usage.ts — how much of each provider's limit is used.
 *
 * Read-only and small on purpose: one request per provider (two for Command Code), one shared
 * answer shape, no history and no files. The first native quota (removed in 1.6.2) also kept
 * history, ran command-line tools and read other programs' logins; none of that is here.
 *
 * SECURITY POSTURE
 * - A login comes only from OpenCode (`context.integration.connection`), which also renews it.
 *   Keys that exist only as environment variables are not used: one variable can belong to two
 *   providers, and a key must never reach the wrong one.
 * - Every address is a constant below, or derives from the login itself for the OpenCode Console
 *   and GitHub Enterprise, checked by `consoleServer` and `copilotHost`. Redirects are refused.
 * - Nothing here logs or stores a login, an account id or an answer's text. The result carries
 *   only numbers, times and the fixed names below.
 *
 * The request and answer shapes of the providers were learned from `@slkiser/opencode-quota`
 * (MIT, see `src/plugins/tui/THIRD_PARTY_NOTICES.md`).
 *
 * @module pantheon/provider-usage
 */

export type UsageWindowKind = '5h' | 'day' | 'week' | 'month' | 'period'

export interface UsageWindow {
  readonly kind: UsageWindowKind
  /** 0 to 100, already used. */
  readonly percent: number
  /** The provider itself says that nothing more goes through. */
  readonly limited: boolean
  readonly resetsAt: number | null
}

export interface UsageMoney {
  readonly amount: number
  readonly currency: 'USD' | 'CNY'
  /** `left` is a balance; `spent` is what a key without a limit spent this month. */
  readonly meaning: 'left' | 'spent'
}

export interface UsageReading {
  readonly windows: readonly UsageWindow[]
  readonly money: UsageMoney | null
}

export interface ProviderUsage extends UsageReading {
  readonly id: string
  readonly label: string
  /** The model providers whose use counts here, to find the one of the model in use. */
  readonly modelProviders: readonly string[]
  /** `sign-in`: the login was refused. `no-answer`: nothing readable came back yet. */
  readonly state: 'ok' | 'sign-in' | 'no-answer'
  readonly readAt: number | null
}

export interface ProviderUsageAnswer {
  readonly providers: readonly ProviderUsage[]
  /** A provider is still answering; ask again in a moment. */
  readonly pending: boolean
}

/** One login as OpenCode hands it over, reduced to what an adapter may use. */
export interface UsageLogin {
  readonly type: 'oauth' | 'key'
  readonly secret: string
  readonly methodID: string | null
  readonly metadata: Readonly<Record<string, unknown>>
}

type Ask = (url: string, headers?: Readonly<Record<string, string>>) => Promise<unknown>

export interface UsageAdapter {
  readonly id: string
  readonly label: string
  /** OpenCode login ids, the first saved one wins. */
  readonly logins: readonly string[]
  readonly accepts: 'oauth' | 'key' | 'both'
  readonly modelProviders?: readonly string[]
  /** How long a good answer is reused. */
  readonly reuseMs?: number
  /** Null: the login is fine, but there is no plan or balance to show. */
  readonly read: (ask: Ask, login: UsageLogin, now: number) => Promise<UsageReading | null>
}

const MINUTE = 60_000
const REUSE_MS = 5 * MINUTE
const RETRY_MS = 15 * MINUTE
const MAX_RETRY_MS = 60 * MINUTE
/** A refused login is often renewed right after, so it is tried again sooner. */
const SIGN_IN_RETRY_MS = MINUTE
const REQUEST_TIMEOUT_MS = 5_000
/** How long the screen waits for slow providers before it draws the others. */
const PATIENCE_MS = 1_500
const MAX_BODY_BYTES = 256 * 1024

class UsageError extends Error {
  readonly reason: 'sign-in' | 'no-plan' | 'no-answer'
  readonly retryMs: number | null
  constructor(reason: UsageError['reason'], retryMs: number | null = null) {
    // The message never carries an address, a status text or a body.
    super(`provider usage: ${reason}`)
    this.reason = reason
    this.retryMs = retryMs
  }
}

// ─── Reading an answer ───────────────────────────────────────────────

type Fields = Record<string, unknown>

const fields = (value: unknown): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {}
const list = (value: unknown): Fields[] =>
  Array.isArray(value) ? value.slice(0, 64).map(fields) : []

function number(value: unknown): number | null {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null
}

/** An ISO text, seconds or milliseconds since 1970. */
function time(value: unknown): number | null {
  const parsed =
    typeof value === 'string' && !/^\d+$/.test(value) ? Date.parse(value) : number(value)
  if (parsed === null || !Number.isFinite(parsed) || parsed <= 0) return null
  return parsed < 1e11 ? parsed * 1_000 : parsed
}

function after(now: number, amount: unknown, unitMs: number): number | null {
  const value = number(amount)
  return value === null || value <= 0 ? null : now + value * unitMs
}

function used(
  kind: UsageWindowKind,
  percent: number | null,
  resetsAt: number | null,
  limited = false,
): UsageWindow[] {
  if (percent === null) return []
  const clamped = Math.min(100, Math.max(0, percent))
  return [{ kind, percent: clamped, limited: limited || clamped >= 100, resetsAt }]
}

const share = (amount: number | null, limit: number | null): number | null =>
  amount === null || limit === null || limit <= 0 ? null : (amount / limit) * 100
const fromLeft = (left: number | null): number | null => (left === null ? null : 100 - left)

function kindOfSeconds(seconds: number | null): UsageWindowKind {
  if (seconds === null) return 'period'
  const hours = seconds / 3_600
  if (hours === 5) return '5h'
  if (hours === 24) return 'day'
  if (hours === 168) return 'week'
  return hours >= 28 * 24 && hours <= 31 * 24 ? 'month' : 'period'
}

function kindOfName(value: unknown): UsageWindowKind {
  const name = String(value ?? '').toUpperCase()
  if (name.includes('WEEK')) return 'week'
  if (name.includes('MONTH')) return 'month'
  return name.includes('DAY') || name.includes('DAILY') ? 'day' : 'period'
}

const ORDER: readonly UsageWindowKind[] = ['5h', 'day', 'week', 'month', 'period']

/** One row for each length of time; where a plan has two, the fuller one decides. */
function reading(windows: readonly UsageWindow[], money: UsageMoney | null = null): UsageReading {
  if (windows.length === 0 && money === null) throw new UsageError('no-answer')
  return {
    windows: ORDER.flatMap((kind) => {
      const same = windows.filter((window) => window.kind === kind)
      return same.length === 0 ? [] : [same.reduce((a, b) => (b.percent > a.percent ? b : a))]
    }),
    money,
  }
}

function money(
  amount: number | null,
  currency: unknown = 'USD',
  meaning: UsageMoney['meaning'] = 'left',
): UsageMoney | null {
  if (amount === null || (currency !== 'USD' && currency !== 'CNY')) return null
  return { amount: Math.max(0, amount), currency, meaning }
}

// ─── Addresses that depend on the login ──────────────────────────────

const CONSOLE = 'https://opencode.ai/console'
const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost'])

/** The Console this login signed in to: https, or a Console running on this computer. */
export function consoleServer(metadata: Readonly<Record<string, unknown>>): string {
  if (typeof metadata.server !== 'string') return CONSOLE
  let url: URL
  try {
    url = new URL(metadata.server)
  } catch {
    throw new UsageError('no-answer')
  }
  const safe = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname))
  if (!safe || url.username !== '' || url.password !== '') throw new UsageError('no-answer')
  // Older logins hold the retired address of the same Console.
  if (url.hostname === 'console.opencode.ai') return CONSOLE
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

/** github.com, or the company's own `*.ghe.com`. A login of any other host is not used. */
export function copilotHost(metadata: Readonly<Record<string, unknown>>): string {
  const company = metadata.enterpriseUrl
  if (company === undefined || company === null || company === '') return 'api.github.com'
  const name = /^(?:https:\/\/)?([a-z0-9-]+\.ghe\.com)\/?$/i.exec(String(company))?.[1]
  if (name === undefined) throw new UsageError('no-plan')
  return `api.${name.toLowerCase()}`
}

function openAiAccount(login: UsageLogin): string | null {
  const saved = login.metadata.accountID ?? login.metadata.accountId
  if (typeof saved === 'string' && /^[\w-]{1,128}$/.test(saved)) return saved
  try {
    const claims = fields(
      JSON.parse(Buffer.from(login.secret.split('.')[1] ?? '', 'base64url').toString('utf8')),
    )
    const id = fields(claims['https://api.openai.com/auth']).chatgpt_account_id
    return typeof id === 'string' && /^[\w-]{1,128}$/.test(id) ? id : null
  } catch {
    return null
  }
}

// ─── One adapter for each provider ───────────────────────────────────

function kimi(id: string, label: string, logins: readonly string[], url: string): UsageAdapter {
  const resetOf = (row: Fields, now: number) =>
    time(row.reset_at ?? row.resetAt ?? row.reset_time ?? row.resetTime) ??
    after(now, row.reset_in ?? row.resetIn ?? row.ttl, 1_000)
  return {
    id,
    label,
    logins,
    accepts: 'key',
    read: async (ask, _login, now) => {
      const body = fields(await ask(url))
      const data = Array.isArray(fields(body.data).limits) ? fields(body.data) : body
      const windows = list(data.limits).flatMap((item) => {
        const detail = item.detail === undefined ? item : fields(item.detail)
        const span = fields(item.window)
        const unit = String(span.timeUnit ?? '')
        const seconds = unit.includes('MINUTE')
          ? 60
          : unit.includes('HOUR')
            ? 3_600
            : unit.includes('DAY')
              ? 86_400
              : 1
        const length = number(span.duration)
        const limit = number(detail.limit)
        const left = number(detail.remaining)
        const amount =
          number(detail.used) ?? (limit === null || left === null ? null : limit - left)
        return used(
          kindOfSeconds(length === null ? null : length * seconds),
          share(amount, limit),
          resetOf(detail, now),
        )
      })
      // The block named `usage` still holds a weekly limit that Kimi no longer applies.
      for (const [name, value] of Object.entries(fields(data.usages)).slice(0, 16)) {
        const kind = name.includes('5h') ? '5h' : kindOfName(name)
        if (kind === '5h' && windows.some((window) => window.kind === '5h')) continue
        const ratio = number(fields(value).used_ratio)
        windows.push(
          ...used(kind, ratio === null ? null : ratio * 100, resetOf(fields(value), now)),
        )
      }
      return reading(windows)
    },
  }
}

function minimax(
  id: string,
  label: string,
  logins: readonly string[],
  url: string,
  counts: 'used' | 'left',
): UsageAdapter {
  return {
    id,
    label,
    logins,
    accepts: 'key',
    read: async (ask, _login, now) => {
      const body = fields(await ask(url))
      if (number(fields(body.base_resp).status_code) !== 0) throw new UsageError('no-answer')
      const nameOf = (row: Fields) =>
        String(row.model_name ?? '')
          .trim()
          .toLowerCase()
      const models = list(body.model_remains).filter(
        (row) => nameOf(row).startsWith('minimax-m') || nameOf(row) === 'general',
      )
      const all = models.filter((row) => nameOf(row) === 'minimax-m*')
      const windows = (all.length > 0 ? all : models).flatMap((row) => {
        const one = (kind: UsageWindowKind, prefix: string, resetIn: unknown) => {
          const total = number(row[`${prefix}_total_count`])
          const count = number(row[`${prefix}_usage_count`])
          const byCount = share(count, total)
          const percent =
            byCount === null
              ? fromLeft(number(row[`${prefix}_remaining_percent`]))
              : counts === 'used'
                ? byCount
                : 100 - byCount
          return used(kind, percent, after(now, resetIn, 1))
        }
        return [
          ...one('5h', 'current_interval', row.remains_time),
          ...one('week', 'current_weekly', row.weekly_remains_time),
        ]
      })
      return reading(windows)
    },
  }
}

function glm(id: string, label: string, logins: readonly string[], url: string): UsageAdapter {
  return {
    id,
    label,
    logins,
    accepts: 'key',
    read: async (ask, login) => {
      // These two take the key alone, with no `Bearer` in front.
      const body = fields(await ask(url, { authorization: login.secret }))
      if (body.success === false) throw new UsageError('no-answer')
      const limits = list(fields(body.data).limits ?? body.limits)
      return reading(
        limits.flatMap((row) =>
          row.type === 'TOKENS_LIMIT' || row.type === 'CREDIT_LIMIT'
            ? used(
                row.unit === 3 ? '5h' : row.unit === 6 ? 'week' : 'period',
                number(row.percentage),
                time(row.nextResetTime),
              )
            : [],
        ),
      )
    },
  }
}

export const USAGE_ADAPTERS: readonly UsageAdapter[] = [
  {
    id: 'opencode-go',
    label: 'OpenCode Go',
    logins: ['opencode-go', 'opencode'],
    accepts: 'both',
    modelProviders: ['opencode-go', 'opencode'],
    // The same address that OpenCode's own `/usage` window asks.
    reuseMs: MINUTE,
    read: async (ask, login) => {
      const org = login.metadata.orgID
      const body = await ask(
        `${new URL(consoleServer(login.metadata)).origin}/zen/go/v1/usage`,
        typeof org === 'string' ? { 'x-opencode-org-id': org } : {},
      )
      const usage = fields(fields(body).usage)
      const one = (kind: UsageWindowKind, value: unknown) => {
        const row = fields(value)
        return used(kind, number(row.percent), time(row.resetsAt), row.status === 'rate-limited')
      }
      return reading([
        ...one('5h', usage.rolling),
        ...one('week', usage.weekly),
        ...one('month', usage.monthly),
      ])
    },
  },
  {
    id: 'opencode-zen',
    label: 'OpenCode Zen',
    logins: ['opencode'],
    accepts: 'oauth',
    read: async (ask, login) => {
      const org = login.metadata.orgID
      const body = fields(
        await ask(
          `${consoleServer(login.metadata)}/api/billing/status`,
          typeof org === 'string' ? { 'x-org-id': org } : {},
        ),
      )
      const units = number(body.balanceMicroCents)
      if (units === null) throw new UsageError('no-answer')
      // An account that never bought Zen credit has nothing to show.
      return units <= 0 ? null : reading([], money(units / 100_000_000))
    },
  },
  {
    id: 'openai',
    label: 'OpenAI',
    logins: ['openai'],
    accepts: 'oauth',
    read: async (ask, login, now) => {
      // This kind of login shares only model access, not the account's limits.
      if (login.methodID === 'chatgpt-token-sharing') return null
      const account = openAiAccount(login)
      const body = fields(
        await ask(
          'https://chatgpt.com/backend-api/wham/usage',
          account === null ? {} : { 'chatgpt-account-id': account },
        ),
      )
      const limits = fields(body.rate_limit)
      const credits = fields(body.credits)
      return reading(
        [limits.primary_window, limits.secondary_window].flatMap((value) => {
          const row = fields(value)
          return used(
            kindOfSeconds(number(row.limit_window_seconds)),
            number(row.used_percent),
            time(row.reset_at) ?? after(now, row.reset_after_seconds, 1_000),
          )
        }),
        credits.has_credits === true ? money(number(credits.balance)) : null,
      )
    },
  },
  {
    id: 'github-copilot',
    label: 'GitHub Copilot',
    logins: ['github-copilot'],
    accepts: 'oauth',
    read: async (ask, login) => {
      const body = fields(
        await ask(`https://${copilotHost(login.metadata)}/copilot_internal/user`, {
          authorization: `token ${login.secret}`,
          'x-github-api-version': '2025-04-01',
        }),
      )
      const premium = fields(fields(body.quota_snapshots).premium_interactions)
      if (premium.unlimited === true) return null
      const total = number(premium.entitlement)
      const left = number(premium.quota_remaining ?? premium.remaining)
      const percent =
        fromLeft(number(premium.percent_remaining)) ??
        (left === null || total === null ? null : share(total - left, total))
      return reading(
        used('month', percent, time(body.quota_reset_date_utc ?? body.quota_reset_date)),
      )
    },
  },
  {
    id: 'google-ai-plan',
    label: 'Google AI Plan',
    logins: ['google-ai-plan'],
    accepts: 'oauth',
    read: async (ask) => {
      const body = fields(
        await ask('https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota'),
      )
      if (body.remainingPercentage === undefined) return null
      return reading(
        used('month', fromLeft(number(body.remainingPercentage)), time(body.resetTime)),
      )
    },
  },
  {
    id: 'xai',
    label: 'xAI',
    logins: ['xai'],
    accepts: 'oauth',
    read: async (ask) => {
      // The address answers only to requests that name this surface.
      const body = fields(
        await ask('https://cli-chat-proxy.grok.com/v1/billing?format=credits', {
          'x-grok-client-surface': 'grok-build',
          'x-grok-client-version': '1.0.0',
        }),
      )
      const config = fields(body.config)
      const period = fields(config.currentPeriod)
      const hasPeriod = period.type !== undefined || period.end !== undefined
      if (!hasPeriod && config.creditUsagePercent === undefined) return null
      // Zero is left out of the answer, so a period without a number means nothing used.
      return reading(
        used(
          kindOfName(period.type),
          config.creditUsagePercent === undefined ? 0 : number(config.creditUsagePercent),
          time(period.end) ?? time(config.billingPeriodEnd),
        ),
      )
    },
  },
  glm('zai', 'Z.ai', ['zai-coding-plan'], 'https://api.z.ai/api/monitor/usage/quota/limit'),
  glm(
    'zhipu',
    'Zhipu',
    ['zhipuai-coding-plan', 'zhipu-coding-plan'],
    'https://bigmodel.cn/api/monitor/usage/quota/limit',
  ),
  kimi('kimi', 'Kimi Code', ['kimi-code-plan-global'], 'https://api.kimi.ai/coding/v1/usages'),
  kimi(
    'kimi-cn',
    'Kimi Code (CN)',
    ['kimi-for-coding', 'kimi-code-plan-cn'],
    'https://api.kimi.com/coding/v1/usages',
  ),
  minimax(
    'minimax',
    'MiniMax',
    ['minimax-coding-plan'],
    'https://api.minimax.io/v1/api/openplatform/coding_plan/remains',
    'left',
  ),
  minimax(
    'minimax-cn',
    'MiniMax (CN)',
    ['minimax-cn-coding-plan', 'minimax-china-coding-plan'],
    'https://api.minimaxi.com/v1/token_plan/remains',
    'used',
  ),
  {
    id: 'ollama-cloud',
    label: 'Ollama Cloud',
    logins: ['ollama-cloud'],
    accepts: 'key',
    read: async (ask) => {
      const body = fields(await ask('https://ollama.com/api/balance'))
      const included = fields(body.included)
      const one = (kind: UsageWindowKind, value: unknown) =>
        used(kind, fromLeft(number(fields(value).remaining_percent)), time(fields(value).resets_at))
      const left = number(included.balance_usd)
      const allowance = number(included.allowance_usd)
      const bought = number(fields(body.purchased).balance_usd)
      return reading(
        [
          ...one('5h', included.session),
          ...one('week', included.weekly),
          ...used(
            'period',
            left === null || allowance === null ? null : share(allowance - left, allowance),
            time(fields(included.period).until),
          ),
        ],
        bought !== null && bought > 0 ? money(bought) : null,
      )
    },
  },
  {
    id: 'commandcode',
    label: 'Command Code',
    logins: ['commandcode'],
    accepts: 'key',
    read: async (ask) => {
      const base = 'https://api.commandcode.ai/alpha'
      const org = fields(fields(await ask(`${base}/whoami?limits=1`)).org).id
      const query = typeof org === 'string' ? `?${new URLSearchParams({ orgId: org })}` : ''
      const limits = fields(fields(await ask(`${base}/billing/credits${query}`)).windowLimits)
      const one = (kind: UsageWindowKind, value: unknown) => {
        const row = fields(value)
        return used(kind, share(number(row.used), number(row.cap)), time(row.resetAt))
      }
      const windows = [...one('5h', limits.fiveHour), ...one('week', limits.weekly)]
      return windows.length === 0 ? null : reading(windows)
    },
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    logins: ['openrouter'],
    accepts: 'both',
    read: async (ask) => {
      const data = fields(fields(await ask('https://openrouter.ai/api/v1/key')).data)
      const limit = number(data.limit)
      const left = number(data.limit_remaining)
      if (limit === null || limit <= 0 || left === null) {
        return reading([], money(number(data.usage_monthly) ?? number(data.usage), 'USD', 'spent'))
      }
      return reading(
        used(kindOfName(data.limit_reset), share(limit - left, limit), null),
        money(left),
      )
    },
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    logins: ['deepseek'],
    accepts: 'key',
    read: async (ask) => {
      const rows = list(fields(await ask('https://api.deepseek.com/user/balance')).balance_infos)
      const balances = rows.flatMap((row) => money(number(row.total_balance), row.currency) ?? [])
      return reading([], balances.find((balance) => balance.amount > 0) ?? balances[0] ?? null)
    },
  },
]

// ─── Asking, once for every open screen ──────────────────────────────

async function body(response: Response): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) throw new UsageError('no-answer')
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader.cancel()
      throw new UsageError('no-answer')
    }
    parts.push(value)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

function retryAfter(value: string | null, now: number): number | null {
  if (value === null) return null
  const seconds = number(value)
  const ms = seconds === null ? Date.parse(value) - now : seconds * 1_000
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, MAX_RETRY_MS) : null
}

function askWith(login: UsageLogin, request: typeof fetch, clock: () => number): Ask {
  return async (url, headers = {}) => {
    let response: Response
    try {
      response = await request(url, {
        headers: {
          accept: 'application/json',
          'user-agent': 'pantheon-opencode',
          authorization: `Bearer ${login.secret}`,
          ...headers,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      throw new UsageError('no-answer')
    }
    if (response.ok) {
      return await body(response).catch(() => {
        throw new UsageError('no-answer')
      })
    }
    void response.body?.cancel().catch(() => {})
    if (response.status === 401) throw new UsageError('sign-in')
    // A plan the account does not have, such as Go for a Console login without it.
    if (response.status === 403) throw new UsageError('no-plan')
    throw new UsageError('no-answer', retryAfter(response.headers.get('retry-after'), clock()))
  }
}

/** The part of the host's `context.integration.connection` used here. */
export interface ConnectionDomain {
  active(integrationID: string): Promise<unknown>
  resolve(connection: unknown): Promise<unknown>
}

interface Saved {
  readonly connectionID: string
  readonly login: () => Promise<UsageLogin | 'sign-in' | null>
}

const accepted = (adapter: UsageAdapter, type: unknown): boolean =>
  adapter.accepts === 'both' ? type === 'oauth' || type === 'key' : type === adapter.accepts

async function savedLogin(
  adapter: UsageAdapter,
  connections: ConnectionDomain,
): Promise<Saved | null> {
  for (const integrationID of adapter.logins) {
    const active = fields(await connections.active(integrationID).catch(() => null))
    if (active.type !== 'credential' || typeof active.id !== 'string') continue
    // Older hosts do not say which kind of login it is before it is opened.
    if (active.method !== undefined && !accepted(adapter, active.method)) continue
    return {
      connectionID: active.id,
      login: async () => {
        if (fields(active.status).status === 'needs_auth') return 'sign-in'
        const value = fields(await connections.resolve(active).catch(() => null))
        if (value.type !== undefined && !accepted(adapter, value.type)) return null
        const secret = value.type === 'oauth' ? value.access : value.type === 'key' ? value.key : ''
        if (typeof secret !== 'string' || secret.trim() === '') return 'sign-in'
        return {
          type: value.type === 'oauth' ? 'oauth' : 'key',
          secret: secret.trim(),
          methodID: typeof value.methodID === 'string' ? value.methodID : null,
          metadata: fields(value.metadata),
        }
      },
    }
  }
  return null
}

interface Entry {
  reading: UsageReading | null
  readAt: number | null
  state: ProviderUsage['state'] | 'no-plan'
  nextAt: number
  asking: Promise<void> | null
}

export interface ProviderUsageOptions {
  readonly adapters?: readonly UsageAdapter[]
  readonly request?: typeof fetch
  readonly clock?: () => number
  readonly patienceMs?: number
}

export type ProviderUsageReader = (connections: ConnectionDomain) => Promise<ProviderUsageAnswer>

/** Numbers are shared by every project open in this OpenCode, so each provider is asked once. */
export function createProviderUsageReader(options: ProviderUsageOptions = {}): ProviderUsageReader {
  const adapters = options.adapters ?? USAGE_ADAPTERS
  const clock = options.clock ?? Date.now
  const patienceMs = options.patienceMs ?? PATIENCE_MS
  const entries = new Map<string, Entry>()

  const refresh = async (adapter: UsageAdapter, saved: Saved, entry: Entry): Promise<void> => {
    try {
      const login = await saved.login()
      if (login === 'sign-in') throw new UsageError('sign-in')
      if (login === null) throw new UsageError('no-plan')
      const next = await adapter.read(
        askWith(login, options.request ?? fetch, clock),
        login,
        clock(),
      )
      entry.reading = next
      entry.readAt = clock()
      entry.state = next === null ? 'no-plan' : 'ok'
      entry.nextAt = clock() + (next === null ? RETRY_MS : (adapter.reuseMs ?? REUSE_MS))
    } catch (error) {
      const reason = error instanceof UsageError ? error.reason : 'no-answer'
      const retryMs = error instanceof UsageError ? error.retryMs : null
      if (reason === 'no-answer') {
        // The last good numbers stay, with the time they were read.
        entry.state = entry.reading === null ? 'no-answer' : 'ok'
      } else {
        entry.reading = null
        entry.readAt = null
        entry.state = reason
      }
      entry.nextAt = clock() + (reason === 'sign-in' ? SIGN_IN_RETRY_MS : (retryMs ?? RETRY_MS))
    }
  }

  const one = async (
    adapter: UsageAdapter,
    connections: ConnectionDomain,
    patience: Promise<'late'>,
  ): Promise<ProviderUsage | 'late' | null> => {
    const saved = await savedLogin(adapter, connections)
    if (saved === null) return null
    const key = `${adapter.id}\0${saved.connectionID}`
    let entry = entries.get(key)
    if (entry === undefined) {
      entry = { reading: null, readAt: null, state: 'no-answer', nextAt: 0, asking: null }
      entries.set(key, entry)
    }
    const current = entry
    if (current.asking === null && clock() >= current.nextAt) {
      current.asking = refresh(adapter, saved, current).finally(() => {
        current.asking = null
      })
    }
    const late =
      current.asking !== null && (await Promise.race([current.asking, patience])) === 'late'
    if (late && current.reading === null) return 'late'
    if (current.state === 'no-plan') return null
    return {
      id: adapter.id,
      label: adapter.label,
      modelProviders: adapter.modelProviders ?? adapter.logins,
      state: current.state,
      windows: current.reading?.windows ?? [],
      money: current.reading?.money ?? null,
      readAt: current.readAt,
    }
  }

  return async (connections) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const patience = new Promise<'late'>((done) => {
      timer = setTimeout(() => done('late'), patienceMs)
    })
    try {
      const answers = await Promise.all(
        adapters.map((adapter) => one(adapter, connections, patience).catch(() => null)),
      )
      return {
        providers: answers.filter(
          (answer): answer is ProviderUsage => typeof answer === 'object' && answer !== null,
        ),
        pending: answers.includes('late'),
      }
    } finally {
      clearTimeout(timer)
    }
  }
}

const sharedReader = createProviderUsageReader()

/** The reader bound to this host's logins; an empty answer where the host has no such API. */
export function providerUsageFor(context: unknown): () => Promise<ProviderUsageAnswer> {
  const connection = fields(fields(context).integration).connection as ConnectionDomain | undefined
  if (typeof connection?.active !== 'function' || typeof connection?.resolve !== 'function') {
    return async () => ({ providers: [], pending: false })
  }
  return () => sharedReader(connection)
}
