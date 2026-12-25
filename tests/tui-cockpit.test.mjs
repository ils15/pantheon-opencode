import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { getSharedBus } from '../src/pantheon/bus.ts'
import { wireCockpitBusRecorder } from '../src/pantheon/cockpit-events.ts'
import {
  buildBoardInteractionGraph,
  buildCockpitSnapshot,
  buildSubagentTree,
  clearResolvedAlerts,
  clipText,
  computeExecutionWaves,
  formatCockpitReplayArtifact,
  formatGanttBar,
  formatStepDetail,
  formatStepSummary,
  formatTimelineAxis,
  isNoColorEnv,
  readJTelemetrySummary,
  resolveAttentionTarget,
  writeCockpitReplayArtifact,
} from '../src/plugins/tui/src/cockpit-state.ts'
import { cellWidth } from '../src/plugins/tui/src/sidebar-width.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

test('cockpit-state builds Overview, Swarm Gantt bars, Work Map, and Flightdeck Gate Matrix cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-cockpit-'))
  try {
    mkdirSync(join(dir, '.pantheon', 'ledger'), { recursive: true })
    writeFileSync(
      join(dir, '.pantheon', 'ledger', 'step-ledger.json'),
      JSON.stringify({
        version: 1,
        steps: {
          'step-auth': {
            stepKey: 'step-auth',
            objective: 'Implement OAuth PKCE handler',
            agent: 'brontes',
            state: 'done',
            mutatedFiles: ['src/auth.ts'],
            lastMutationAt: 1000,
            lastVerifiedAt: 2000,
            verificationExitCode: 0,
            receiptId: 'rcpt_1234',
            updatedAt: new Date(2000).toISOString(),
          },
          'step-fix': {
            stepKey: 'step-fix',
            objective: 'Fix session timeout bug',
            agent: 'talos',
            state: 'in_progress',
            taskType: 'bugfix',
            mutatedFiles: [],
            lastMutationAt: null,
            lastVerifiedAt: null,
            updatedAt: new Date(3000).toISOString(),
          },
        },
      }),
    )

    const snapshot = buildCockpitSnapshot({
      workspaceDir: dir,
      sessionTitle: 'OAuth Refactor',
      modelName: 'claude-sonnet-4.5',
      contextTokens: 48_000,
      contextWindow: 200_000,
      sessionCost: 0.42,
      cacheRate: 92,
      children: [
        {
          id: 'ses_c1',
          agent: 'athena',
          kind: 'plan',
          status: 'completed',
          cost: 0.08,
          startedAt: 1000,
          updatedAt: 5000,
          tokens: 12_000,
        },
        {
          id: 'ses_c2',
          agent: 'brontes',
          kind: 'oth',
          status: 'running',
          cost: 0.19,
          startedAt: 4000,
          updatedAt: 9000,
          tokens: 24_000,
        },
      ],
      events: [
        {
          kind: 'lsp:diagnostics',
          timestamp: 4500,
          agent: 'brontes',
          detail: 'src/auth.ts clean (0 errors)',
          severity: 'ok',
        },
        {
          kind: 'review:verdict',
          timestamp: 5500,
          agent: 'themis',
          detail: 'BLOCK: Missing rate limit on token exchange',
          severity: 'error',
        },
      ],
    })

    assert.equal(snapshot.overview.contextPercent, 24)
    assert.equal(snapshot.overview.subagentCount, 2)

    assert.equal(snapshot.swarm.rows.length, 2)
    assert.ok(snapshot.swarm.rows[0]?.ganttBar.includes('█'))

    assert.equal(snapshot.flightdeck.steps.length, 2)
    assert.equal(snapshot.flightdeck.logs.length, 2)
    // Steps only: the two events and two subagents above must not be added in.
    assert.equal(
      snapshot.flightdeck.gateSummary,
      '✓ 1 done (1 with receipt) · ◐ 1 in progress · ○ 0 pending · ✗ 0 blocked · ↺ 0 rolled back',
    )

    const gantt = formatGanttBar(2000, 6000, 1000, 9000, 16)
    assert.equal(gantt.length, 16)
    assert.ok(gantt.includes('█'))

    const replay = formatCockpitReplayArtifact(snapshot, new Date('2026-11-19T18:00:00Z'))
    assert.match(replay.filename, /^cockpit-replay-2026-11-19T18-00-00\.md$/)
    assert.match(replay.markdown, /```mermaid\nsequenceDiagram/)
    assert.match(replay.markdown, /athena/)
    const relWritten = writeCockpitReplayArtifact(dir, snapshot, new Date('2026-11-19T18:00:00Z'))
    assert.equal(relWritten, `.pantheon/reports/${replay.filename}`)
    const saved = readFileSync(join(dir, relWritten), 'utf8')
    assert.ok(saved.includes('## Execution Replay Diagram'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cockpit snapshot does not invent a fixed context window when limit.context is unknown', () => {
  const snapshot = buildCockpitSnapshot({
    workspaceDir: '',
    contextTokens: 50_000,
    children: [],
  })
  assert.equal(
    snapshot.overview.contextWindow,
    0,
    'unknown limit stays unknown, not a hardcoded 200k',
  )
  assert.equal(snapshot.overview.contextPercent, 0)
  assert.equal(snapshot.overview.contextGauge, '')
})

test('index.tsx wires /pantheon-cockpit command to openCockpit', () => {
  const indexSrc = readFileSync(join(root, 'src/plugins/tui/src/index.tsx'), 'utf8')
  assert.match(indexSrc, /import \{[\s\S]*openPantheonCockpit[\s\S]*\} from '\.\/cockpit'/)
  assert.match(indexSrc, /id:\s*'pantheon\.cockpit\.open'/)
  assert.match(indexSrc, /name:\s*'pantheon-cockpit'/)
})

test('wireCockpitBusRecorder persists PantheonBus events for cross-process TUI Flightdeck stream', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-cockpit-bus-'))
  const stop = wireCockpitBusRecorder(dir)
  try {
    getSharedBus().emit('review:verdict', {
      verdict: 'APPROVE_WITH_NOTES',
      targetAgent: 'brontes',
      summary: 'Looks clean with minor naming note',
      findingsCount: 1,
      timestamp: 12_345,
    })
    const snap = buildCockpitSnapshot({ workspaceDir: dir, children: [] })
    assert.ok(
      snap.flightdeck.logs.some((e) => e.kind === 'review:verdict' && e.agent === 'brontes'),
    )
  } finally {
    stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cockpit-state groups board messages into Goal -> Threads -> Workstreams across worktrees', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-cockpit-threads-'))
  try {
    const repo = join(tmp, 'repo')
    const wt = join(tmp, 'wt-tui')
    mkdirSync(join(repo, '.git', 'worktrees', 'wt-tui'), { recursive: true })
    mkdirSync(join(repo, '.pantheon', 'board'), { recursive: true })
    mkdirSync(wt, { recursive: true })

    writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    writeFileSync(join(repo, '.git', 'worktrees', 'wt-tui', 'commondir'), '../..\n')
    writeFileSync(join(wt, '.git'), `gitdir: ${join(repo, '.git', 'worktrees', 'wt-tui')}\n`)

    const lines = [
      JSON.stringify({
        seq: 1,
        timestamp: 1000,
        channel: 'swarm',
        threadId: 'thr-auth',
        goal: 'Ship OAuth PKCE',
        workstream: 'backend',
        stepKey: 'step-oauth',
        from: 'zeus',
        mentions: ['brontes'],
        tag: 'claim',
        body: 'Start PKCE flow',
        ephemeral: {
          role: 'oauth-worker',
          baseAgent: 'brontes',
          sessionID: 'ses_e1',
          worktreeDir: wt,
          status: 'running',
        },
      }),
      JSON.stringify({
        seq: 2,
        timestamp: 2000,
        channel: 'swarm',
        threadId: 'thr-auth',
        replyToSeq: 1,
        stepKey: 'step-oauth',
        from: 'brontes',
        mentions: ['themis'],
        tag: 'handoff',
        body: 'Ready for review',
        ephemeral: {
          role: 'oauth-worker',
          baseAgent: 'brontes',
          sessionID: 'ses_e1',
          worktreeDir: wt,
          status: 'cleaned',
        },
      }),
      JSON.stringify({
        seq: 3,
        timestamp: 3000,
        channel: 'council',
        threadId: 'thr-arch',
        goal: 'Ship OAuth PKCE',
        workstream: 'token-storage',
        from: 'apollo',
        mentions: ['zeus'],
        tag: 'note',
        body: 'Recommend memory-only refresh cache',
      }),
      '{malformed-json-line',
    ]
    writeFileSync(join(repo, '.pantheon', 'board', 'messages.ndjson'), `${lines.join('\n')}\n`)

    const snapshot = buildCockpitSnapshot({ workspaceDir: wt, children: [] })
    assert.equal(snapshot.threads.totalMessages, 3)
    assert.equal(snapshot.threads.headSeq, 3)
    assert.equal(snapshot.threads.groups.length, 1)

    const group = snapshot.threads.groups[0]
    assert.equal(group.goal, 'Ship OAuth PKCE')
    assert.equal(group.latestSeq, 3)
    assert.equal(group.threads.length, 2)

    const authThread = group.threads.find((t) => t.threadId === 'thr-auth')
    assert.ok(authThread)
    assert.equal(authThread.statusTag, 'handoff')
    assert.equal(authThread.workstreams.length, 1)
    assert.equal(authThread.workstreams[0]?.workstream, 'backend')
    assert.equal(authThread.workstreams[0]?.stepKey, 'step-oauth')
    assert.equal(authThread.workstreams[0]?.ephemeral?.role, 'oauth-worker')
    assert.equal(authThread.workstreams[0]?.ephemeral?.status, 'cleaned')
    assert.equal(authThread.workstreams[0]?.messages.length, 2)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('cockpit-state ranks attention queue decision > failure > review > stuck > quota with #seq & stepKey refs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-cockpit-attn-'))
  try {
    mkdirSync(join(dir, '.pantheon', 'board'), { recursive: true })
    mkdirSync(join(dir, '.pantheon', 'telemetry'), { recursive: true })

    // Resolved deadlock (#1 -> #2 consensus) must drop out; unresolved deadlock (#6) must rank #1
    const boardLines = [
      JSON.stringify({
        seq: 1,
        timestamp: 100,
        channel: 'council',
        threadId: 'thr-resolved',
        goal: 'DB Choice',
        workstream: 'schema',
        from: 'apollo',
        mentions: ['zeus'],
        tag: 'deadlock',
        body: 'Postgres vs SQLite',
      }),
      JSON.stringify({
        seq: 2,
        timestamp: 200,
        channel: 'council',
        threadId: 'thr-resolved',
        goal: 'DB Choice',
        workstream: 'schema',
        replyToSeq: 1,
        from: 'zeus',
        mentions: [],
        tag: 'consensus',
        body: 'Resolved: SQLite FTS5',
      }),
      JSON.stringify({
        seq: 4,
        timestamp: 4000,
        channel: 'swarm',
        threadId: 'thr-build',
        goal: 'Release v2.3',
        workstream: 'runtime',
        stepKey: 'step-watchdog',
        from: 'brontes',
        mentions: ['zeus'],
        tag: 'blocker',
        body: 'Watchdog timer leak on dispose',
      }),
      JSON.stringify({
        seq: 6,
        timestamp: 2000,
        channel: 'council',
        threadId: 'thr-open-deadlock',
        goal: 'Release v2.3',
        workstream: 'agora',
        stepKey: 'step-agora',
        from: 'athena',
        mentions: ['zeus'],
        tag: 'deadlock',
        body: 'Need user tie-break on rebuttal cap',
      }),
    ]
    writeFileSync(join(dir, '.pantheon', 'board', 'messages.ndjson'), `${boardLines.join('\n')}\n`)

    const eventLines = [
      JSON.stringify({
        kind: 'board:message',
        timestamp: 100,
        agent: 'apollo',
        seq: 1,
        threadId: 'thr-resolved',
        attentionCategory: 'decision',
        detail: '[deadlock] Postgres vs SQLite',
        severity: 'warn',
      }),
      JSON.stringify({
        kind: 'board:message',
        timestamp: 2000,
        agent: 'athena',
        seq: 6,
        threadId: 'thr-open-deadlock',
        stepKey: 'step-agora',
        attentionCategory: 'decision',
        detail: '[deadlock] Need user tie-break on rebuttal cap',
        severity: 'warn',
      }),
      JSON.stringify({
        kind: 'review:verdict',
        timestamp: 9000,
        agent: 'themis',
        detail: 'APPROVE: all tests green',
        severity: 'ok',
      }),
      JSON.stringify({
        kind: 'review:verdict',
        timestamp: 5000,
        agent: 'themis',
        stepKey: 'step-review',
        attentionCategory: 'review',
        detail: 'APPROVE_WITH_NOTES: check edge case',
        severity: 'warn',
      }),
      JSON.stringify({
        kind: 'swarm:stall:detected',
        timestamp: 6000,
        agent: 'talos',
        stepKey: 'step-stuck',
        attentionCategory: 'stuck',
        detail: 'No progress for 90s',
        severity: 'warn',
      }),
      JSON.stringify({
        kind: 'quota:warning',
        timestamp: 7000,
        agent: 'zeus',
        attentionCategory: 'quota',
        detail: 'Model quota at 15% remaining',
        severity: 'warn',
      }),
    ]
    writeFileSync(
      join(dir, '.pantheon', 'telemetry', 'cockpit-events.ndjson'),
      `${eventLines.join('\n')}\n`,
    )

    const snapshot = buildCockpitSnapshot({ workspaceDir: dir, children: [] })
    assert.deepEqual(
      snapshot.attention.map((a) => [a.rank, a.category]),
      [
        [1, 'decision'],
        [2, 'failure'],
        [3, 'review'],
        [4, 'stuck'],
        [5, 'quota'],
      ],
    )
    assert.equal(snapshot.attention[0]?.seq, 6)
    assert.equal(snapshot.attention[0]?.stepKey, 'step-agora')
    assert.equal(snapshot.attention[0]?.threadId, 'thr-open-deadlock')
    assert.equal(snapshot.attention[1]?.seq, 4)
    assert.equal(snapshot.attention[1]?.stepKey, 'step-watchdog')
    assert.equal(snapshot.attention[2]?.stepKey, 'step-review')
    assert.equal(snapshot.attention[3]?.stepKey, 'step-stuck')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cockpit.tsx and settings-i18n.ts expose bilingual Swarm threads and attention queue UI', async () => {
  const { I18N, t } = await import('../src/plugins/tui/src/settings-i18n.ts')
  assert.ok(I18N.cockpit)
  assert.notEqual(t(I18N.cockpit.attentionQueue, 'pt-BR'), t(I18N.cockpit.attentionQueue, 'en'))
  assert.notEqual(t(I18N.cockpit.outcomeThreads, 'pt-BR'), t(I18N.cockpit.outcomeThreads, 'en'))

  const cockpitSrc = readFileSync(join(root, 'src/plugins/tui/src/cockpit.tsx'), 'utf8')
  assert.match(cockpitSrc, /snapshot\(\)\.attention/)
  assert.match(cockpitSrc, /snapshot\(\)\.threads\.groups/)
  assert.match(cockpitSrc, /stopMouseEvent/)
  assert.match(cockpitSrc, /handleMouseClick/)
})

test('wireCockpitBusRecorder persists subagent:start and subagent:stop telemetry events', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-subagent-bus-'))
  const stop = wireCockpitBusRecorder(dir)
  try {
    getSharedBus().emit('subagent:start', {
      tool: 'task',
      agent: 'apollo',
      callID: 'call-1',
      description: 'Inspect auth flow',
      timestamp: 1000,
    })
    getSharedBus().emit('subagent:stop', {
      tool: 'task',
      agent: 'apollo',
      callID: 'call-1',
      status: 'completed',
      timestamp: 2000,
    })
    const ndjson = readFileSync(
      join(dir, '.pantheon', 'telemetry', 'cockpit-events.ndjson'),
      'utf8',
    )
    assert.match(ndjson, /"kind":"subagent:start"/)
    assert.match(ndjson, /"kind":"subagent:stop"/)
    assert.match(ndjson, /"agent":"apollo"/)
  } finally {
    stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Psychoscript GUI manifest tracks package version and bridge reads the cockpit envelope without sqlite', () => {
  const manifest = readFileSync(join(root, 'src/plugins/tui/gui/plugin.toml'), 'utf8')
  const pkg = JSON.parse(readFileSync(join(root, 'src/plugins/tui/package.json'), 'utf8'))
  const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.doesNotMatch(manifest, /v2\.3\.3/)
  assert.match(manifest, new RegExp(`version = "${pkg.version}"`))
  assert.equal(rootPkg.exports['./gui-experimental'], './src/plugins/tui/gui/plugin.toml')
  const bridge = readFileSync(join(root, 'src/plugins/tui/gui/bridge.js'), 'utf8')
  assert.match(bridge, /pantheon\.cockpit\.v1/)
  assert.match(bridge, /\/snapshot/)
  assert.doesNotMatch(bridge, /require\(["']node:sqlite["']\)/)
  const init = readFileSync(join(root, 'src/plugins/tui/gui/init.js'), 'utf8')
  assert.doesNotMatch(init, /require\(["']node:sqlite["']\)/)
  assert.match(init, /plugin\.defineWindow\(/)
})

test('buildBoardInteractionGraph extracts @mention edges, supports #seq replay cap, and enriches formatCockpitReplayArtifact', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-cockpit-graph-'))
  try {
    const messages = [
      {
        seq: 10,
        timestamp: 1000,
        channel: 'swarm',
        threadId: 'th-1',
        from: 'zeus',
        mentions: ['@brontes', 'brontes'],
        tag: 'claim',
        body: 'Claiming OAuth workstream for @brontes',
      },
      {
        seq: 11,
        timestamp: 2000,
        channel: 'swarm',
        threadId: 'th-1',
        from: 'brontes',
        mentions: [],
        replyToSeq: 10,
        tag: 'blocker',
        body: 'Blocked on @themis review before merge',
      },
      {
        seq: 12,
        timestamp: 3000,
        channel: 'swarm',
        threadId: 'th-1',
        from: 'themis',
        mentions: ['zeus'],
        replyToSeq: 11,
        tag: 'done',
        body: 'Approved and unblocked',
      },
    ]

    const fullGraph = buildBoardInteractionGraph(messages)
    assert.equal(fullGraph.edges.length, 3)
    assert.deepEqual(fullGraph.nodes, ['zeus', 'brontes', 'themis'])
    assert.equal(fullGraph.maxSeq, 12)
    assert.equal(fullGraph.edgeCountByPair['zeus->brontes'], 1)
    assert.equal(fullGraph.edgeCountByPair['brontes->themis'], 1)
    assert.equal(fullGraph.edgeCountByPair['themis->zeus'], 1)
    assert.equal(fullGraph.edges[1]?.replyToSeq, 10)
    assert.equal(fullGraph.edges[1]?.tag, 'blocker')

    const replayGraph = buildBoardInteractionGraph(messages, 11)
    assert.equal(replayGraph.edges.length, 2)
    assert.equal(replayGraph.maxSeq, 11)

    const snapshot = buildCockpitSnapshot({
      workspaceDir: dir,
      children: [],
      boardMessages: messages,
    })
    assert.equal(snapshot.interactions.edges.length, 3)

    const replay = formatCockpitReplayArtifact(snapshot, new Date('2026-11-27T00:00:00Z'))
    assert.match(replay.markdown, /zeus->>brontes: #10 \[claim\]/)
    assert.match(replay.markdown, /brontes->>themis: #11 \[blocker\] \(re:#10\)/)
    assert.match(replay.markdown, /themis->>zeus: #12 \[done\] \(re:#11\)/)
    assert.match(replay.markdown, /## @mention Interaction Graph \(#seq Causal Replay\)/)
    assert.match(replay.markdown, /\*\*@brontes → @themis\*\*/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Psychoscript cockpit view and cockpit.tsx expose @mention interaction graph and #seq replay data', () => {
  const viewSrc = readFileSync(join(root, 'src/plugins/tui/gui/view.js'), 'utf8')
  assert.match(viewSrc, /replyToSeq/)
  assert.match(viewSrc, /mentions/)
  assert.match(viewSrc, /Team Board/)
  assert.match(viewSrc, /body omitted/)

  const cockpitSrc = readFileSync(join(root, 'src/plugins/tui/src/cockpit.tsx'), 'utf8')
  assert.match(cockpitSrc, /AGENT HANDOFFS|TROCAS ENTRE AGENTES/)
  assert.match(cockpitSrc, /snapshot\(\)\.interactions\.edges/)
})

test('computeTidyDagLayout builds 3+ level tree with zero node overlap', async () => {
  const { computeTidyDagLayout } = await import('../src/plugins/tui/src/cockpit-state.ts')
  const layout = computeTidyDagLayout({
    events: [
      { kind: 'subagent:start', parentAgent: 'zeus', agent: 'brontes', status: 'running' },
      { kind: 'subagent:start', parentAgent: 'zeus', agent: 'athena', status: 'done' },
      { kind: 'ephemeral:worker', baseAgent: 'brontes', role: 'ephemeral-auth', status: 'running' },
      { kind: 'ephemeral:worker', baseAgent: 'brontes', role: 'ephemeral-db', status: 'done' },
      { kind: 'ephemeral:worker', baseAgent: 'ephemeral-auth', role: 'themis', status: 'blocked' },
    ],
    messages: [
      { seq: 1, from: 'zeus', mentions: ['brontes'], tag: 'claim' },
      { seq: 2, from: 'brontes', mentions: ['ephemeral-auth'], replyToSeq: 1, tag: 'claim' },
      { seq: 3, from: 'ephemeral-auth', mentions: ['themis'], replyToSeq: 2, tag: 'blocker' },
    ],
    activeJobs: [{ agent: 'apollo', status: 'running' }],
  })

  assert.ok(layout.nodes.length >= 6)
  const depths = new Set(layout.nodes.map((n) => n.depth))
  assert.ok(depths.has(0) && depths.has(1) && depths.has(2) && depths.has(3))

  // Verify zero bounding-box overlap between any pair of nodes
  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      const a = layout.nodes[i]
      const b = layout.nodes[j]
      const overlapX = a.x < b.x + b.width && a.x + a.width > b.x
      const overlapY = a.y < b.y + b.height && a.y + a.height > b.y
      assert.equal(overlapX && overlapY, false, `Nodes ${a.id} and ${b.id} overlap`)
    }
  }
})

test('Psychoscript cockpit exposes six read-only tabs with refresh guard, memoization and no TUI tab', () => {
  const viewSrc = readFileSync(join(root, 'src/plugins/tui/gui/view.js'), 'utf8')
  const initSrc = readFileSync(join(root, 'src/plugins/tui/gui/init.js'), 'utf8')
  for (const label of [
    'Team & Flow',
    'Team Board',
    'Runs & Subagents',
    'Safety & Steps',
    'Docs & Plans',
    'Settings & Costs',
  ]) {
    assert.ok(viewSrc.includes(label), `missing Cockpit tab: ${label}`)
  }
  const tabsBlock = viewSrc.match(/const TABS = Object\.freeze\(\[[\s\S]*?\]\)/)?.[0] ?? ''
  assert.ok(tabsBlock.length > 0, 'TABS definition must exist in view.js')
  assert.doesNotMatch(tabsBlock, /id:\s*'tui'/)
  assert.match(initSrc, /inFlight/)
  assert.match(initSrc, /view\.Memo\(/)
  assert.match(initSrc, /changed\.Fire\(\)/)
  assert.match(initSrc, /ctx\.AddPanel/)
  assert.match(initSrc, /ctx\.AddSettingsPage/)
  assert.match(initSrc, /ctx\.AddCommand/)
})

test('computeRadialHubLayout centers zeus and places 3+ levels without node overlap', async () => {
  const { computeTidyDagLayout, computeRadialHubLayout } = await import(
    '../src/plugins/tui/src/cockpit-state.ts'
  )
  const tree = computeTidyDagLayout({
    events: [
      { kind: 'subagent:start', parentAgent: 'zeus', agent: 'brontes', status: 'running' },
      { kind: 'subagent:start', parentAgent: 'zeus', agent: 'athena', status: 'done' },
      { kind: 'subagent:start', parentAgent: 'zeus', agent: 'apollo', status: 'running' },
      { kind: 'ephemeral:worker', baseAgent: 'brontes', role: 'eph-auth', status: 'running' },
      { kind: 'ephemeral:worker', baseAgent: 'brontes', role: 'eph-db', status: 'done' },
      { kind: 'ephemeral:worker', baseAgent: 'eph-auth', role: 'themis', status: 'blocked' },
    ],
  })
  const radial = computeRadialHubLayout(tree)

  const zeus = radial.nodes.find((n) => n.id === 'zeus')
  assert.ok(zeus)
  // Zeus should be near the center of the radial canvas
  const zeusCx = zeus.x + zeus.width / 2
  const zeusCy = zeus.y + zeus.height / 2
  assert.ok(Math.abs(zeusCx - radial.width / 2) < radial.width * 0.2)
  assert.ok(Math.abs(zeusCy - radial.height / 2) < radial.height * 0.2)

  const depths = new Set(radial.nodes.map((n) => n.depth))
  assert.ok(depths.has(0) && depths.has(1) && depths.has(2) && depths.has(3))

  for (let i = 0; i < radial.nodes.length; i++) {
    for (let j = i + 1; j < radial.nodes.length; j++) {
      const a = radial.nodes[i]
      const b = radial.nodes[j]
      const overlapX = a.x < b.x + b.width && a.x + a.width > b.x
      const overlapY = a.y < b.y + b.height && a.y + a.height > b.y
      assert.equal(overlapX && overlapY, false, `Radial nodes ${a.id} and ${b.id} overlap`)
    }
  }
})

test('cockpit marks an unreadable step ledger as corrupt instead of an empty step list', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-cockpit-corrupt-'))
  try {
    mkdirSync(join(dir, '.pantheon', 'ledger'), { recursive: true })
    const ledgerPath = join(dir, '.pantheon', 'ledger', 'step-ledger.json')

    // Absent ledger: genuinely empty, not corrupt.
    const empty = buildCockpitSnapshot({ workspaceDir: dir, children: [] })
    assert.equal(empty.flightdeck.stepsCorrupt, false)
    assert.equal(empty.flightdeck.steps.length, 0)

    // Unreadable ledger: state unknown, must be surfaced (R-e).
    writeFileSync(ledgerPath, '{ this is not json')
    const corrupt = buildCockpitSnapshot({ workspaceDir: dir, children: [] })
    assert.equal(corrupt.flightdeck.stepsCorrupt, true)
    assert.equal(corrupt.flightdeck.steps.length, 0)
    const surface = corrupt.overview.surfaces.find((s) => s.label === 'Task Steps & Checkpoints')
    assert.ok(surface)
    assert.match(surface.status, /unreadable/)

    const corruptPt = buildCockpitSnapshot({ workspaceDir: dir, children: [], isPt: true })
    const surfacePt = corruptPt.overview.surfaces.find((s) => s.label === 'Etapas & Checkpoints')
    assert.ok(surfacePt)
    assert.match(surfacePt.status, /ilegível/)

    const replay = formatCockpitReplayArtifact(corrupt)
    assert.match(replay.markdown, /unreadable \(corrupt\)/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('computeTidyDagLayout resolves stale running status, filters probe slugs, and sets nodeKind/taskPreview', async () => {
  const { computeTidyDagLayout, computeRadialHubLayout } = await import(
    '../src/plugins/tui/src/cockpit-state.ts'
  )
  const NOW = 1_800_000_000_000
  const layout = computeTidyDagLayout({
    now: NOW,
    events: [
      {
        kind: 'subagent:start',
        agent: 'themis',
        status: 'running',
        timestamp: NOW - 15 * 60_000,
      },
      {
        kind: 'subagent:start',
        agent: 'athena',
        status: 'running',
        timestamp: NOW - 10 * 60_000,
      },
      {
        kind: 'subagent:stop',
        agent: 'athena',
        status: 'done',
        timestamp: NOW - 9 * 60_000,
      },
      {
        kind: 'ephemeral:worker',
        baseAgent: 'brontes',
        agent: 'brontes',
        stepKey: 'observability',
        detail: 'Audit telemetry',
        status: 'done',
      },
      {
        kind: 'ephemeral:worker',
        baseAgent: 'brontes',
        role: 'win-val-schema-probe',
        status: 'done',
      },
      {
        kind: 'ephemeral:worker',
        baseAgent: 'brontes',
        role: 'ephemeral-auth',
        detail: 'Implement passkey endpoint',
        status: 'done',
      },
    ],
    activeJobs: [
      {
        agent: 'apollo',
        status: 'running',
        title: 'Inspect artifacts discovery',
        updatedAt: NOW - 10_000,
      },
    ],
  })

  const ids = new Set(layout.nodes.map((n) => n.id))
  assert.equal(ids.has('win-val-schema-probe'), false)
  assert.equal(ids.has('observability'), false)
  assert.equal(ids.has('ephemeral-auth'), true)

  const byId = new Map(layout.nodes.map((n) => [n.id, n]))
  assert.equal(byId.get('themis')?.status, 'idle')
  assert.equal(byId.get('athena')?.status, 'done')
  assert.equal(byId.get('apollo')?.status, 'running')
  assert.equal(byId.get('apollo')?.nodeKind, 'agent')
  assert.equal(byId.get('apollo')?.taskPreview, 'Inspect artifacts discovery')
  assert.equal(byId.get('ephemeral-auth')?.nodeKind, 'worker')
  assert.equal(byId.get('ephemeral-auth')?.taskPreview, 'Implement passkey endpoint')
  assert.equal(byId.get('zeus')?.taskPreview, 'Orchestration & synthesis')

  const radial = computeRadialHubLayout(layout)
  const radialApollo = radial.nodes.find((n) => n.id === 'apollo')
  assert.equal(radialApollo?.taskPreview, 'Inspect artifacts discovery')
  assert.equal(radialApollo?.nodeKind, 'agent')
})

const makeStep = (overrides = {}) => ({
  stepKey: 'step-audit',
  objective: 'Audit step token reporting',
  agent: 'brontes',
  state: 'done',
  mutatedCount: 1,
  hasBaselineTree: false,
  updatedAt: '2026-12-11T00:00:00.000Z',
  ...overrides,
})

test('formatStepDetail reports tokens=unreported for a dispatched step with explicit null usage', () => {
  const detail = formatStepDetail(makeStep({ hops: 1, tokensIn: null, tokensOut: null }))
  assert.ok(detail.includes('hops=1'))
  assert.ok(detail.includes('tokens=unreported'))
})

test('formatStepDetail reports tokens=unreported when a dispatched step carries no token keys', () => {
  const detail = formatStepDetail(makeStep({ hops: 2 }))
  assert.ok(detail.includes('tokens=unreported'))
})

test('formatStepDetail labels the missing direction of mixed usage instead of printing null', () => {
  const detail = formatStepDetail(makeStep({ hops: 1, tokensIn: 120, tokensOut: null }))
  assert.ok(detail.includes('tokens=120/unreported'))
  assert.ok(!detail.includes('null'))
  assert.ok(!detail.includes('undefined'))
})

test('formatStepDetail omits the tokens segment for a step that was never dispatched', () => {
  const detail = formatStepDetail(makeStep({ mutatedCount: 0 }))
  assert.ok(!detail.includes('tokens='))
  assert.ok(!detail.includes('hops='))
})

test('formatStepDetail keeps numeric token formatting unchanged', () => {
  const detail = formatStepDetail(makeStep({ hops: 1, tokensIn: 1234, tokensOut: 5678 }))
  assert.ok(detail.includes('hops=1'))
  assert.ok(detail.includes('tokens=1234/5678'))
})

test('step ledger keeps explicit null distinct from absent token keys end-to-end', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-cockpit-tokens-'))
  try {
    mkdirSync(join(dir, '.pantheon', 'ledger'), { recursive: true })
    writeFileSync(
      join(dir, '.pantheon', 'ledger', 'step-ledger.json'),
      JSON.stringify({
        version: 1,
        steps: {
          'step-silent': {
            stepKey: 'step-silent',
            objective: 'Dispatched, host reported no usage',
            agent: 'brontes',
            state: 'done',
            mutatedFiles: ['src/a.ts'],
            hops: 1,
            tokensIn: null,
            tokensOut: null,
            updatedAt: '2026-12-11T00:00:02.000Z',
          },
          'step-never': {
            stepKey: 'step-never',
            objective: 'Legacy entry, never dispatched',
            agent: 'talos',
            state: 'pending',
            mutatedFiles: [],
            updatedAt: '2026-12-11T00:00:01.000Z',
          },
        },
      }),
    )

    const snapshot = buildCockpitSnapshot({ workspaceDir: dir, children: [] })
    const byKey = new Map(snapshot.flightdeck.steps.map((step) => [step.stepKey, step]))
    const silent = byKey.get('step-silent')
    const never = byKey.get('step-never')

    assert.equal(silent?.tokensIn, null)
    assert.equal(silent?.tokensOut, null)
    assert.ok(formatStepDetail(silent).includes('tokens=unreported'))

    assert.equal(Object.hasOwn(never ?? {}, 'tokensIn'), false)
    assert.equal(Object.hasOwn(never ?? {}, 'tokensOut'), false)
    assert.ok(!formatStepDetail(never).includes('tokens='))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cockpit.tsx renders Deepwork and Waterfall detail surfaces in Flightdeck', () => {
  const src = readFileSync(join(root, 'src/plugins/tui/src/cockpit.tsx'), 'utf8')
  assert.match(src, /snapshot\(\)\.deepwork/)
  assert.match(src, /DEEPWORK PLANS/)
  assert.match(src, /pendingDecisions/)
  assert.match(src, /journalTail/)
  assert.match(src, /corruptCount/)
  assert.match(src, /snapshot\(\)\.flightdeck\.waterfall/)
  assert.match(src, /operationName/)
  assert.match(src, /WATERFALL \/ TRACES/)
  // Self-contained bundle rule: TUI state readers never import the server tree.
  const deepworkSrc = readFileSync(join(root, 'src/plugins/tui/src/deepwork-state.ts'), 'utf8')
  assert.doesNotMatch(deepworkSrc, /from '[^']*src\/pantheon\//)
  assert.doesNotMatch(deepworkSrc, /from '\.\.\/\.\.\/\.\.\/pantheon\//)
})

test('buildSubagentTree nests parent->child, promotes orphans, guards cycles, and supports ASCII', () => {
  const base = {
    kind: 'task',
    status: 'completed',
    cost: 0,
    tokens: 100,
    updatedAt: 2000,
  }
  const tree = buildSubagentTree([
    { ...base, id: 'root', agent: 'zeus', startedAt: 1 },
    { ...base, id: 'child-1', parentID: 'root', agent: 'brontes', startedAt: 2 },
    { ...base, id: 'grandchild', parentID: 'child-1', agent: 'themis', startedAt: 3 },
    { ...base, id: 'orphan', parentID: 'missing-parent', agent: 'apollo', startedAt: 4 },
    { ...base, id: 'self-loop', parentID: 'self-loop', agent: 'iris', startedAt: 5 },
    { ...base, id: 'cyc-a', parentID: 'cyc-b', agent: 'athena', startedAt: 6 },
    { ...base, id: 'cyc-b', parentID: 'cyc-a', agent: 'talos', startedAt: 7 },
  ])

  // Every entry appears exactly once despite cycles and missing parents.
  assert.equal(tree.flat.length, 7)
  assert.equal(new Set(tree.flat.map((r) => r.entry.id)).size, 7)
  assert.equal(tree.hasHierarchy, true)
  assert.ok(tree.cycleCount >= 2)

  // Nesting order: root (0) -> child-1 (1) -> grandchild (2).
  const idx = (id) => tree.flat.findIndex((r) => r.entry.id === id)
  assert.ok(idx('root') < idx('child-1'))
  assert.ok(idx('child-1') < idx('grandchild'))
  assert.equal(tree.flat[idx('root')]?.depth, 0)
  assert.equal(tree.flat[idx('child-1')]?.depth, 1)
  assert.equal(tree.flat[idx('grandchild')]?.depth, 2)

  // Orphan promoted to root with isOrphan=true.
  assert.equal(tree.flat[idx('orphan')]?.depth, 0)
  assert.equal(tree.flat[idx('orphan')]?.isOrphan, true)

  // ASCII mode emits only ASCII connectors.
  const asciiTree = buildSubagentTree(
    [
      { ...base, id: 'r', agent: 'zeus', startedAt: 1 },
      { ...base, id: 'c', parentID: 'r', agent: 'brontes', startedAt: 2 },
    ],
    { ascii: true },
  )
  assert.equal(asciiTree.flat[1]?.prefix, '`- ')
  assert.match(asciiTree.flat[1]?.prefix ?? '', /^[\x20-\x7e]*$/)
})

test('computeExecutionWaves groups steps topologically and handles dependency cycles safely', () => {
  const mk = (stepKey, state, dependsOn = []) => ({
    stepKey,
    objective: stepKey,
    agent: 'brontes',
    state,
    mutatedCount: 0,
    hasBaselineTree: false,
    updatedAt: '',
    ...(dependsOn.length > 0 ? { dependsOn } : {}),
  })

  const res = computeExecutionWaves([
    mk('s1', 'done'),
    mk('s2', 'done'),
    mk('s3', 'in_progress', ['s1']),
    mk('s4', 'blocked', ['s1', 's2']),
    mk('s5', 'pending', ['s3', 's4', 'external-missing']),
  ])

  assert.equal(res.hasCycles, false)
  assert.deepEqual(res.cycleStepKeys, [])
  assert.equal(res.waves.length, 3)
  assert.deepEqual(
    res.waves[0]?.steps.map((s) => s.stepKey),
    ['s1', 's2'],
  )
  assert.equal(res.waves[0]?.done, 2)
  assert.deepEqual(
    res.waves[1]?.steps.map((s) => s.stepKey),
    ['s3', 's4'],
  )
  assert.equal(res.waves[1]?.active, 1)
  assert.equal(res.waves[1]?.blocked, 1)
  assert.deepEqual(
    res.waves[2]?.steps.map((s) => s.stepKey),
    ['s5'],
  )
  assert.equal(res.waves[2]?.pending, 1)

  const cyclic = computeExecutionWaves([
    mk('a', 'pending', ['b']),
    mk('b', 'pending', ['a']),
    mk('root', 'done'),
  ])
  assert.equal(cyclic.hasCycles, true)
  assert.deepEqual(cyclic.cycleStepKeys, ['a', 'b'])
  assert.equal(cyclic.waves.length, 2)
})

test('readJTelemetrySummary reads bounded j-telemetry.jsonl safely (missing, corrupt, valid, no secrets)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-cockpit-jtel-'))
  try {
    // Missing file -> empty state with zero counts and null averages/costs.
    const empty = readJTelemetrySummary(dir)
    assert.equal(empty.state, 'empty')
    assert.equal(empty.totalLines, 0)
    assert.equal(empty.corruptLines, 0)
    assert.equal(empty.points.J1.avgLatencyMs, null)
    assert.equal(empty.points.J1.totalCostUsd, null)

    mkdirSync(join(dir, '.pantheon', 'logs'), { recursive: true })
    const logPath = join(dir, '.pantheon', 'logs', 'j-telemetry.jsonl')
    const lines = [
      '{not-json',
      JSON.stringify({ point: 'J9', effect: 'allow' }),
      JSON.stringify({
        point: 'J1',
        effect: 'block',
        latencyMs: 10,
        providerCostUsd: 0.001,
        prompt: 'TOP_SECRET_USER_PROMPT_MUST_NOT_LEAK',
      }),
      JSON.stringify({
        point: 'j1_risk_gate',
        effect: 'allow',
        latencyMs: 20,
        providerCostUsd: 0.002,
      }),
      JSON.stringify({
        point: 'J3',
        decision: 'deny',
        latencyMs: 30,
      }),
      JSON.stringify({
        point: 'J4',
        outcome: 'approved',
        latencyMs: 50,
        providerCostUsd: 0.004,
      }),
    ]
    writeFileSync(logPath, `${lines.join('\n')}\n`, 'utf8')

    const summary = readJTelemetrySummary(dir)
    assert.equal(summary.state, 'ok')
    assert.equal(summary.totalLines, 4)
    assert.equal(summary.corruptLines, 2)
    assert.equal(summary.points.J1.hits, 2)
    assert.equal(summary.points.J1.blocks, 1)
    assert.equal(summary.points.J1.avgLatencyMs, 15)
    assert.equal(summary.points.J1.totalCostUsd, 0.003)
    assert.equal(summary.points.J3.hits, 1)
    assert.equal(summary.points.J3.blocks, 1)
    assert.equal(summary.points.J3.avgLatencyMs, 30)
    assert.equal(summary.points.J3.totalCostUsd, null)
    assert.equal(summary.points.J4.hits, 1)
    assert.equal(summary.points.J4.blocks, 0)
    assert.equal(summary.points.J4.avgLatencyMs, 50)
    assert.equal(summary.points.J4.totalCostUsd, 0.004)
    assert.ok(!JSON.stringify(summary).includes('TOP_SECRET_USER_PROMPT_MUST_NOT_LEAK'))

    // Bounded line cap keeps only the tail lines.
    const capped = readJTelemetrySummary(dir, { maxLines: 2 })
    assert.equal(capped.truncated, true)
    assert.equal(capped.totalLines, 2)
    assert.equal(capped.points.J1.hits, 0)
    assert.equal(capped.points.J3.hits, 1)
    assert.equal(capped.points.J4.hits, 1)

    // All corrupt lines -> state: 'corrupt'.
    writeFileSync(logPath, 'bad-1\nbad-2\n', 'utf8')
    const corrupt = readJTelemetrySummary(dir)
    assert.equal(corrupt.state, 'corrupt')
    assert.equal(corrupt.totalLines, 0)
    assert.equal(corrupt.corruptLines, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('clearResolvedAlerts removes only resolved alerts and resolveAttentionTarget jumps cleanly', () => {
  const steps = [
    {
      stepKey: 'step-done',
      objective: 'Done step',
      agent: 'brontes',
      state: 'done',
      mutatedCount: 0,
      hasBaselineTree: false,
      updatedAt: '',
    },
    {
      stepKey: 'step-open',
      objective: 'Open step',
      agent: 'talos',
      state: 'blocked',
      mutatedCount: 0,
      hasBaselineTree: false,
      updatedAt: '',
    },
  ]
  const children = [
    {
      id: 'ses-done',
      agent: 'apollo',
      kind: 'task',
      status: 'completed',
      cost: 0,
      startedAt: 1,
      updatedAt: 2,
      tokens: 0,
    },
    {
      id: 'ses-fail',
      agent: 'themis',
      kind: 'task',
      status: 'failed',
      cost: 0,
      startedAt: 1,
      updatedAt: 2,
      tokens: 0,
    },
  ]
  const items = [
    {
      rank: 2,
      category: 'failure',
      title: 'Step done alert',
      detail: 'Resolved failure',
      agent: 'brontes',
      timestamp: 1,
      stepKey: 'step-done',
    },
    {
      rank: 2,
      category: 'failure',
      title: 'Step open alert',
      detail: 'Active failure',
      agent: 'talos',
      timestamp: 2,
      stepKey: 'step-open',
    },
    {
      rank: 2,
      category: 'failure',
      title: 'Subagent finished',
      detail: 'task (ses-done)',
      agent: 'apollo',
      timestamp: 3,
    },
    {
      rank: 2,
      category: 'failure',
      title: 'Subagent failed',
      detail: 'task (ses-fail)',
      agent: 'themis',
      timestamp: 4,
    },
  ]

  const cleared = clearResolvedAlerts(items, { steps, children })
  assert.equal(cleared.clearedKeys.length, 2)
  assert.deepEqual(
    cleared.active.map((i) => i.title),
    ['Step open alert', 'Subagent failed'],
  )

  assert.deepEqual(resolveAttentionTarget(items[1], children), {
    kind: 'step',
    tab: 'flightdeck',
    stepKey: 'step-open',
  })
  assert.deepEqual(resolveAttentionTarget(items[3], children), {
    kind: 'session',
    tab: 'swarm',
    sessionID: 'ses-fail',
  })
})

test('NO_COLOR / ASCII mode renders pure ASCII gauges, bars, axes, and step summaries', () => {
  assert.equal(isNoColorEnv({}), false)
  assert.equal(isNoColorEnv({ NO_COLOR: '' }), false)
  assert.equal(isNoColorEnv({ NO_COLOR: '1' }), true)

  const asciiBar = formatGanttBar(0, 500, 0, 1000, 16, true)
  assert.match(asciiBar, /^[#-]{16}$/)

  const asciiAxis = formatTimelineAxis(120, 20, '0s', undefined, true)
  assert.equal(asciiAxis.length, 20)
  assert.match(asciiAxis, /^[0-9sm -]+$/)

  const asciiSummary = formatStepSummary(
    { done: 1, withReceipt: 1, inProgress: 2, pending: 3, blocked: 0, rolledBack: 0 },
    false,
    true,
  )
  assert.match(asciiSummary, /^[\x20-\x7e]+$/)
  assert.ok(asciiSummary.includes('[OK]'))

  const snap = buildCockpitSnapshot({
    workspaceDir: '',
    ascii: true,
    contextTokens: 500,
    contextWindow: 1000,
    children: [
      {
        id: 'c1',
        agent: 'brontes',
        kind: 'task',
        status: 'running',
        cost: 0,
        startedAt: 1000,
        updatedAt: 2000,
        tokens: 12_000,
      },
    ],
    now: 3000,
  })
  assert.match(snap.overview.contextGauge, /^\[[#-]{20}\] 50%$/)
  assert.match(snap.overview.velocityBars, /^[#=\-.]+$/)
  assert.match(snap.swarm.rows[0]?.ganttBar ?? '', /^[#-]+$/)
  assert.match(snap.flightdeck.gateSummary, /^[\x20-\x7e]+$/)
})

test('clipText uses Unicode-aware cellWidth() so wide chars and emojis never overflow', () => {
  // CJK characters are 2 terminal cells each.
  const cjk = '日本語テスト'
  const clippedCjk = clipText(cjk, 7)
  assert.ok(cellWidth(clippedCjk) <= 7, `expected width <= 7, got ${cellWidth(clippedCjk)}`)
  assert.ok(clippedCjk.endsWith('…'))

  // Emoji grapheme clusters are 2 cells each and never split mid-glyph.
  const emoji = '🚀🔥✅🎉'
  const clippedEmoji = clipText(emoji, 5)
  assert.ok(cellWidth(clippedEmoji) <= 5, `expected width <= 5, got ${cellWidth(clippedEmoji)}`)
  assert.ok(clippedEmoji.endsWith('…'))

  // ASCII ellipsis when ascii=true.
  const clippedAscii = clipText('hello world example', 10, true)
  assert.ok(cellWidth(clippedAscii) <= 10)
  assert.ok(clippedAscii.endsWith('...'))
})

test('cockpit.tsx and cockpit-state.ts have zero src/pantheon imports, respect theme mode/NO_COLOR, and wire shortcuts', () => {
  const stateSrc = readFileSync(join(root, 'src/plugins/tui/src/cockpit-state.ts'), 'utf8')
  const viewSrc = readFileSync(join(root, 'src/plugins/tui/src/cockpit.tsx'), 'utf8')

  // Zero imports from src/pantheon in TUI cockpit modules.
  assert.doesNotMatch(stateSrc, /from ['"][^'"]*src\/pantheon\//)
  assert.doesNotMatch(stateSrc, /from ['"]\.\.\/\.\.\/\.\.\/pantheon\//)
  assert.doesNotMatch(viewSrc, /from ['"][^'"]*src\/pantheon\//)
  assert.doesNotMatch(viewSrc, /from ['"]\.\.\/\.\.\/\.\.\/pantheon\//)

  // Respect tui.theme.mode and NO_COLOR.
  assert.match(viewSrc, /tuiPrefs\(\)\.theme\?\.mode/)
  assert.match(viewSrc, /isNoColorEnv\(\)/)

  // Keyboard shortcuts for tree toggle, Deepwork inspection, and clearing resolved alerts.
  assert.match(viewSrc, /id: 'pantheon\.cockpit\.tree-toggle'/)
  assert.match(viewSrc, /id: 'pantheon\.cockpit\.deepwork'/)
  assert.match(viewSrc, /id: 'pantheon\.cockpit\.clear-resolved'/)
  assert.match(viewSrc, /J-SERIES TELEMETRY/)
  assert.match(viewSrc, /EXECUTION WAVES/)

  // No conditional JSX object spreads like {...(cond ? { ... } : {})}.
  assert.doesNotMatch(viewSrc, /\{\.\.\.\([^)]*\?/)
})
