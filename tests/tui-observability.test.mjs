/**
 * tui-observability.test.mjs — pure helpers behind the TUI's cache-hit,
 * subagent-spend, background-job and prompt-hint surfaces.
 *
 * The host publishes several token shapes (`tokens.cache.read`, token-metrics'
 * `cacheReadTokens`, cost-data's `cacheRead` totals) and job metadata is still
 * marked experimental, so every helper here normalizes defensively and returns
 * null when the datum is absent instead of inventing a zero.
 *
 * Run: node --test tests/tui-observability.test.mjs
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  cacheHitRate,
  computeSubagentSpend,
  formatRunningJobLine,
  formatRunningJobsSummary,
  formatSubagentSpendLine,
  normalizeSessionStats,
  RUNNING_JOBS_CEILING,
  readRunningJobs,
  resolvePromptHints,
} from '../src/plugins/tui/src/observability.ts'
import { buildTuiTab, DEFAULT_TUI_PREFS } from '../src/plugins/tui/src/tui-prefs.ts'

describe('cacheHitRate', () => {
  it('computes cache.read / (input + cache.read) across host token shapes', () => {
    assert.equal(Math.round(cacheHitRate({ input: 800, cache: { read: 9_200 } })), 92)
    assert.equal(Math.round(cacheHitRate({ inputTokens: 800, cacheReadTokens: 9_200 })), 92)
    assert.equal(Math.round(cacheHitRate({ input: 800, cacheRead: 9_200 })), 92)
    assert.equal(Math.round(cacheHitRate({ input: 800, cache_read: 9_200 })), 92)
  })

  it('returns null for absent or unusable denominators', () => {
    assert.equal(cacheHitRate(null), null)
    assert.equal(cacheHitRate({}), null)
    assert.equal(cacheHitRate({ input: 100 }), null, 'no cache read means no ratio')
    assert.equal(cacheHitRate({ cache: { read: 100 } }), null, 'no input means no denominator')
    assert.equal(cacheHitRate({ input: 0, cache: { read: 0 } }), null, '0/0 has no ratio')
    assert.equal(cacheHitRate({ input: Number.NaN, cache: { read: 1 } }), null)
    assert.equal(cacheHitRate({ input: -1, cache: { read: 10 } }), null)
  })
})

describe('normalizeSessionStats', () => {
  it('extracts cost, cache-hit, subagent count and subagent spend defensively', () => {
    const stats = normalizeSessionStats({
      range: { from: 0, to: 1 },
      cost: 0.42,
      subagents: 3,
      tokens: { input: 800, output: 100, reasoning: 0, cache: { read: 9_200, write: 20 } },
    })
    assert.equal(stats.cost, 0.42)
    assert.equal(Math.round(stats.cacheHit), 92)
    assert.equal(stats.subagentCount, 3)
    assert.equal(stats.subagentSpend, null, 'count alone is not spend')
    assert.deepEqual(stats.tokens, {
      input: 800,
      output: 100,
      reasoning: 0,
      cacheRead: 9_200,
      cacheWrite: 20,
    })
  })

  it('accepts explicit subagent spend and token-metrics aliases', () => {
    const stats = normalizeSessionStats({
      data: {
        cost: 1.5,
        subagentSpend: 0.25,
        tokens: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 900 },
      },
    })
    assert.equal(stats.cost, 1.5)
    assert.equal(stats.subagentSpend, 0.25)
    assert.equal(Math.round(stats.cacheHit), 90)
  })

  it('returns null fields for missing or malformed payloads', () => {
    assert.deepEqual(normalizeSessionStats(null), {
      cost: null,
      cacheHit: null,
      subagentCount: null,
      subagentSpend: null,
      tokens: null,
    })
    const partial = normalizeSessionStats({ cost: -1, subagents: 'many', tokens: { input: 10 } })
    assert.equal(partial.cost, null)
    assert.equal(partial.subagentCount, null)
    assert.equal(partial.cacheHit, null)
    assert.equal(partial.subagentSpend, null)
  })
})

describe('computeSubagentSpend', () => {
  it('sums the child session costs, excluding the root', () => {
    const spend = computeSubagentSpend({
      rootID: 'ses_root',
      rootCost: 0.1,
      children: [
        { id: 'ses_root', cost: 0.1 },
        { id: 'ses_a', parentID: 'ses_root', cost: 0.04 },
        { id: 'ses_b', parentID: 'ses_root', cost: 0.41 },
      ],
    })
    assert.ok(spend !== null && Math.abs(spend - 0.45) < 1e-9)
  })

  it('falls back to familyTotal - rootCost when child costs are absent', () => {
    assert.equal(
      computeSubagentSpend({
        rootID: 'ses_root',
        rootCost: 0.2,
        children: [{ id: 'ses_a', parentID: 'ses_root' }],
        familyTotal: 0.65,
      }),
      0.45,
    )
  })

  it('uses explicit stats spend only when cost data cannot answer', () => {
    assert.equal(computeSubagentSpend({ rootID: 'ses_root', statsSubagentSpend: 0.12 }), 0.12)
    assert.equal(
      computeSubagentSpend({
        rootID: 'ses_root',
        children: [{ id: 'ses_a', cost: 0.3 }],
        statsSubagentSpend: 0.12,
      }),
      0.3,
      'real child costs win over the aggregate',
    )
  })

  it('returns null when no usable source exists and ignores negative costs', () => {
    assert.equal(computeSubagentSpend({}), null)
    assert.equal(computeSubagentSpend({ children: [{ id: 'ses_a', cost: -1 }] }), null)
    assert.equal(
      computeSubagentSpend({
        rootID: 'ses_root',
        rootCost: 0.5,
        familyTotal: 0.4,
      }),
      0,
      'a stale root larger than the family total never renders a negative spend',
    )
  })
})

describe('formatSubagentSpendLine', () => {
  it('omits absent or zero spend and formats positive spend', () => {
    assert.equal(formatSubagentSpendLine(null), null)
    assert.equal(formatSubagentSpendLine(0), null)
    assert.equal(formatSubagentSpendLine(-1), null)
    assert.equal(formatSubagentSpendLine(0.08), 'Subagents: $0.08')
    assert.equal(formatSubagentSpendLine(0.08, true), 'Subagentes: $0.08')
    assert.equal(formatSubagentSpendLine(0.0031), 'Subagents: $0.0031')
  })
})

describe('readRunningJobs', () => {
  it('returns null without throwing when job.list is absent or fails', () => {
    assert.equal(readRunningJobs({}, 'ses_root'), null)
    assert.equal(readRunningJobs({ data: {} }, 'ses_root'), null)
    assert.equal(readRunningJobs({ data: { job: { list: 'nope' } } }, 'ses_root'), null)
    assert.equal(
      readRunningJobs(
        {
          data: {
            job: {
              list: () => {
                throw new Error('old host')
              },
            },
          },
        },
        'ses_root',
      ),
      null,
    )
    assert.equal(readRunningJobs({ data: { job: { list: () => 'nope' } } }, 'ses_root'), null)
  })

  it('filters to running jobs and caps the visible list', () => {
    const jobs = readRunningJobs(
      {
        data: {
          job: {
            list: (sessionID) => {
              assert.equal(sessionID, 'ses_root')
              return [
                { id: 'j1', kind: 'shell', status: 'running', command: 'npm test' },
                { id: 'j2', kind: 'subagent', status: 'completed', agent: 'apollo' },
                {
                  id: 'j3',
                  kind: 'subagent',
                  status: 'running',
                  agent: 'brontes',
                  description: 'fix',
                },
                { id: 'j4', kind: 'image', status: 'running', path: '/tmp/a.png' },
                { id: 'j5', kind: 'video', status: 'running', title: 'clip' },
                { id: 'j6', kind: 'codemode', status: 'running', title: 'script' },
              ]
            },
          },
        },
      },
      'ses_root',
    )
    assert.equal(jobs.count, 5)
    assert.equal(jobs.items.length, RUNNING_JOBS_CEILING)
    assert.equal(jobs.hidden, 5 - RUNNING_JOBS_CEILING)
    assert.deepEqual(jobs.items[0], { id: 'j1', kind: 'shell', label: 'npm test' })
    assert.deepEqual(jobs.items[1], { id: 'j3', kind: 'subagent', label: 'fix' })
    assert.equal(formatRunningJobLine(jobs.items[0]), 'shell: npm test')
    assert.equal(formatRunningJobsSummary(jobs), 'Jobs: 5 running')
    assert.equal(formatRunningJobsSummary(jobs, true), 'Jobs: 5 em execução')
    assert.equal(formatRunningJobsSummary({ count: 0, items: [], hidden: 0 }), null)
  })
})

describe('resolvePromptHints', () => {
  it('defaults to true when the host does not expose prompt.hints', () => {
    assert.equal(resolvePromptHints({}), true)
    assert.equal(resolvePromptHints(null), true)
    assert.equal(resolvePromptHints({ prompt: {} }), true)
    assert.equal(resolvePromptHints({ prompt: { hints: 'no' } }), true)
  })

  it('honors an explicit false from slot input or exposed config surfaces', () => {
    assert.equal(resolvePromptHints({}, { hints: false }), false)
    assert.equal(resolvePromptHints({ prompt: { hints: false } }), false)
    assert.equal(resolvePromptHints({ config: { prompt: { hints: false } } }), false)
    assert.equal(resolvePromptHints({ ui: { prompt: { hints: false } } }), false)
    assert.equal(resolvePromptHints({ options: { prompt: { hints: false } } }), false)
    assert.equal(resolvePromptHints({ prompt: { hints: true } }), true)
  })

  it('fails open when reading the host setting throws', () => {
    const context = {}
    Object.defineProperty(context, 'prompt', {
      get() {
        throw new Error('host drift')
      },
    })
    assert.equal(resolvePromptHints(context), true)
  })
})

describe('Pantheon TUI settings do not duplicate host prompt.hints', () => {
  it('keeps prompt hints host-owned', () => {
    const ids = buildTuiTab(DEFAULT_TUI_PREFS).groups.flatMap((group) =>
      group.rows.map((row) => row.id),
    )
    assert.equal(ids.includes('tui.prompt.hints'), false)
    assert.equal(ids.includes('tui.footer.prompt.hints'), false)
    assert.equal(ids.includes('tui.footer.prompt'), true, 'the additive footer toggle stays local')
  })
})
