#!/usr/bin/env node
/**
 * Regenerate the Desktop GUI Cockpit screenshots under docs/assets/gui/.
 *
 * Mounts the real compiled bundle (`src/plugins/tui/dist/gui-experimental.cjs`)
 * inside a temporary headless Chrome session against a realistic seeded demo
 * project in `os.tmpdir()`, capturing Dark and Light mode PNGs.
 *
 * Usage:
 *   node scripts/capture-gui-screenshots.mjs
 */

import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import http from 'node:http'
import Module, { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'

const execFileAsync = promisify(execFile)
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SCRIPT_DIR, '..')
const GUI_BUNDLE = join(REPO_ROOT, 'src', 'plugins', 'tui', 'dist', 'gui-experimental.cjs')
const OUT_DIR = join(REPO_ROOT, 'docs', 'assets', 'gui')
const LOOPBACK_HOST = ['127', '0', '0', '1'].join('.')

const SHOTS = [
  { file: 'cockpit-team.png', query: 'tab=team&theme=dark' },
  { file: 'cockpit-runs.png', query: 'tab=runs&expandRun=1&theme=dark' },
  { file: 'cockpit-flightdeck.png', query: 'tab=flightdeck&theme=dark' },
  // Below-fold Safety & Steps sections (F8): taller viewport + scroll the
  // named section heading into view inside driveUi (scrollTo param).
  {
    file: 'cockpit-deepwork.png',
    query: 'tab=flightdeck&theme=dark&scrollTo=deepwork',
    height: 2000,
    virtualTime: 400000,
  },
  {
    file: 'cockpit-waterfall.png',
    query: 'tab=flightdeck&theme=dark&scrollTo=waterfall',
    height: 2000,
    virtualTime: 400000,
  },
  {
    file: 'cockpit-audit.png',
    query: 'tab=flightdeck&theme=dark&scrollTo=audit',
    height: 2000,
    virtualTime: 400000,
  },
  { file: 'cockpit-artifacts.png', query: 'tab=artifacts&theme=dark' },
  { file: 'artifact-reader.png', query: 'tab=artifacts&openArtifact=1&theme=dark' },
  { file: 'artifact-reader-light.png', query: 'tab=artifacts&openArtifact=1&theme=light' },
]

function resolveChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    'google-chrome',
    'chromium',
    'chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)

  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore' })
      return candidate
    } catch {
      // Try next candidate.
    }
  }
  throw new Error('Could not find Chrome/Chromium binary (set CHROME_BIN to override).')
}

function seedDemoWorkspace(tempRoot) {
  const projectDir = join(tempRoot, 'demo-project')
  const fakeHome = join(tempRoot, 'home')
  const now = Date.now()

  for (const rel of [
    join('.pantheon', 'deepwork', 'demo'),
    join('.pantheon', 'reports'),
    join('.pantheon', 'playbooks'),
    join('.pantheon', 'board'),
    join('.pantheon', 'ledger'),
    join('.pantheon', 'telemetry'),
    join('docs', 'adr'),
  ]) {
    mkdirSync(join(projectDir, rel), { recursive: true })
  }

  mkdirSync(join(fakeHome, '.config', 'opencode', '.pantheon'), { recursive: true })
  mkdirSync(join(fakeHome, '.local', 'share', 'opencode'), { recursive: true })
  writeFileSync(
    join(fakeHome, '.config', 'opencode', '.pantheon', 'tui-prefs.json'),
    JSON.stringify({ layout: { language: 'en' } }),
  )

  writeFileSync(
    join(projectDir, '.pantheon', 'deepwork', 'demo', 'PLAN.md'),
    `# Architectural Plan: Passkey Auth (WebAuthn)

> [!IMPORTANT]
> Verify \`auth.ts\` (\`auth.ts#L10-L20\`) before merge. Replaces the legacy password flow across API and Desktop clients.

## Tasks
- [x] Schema & migrations for \`webauthn_credentials\`
- [x] Register & challenge verification endpoints
- [ ] Passkey enrollment UI in Settings
- [ ] Security review and E2E test suite

## Work breakdown
| Step | Agent | Status |
|---|---|---|
| T1: Schema | @demeter | done |
| T2: Backend API | @hermes | done |
| T3: Passkey UI | @aphrodite | in_progress |
| T4: Security Audit | @themis | pending |

\`\`\`mermaid
flowchart LR
  T1["T1: Schema"] --> T2["T2: Backend API"]
  T1 --> T3["T3: Passkey UI"]
  T2 --> T4["T4: Security Audit"]
  T3 --> T4
\`\`\`

\`\`\`ts
export async function beginPasskeyRegistration(userId: string) {
  const challenge = crypto.getRandomValues(new Uint8Array(32))
  return { userId, challenge, rp: { name: 'Pantheon' } }
}
\`\`\`
`,
  )

  writeFileSync(
    join(projectDir, 'docs', 'adr', '0001-passkey-auth.md'),
    `# ADR-0001: Adopt WebAuthn Passkeys for Operator Sessions

- **Status**: Accepted
- **Owner**: @athena

## Decision
Use WebAuthn resident credentials backed by SQLite \`webauthn_credentials\` with a 120s challenge TTL.
`,
  )

  writeFileSync(
    join(projectDir, '.pantheon', 'reports', 'audit-report.md'),
    `# Security Audit Report: Passkey Auth

- **Result**: PASS (with 1 follow-up recommendation)
- **Reviewer**: @themis
`,
  )

  const boardMessages = [
    {
      seq: 1,
      timestamp: now - 420_000,
      channel: 'general',
      from: 'zeus',
      mentions: ['@athena'],
      tag: 'plan',
      body: 'Design WebAuthn passkey enrollment & challenge verification flow.',
    },
    {
      seq: 2,
      timestamp: now - 310_000,
      channel: 'general',
      from: 'athena',
      mentions: ['@demeter', '@hermes'],
      tag: 'done',
      body: 'Published Architectural Plan: Passkey Auth (WebAuthn) with T1-T4 work breakdown.',
    },
    {
      seq: 3,
      timestamp: now - 190_000,
      channel: 'general',
      from: 'demeter',
      mentions: ['@hermes'],
      tag: 'done',
      body: 'T1 schema migration for webauthn_credentials applied cleanly.',
    },
    {
      seq: 4,
      timestamp: now - 95_000,
      channel: 'general',
      from: 'hermes',
      mentions: ['@themis'],
      tag: 'done',
      body: 'T2 backend endpoints (/register, /verify) implemented and unit tested.',
    },
    {
      seq: 5,
      timestamp: now - 25_000,
      channel: 'general',
      from: 'themis',
      mentions: ['@aphrodite'],
      tag: 'blocker',
      body: 'Waiting on Passkey enrollment UI (T3) before final E2E verification.',
    },
  ]
  writeFileSync(
    join(projectDir, '.pantheon', 'board', 'messages.ndjson'),
    `${boardMessages.map((m) => JSON.stringify(m)).join('\n')}\n`,
  )

  writeFileSync(
    join(projectDir, '.pantheon', 'ledger', 'step-ledger.json'),
    JSON.stringify(
      {
        version: 1,
        steps: {
          'T1:schema': {
            stepKey: 'T1:schema',
            state: 'done',
            agent: 'demeter',
            objective: 'Create webauthn_credentials table and indexes',
            mutatedFiles: ['src/db/schema.sql', 'src/db/migrate.ts'],
            receiptId: 'rcpt_t1_9a2f',
            updatedAt: now - 190_000,
          },
          'T2:backend': {
            stepKey: 'T2:backend',
            state: 'done',
            agent: 'hermes',
            objective: 'Implement WebAuthn challenge & attestation verification',
            mutatedFiles: ['src/auth/webauthn.ts', 'tests/webauthn.test.ts'],
            receiptId: 'rcpt_t2_4c81',
            updatedAt: now - 95_000,
          },
          'T3:ui': {
            stepKey: 'T3:ui',
            state: 'in_progress',
            agent: 'aphrodite',
            objective: 'Build Passkey enrollment card in Desktop Settings',
            mutatedFiles: ['src/ui/passkey-card.tsx'],
            updatedAt: now - 30_000,
          },
          'T4:audit': {
            stepKey: 'T4:audit',
            state: 'blocked',
            agent: 'themis',
            objective: 'Run security review and WebAuthn E2E suite',
            blockReason: 'Waiting for T3 enrollment UI completion',
            blockedBy: ['T3:ui'],
            updatedAt: now - 20_000,
          },
        },
      },
      null,
      2,
    ),
  )

  const events = [
    {
      kind: 'subagent:start',
      timestamp: now - 240_000,
      agent: 'demeter',
      status: 'running',
      detail: 'T1:schema — Creating webauthn_credentials migration',
    },
    {
      kind: 'subagent:stop',
      timestamp: now - 190_000,
      agent: 'demeter',
      status: 'completed',
      detail: 'T1:schema completed (2 files)',
    },
    {
      kind: 'subagent:start',
      timestamp: now - 180_000,
      agent: 'hermes',
      status: 'running',
      detail: 'T2:backend — Implementing WebAuthn challenge endpoints',
    },
    {
      kind: 'subagent:stop',
      timestamp: now - 95_000,
      agent: 'hermes',
      status: 'completed',
      detail: 'T2:backend completed (14/14 tests pass)',
    },
    {
      kind: 'subagent:start',
      timestamp: now - 45_000,
      agent: 'aphrodite',
      status: 'running',
      detail: 'T3:ui — Building Passkey enrollment card',
    },
    {
      kind: 'gate:decision',
      timestamp: now - 20_000,
      agent: 'themis',
      status: 'warn',
      detail: 'T4:audit waiting on T3:ui completion',
    },
  ]
  writeFileSync(
    join(projectDir, '.pantheon', 'telemetry', 'cockpit-events.ndjson'),
    `${events.map((e) => JSON.stringify(e)).join('\n')}\n`,
  )

  // F8 seed: below-fold Safety & Steps sections need real persisted shapes —
  // a deepwork plan.json, waterfall spans, and an approvals store whose
  // decision receipt carries a VALID canonical SHA-256 (hash ✓, not ✗).
  writeFileSync(
    join(projectDir, '.pantheon', 'deepwork', 'demo', 'plan.json'),
    JSON.stringify(
      {
        plan_id: 'demo',
        title: 'Passkey Auth (WebAuthn)',
        done_when: ['Passkey enrollment UI ships', 'Security review and E2E suite pass'],
        decisions_needed: [
          {
            id: 'D01',
            question: 'Use resident credentials with a 120s challenge TTL?',
            status: 'pending',
          },
        ],
        tasks: [
          { id: 'T1', title: 'Schema & migrations for webauthn_credentials', state: 'done' },
          { id: 'T2', title: 'Register & challenge verification endpoints', state: 'done' },
          { id: 'T3', title: 'Passkey enrollment UI in Settings', state: 'in_progress' },
          { id: 'T4', title: 'Security review and E2E test suite', state: 'blocked' },
        ],
        metadata: { updated_at: new Date(now - 20_000).toISOString() },
      },
      null,
      2,
    ),
  )
  writeFileSync(
    join(projectDir, '.pantheon', 'deepwork', 'demo', 'journal.ndjson'),
    `${[
      { type: 'plan:created', timestamp: new Date(now - 240_000).toISOString(), taskId: 'T1' },
      { type: 'task:updated', timestamp: new Date(now - 20_000).toISOString(), taskId: 'T3' },
    ]
      .map((e) => JSON.stringify(e))
      .join('\n')}\n`,
  )

  const traceId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
  const waterfallSpans = [
    {
      kind: 'span',
      traceId,
      spanId: '1111111111111111',
      name: 'chat completion',
      traceparent: `00-${traceId}-1111111111111111-01`,
      timestamp: now - 120_000,
      durationMs: 4200,
      status: 'ok',
      attributes: { 'gen_ai.operation.name': 'chat', model: 'demo-model' },
    },
    {
      kind: 'span',
      traceId,
      spanId: '2222222222222222',
      parentSpanId: '1111111111111111',
      name: 'tool edit',
      traceparent: `00-${traceId}-2222222222222222-01`,
      timestamp: now - 60_000,
      durationMs: 350,
      status: 'ok',
      attributes: { 'gen_ai.operation.name': 'tool.edit' },
    },
  ]
  writeFileSync(
    join(projectDir, '.pantheon', 'telemetry', 'waterfall.jsonl'),
    `${waterfallSpans.map((s) => JSON.stringify(s)).join('\n')}\n`,
  )

  const canonicalFlat = (obj) =>
    `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${JSON.stringify(obj[k])}`)
      .join(',')}}`
  const decisionBase = {
    version: 1,
    kind: 'policy-decision',
    policyVersion: 1,
    decision: 'allow',
    provider: 'local',
    model: 'demo-model',
    inputHash: 'b'.repeat(64),
    verdict: 'allow',
    effect: 'proceed',
    ts: now - 30_000,
    sessionID: 'ses_demo',
  }
  const decisionHash = createHash('sha256')
    .update(canonicalFlat(decisionBase), 'utf8')
    .digest('hex')
  writeFileSync(
    join(projectDir, '.pantheon', 'ledger', 'approval-checkpoints.json'),
    JSON.stringify(
      {
        version: 1,
        checkpoints: [
          {
            id: 'chk-demo-001',
            version: 1,
            actionHash: 'abc123abc123',
            sessionID: 'ses_demo',
            stepKey: 'T3:ui',
            tool: 'edit',
            status: 'pending',
            createdAt: now - 60_000,
            expiresAt: now + 3_600_000,
          },
        ],
        decisions: [{ id: 'dec-demo-001', ...decisionBase, hash: decisionHash }],
      },
      null,
      2,
    ),
  )

  writeFileSync(
    join(projectDir, '.pantheon', 'playbooks', 'node.md'),
    `---\nstack: node\nstatus: proven\nmaxLines: 120\nupdatedAt: ${new Date(now - 86_400_000).toISOString()}\n---\n- [proven] Run the focused test slice before the full suite :: cause: faster RED feedback :: id:abc12345 :: at:${new Date(now - 86_400_000).toISOString()}\n`,
  )

  return { projectDir, fakeHome }
}

function loadBridgeHandlers() {
  let bridgeHandlers = null
  const origLoad = Module._load
  Module._load = function patchedLoad(request, ...rest) {
    if (request === 'solid-js/web') {
      return new Proxy({}, { get: () => () => null })
    }
    if (request === '@opencode/plugin/gui') {
      return {
        Plugin: { define: (def) => def },
        Ipc: { define: (def) => def },
        Panel: 'Panel',
        TitlebarItem: 'TitlebarItem',
        ComposerPill: 'ComposerPill',
        SettingsPage: 'SettingsPage',
        Command: 'Command',
      }
    }
    return origLoad.call(this, request, ...rest)
  }
  try {
    const req = createRequire(join(REPO_ROOT, 'package.json'))
    const mod = req(GUI_BUNDLE)
    const plugin = mod.default ?? mod
    plugin.main({
      provide(_ipc, impl) {
        bridgeHandlers = impl
      },
    })
  } finally {
    Module._load = origLoad
  }
  if (!bridgeHandlers) {
    throw new Error('Failed to load PantheonBridge handlers from gui-experimental.cjs.')
  }
  return bridgeHandlers
}

async function bundleBrowserHarness(tempRoot) {
  const browserSource = `
import { render } from 'solid-js/web'

const params = new URLSearchParams(window.location.search)
const theme = params.get('theme') === 'light' ? 'light' : 'dark'
const targetTab = params.get('tab') || 'team'
const openArtifact = params.get('openArtifact') === '1'
const expandRun = params.get('expandRun') === '1'
const scrollTo = params.get('scrollTo') || ''
const workspaceDir = window.__PANTHEON_WORKSPACE__

document.documentElement.setAttribute('data-theme', theme)
document.documentElement.setAttribute('data-color-scheme', theme)
document.documentElement.classList.add(theme)

const tokens = theme === 'light'
  ? {
      scheme: 'light',
      bg: '#f8fafc',
      fg: '#0f172a',
      bgWeak: '#f1f5f9',
      surface: '#ffffff',
      raised: '#f1f5f9',
      border: '#cbd5e1',
      textWeak: '#475569',
      input: '#ffffff',
    }
  : {
      scheme: 'dark',
      bg: '#111318',
      fg: '#e5e7eb',
      bgWeak: '#181b22',
      surface: '#181b22',
      raised: '#1e222b',
      border: '#2a303c',
      textWeak: '#9ca3af',
      input: '#0d1016',
    }

document.documentElement.style.colorScheme = tokens.scheme
document.body.style.background = tokens.bg
document.body.style.color = tokens.fg
document.documentElement.style.setProperty('--background-base', tokens.bg)
document.documentElement.style.setProperty('--background-weak', tokens.bgWeak)
document.documentElement.style.setProperty('--surface-base', tokens.surface)
document.documentElement.style.setProperty('--surface-raised-base', tokens.raised)
document.documentElement.style.setProperty('--border-weak-base', tokens.border)
document.documentElement.style.setProperty('--text-base', tokens.fg)
document.documentElement.style.setProperty('--text-weak', tokens.textWeak)
document.documentElement.style.setProperty('--input-base', tokens.input)

const storageMap = new Map([['tui-prefs', JSON.stringify({ layout: { language: 'en' } })]])
const panels = []
const callBridge = (method, arg) =>
  fetch('/api/bridge', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method, arg }),
  }).then((r) => r.json())

const fakeCtx = {
  id: 'pantheon',
  appearance: { mode: () => theme },
  storage: {
    get: (k) => storageMap.get(k),
    set: (k, v) => storageMap.set(k, v),
  },
  sessions: {
    current: () => ({ id: 'ses_root', directory: workspaceDir, server: { id: 'local' } }),
    list: () => [{ id: 'ses_root', directory: workspaceDir, server: { id: 'local' } }],
  },
  servers: { list: () => ['local'], get: () => ({ id: 'local', builtin: true }) },
  screen: { current: () => ({ file: { root: workspaceDir }, composer: { insert() {}, focus() {} } }) },
  layout: { open() {}, settings() {} },
  dialogs: { open() {} },
  tabs: { open() {} },
  desktop: { pick: async () => workspaceDir, launch() {}, reveal() {} },
  system: { copy() {} },
  add(kind, factory) {
    const def = typeof factory === 'function' ? factory() : factory
    if (kind === 'Panel') panels.push(def)
  },
  main() {
    return {
      snapshot: (dir) => callBridge('snapshot', dir),
      postBoardMessage: (payload) => callBridge('postBoardMessage', payload),
      saveSettings: (payload) => callBridge('saveSettings', payload),
      runAction: (payload) => callBridge('runAction', payload),
    }
  },
}

const pluginMod = require('./src/plugins/tui/dist/gui-experimental.cjs')
const plugin = pluginMod.default ?? pluginMod
plugin.setup(fakeCtx)

render(
  () =>
    panels[0].render({
      session: { directory: workspaceDir, location: { directory: workspaceDir } },
      screen: { file: { root: workspaceDir } },
    }),
  document.getElementById('app'),
)

const TAB_LABELS = {
  team: ['Team & Flow', 'Equipe & Fluxo'],
  board: ['Team Board', 'Mural da Equipe'],
  runs: ['Runs & Subagents', 'Execuções & Subagentes'],
  flightdeck: ['Safety & Steps', 'Segurança & Passos'],
  artifacts: ['Docs & Plans', 'Docs & Planos'],
  settings: ['Settings & Costs', 'Config & Custos'],
}

async function driveUi() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  for (let i = 0; i < 40; i++) {
    if (
      document.body.innerText.includes('Team & Flow') ||
      document.body.innerText.includes('Equipe & Fluxo')
    ) {
      break
    }
    await wait(50)
  }
  await wait(200)
  const labels = TAB_LABELS[targetTab] || []
  if (targetTab === 'team') {
    const fitBtn = [...document.querySelectorAll('button')].find((b) => {
      const text = b.textContent?.trim()
      return text === 'Fit' || text === 'Ajustar'
    })
    if (fitBtn) fitBtn.click()
    await wait(150)
  } else if (labels.length > 0) {
    const btn = [...document.querySelectorAll('button')].find((b) =>
      labels.some((label) => b.textContent?.includes(label)),
    )
    if (btn) btn.click()
    await wait(250)
  }
  if (openArtifact) {
    const artBtn = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Architectural Plan'),
    )
    if (artBtn) artBtn.click()
    await wait(350)
  }
  if (expandRun) {
    const runBtn = [...document.querySelectorAll('button')].find(
      (b) => b.textContent?.includes('T3:ui') || b.textContent?.includes('aphrodite'),
    )
    if (runBtn) runBtn.click()
    await wait(350)
  }
  if (scrollTo) {
    // Below-fold flightdeck sections (F8): wait for the section heading,
    // then scroll it into view inside its overflow container. Headings are
    // the exact section-label text the GUI renders (EN + pt-BR variants).
    const SCROLL_LABELS = {
      deepwork: ['Deepwork Plans', 'Planos Deepwork'],
      waterfall: ['Waterfall / Traces', 'Cascata / Rastros'],
      audit: ['AUDIT', 'AUDITORIA'],
    }
    const wanted = SCROLL_LABELS[scrollTo] || []
    // Section content markers: the heading alone can render before the
    // async snapshot fills the card (layout grows afterwards and a
    // one-shot align undershoots). Wait for seeded content too.
    const SCROLL_MARKERS = {
      deepwork: ['Passkey Auth (WebAuthn)'],
      waterfall: ['4200ms'],
      audit: ['chk-demo-001'],
    }
    const markers = SCROLL_MARKERS[scrollTo] || []
    const findHeading = () =>
      [...document.querySelectorAll('*')].find((el) => {
        const text = el.textContent?.trim()
        return text !== undefined && wanted.some((label) => text === label)
      }) ?? null
    const ready = () =>
      findHeading() !== null &&
      markers.every((m) => document.body.innerText.includes(m))
    const findScrollContainer = (heading) => {
      let best = null
      let node = heading.parentElement
      while (node) {
        const overflowY = getComputedStyle(node).overflowY
        if (
          (overflowY === 'auto' || overflowY === 'scroll') &&
          node.scrollHeight > node.clientHeight &&
          node.clientHeight > 0 &&
          (best === null || node.scrollHeight > best.scrollHeight)
        ) {
          best = node
        }
        node = node.parentElement
      }
      return best
    }
    const alignHeading = (heading) => {
      // Align ONLY against the real scroll container (largest overflow
      // ancestor). Adjusting every ancestor — or trusting scrollIntoView
      // under virtual time — undershot by one section in earlier runs.
      const container = findScrollContainer(heading)
      if (container) {
        const cRect = container.getBoundingClientRect()
        const hRect = heading.getBoundingClientRect()
        // Inline smooth scrolling (where present) animates scrollTop over
        // real frames; a virtual-time capture fires mid-animation and
        // reads a partial scroll (stuck at ~447px in diagnosis). Force an
        // instant jump instead.
        container.style.scrollBehavior = 'auto'
        container.scrollTo({
          top: container.scrollTop + (hRect.top - cRect.top),
          behavior: 'instant',
        })
      } else {
        heading.scrollIntoView({ block: 'start' })
      }
      // Force a synchronous reflow so the scroll lands before the headless
      // screenshot paints (without this, virtual-time captures the
      // pre-scroll frame — all three sections came out identical).
      void heading.getBoundingClientRect()
    }
    const scrollContainerDelta = (heading) => {
      const container = findScrollContainer(heading)
      if (!container) return null
      return heading.getBoundingClientRect().top - container.getBoundingClientRect().top
    }
    let heading = null
    for (let i = 0; i < 80 && !ready(); i++) {
      await wait(50)
      heading = findHeading()
    }
    heading = findHeading()
    if (heading) {
      // Geometry-stability gate: a late Solid re-render can grow the
      // layout above the heading (text already present, heights not yet
      // settled) and reset scrollTop. Wait until scrollHeight AND the
      // heading's absolute content position stop changing, align, then
      // verify; repeat until the heading truly sits at the container top.
      const geoSig = (h, c) =>
        c.scrollHeight +
        '/' +
        Math.round(h.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop)
      let aligned = false
      for (let attempt = 0; attempt < 3 && !aligned; attempt++) {
        const h0 = findHeading()
        const c0 = h0 ? findScrollContainer(h0) : null
        if (!h0 || !c0) break
        let sig = geoSig(h0, c0)
        let stable = 0
        // NOTE: virtual-time waits spin far ahead of real async rendering,
        // so stability must be sampled many times (each poll forces layout
        // and yields the event loop) before the tall sections have landed.
        // 300 consecutive unchanged samples ≈ seconds of real event-loop
        // time — long enough for the snapshot render to land.
        for (let i = 0; i < 5000 && stable < 300; i++) {
          await wait(50)
          const h1 = findHeading()
          const c1 = h1 ? findScrollContainer(h1) : null
          if (!h1 || !c1) break
          const s1 = geoSig(h1, c1)
          stable = s1 === sig ? stable + 1 : 0
          sig = s1
        }
        const h2 = findHeading()
        if (!h2) break
        heading = h2
        alignHeading(heading)
        await wait(250)
        const h3 = findHeading()
        if (!h3) break
        heading = h3
        const delta = scrollContainerDelta(heading)
        if (delta !== null && Math.abs(delta) < 8) aligned = true
      }
      // Final align immediately before returning so no later re-render
      // window is left open for the screenshot paint.
      const final = findHeading()
      if (final) alignHeading(final)
    } else {
      // Fallback: deepest scrollable container to its bottom.
      const containers = [...document.querySelectorAll('*')]
        .filter((el) => el.scrollHeight > el.clientHeight && el.clientHeight > 0)
        .sort((a, b) => b.scrollHeight - a.scrollHeight)
      if (containers[0]) containers[0].scrollTop = containers[0].scrollHeight
    }
    await wait(350)
  }
}

driveUi()
`

  const shimPlugin = {
    name: 'gui-shims',
    setup(b) {
      b.onResolve({ filter: /^@opencode\/plugin\/gui$/ }, () => ({
        path: 'opencode-gui-shim',
        namespace: 'shim',
      }))
      b.onResolve({ filter: /^effect$/ }, () => ({ path: 'effect-shim', namespace: 'shim' }))
      b.onResolve({ filter: /^(node:.*|url)$/ }, () => ({
        path: 'node-empty-shim',
        namespace: 'shim',
      }))
      b.onLoad({ filter: /^opencode-gui-shim$/, namespace: 'shim' }, () => ({
        contents: `
          export const Plugin = { define: (d) => d };
          export const Ipc = { define: (d) => d };
          export const Panel = 'Panel';
          export const TitlebarItem = 'TitlebarItem';
          export const ComposerPill = 'ComposerPill';
          export const SettingsPage = 'SettingsPage';
          export const Command = 'Command';
        `,
        loader: 'js',
      }))
      b.onLoad({ filter: /^effect-shim$/, namespace: 'shim' }, () => ({
        contents: `export const Schema = { String: 'String' };`,
        loader: 'js',
      }))
      b.onLoad({ filter: /^node-empty-shim$/, namespace: 'shim' }, () => ({
        contents: `
          export const execFile = () => {};
          export const appendFileSync = () => {};
          export const existsSync = () => false;
          export const mkdirSync = () => {};
          export const readdirSync = () => [];
          export const readFileSync = () => '';
          export const renameSync = () => {};
          export const writeFileSync = () => {};
          export const homedir = () => '/';
          export const dirname = (p) => p;
          export const join = (...a) => a.join('/');
          export const resolve = (...a) => a.join('/');
          export const relative = (_a, b) => b;
          export const fileURLToPath = (u) => u;
          export const pathToFileURL = (p) => ({ href: p });
          export const createRequire = () => () => ({});
          export default {};
        `,
        loader: 'js',
      }))
    },
  }

  const outFile = join(tempRoot, 'client.bundle.js')
  await build({
    stdin: { contents: browserSource, resolveDir: REPO_ROOT, loader: 'js' },
    bundle: true,
    platform: 'browser',
    conditions: ['browser', 'development'],
    outfile: outFile,
    plugins: [shimPlugin],
  })
  return readFileSync(outFile, 'utf8')
}

async function main() {
  if (!existsSync(GUI_BUNDLE)) {
    throw new Error(
      `Missing GUI bundle: ${GUI_BUNDLE}. Run npm run build --prefix src/plugins/tui first.`,
    )
  }
  const chrome = resolveChromeBinary()
  const tempRoot = mkdtempSync(join(tmpdir(), 'pantheon-gui-shots-'))
  const prevEnv = {
    HOME: process.env.HOME,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    LANG: process.env.LANG,
    LC_ALL: process.env.LC_ALL,
  }

  let server
  try {
    const { projectDir, fakeHome } = seedDemoWorkspace(tempRoot)
    process.env.HOME = fakeHome
    process.env.XDG_CONFIG_HOME = join(fakeHome, '.config')
    process.env.LANG = 'en_US.UTF-8'
    process.env.LC_ALL = 'en_US.UTF-8'

    const bridgeHandlers = loadBridgeHandlers()
    const bundleJs = await bundleBrowserHarness(tempRoot)
    mkdirSync(OUT_DIR, { recursive: true })

    server = http.createServer(async (req, res) => {
      if (req.url === '/client.bundle.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
        res.end(bundleJs)
        return
      }
      if (req.url === '/api/bridge' && req.method === 'POST') {
        let body = ''
        for await (const chunk of req) body += chunk
        const { method, arg } = JSON.parse(body)
        const out = await bridgeHandlers[method](arg)
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(out))
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    html, body, #app {
      margin: 0;
      padding: 0;
      width: 100vw;
      height: 100vh;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    #app { display: flex; flex-direction: column; }
  </style>
</head>
<body>
  <div id="app"></div>
  <script>
    window.setInterval = () => 0;
    window.__PANTHEON_WORKSPACE__ = ${JSON.stringify(projectDir)};
  </script>
  <script src="/client.bundle.js"></script>
</body>
</html>`)
    })

    await new Promise((done) => server.listen(0, LOOPBACK_HOST, done))
    const { port } = server.address()
    const chromeProfile = join(tempRoot, 'chrome-profile')

    for (const shot of SHOTS) {
      const outPath = join(OUT_DIR, shot.file)
      const targetUrl = `http://${LOOPBACK_HOST}:${port}/?${shot.query}`
      await execFileAsync(
        chrome,
        [
          '--headless',
          '--disable-gpu',
          '--no-sandbox',
          '--disable-dev-shm-usage',
          '--hide-scrollbars',
          `--window-size=1280,${shot.height ?? 820}`,
          '--lang=en-US',
          `--user-data-dir=${chromeProfile}`,
          `--virtual-time-budget=${shot.virtualTime ?? 2000}`,
          `--screenshot=${outPath}`,
          targetUrl,
        ],
        { timeout: 20_000 },
      )
      const bytes = statSync(outPath).size
      if (bytes < 10_000) {
        throw new Error(`Captured screenshot looks blank or too small (${bytes} B): ${outPath}`)
      }
      console.log(`Captured ${join('docs', 'assets', 'gui', shot.file)} (${bytes} B)`)
    }
  } finally {
    if (server) server.close()
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(`docs:screenshots:gui failed: ${error?.message ?? error}`)
  process.exit(1)
})
