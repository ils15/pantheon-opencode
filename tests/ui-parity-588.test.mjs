/**
 * Parity tests for Issue #588 (Observability & UI Parity).
 *
 * Feeds the exact same synthetic fixtures to both:
 * - TUI pure formatters (`src/plugins/tui/src/cockpit-state.ts`)
 * - Desktop Psychoscript renderer (`src/plugins/tui/gui/view.js`)
 *
 * Covers: in-progress, blocked review, remediation started, fix requested,
 * interrupted/stalled, completed, and legacy records missing optional fields.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { getSharedBus } from '../src/pantheon/bus.ts'
import { readCockpitBusEvents, wireCockpitBusRecorder } from '../src/pantheon/cockpit-events.ts'
import {
  buildReviewVerdictEntries,
  formatReviewVerdictMeta,
  formatReviewVerdictStatus,
} from '../src/plugins/tui/src/cockpit-state.ts'
import {
  messageTagLabel,
  REASONS,
  stepDetailText,
} from '../src/plugins/tui/src/cockpit-view-model.ts'

const require = createRequire(import.meta.url)
const guiView = require('../src/plugins/tui/gui/view.js')
const guiBridge = require('../src/plugins/tui/gui/bridge.js')
const guiPages = require('../src/plugins/tui/gui/pages.js')

const BASE_MUTATION_MS = Date.UTC(2026, 11, 21, 12, 0, 0)
const BASE_VERIFIED_MS = Date.UTC(2026, 11, 21, 12, 1, 30)
const BASE_VERIFIED_ISO = new Date(BASE_VERIFIED_MS).toISOString()

function makeMockUi() {
  const makeNode = (type, props, children) => ({
    type,
    props: props ?? {},
    children: children ?? [],
  })
  return {
    col: (props, children) => makeNode('col', props, children),
    row: (props, children) => makeNode('row', props, children),
    text: (text, props) => makeNode('text', { ...props, text }, []),
    metric: (props) => makeNode('metric', props, []),
    button: (props) => makeNode('button', props, []),
    spacer: () => makeNode('spacer', {}, []),
    field: (props) => makeNode('field', props, []),
    tabs: (props) => makeNode('tabs', props, []),
    table: (props) => makeNode('table', props, []),
    markdown: (props) => makeNode('markdown', props, []),
    settingsList: (props, children) => makeNode('settingsList', props, children),
    settingsRow: (props, child) => makeNode('settingsRow', props, child ? [child] : []),
    switch: (props) => makeNode('switch', props, []),
  }
}

function collectText(node, out = []) {
  if (!node) return out
  if (typeof node === 'string') {
    out.push(node)
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out)
    return out
  }
  if (typeof node.props?.text === 'string') out.push(node.props.text)
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectText(child, out)
  }
  return out
}

const SHARED_STEPS_FIXTURE = [
  // 1. In-progress with partial tokens (tokensOut unreported)
  {
    stepKey: 'step-in-progress',
    objective: 'Implement partial telemetry display',
    agent: 'brontes',
    sessionID: 'ses_route_588',
    requestedRoute: { providerID: 'openai', id: 'model-requested' },
    resolvedRoute: { providerID: 'openai', id: 'model-resolved', variant: 'high' },
    observedRoute: { providerID: 'openai', id: 'model-observed' },
    owner: 'themis review',
    waitingOn: 'review verdict',
    state: 'in_progress',
    mutatedCount: 2,
    mutatedFileCount: 2,
    hops: 1,
    tokensIn: 120,
    tokensOut: null,
    verificationAttempts: 1,
    verificationFailures: 0,
    lastMutationAt: BASE_MUTATION_MS,
    lastVerifiedAt: BASE_VERIFIED_MS,
    hasBaselineTree: true,
    updatedAt: BASE_VERIFIED_ISO,
  },
  // 2. Dispatched with both token directions null -> unreported
  {
    stepKey: 'step-unreported',
    objective: 'Run step where host omits usage',
    agent: 'apollo',
    state: 'in_progress',
    mutatedCount: 0,
    mutatedFileCount: 0,
    hops: 2,
    tokensIn: null,
    tokensOut: null,
    hasBaselineTree: false,
    updatedAt: BASE_VERIFIED_ISO,
  },
  // 3. Blocked step with explicit reason
  {
    stepKey: 'step-blocked',
    objective: 'Apply schema migration',
    agent: 'hephaestus',
    state: 'blocked',
    mutatedCount: 1,
    mutatedFileCount: 1,
    hops: 1,
    tokensIn: 250,
    tokensOut: 80,
    verificationAttempts: 2,
    verificationFailures: 2,
    blockedBy: ['step-in-progress'],
    blockReason: 'missing_verification_evidence',
    lastMutationAt: BASE_MUTATION_MS,
    lastVerifiedAt: null,
    hasBaselineTree: true,
    updatedAt: BASE_VERIFIED_ISO,
  },
  // 4. Pending step waiting on dependency
  {
    stepKey: 'step-waiting',
    objective: 'Run final docs check',
    agent: 'iris',
    state: 'pending',
    mutatedCount: 0,
    mutatedFileCount: 0,
    dependsOn: ['step-blocked'],
    hasBaselineTree: false,
    updatedAt: BASE_VERIFIED_ISO,
  },
  // 5. Completed step with full telemetry and receipt
  {
    stepKey: 'step-done',
    objective: 'Ship UI parity helpers',
    agent: 'brontes',
    state: 'done',
    mutatedCount: 3,
    mutatedFileCount: 3,
    hops: 2,
    tokensIn: 300,
    tokensOut: 150,
    verificationAttempts: 2,
    verificationFailures: 1,
    receiptId: 'rcpt-588',
    lastMutationAt: BASE_MUTATION_MS,
    lastVerifiedAt: BASE_VERIFIED_MS,
    hasBaselineTree: true,
    updatedAt: BASE_VERIFIED_ISO,
  },
  // 6. Legacy record missing all new optional fields
  {
    stepKey: 'step-legacy',
    objective: 'Legacy step without optional fields',
    agent: 'brontes',
    state: 'pending',
    mutatedCount: 0,
    hasBaselineTree: false,
    updatedAt: '',
  },
]

const SHARED_REVIEW_EVENTS_FIXTURE = [
  // Blocked review (no remediation dispatched)
  {
    kind: 'review:verdict',
    timestamp: 1005,
    agent: 'themis',
    detail: 'BLOCK: Intent mismatch detected',
    severity: 'error',
    remediationState: 'verdict_recorded',
    syntheticTriggered: false,
    canApprove: false,
    intentMismatch: true,
    blockReason: 'intent_mismatch',
    controlMode: 'external',
  },
  // Remediation started (autonomous)
  {
    kind: 'review:verdict',
    timestamp: 1004,
    agent: 'themis',
    detail: 'BLOCK: Missing unit test coverage',
    severity: 'error',
    remediationState: 'start_confirmed',
    remediationAttempt: 1,
    maxRemediations: 2,
    syntheticTriggered: true,
    canApprove: false,
    controlMode: 'autonomous',
  },
  // Fix requested (not yet confirmed)
  {
    kind: 'review:verdict',
    timestamp: 1003,
    agent: 'themis',
    detail: 'BLOCK: Lint error in view.js',
    severity: 'error',
    remediationState: 'fix_requested',
    remediationAttempt: 1,
    maxRemediations: 2,
    syntheticTriggered: true,
  },
  // Interrupted / stalled dispatch
  {
    kind: 'review:verdict',
    timestamp: 1002,
    agent: 'themis',
    detail: 'BLOCK: Worker failed to start',
    severity: 'error',
    remediationState: 'dispatch_failed',
    remediationAttempt: 2,
    maxRemediations: 2,
    syntheticTriggered: false,
    blockReason: 'dispatch_timeout',
  },
  // Completed review
  {
    kind: 'review:verdict',
    timestamp: 1001,
    agent: 'themis',
    detail: 'APPROVE: All parity checks green',
    severity: 'ok',
    canApprove: true,
  },
  // Review in progress (no final verdict yet)
  {
    kind: 'review:verdict',
    timestamp: 1000,
    agent: 'themis',
    detail: 'reviewing diff',
    severity: 'info',
  },
  // Legacy summary-only review event
  {
    kind: 'review:verdict',
    timestamp: 999,
    agent: 'themis',
    detail: 'BLOCK: Legacy flattened summary',
    severity: 'error',
  },
]

function renderDesktopFlightdeck(steps, orchestration, reviewVerdicts) {
  const ui = makeMockUi()
  const tree = guiView.renderCockpit(ui, null, {
    locale: 'en',
    tab: 'flightdeck',
    prefs: { full: true },
    snapshotState: {
      status: 'ok',
      snapshot: {
        schema: 'pantheon.cockpit.v1',
        version: '2.8.3',
        kind: 'headless',
        source: 'on-disk',
        parity: 'not-tui-snapshot',
        generatedAt: BASE_VERIFIED_ISO,
        stepsCorrupt: false,
        steps,
        graph: { waves: [], cycles: [], ready: [], unmet: {}, dangling: [], unplaced: [] },
        orchestration,
        board: {
          head: 0,
          channels: [],
          channelHeaders: [],
          threads: [],
          messages: [],
          messageLimit: 50,
          bodiesRedacted: false,
        },
        events: reviewVerdicts,
      },
    },
    artifacts: { status: 'idle', items: [] },
    bridge: { baseUrl: 'http://example.invalid' },
    actions: {},
  })
  return collectText(tree).join('\n')
}

test('TUI and Desktop report usage honestly on a shared fixture', () => {
  const desktopText = renderDesktopFlightdeck(
    SHARED_STEPS_FIXTURE,
    { hops: 6, tokensIn: null, tokensOut: null },
    [],
  )
  const tui = SHARED_STEPS_FIXTURE.map((step) => stepDetailText(step, false))

  // Half a report never becomes a total.
  assert.match(tui[0], /tokens: 120 in, \? out/)
  assert.match(desktopText, /120 tok in, output not reported/)

  // Dispatched, but the host reported nothing: said in words, never a zero.
  assert.match(tui[1], /tokens not reported/)
  assert.doesNotMatch(desktopText, /\b0 tok/)

  assert.match(tui[4], /tokens: 300 in, 150 out/)
  assert.match(desktopText, /450 tok/)
  assert.match(tui[0], /route requested: openai\/model-requested/)
  assert.match(tui[0], /route resolved: openai\/model-resolved \(high\)/)
  assert.match(tui[0], /route observed: openai\/model-observed/)
  assert.match(tui[0], /session: ses_route_588/)
  assert.match(desktopText, /requested route: openai\/model-requested/)
  assert.match(desktopText, /resolved route: openai\/model-resolved \(high\)/)
  assert.match(desktopText, /observed route: openai\/model-observed/)
  assert.match(desktopText, /session: ses_route_588/)

  // Never dispatched: no word about tokens.
  assert.doesNotMatch(tui[5], /token/)

  // Raw fields never reach a person.
  for (const text of [...tui, desktopText]) {
    assert.doesNotMatch(text, /tokens=|unreported\/|null|undefined|=\w/)
  }
})

test('TUI and Desktop say why a step is stuck, and for what it waits', () => {
  const desktopText = renderDesktopFlightdeck(
    SHARED_STEPS_FIXTURE,
    { hops: 6, tokensIn: 670, tokensOut: 230 },
    [],
  )
  const blocked = stepDetailText(SHARED_STEPS_FIXTURE[2], false)
  assert.match(blocked, /2 checks, 2 failed/)
  assert.match(blocked, /not checked yet/)
  assert.match(blocked, /blocked by step-in-progress/)
  assert.match(desktopText, /nobody checked the result/)
  assert.match(desktopText, /hephaestus · step-blocked · waiting for step-in-progress/)
  assert.match(desktopText, /checked 2×, 2 failed/)
  const inProgress = stepDetailText(SHARED_STEPS_FIXTURE[0], false)
  assert.match(inProgress, /agent: brontes/)
  assert.match(desktopText, /next action: themis review/)
  assert.match(desktopText, /waiting on: review verdict/)

  assert.match(stepDetailText(SHARED_STEPS_FIXTURE[3], false), /step-blocked/)
  assert.match(desktopText, /iris · .*step-blocked/)

  const legacy = stepDetailText(SHARED_STEPS_FIXTURE[5], false)
  assert.doesNotMatch(legacy, /checks|receipt|undefined|NaN/)
})

test('TUI and Desktop use the same words for reasons and message tags', () => {
  assert.deepEqual(guiPages.REASONS, REASONS)
  for (const [tag, [en, pt]] of Object.entries(guiPages.MESSAGE_TAGS)) {
    assert.equal(messageTagLabel(tag, false), en)
    assert.equal(messageTagLabel(tag, true), pt)
  }
})

test('TUI and Desktop classify and render review:verdict metadata with parity', () => {
  const tuiVerdicts = buildReviewVerdictEntries(SHARED_REVIEW_EVENTS_FIXTURE, 10)
  const desktopText = renderDesktopFlightdeck([], { hops: 0 }, SHARED_REVIEW_EVENTS_FIXTURE)

  assert.equal(tuiVerdicts.length, SHARED_REVIEW_EVENTS_FIXTURE.length)

  // Every verdict status matches identically between TUI and Desktop helpers
  for (const entry of tuiVerdicts) {
    const tuiStatus = formatReviewVerdictStatus(entry)
    const desktopStatus = guiView.formatReviewVerdictStatus(entry)
    assert.equal(tuiStatus, desktopStatus)
  }

  // Distinct labels distinguish review-in-progress / blocked / fix-requested / fix-started / stalled / approved
  assert.equal(formatReviewVerdictStatus(tuiVerdicts[0]), 'blocked')
  assert.equal(formatReviewVerdictStatus(tuiVerdicts[1]), 'fix-started')
  assert.equal(formatReviewVerdictStatus(tuiVerdicts[2]), 'fix-requested')
  assert.equal(formatReviewVerdictStatus(tuiVerdicts[3]), 'stalled:dispatch-failed')
  assert.equal(formatReviewVerdictStatus(tuiVerdicts[4]), 'approved')
  assert.equal(formatReviewVerdictStatus(tuiVerdicts[5]), 'review-in-progress')
  assert.equal(formatReviewVerdictStatus(tuiVerdicts[6]), 'blocked')

  // TUI metadata lines carry all present fields and stay empty on legacy records
  const blockedMeta = formatReviewVerdictMeta(tuiVerdicts[0])
  assert.match(blockedMeta, /state=verdict_recorded/)
  assert.match(blockedMeta, /synthetic=no/)
  assert.match(blockedMeta, /canApprove=no/)
  assert.match(blockedMeta, /intentMismatch=yes/)
  assert.match(blockedMeta, /blockReason=intent_mismatch/)
  assert.match(blockedMeta, /controlMode=external/)

  const startedMeta = formatReviewVerdictMeta(tuiVerdicts[1])
  assert.match(startedMeta, /state=start_confirmed/)
  assert.match(startedMeta, /attempt=1\/2/)
  assert.match(startedMeta, /synthetic=yes/)

  const stalledMeta = formatReviewVerdictMeta(tuiVerdicts[3])
  assert.match(stalledMeta, /state=dispatch_failed/)
  assert.match(stalledMeta, /attempt=2\/2/)
  assert.match(stalledMeta, /blockReason=dispatch_timeout/)

  const legacyMeta = formatReviewVerdictMeta(tuiVerdicts[6])
  assert.equal(legacyMeta, '')

  // Desktop says the same in words, one line per review.
  const lines = desktopText.split('\n')
  const after = (summary, count = 4) => {
    const at = lines.indexOf(summary)
    assert.ok(at >= 0, `missing review: ${summary}`)
    return lines.slice(at, at + count).join(' | ')
  }
  assert.match(after('Intent mismatch detected'), /differs from the request \| themis \| Blocked$/)
  assert.match(after('Missing unit test coverage'), /fix attempt 1\/2 \| themis \| Fix started$/)
  assert.match(after('Lint error in view.js'), /themis \| Fix requested$/)
  assert.match(after('Worker failed to start'), /did not start in time.*themis \| Stalled: the fix/)
  assert.match(after('All parity checks green', 3), /themis \| Approved$/)
  assert.match(after('reviewing diff', 3), /themis \| Review in progress$/)
  assert.match(after('Legacy flattened summary', 3), /themis \| Blocked$/)
})

test('Desktop view.js handles malformed and legacy snapshots without throwing', () => {
  const text = renderDesktopFlightdeck(
    [
      { stepKey: 'minimal' },
      { stepKey: 'bad-tokens', hops: 1, tokensIn: NaN, tokensOut: 'nope' },
      { stepKey: 'zero-tokens', hops: 1, tokensIn: 0, tokensOut: 0 },
    ],
    { hops: 0 },
    [{ kind: 'review:verdict' }, { kind: 'review:verdict', verdict: 'APPROVE', canApprove: false }],
  )
  assert.match(text, /minimal/)
  // A real zero is shown; an unreadable number is left out.
  assert.match(text, /zero-tokens\n0 tok/)
  assert.doesNotMatch(text, /NaN|nope/)
  assert.match(text, /Review in progress/)
  assert.match(text, /Not enough to approve/)
})

test('P1 regression: bus recorder -> reader -> TUI preserves authorization and remediation fields', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-ui-parity-bus-'))
  const unwire = wireCockpitBusRecorder(dir)
  try {
    getSharedBus().emit('review:verdict', {
      verdict: 'APPROVE',
      targetAgent: 'brontes',
      summary: 'Missing evidence check',
      findingsCount: 0,
      timestamp: 2001,
      canApprove: false,
      blockReason: 'missing_evidence',
      controlMode: 'external',
    })
    getSharedBus().emit('review:verdict', {
      verdict: 'BLOCK',
      targetAgent: 'brontes',
      summary: 'Remediation active',
      findingsCount: 1,
      timestamp: 2002,
      remediationState: 'start_confirmed',
      remediationAttempt: 1,
      syntheticTriggered: true,
      canApprove: false,
    })

    const persisted = readCockpitBusEvents(dir, 10)
    const entries = buildReviewVerdictEntries(persisted, 10)
    const blocked = entries.find((e) => e.summary === 'Remediation active')
    const denied = entries.find((e) => e.summary === 'Missing evidence check')
    assert.ok(blocked)
    assert.ok(denied)
    assert.equal(formatReviewVerdictStatus(denied), 'cannot-approve')
    assert.equal(denied.blockReason, 'missing_evidence')
    assert.equal(denied.controlMode, 'external')
    assert.equal(formatReviewVerdictStatus(blocked), 'fix-started')
    assert.equal(blocked.remediationState, 'start_confirmed')
  } finally {
    unwire()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P1 regression: TUI and Desktop require strict boolean canApprove === true for approval', () => {
  for (const verdict of ['APPROVE', 'APPROVE_WITH_NOTES']) {
    const cases = [
      { value: true, expected: 'approved' },
      { value: false, expected: 'cannot-approve' },
      { value: undefined, expected: 'approval-unconfirmed' },
      { value: null, expected: 'approval-unconfirmed' },
      { value: 'no', expected: 'approval-unconfirmed' },
      { value: 'yes', expected: 'approval-unconfirmed' },
    ]
    for (const c of cases) {
      const entry = { verdict, ...(c.value !== undefined ? { canApprove: c.value } : {}) }
      assert.equal(
        formatReviewVerdictStatus(entry),
        c.expected,
        `TUI ${verdict} canApprove=${String(c.value)}`,
      )
      assert.equal(
        guiView.formatReviewVerdictStatus(entry),
        c.expected,
        `Desktop ${verdict} canApprove=${String(c.value)}`,
      )
    }
  }
})

test('P1 regression: bridge.normalizeSnapshot preserves tokens and reviewVerdicts through view.js', () => {
  const normalized = guiBridge.normalizeSnapshot({
    schema: 'pantheon.cockpit.v1',
    version: '2.8.3',
    kind: 'headless',
    source: 'on-disk',
    parity: 'not-tui-snapshot',
    generatedAt: '2026-12-21T12:00:00.000Z',
    stepsCorrupt: false,
    steps: [
      { stepKey: 'full', state: 'done', agent: 'brontes', hops: 1, tokensIn: 120, tokensOut: 5 },
      {
        stepKey: 'partial',
        state: 'running',
        agent: 'brontes',
        hops: 1,
        tokensIn: 40,
        tokensOut: null,
      },
      { stepKey: 'zero', state: 'done', agent: 'apollo', hops: 1, tokensIn: 0, tokensOut: 0 },
      { stepKey: 'absent', state: 'running', agent: 'apollo', hops: 1 },
    ],
    graph: { waves: [], cycles: [], ready: [], unmet: {}, dangling: [], unplaced: [] },
    orchestration: { hops: 4, tokensIn: 160, tokensOut: 5 },
    board: {
      head: 0,
      channels: [],
      channelHeaders: [],
      threads: [],
      messages: [],
      messageLimit: 0,
    },
    reviewVerdicts: [
      { verdict: 'BLOCK', canApprove: false, remediationState: 'fix_requested', summary: 'Retry' },
    ],
  })

  assert.equal(normalized.orchestration.tokensIn, 160)
  assert.equal(normalized.orchestration.tokensOut, 5)
  assert.equal(normalized.steps[0].tokensIn, 120)
  assert.equal(normalized.steps[0].tokensOut, 5)
  assert.equal(normalized.steps[1].tokensOut, null)
  assert.equal(normalized.steps[2].tokensIn, 0)
  assert.equal(normalized.steps[2].tokensOut, 0)
  assert.equal(normalized.reviewVerdicts?.length, 1)

  const ui = makeMockUi()
  const rendered = collectText(
    guiView.renderCockpit(ui, null, {
      locale: 'en',
      tab: 'flightdeck',
      prefs: { full: true },
      snapshotState: { status: 'ok', snapshot: normalized },
    }),
  ).join('\n')
  assert.match(rendered, /full\nbrontes · 125 tok/)
  assert.match(rendered, /partial\nbrontes · 40 tok in, output not reported/)
  assert.match(rendered, /zero\napollo · 0 tok/)
  assert.match(rendered, /absent\napollo\n/)
  assert.match(rendered, /Retry\nthemis\nFix requested/)
})

test('bridge preserves only valid persisted model routes and session IDs', () => {
  const normalized = guiBridge.normalizeSnapshot({
    schema: guiBridge.COCKPIT_SCHEMA,
    steps: [
      {
        stepKey: 'route-step',
        requestedRoute: { providerID: 'openai', id: 'requested', variant: 'high' },
        resolvedRoute: { providerID: 'openai', id: 'resolved' },
        observedRoute: { providerID: 'openai', id: '' },
        sessionID: 'ses_route',
      },
    ],
  })
  assert.deepEqual(normalized.steps[0].requestedRoute, {
    providerID: 'openai',
    id: 'requested',
    variant: 'high',
  })
  assert.deepEqual(normalized.steps[0].resolvedRoute, { providerID: 'openai', id: 'resolved' })
  assert.equal(normalized.steps[0].observedRoute, undefined)
  assert.equal(normalized.steps[0].sessionID, 'ses_route')
})
