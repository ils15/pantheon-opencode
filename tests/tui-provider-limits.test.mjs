/**
 * The provider limits as the terminal draws them (src/plugins/tui/src/provider-limits.ts):
 * what each row says, who comes first, what is left out, and how often the server half is asked.
 */
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const solidClientUrl = import.meta.resolve('solid-js').replace(/server\.js$/, 'solid.js')
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'solid-js'
      ? { url: solidClientUrl, shortCircuit: true }
      : next(specifier, context),
})
const { cockpitLimits, createLimitsReader, formatTimeLeft, hasQuotaPlugin, sidebarLimits } =
  await import('../src/plugins/tui/src/provider-limits.ts')

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = new Date(2026, 11, 27, 12, 0).getTime()

const windowOf = (kind, percent, left, limited = false) => ({
  kind,
  percent,
  limited,
  resetsAt: left === null ? null : NOW + left,
})
const provider = (id, windows, extra = {}) => ({
  id,
  label: id,
  modelProviders: [id],
  state: 'ok',
  windows,
  money: null,
  readAt: NOW,
  ...extra,
})
const go = provider('OpenCode Go', [
  windowOf('5h', 38, 130 * MINUTE),
  windowOf('week', 61, 3 * DAY),
  windowOf('month', 22, 18 * DAY),
])
const openai = provider('OpenAI', [windowOf('5h', 46, HOUR), windowOf('week', 58, 4 * DAY)])
const deepseek = provider('DeepSeek', [], {
  money: { amount: 4.2, currency: 'USD', meaning: 'left' },
})
const line = (row) => [row.label, row.percent, row.end].join('|')
const lines = (view) => view.rows.map(line)

test('the time left never takes more than five cells', () => {
  const cases = [
    [10, '1min'],
    [59 * MINUTE, '59min'],
    [HOUR, '1h'],
    [130 * MINUTE, '2h10'],
    [23 * HOUR + 5 * MINUTE, '23h05'],
    [35 * HOUR, '35h'],
    [3 * DAY, '3d'],
    [30 * DAY, '30d'],
  ]
  for (const [ms, text] of cases) assert.equal(formatTimeLeft(ms), text)
})

test('with one provider the block carries its name and every window', () => {
  const view = sidebarLimits([go], 'other', NOW, true)
  assert.equal(view.title, 'OpenCode Go')
  assert.deepEqual(lines(view), ['5 horas|38%|2h10', 'Semana|61%|3d', 'Mês|22%|18d'])
  assert.deepEqual(lines(sidebarLimits([go], null, NOW, false)), [
    '5 hours|38%|2h10',
    'Week|61%|3d',
    'Month|22%|18d',
  ])
})

test('with several, the provider of the model in use is open and the others take one line', () => {
  const view = sidebarLimits([deepseek, openai, go], 'OpenCode Go', NOW, true)
  assert.equal(view.title, 'Limites')
  assert.deepEqual(lines(view), [
    'OpenCode Go||',
    '  5 horas|38%|2h10',
    '  Semana|61%|3d',
    '  Mês|22%|18d',
    'DeepSeek||saldo $4.20',
    'OpenAI|58%|4d',
  ])
})

test('a full or nearly full limit changes color, and the cut never hides it', () => {
  const quiet = Array.from({ length: 6 }, (_, at) => provider(`P${at}`, [windowOf('week', 5, DAY)]))
  const near = provider('Near', [windowOf('5h', 80, HOUR)])
  const out = provider('Out', [windowOf('5h', 99.6, HOUR, true), windowOf('week', 100, 4 * DAY)])
  const view = sidebarLimits([...quiet, near, out], null, NOW, true)
  assert.deepEqual(
    view.rows.slice(0, 2).map((row) => [row.label, row.percent, row.level]),
    [
      ['Out', '100%', 'out'],
      ['Near', '80%', 'near'],
    ],
  )
  assert.deepEqual([view.rows.length, view.more], [5, 'mais 3'])
  // Almost full is not full: only the provider's own word reads 100%.
  const almost = provider('Almost', [windowOf('5h', 99.7, HOUR)])
  assert.equal(sidebarLimits([almost], null, NOW, true).rows[0].percent, '99%')
})

test('providers without numbers stay out of the sidebar and are named in the cockpit', () => {
  const refused = provider('xAI', [], { state: 'sign-in', readAt: null })
  const silent = provider('Z.ai', [], { state: 'no-answer', readAt: null })
  assert.equal(sidebarLimits([refused, silent], null, NOW, true), null)
  assert.equal(sidebarLimits([], null, NOW, true), null)
  assert.deepEqual(
    cockpitLimits([go, refused, silent, deepseek], NOW, true).map((group) => [
      group.name,
      group.note,
      group.rows.map(line),
    ]),
    [
      [
        'OpenCode Go',
        '',
        ['5 horas|38%|zera em 2h10', 'Semana|61%|zera em 3d', 'Mês|22%|zera em 18d'],
      ],
      ['xAI', 'entre de novo com /connect', []],
      ['Z.ai', 'sem resposta agora', []],
      ['DeepSeek', 'saldo $4.20', []],
    ],
  )
})

test('an old reading says when it was read, and a window that turned over shows no old number', () => {
  const later = NOW + 3 * HOUR
  const view = sidebarLimits([go], null, later, true)
  assert.equal(view.note, 'lido às 12:00')
  assert.equal(line(view.rows[0]), '5 horas|—|zerou')
  assert.equal(sidebarLimits([go], null, NOW + 14 * MINUTE, true).note, '')
  assert.equal(cockpitLimits([go], later, false)[0].note, 'read at 12:00')
})

test('the reader asks again only while a provider is answering, then waits', async () => {
  let now = NOW
  const answers = [
    { ok: true, json: { providers: [go], pending: true } },
    { ok: true, json: { providers: [go, openai], pending: false } },
  ]
  let calls = 0
  const reader = createLimitsReader(async () => answers[Math.min(calls++, 1)], {
    clock: () => now,
    againMs: 1,
  })
  await Promise.all([reader.refresh(), reader.refresh()])
  assert.deepEqual([calls, reader.providers().length], [2, 2])
  now += 19_000
  await reader.refresh()
  assert.equal(calls, 2)
  now += 1_000
  await reader.refresh()
  assert.equal(calls, 3)
})

test('a server half that never answers is left alone for ten minutes, and keeps the last numbers', async () => {
  let now = NOW
  let working = true
  let calls = 0
  const reader = createLimitsReader(
    async () => {
      calls++
      if (!working) throw new Error('unknown method')
      return { ok: true, json: { providers: [go], pending: false } }
    },
    { clock: () => now, againMs: 1 },
  )
  await reader.refresh()
  working = false
  now += HOUR
  await reader.refresh()
  assert.deepEqual([calls, reader.providers().length], [6, 1])
  now += 9 * MINUTE
  await reader.refresh()
  assert.equal(calls, 6)
})

test('the community quota plugin is recognized by its id or its address, on Windows too', async () => {
  const hosting = (plugins) => ({ client: { plugin: { list: async () => ({ data: plugins }) } } })
  const loaded = [
    { id: 'opencode-quota', state: { status: 'active' } },
    { id: 'x', source: { target: '@slkiser/opencode-quota@6' } },
    { id: 'x', source: { target: 'D:\\teste\\node_modules\\@slkiser\\opencode-quota' } },
  ]
  for (const plugin of loaded)
    assert.equal(await hasQuotaPlugin(hosting([plugin]), 'D:\\teste'), true)
  const failed = { id: 'opencode-quota', state: { status: 'failed' } }
  assert.equal(await hasQuotaPlugin(hosting([failed, { id: 'pantheon' }]), '/x'), false)
  assert.equal(await hasQuotaPlugin({}, '/x'), false)
})
