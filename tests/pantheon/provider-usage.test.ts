/**
 * Provider limits, read with simulated logins and answers only: no request leaves this test.
 *
 * Run with: npx tsx tests/pantheon/provider-usage.test.ts
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  type ConnectionDomain,
  consoleServer,
  copilotHost,
  createProviderUsageReader,
  providerUsageFor,
  USAGE_ADAPTERS,
} from '../../src/pantheon/provider-usage.ts'

const NOW = Date.UTC(2026, 11, 27, 12)
const HOUR = 3_600_000
const DAY = 24 * HOUR
const iso = (ms: number) => new Date(ms).toISOString()

interface Login {
  readonly value: Record<string, unknown>
  readonly status?: { status: string; message: string }
}
const oauth = (access: string, metadata = {}, methodID = 'device'): Login => ({
  value: { type: 'oauth', methodID, access, refresh: 'refresh-secret', expires: 0, metadata },
})
const key = (value: string): Login => ({ value: { type: 'key', key: value } })

function connectionsOf(logins: Record<string, Login>): ConnectionDomain & { resolved: string[] } {
  const resolved: string[] = []
  return {
    resolved,
    active: async (id) => {
      const login = logins[id]
      if (!login) return undefined
      return {
        type: 'credential',
        id: `cred_${id}`,
        label: 'someone@example.com',
        method: login.value.type,
        ...(login.status ? { status: login.status } : {}),
      }
    },
    resolve: async (connection) => {
      const id = (connection as { id: string }).id.slice(5)
      resolved.push(id)
      return logins[id]?.value
    },
  }
}

interface Call {
  readonly url: string
  readonly headers: Record<string, string>
  readonly redirect: unknown
}
type Reply = unknown | ((call: Call) => Response | Promise<Response>)

function network(replies: Record<string, Reply>) {
  const calls: Call[] = []
  const request = (async (url: string, init: RequestInit) => {
    const call = { url, headers: init.headers as Record<string, string>, redirect: init.redirect }
    calls.push(call)
    const reply = replies[url]
    if (typeof reply === 'function') return reply(call)
    if (reply === undefined) return new Response('unknown', { status: 404 })
    return Response.json(reply)
  }) as unknown as typeof fetch
  return { calls, request }
}

async function readOne(id: string, login: Login, replies: Record<string, Reply>) {
  const adapter = USAGE_ADAPTERS.find((entry) => entry.id === id)
  assert.ok(adapter, id)
  const net = network(replies)
  const read = createProviderUsageReader({ request: net.request, clock: () => NOW })
  const integration = adapter.logins.at(-1) as string
  const answer = await read(connectionsOf({ [integration]: login }))
  return { usage: answer.providers.find((entry) => entry.id === id), calls: net.calls }
}

const window = (kind: string, percent: number, resetsAt: number | null, limited = false) => ({
  kind,
  percent,
  limited,
  resetsAt,
})

const ACCOUNT_TOKEN = `head.${Buffer.from(
  JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acc_1' } }),
).toString('base64url')}.sign`

interface Case {
  readonly id: string
  readonly login: Login
  readonly host: string
  readonly replies: Record<string, Reply>
  readonly windows: readonly unknown[]
  readonly money?: unknown
  readonly headers?: Record<string, string>
}

const GLM = {
  code: 200,
  success: true,
  data: {
    limits: [
      { type: 'TIME_LIMIT', unit: 5, percentage: 99 },
      { type: 'TOKENS_LIMIT', unit: 3, percentage: 47, nextResetTime: NOW + HOUR },
      { type: 'TOKENS_LIMIT', unit: 6, percentage: 12, nextResetTime: NOW + 4 * DAY },
    ],
  },
}
const KIMI = {
  usage: { limit: '100', used: '100', resetTime: iso(NOW + DAY) },
  limits: [
    {
      window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' },
      detail: { limit: '100', remaining: '75', resetTime: iso(NOW + 2 * HOUR) },
    },
  ],
  usages: {
    limit_5h: { used_ratio: 0.99 },
    limit_month_total: { used_ratio: 0.4, reset_at: iso(NOW + 9 * DAY) },
    limit_month_code: { used_ratio: 0.15, reset_at: iso(NOW + 9 * DAY) },
  },
}
const minimax = (counts: number, weekly: number) => ({
  base_resp: { status_code: 0 },
  model_remains: [
    { model_name: 'video-01', current_interval_total_count: 1, current_interval_usage_count: 1 },
    {
      model_name: 'MiniMax-M*',
      remains_time: 2 * HOUR,
      current_interval_total_count: 200,
      current_interval_usage_count: counts,
      weekly_remains_time: 3 * DAY,
      current_weekly_total_count: 0,
      current_weekly_usage_count: 0,
      current_weekly_remaining_percent: weekly,
    },
  ],
})

const CASES: readonly Case[] = [
  {
    id: 'opencode-go',
    login: oauth('t-go', { orgID: 'org_1' }),
    host: 'opencode.ai',
    headers: { authorization: 'Bearer t-go', 'x-opencode-org-id': 'org_1' },
    replies: {
      'https://opencode.ai/zen/go/v1/usage': {
        usage: {
          rolling: { status: 'ok', percent: 38, resetsAt: iso(NOW + HOUR) },
          weekly: { status: 'rate-limited', percent: 99.6, resetsAt: iso(NOW + DAY) },
          monthly: { status: 'ok', percent: 22, resetsAt: iso(NOW + 18 * DAY) },
        },
      },
    },
    windows: [
      window('5h', 38, NOW + HOUR),
      window('week', 99.6, NOW + DAY, true),
      window('month', 22, NOW + 18 * DAY),
    ],
  },
  {
    id: 'opencode-zen',
    login: oauth('t-zen', { orgID: 'org_1' }),
    host: 'opencode.ai',
    headers: { authorization: 'Bearer t-zen', 'x-org-id': 'org_1' },
    replies: {
      'https://opencode.ai/console/api/billing/status': { balanceMicroCents: '1234000000' },
    },
    windows: [],
    money: { amount: 12.34, currency: 'USD', meaning: 'left' },
  },
  {
    id: 'openai',
    login: oauth(ACCOUNT_TOKEN),
    host: 'chatgpt.com',
    headers: { authorization: `Bearer ${ACCOUNT_TOKEN}`, 'chatgpt-account-id': 'acc_1' },
    replies: {
      'https://chatgpt.com/backend-api/wham/usage': {
        email: 'someone@example.com',
        rate_limit: {
          primary_window: {
            used_percent: 81,
            limit_window_seconds: 18_000,
            reset_at: (NOW + HOUR) / 1_000,
          },
          secondary_window: {
            used_percent: 30,
            limit_window_seconds: 604_800,
            reset_after_seconds: 86_400,
          },
        },
        credits: { has_credits: false, balance: '0' },
      },
    },
    windows: [window('5h', 81, NOW + HOUR), window('week', 30, NOW + DAY)],
  },
  {
    id: 'github-copilot',
    login: oauth('t-copilot'),
    host: 'api.github.com',
    headers: { authorization: 'token t-copilot' },
    replies: {
      'https://api.github.com/copilot_internal/user': {
        login: 'someone',
        quota_reset_date_utc: iso(NOW + 5 * DAY),
        quota_snapshots: {
          premium_interactions: { unlimited: false, entitlement: 300, quota_remaining: 75 },
        },
      },
    },
    windows: [window('month', 75, NOW + 5 * DAY)],
  },
  {
    id: 'google-ai-plan',
    login: oauth('t-google', { email: 'someone@example.com' }),
    host: 'generativelanguage.googleapis.com',
    replies: {
      'https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota': {
        remainingPercentage: 64,
        resetTime: iso(NOW + 5 * DAY),
      },
    },
    windows: [window('month', 36, NOW + 5 * DAY)],
  },
  {
    id: 'xai',
    login: oauth('t-xai'),
    host: 'cli-chat-proxy.grok.com',
    replies: {
      'https://cli-chat-proxy.grok.com/v1/billing?format=credits': {
        config: { currentPeriod: { type: 'WEEKLY', end: iso(NOW + 2 * DAY) } },
      },
    },
    windows: [window('week', 0, NOW + 2 * DAY)],
  },
  {
    id: 'zai',
    login: key('k-zai'),
    host: 'api.z.ai',
    headers: { authorization: 'k-zai' },
    replies: { 'https://api.z.ai/api/monitor/usage/quota/limit': GLM },
    windows: [window('5h', 47, NOW + HOUR), window('week', 12, NOW + 4 * DAY)],
  },
  {
    id: 'zhipu',
    login: key('k-zhipu'),
    host: 'bigmodel.cn',
    headers: { authorization: 'k-zhipu' },
    replies: { 'https://bigmodel.cn/api/monitor/usage/quota/limit': GLM },
    windows: [window('5h', 47, NOW + HOUR), window('week', 12, NOW + 4 * DAY)],
  },
  {
    id: 'kimi',
    login: key('k-kimi'),
    host: 'api.kimi.ai',
    replies: { 'https://api.kimi.ai/coding/v1/usages': KIMI },
    windows: [window('5h', 25, NOW + 2 * HOUR), window('month', 40, NOW + 9 * DAY)],
  },
  {
    id: 'kimi-cn',
    login: key('k-kimi-cn'),
    host: 'api.kimi.com',
    replies: { 'https://api.kimi.com/coding/v1/usages': { data: KIMI } },
    windows: [window('5h', 25, NOW + 2 * HOUR), window('month', 40, NOW + 9 * DAY)],
  },
  {
    id: 'minimax',
    login: key('k-minimax'),
    host: 'api.minimax.io',
    replies: {
      'https://api.minimax.io/v1/api/openplatform/coding_plan/remains': minimax(50, 60),
    },
    // This address counts what is left: 50 of 200.
    windows: [window('5h', 75, NOW + 2 * HOUR), window('week', 40, NOW + 3 * DAY)],
  },
  {
    id: 'minimax-cn',
    login: key('k-minimax-cn'),
    host: 'api.minimaxi.com',
    replies: { 'https://api.minimaxi.com/v1/token_plan/remains': minimax(50, 60) },
    // This one counts what was used: 50 of 200.
    windows: [window('5h', 25, NOW + 2 * HOUR), window('week', 40, NOW + 3 * DAY)],
  },
  {
    id: 'ollama-cloud',
    login: key('k-ollama'),
    host: 'ollama.com',
    replies: {
      'https://ollama.com/api/balance': {
        included: {
          session: { remaining_percent: 90, resets_at: iso(NOW + HOUR) },
          weekly: { remaining_percent: 5, resets_at: iso(NOW + DAY) },
        },
        purchased: { balance_usd: 3.5 },
      },
    },
    windows: [window('5h', 10, NOW + HOUR), window('week', 95, NOW + DAY)],
    money: { amount: 3.5, currency: 'USD', meaning: 'left' },
  },
  {
    id: 'commandcode',
    login: key('k-command'),
    host: 'api.commandcode.ai',
    replies: {
      'https://api.commandcode.ai/alpha/whoami?limits=1': { success: true, org: { id: 'o/1' } },
      'https://api.commandcode.ai/alpha/billing/credits?orgId=o%2F1': {
        windowLimits: {
          fiveHour: { cap: 10, used: 4, resetAt: NOW + HOUR },
          weekly: { cap: 0, used: 0 },
        },
      },
    },
    windows: [window('5h', 40, NOW + HOUR)],
  },
  {
    id: 'openrouter',
    login: key('k-router'),
    host: 'openrouter.ai',
    replies: {
      'https://openrouter.ai/api/v1/key': {
        data: {
          usage: 30,
          usage_monthly: 7.5,
          limit: 20,
          limit_remaining: 5,
          limit_reset: 'monthly',
        },
      },
    },
    windows: [window('month', 75, null)],
    money: { amount: 5, currency: 'USD', meaning: 'left' },
  },
  {
    id: 'deepseek',
    login: key('k-deepseek'),
    host: 'api.deepseek.com',
    replies: {
      'https://api.deepseek.com/user/balance': {
        is_available: true,
        balance_infos: [
          { currency: 'CNY', total_balance: '0.00' },
          { currency: 'USD', total_balance: '4.20' },
        ],
      },
    },
    windows: [],
    money: { amount: 4.2, currency: 'USD', meaning: 'left' },
  },
]

for (const item of CASES) {
  test(`${item.id}: reads the limits and sends the login only to ${item.host}`, async () => {
    const { usage, calls } = await readOne(item.id, item.login, item.replies)
    const asked = calls.filter((call) => call.url in item.replies)
    assert.equal(asked.length, Object.keys(item.replies).length)
    for (const call of asked) {
      assert.equal(new URL(call.url).host, item.host)
      assert.equal(new URL(call.url).protocol, 'https:')
      assert.equal(call.redirect, 'error')
      for (const [name, value] of Object.entries(item.headers ?? {})) {
        assert.equal(call.headers[name], value)
      }
    }
    assert.equal(usage?.state, 'ok')
    assert.equal(usage?.readAt, NOW)
    assert.deepEqual(usage?.windows, item.windows)
    assert.deepEqual(usage?.money, item.money ?? null)
  })
}

test('every provider has a test with a simulated answer', () => {
  assert.deepEqual(CASES.map((item) => item.id).sort(), USAGE_ADAPTERS.map((a) => a.id).sort())
})

/** Every provider signed in at once, each with its own secret. */
function everyone() {
  const logins: Record<string, Login> = {}
  const replies: Record<string, Reply> = {}
  for (const item of CASES) {
    const adapter = USAGE_ADAPTERS.find((entry) => entry.id === item.id)
    if (item.id !== 'opencode-zen') logins[adapter?.logins.at(-1) as string] = item.login
    Object.assign(replies, item.replies)
  }
  return { logins, replies }
}

test('with everyone signed in, no secret or account detail is in the answer, and no host sees another key', async () => {
  const { logins, replies } = everyone()
  const net = network(replies)
  const read = createProviderUsageReader({ request: net.request, clock: () => NOW })
  const answer = await read(connectionsOf(logins))
  assert.equal(answer.providers.length, 16)
  assert.equal(answer.pending, false)
  const text = JSON.stringify(answer)
  for (const login of Object.values(logins)) {
    const secret = String(login.value.access ?? login.value.key)
    assert.ok(!text.includes(secret))
    const hosts = new Set(
      net.calls
        .filter((call) => call.headers.authorization?.split(' ').at(-1) === secret)
        .map((call) => new URL(call.url).host),
    )
    assert.equal(hosts.size, 1, `${secret} went to ${[...hosts]}`)
  }
  assert.doesNotMatch(text, /someone|example\.com|refresh-secret|cred_|org_1|acc_1/)
})

test('only the providers with a saved login are asked, and an environment key is not a login', async () => {
  const net = network({})
  const read = createProviderUsageReader({ request: net.request, clock: () => NOW })
  const answer = await read({
    active: async (id) =>
      id === 'zhipuai-coding-plan' ? { type: 'env', name: 'ZHIPU_API_KEY' } : undefined,
    resolve: async () => ({ type: 'key', key: 'from-the-environment' }),
  })
  assert.deepEqual(answer, { providers: [], pending: false })
  assert.equal(net.calls.length, 0)
})

test('one provider failing, in any way, leaves the others as they are', async () => {
  const failures: Record<string, Reply> = {
    'a refused connection': () => Promise.reject(new Error('k-deepseek leaked in a message')),
    'an error page': () => new Response('<html>k-deepseek</html>', { status: 500 }),
    'a page that is not JSON': () => new Response('<html>'),
    'an unknown shape': { something: 'else' },
    'an empty answer': null,
    'too much text': () => new Response(`"${'x'.repeat(300_000)}"`),
  }
  const kimi = CASES.find((item) => item.id === 'kimi') as Case
  for (const [name, reply] of Object.entries(failures)) {
    const net = network({ ...kimi.replies, 'https://api.deepseek.com/user/balance': reply })
    const read = createProviderUsageReader({ request: net.request, clock: () => NOW })
    const answer = await read(
      connectionsOf({ deepseek: key('k-deepseek'), 'kimi-code-plan-global': key('k-kimi') }),
    )
    assert.deepEqual(
      answer.providers.map((entry) => [entry.id, entry.state]),
      [
        ['kimi', 'ok'],
        ['deepseek', 'no-answer'],
      ],
      name,
    )
    assert.ok(!JSON.stringify(answer).includes('k-deepseek'), name)
  }
})

test('a slow provider does not hold the others back', async () => {
  let answerNow: (response: Response) => void = () => {}
  const kimi = CASES.find((item) => item.id === 'kimi') as Case
  const net = network({
    ...kimi.replies,
    'https://api.deepseek.com/user/balance': () =>
      new Promise<Response>((done) => {
        answerNow = done
      }),
  })
  const read = createProviderUsageReader({ request: net.request, clock: () => NOW, patienceMs: 30 })
  const connections = connectionsOf({
    deepseek: key('k-deepseek'),
    'kimi-code-plan-global': key('k-kimi'),
  })
  const first = await read(connections)
  assert.deepEqual([first.pending, first.providers.map((entry) => entry.id)], [true, ['kimi']])
  answerNow(Response.json({ balance_infos: [{ currency: 'USD', total_balance: '1' }] }))
  const second = await read(connections)
  assert.deepEqual([second.pending, second.providers.length], [false, 2])
  assert.equal(net.calls.length, 2, 'the request under way is shared, not repeated')
})

test('answers are reused, failures wait longer, and the last good numbers stay', async () => {
  let now = NOW
  let reply: Reply = { balance_infos: [{ currency: 'USD', total_balance: '4' }] }
  const net = network({
    'https://api.deepseek.com/user/balance': (call: Call) =>
      typeof reply === 'function' ? reply(call) : Response.json(reply),
  })
  const read = createProviderUsageReader({ request: net.request, clock: () => now })
  const connections = connectionsOf({ deepseek: key('k') })
  const only = async () => (await read(connections)).providers[0]
  await Promise.all([only(), only(), only()])
  now += 4 * 60_000
  await only()
  assert.equal(net.calls.length, 1)
  now += 60_000
  reply = () => new Response('', { status: 429, headers: { 'retry-after': '1200' } })
  const kept = await only()
  assert.equal(net.calls.length, 2)
  assert.deepEqual([kept?.state, kept?.money?.amount, kept?.readAt], ['ok', 4, NOW])
  now += 19 * 60_000
  await only()
  assert.equal(net.calls.length, 2, 'the time the provider asked for is kept')
  now += 60_000
  reply = () => new Response('', { status: 401 })
  const refused = await only()
  assert.deepEqual([refused?.state, refused?.money, refused?.readAt], ['sign-in', null, null])
})

test('a plan that is not there shows nothing', async () => {
  const none: ReadonlyArray<[string, Login, Record<string, Reply>]> = [
    [
      'opencode-go',
      oauth('t'),
      { 'https://opencode.ai/zen/go/v1/usage': () => new Response('', { status: 403 }) },
    ],
    [
      'opencode-zen',
      oauth('t'),
      { 'https://opencode.ai/console/api/billing/status': { balanceMicroCents: 0 } },
    ],
    [
      'github-copilot',
      oauth('t'),
      {
        'https://api.github.com/copilot_internal/user': {
          quota_snapshots: { premium_interactions: { unlimited: true } },
        },
      },
    ],
    ['openai', oauth('t', {}, 'chatgpt-token-sharing'), {}],
    ['openai', key('sk-an-api-key'), {}],
  ]
  for (const [id, login, replies] of none) {
    const { usage } = await readOne(id, login, replies)
    assert.equal(usage, undefined, id)
  }
})

test('a login that OpenCode says needs a new sign-in is not used', async () => {
  const net = network({})
  const read = createProviderUsageReader({ request: net.request, clock: () => NOW })
  const connections = connectionsOf({
    xai: { ...oauth('t'), status: { status: 'needs_auth', message: 'sign in' } },
  })
  const answer = await read(connections)
  assert.equal(answer.providers[0]?.state, 'sign-in')
  assert.deepEqual([net.calls.length, connections.resolved.length], [0, 0])
})

test('the addresses that depend on a login accept only the right hosts', () => {
  assert.equal(consoleServer({}), 'https://opencode.ai/console')
  assert.equal(
    consoleServer({ server: 'https://console.opencode.ai/' }),
    'https://opencode.ai/console',
  )
  assert.equal(
    consoleServer({ server: 'http://127.0.0.1:4601/console' }),
    'http://127.0.0.1:4601/console',
  )
  for (const server of [
    'http://example.com',
    'file:///etc',
    'https://a:b@opencode.ai',
    'nonsense',
  ]) {
    assert.throws(() => consoleServer({ server }), server)
  }
  assert.equal(copilotHost({}), 'api.github.com')
  assert.equal(copilotHost({ enterpriseUrl: 'acme.ghe.com' }), 'api.acme.ghe.com')
  for (const enterpriseUrl of [
    'git.acme.com',
    'acme.ghe.com.evil.io',
    'evil.io/acme.ghe.com',
    'a@b.ghe.com',
  ]) {
    assert.throws(() => copilotHost({ enterpriseUrl }), enterpriseUrl)
  }
})

test('a host without the login API answers with an empty list', async () => {
  for (const context of [undefined, {}, { integration: {} }, { integration: { connection: {} } }]) {
    assert.deepEqual(await providerUsageFor(context)(), { providers: [], pending: false })
  }
})
