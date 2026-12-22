#!/usr/bin/env node
/**
 * Validate the Psychoscript Desktop Cockpit GUI plugin in a paper host.
 *
 * OpenCode Desktop v2.6.0 renders Psychoscript `plugin.toml` folders with its
 * own Rune runtime; it is not installed in this environment. This script is
 * therefore a dry, deterministic validation harness:
 *   - reads package.json `exports["./gui-experimental"]` and the manifest;
 *   - loads `src/plugins/tui/gui/init.js` as CommonJS with mocked
 *     `@opencode/plugin` (defineWindow/defineApp) and `@opencode/ui` nodes;
 *   - feeds a fake `ctx` with host services and a seeded
 *     `pantheon.cockpit.v1` snapshot through a mock `Http.FetchAsync`;
 *   - renders every contribution and each Cockpit tab, reporting the node
 *     count and contribution ids.
 *
 * It does not produce PNGs and does not claim visual parity. Real Desktop
 * screenshots and host runtime validation remain a manual gate (Desktop
 * v2.6.0) tracked by the C1b report; the legacy PNGs in docs/assets/gui stay
 * as pre-2.6 artifacts until that gate runs.
 *
 * Usage:
 *   node scripts/capture-gui-screenshots.mjs
 */

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import Module, { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SCRIPT_DIR, '..')
const GUI_DIR = join(REPO_ROOT, 'src', 'plugins', 'tui', 'gui')
const DEFAULT_MANIFEST = join(GUI_DIR, 'plugin.toml')

function parseTopLevelKeys(toml) {
  const out = {}
  for (const rawLine of toml.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('#')) continue
    if (line.startsWith('[')) break
    const match = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line)
    if (!match) continue
    const [, key, value] = match
    const item = value.trim()
    if (item.startsWith('"') && item.endsWith('"')) out[key] = JSON.parse(item)
    else if (item.startsWith('[') && item.endsWith(']')) out[key] = JSON.parse(item)
    else out[key] = item
  }
  return out
}

function mockSignal() {
  let version = 0
  return {
    Fire() {
      version += 1
    },
    Version() {
      return version
    },
    Connect() {
      return { Connected: true, Disconnect() {} }
    },
    Once() {
      return { Connected: true, Disconnect() {} }
    },
    Wait() {
      return Promise.resolve()
    },
  }
}

function createStoreMock() {
  const values = new Map()
  return {
    values,
    Value(name, defaultValue) {
      if (!values.has(name)) {
        let current = defaultValue
        let version = 0
        values.set(name, {
          value: defaultValue,
          Get() {
            return current
          },
          Set(next) {
            current = next
            version += 1
            const entry = values.get(name)
            if (entry) entry.value = current
          },
          Version() {
            return version
          },
          Changed: mockSignal(),
        })
      }
      return values.get(name)
    },
  }
}

function createEditorMock(initial) {
  let text = typeof initial === 'string' ? initial : ''
  let version = 0
  return {
    Text: () => text,
    SetText: (next) => {
      text = String(next ?? '')
      version += 1
    },
    Version: () => version,
    Changed: mockSignal(),
  }
}

function seedSnapshot() {
  const now = Date.now()
  return {
    schema: 'pantheon.cockpit.v1',
    version: '2.8.1',
    kind: 'headless',
    source: 'on-disk',
    parity: 'not-tui-snapshot',
    generatedAt: new Date(now).toISOString(),
    stepsCorrupt: false,
    steps: [
      {
        stepKey: 'T1:schema',
        objective: 'Create webauthn_credentials migration',
        objectiveLength: 39,
        agent: 'demeter',
        state: 'done',
        dependsOn: [],
        blockedBy: [],
        lastMutationAt: now - 190000,
        lastVerifiedAt: now - 189000,
        updatedAt: new Date(now - 190000).toISOString(),
        mutatedFileCount: 2,
      },
      {
        stepKey: 'T3:ui',
        objective: 'Build Passkey enrollment card',
        objectiveLength: 30,
        agent: 'aphrodite',
        state: 'in_progress',
        dependsOn: ['T1:schema'],
        blockedBy: [],
        lastMutationAt: now - 30000,
        lastVerifiedAt: null,
        updatedAt: new Date(now - 30000).toISOString(),
        mutatedFileCount: 1,
        hops: 1,
      },
    ],
    graph: {
      waves: [['T1:schema'], ['T3:ui']],
      cycles: [],
      ready: [],
      unmet: {},
      dangling: [],
      unplaced: [],
    },
    orchestration: { hops: 1 },
    board: {
      head: 2,
      channels: ['general'],
      channelHeaders: [],
      threads: [],
      messages: [
        {
          seq: 1,
          timestamp: now - 420000,
          channel: 'general',
          threadId: 'main',
          from: 'zeus',
          mentions: ['athena'],
          tag: 'plan',
          bodyLength: 42,
        },
        {
          seq: 2,
          timestamp: now - 190000,
          channel: 'general',
          threadId: 'main',
          from: 'brontes',
          mentions: ['themis'],
          tag: 'done',
          bodyLength: 55,
        },
      ],
      messageLimit: 50,
      bodiesRedacted: true,
    },
  }
}

function createUiMock(nodes) {
  const special = {
    hex: (color) => color,
    each: (items, _key, _version, build) => items.map((item, index) => build(item, index)),
  }
  return new Proxy(special, {
    get(target, prop) {
      if (prop in target) return target[prop]
      if (typeof prop !== 'string') return undefined
      return (...args) => {
        const node = { type: prop, args }
        nodes.push(node)
        return node
      }
    },
  })
}

function collectNodes(root, out = []) {
  if (!root || typeof root !== 'object') return out
  if (root.type) out.push(root)
  const children =
    root.type === 'col' || root.type === 'row' || root.type === 'box' || root.type === 'frame'
      ? root.args[1]
      : undefined
  const list = Array.isArray(children) ? children : Array.isArray(root.args) ? root.args : []
  for (const item of list) {
    if (Array.isArray(item)) for (const nested of item) collectNodes(nested, out)
    else collectNodes(item, out)
  }
  return out
}

function textOf(node) {
  if (!node || typeof node !== 'object') return ''
  if (node.type === 'text' && typeof node.args[0] === 'string') return node.args[0]
  const props = node.args && typeof node.args[0] === 'object' ? node.args[0] : null
  return props && typeof props.text === 'string' ? props.text : ''
}

function buttonByText(nodes, wanted) {
  return nodes.find((node) => node.type === 'button' && textOf(node).includes(wanted))
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}

async function main() {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
  const exportTarget = pkg.exports?.['./gui-experimental']
  assert.equal(typeof exportTarget, 'string', 'package.json must export ./gui-experimental')
  const manifestPath = resolve(REPO_ROOT, exportTarget)
  assert.equal(
    manifestPath,
    DEFAULT_MANIFEST,
    `./gui-experimental must point at ${DEFAULT_MANIFEST}`,
  )
  assert.ok(existsSync(manifestPath), `manifest missing: ${manifestPath}`)

  const manifest = parseTopLevelKeys(readFileSync(manifestPath, 'utf8'))
  for (const field of ['id', 'name', 'version', 'contract']) {
    assert.ok(manifest[field], `plugin.toml missing ${field}`)
  }
  assert.equal(manifest.id, 'pantheon')
  assert.equal(manifest.entry, 'init.js')

  const entryPath = join(GUI_DIR, manifest.entry)
  assert.ok(existsSync(entryPath), `entry missing: ${entryPath}`)

  const nodes = []
  const ui = createUiMock(nodes)
  const contributions = {}
  const services = {}
  const logs = []
  const store = createStoreMock()
  const snapshot = seedSnapshot()
  const files = {
    '.pantheon/deepwork': [
      { name: 'demo', path: '.pantheon/deepwork/demo', isDir: true, size: 0, modified: 1 },
    ],
    '.pantheon/deepwork/demo': [
      {
        name: 'PLAN.md',
        path: '.pantheon/deepwork/demo/PLAN.md',
        isDir: false,
        size: 64,
        modified: 3,
      },
    ],
    '.pantheon/reports': [
      {
        name: 'audit-report.md',
        path: '.pantheon/reports/audit-report.md',
        isDir: false,
        size: 32,
        modified: 2,
      },
    ],
    'docs/adr': [
      {
        name: '0001-passkey.md',
        path: 'docs/adr/0001-passkey.md',
        isDir: false,
        size: 48,
        modified: 1,
      },
    ],
  }
  const fileText = {
    '.pantheon/deepwork/demo/PLAN.md': '# Passkey Auth (WebAuthn)\n\n- [x] Schema\n- [ ] UI\n',
    '.pantheon/reports/audit-report.md': '# Audit\n\n- **Result**: PASS\n',
    'docs/adr/0001-passkey.md': '# ADR-0001\n\n## Decision\nUse passkeys.\n',
  }

  services.Store = store
  services.Layout = {
    OpenPanel: (id, options) => logs.push(`layout.openPanel:${id}:${options?.sessionId ?? ''}`),
    TogglePanel: (id) => logs.push(`layout.togglePanel:${id}`),
    OpenSettings: (page) => logs.push(`layout.openSettings:${page}`),
  }
  services.Dialog = {
    Open: (id) => logs.push(`dialog.open:${id}`),
    Close: () => logs.push('dialog.close'),
  }
  services.Toast = {
    Info: (title) => logs.push(`toast.info:${title}`),
    Success: (title) => logs.push(`toast.success:${title}`),
    Error: (title) => logs.push(`toast.error:${title}`),
  }
  services.System = { CopyText: (text) => logs.push(`system.copy:${text.length}`) }
  services.App = {
    Locale: () => 'en',
    Platform: 'linux',
    LocaleChanged: mockSignal(),
    VisibilityChanged: mockSignal(),
  }
  services.Theme = { IsDark: () => true, Changed: mockSignal() }
  services.Sessions = { Routed: () => ({ id: 'ses_demo', directory: '/demo-project' }) }
  services.Workspace = {
    ListDirAsync: async (path) => files[path] ?? [],
    ReadFileAsync: async (path) => ({ text: fileText[path] ?? '' }),
    FileChanged: mockSignal(),
  }
  services.Http = {
    FetchAsync: async (request) => {
      if (request && typeof request.url === 'string' && request.url.includes('/snapshot')) {
        return {
          ok: true,
          status: 200,
          headers: {},
          text: JSON.stringify(snapshot),
          json: snapshot,
        }
      }
      return { ok: false, status: 404, headers: {}, text: '', error: 'not_found' }
    },
  }
  services.Server = {
    RpcAsync: async () => ({ ok: false, status: 503, text: '', error: 'rpc_not_registered' }),
  }
  services.Console = {
    Log: (...args) => logs.push(args.join(' ')),
    Warn: (...args) => logs.push(args.join(' ')),
    Error: (...args) => logs.push(args.join(' ')),
  }

  const ctx = {
    id: 'pantheon',
    half: 'window',
    contract: '1.0',
    options: { cockpitPort: 4747 },
    GetService(name) {
      return services[name] ?? null
    },
    CreateSignal: mockSignal,
    CreateEditor: createEditorMock,
  }
  for (const name of [
    'AddPanel',
    'AddTitlebarItem',
    'AddComposerPill',
    'AddSettingsPage',
    'AddCommand',
    'AddDialog',
    'AddPopover',
    'AddMenuItem',
    'AddSetting',
    'AddSlot',
    'AddTheme',
    'AddLinkHandler',
    'AddCodeBlock',
    'AddCodeBlockAction',
    'AddFileViewer',
    'AddServerSource',
    'AddMcpTool',
    'AddWindow',
  ]) {
    ctx[name] = (spec) => {
      if (!contributions[name]) contributions[name] = []
      contributions[name].push(spec)
      return { Withdraw() {}, Refresh() {} }
    }
  }

  const origLoad = Module._load
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === '@opencode/plugin') {
      return {
        contract: '1.0',
        defineWindow: (setup) => ({ kind: 'window', setup }),
        defineApp: (setup) => ({ kind: 'app', setup }),
      }
    }
    if (request === '@opencode/ui') return ui
    return origLoad.call(this, request, parent, isMain)
  }
  let half
  try {
    const req = createRequire(join(REPO_ROOT, 'package.json'))
    const mod = req(entryPath)
    half = mod?.default ? mod.default : mod
  } finally {
    Module._load = origLoad
  }
  assert.equal(half.kind, 'window', 'init.js must export plugin.defineWindow(...)')
  half.setup(ctx)
  await flush()
  await flush()

  const view = {
    dark: true,
    reducedMotion: false,
    Memo: (_key, _version, build) => build(),
    Handler: (callback) => callback,
  }
  const panel = contributions.AddPanel?.[0]
  assert.ok(panel, 'panel contribution missing')
  assert.equal(panel.id, 'cockpit')
  assert.equal(panel.wide, true)
  assert.equal(contributions.AddTitlebarItem?.[0]?.id, 'pantheon.cockpit')
  assert.equal(contributions.AddComposerPill?.[0]?.id, 'pantheon.status')
  assert.equal(contributions.AddSettingsPage?.[0]?.id, 'pantheon')
  assert.deepEqual(
    (contributions.AddCommand || []).map((command) => command.slash?.name),
    ['pantheon-cockpit', 'pantheon-artifacts', 'pantheon-settings'],
  )

  nodes.length = 0
  let tree = panel.render(view, {
    sessionId: 'ses_demo',
    directory: '/demo-project',
    active: true,
    placement: 'side',
    width: 960,
    height: 720,
  })
  await flush()
  let rendered = collectNodes(tree)
  assert.ok(rendered.length > 20, `panel render returned too few nodes: ${rendered.length}`)

  for (const label of [
    'Team Board',
    'Runs & Subagents',
    'Safety & Steps',
    'Docs & Plans',
    'Settings & Costs',
  ]) {
    nodes.length = 0
    tree = panel.render(view, {
      sessionId: 'ses_demo',
      directory: '/demo-project',
      active: true,
      placement: 'side',
      width: 960,
      height: 720,
    })
    rendered = collectNodes(tree)
    const button = buttonByText(rendered, label)
    assert.ok(button, `tab button missing: ${label}`)
    const props = button.args[0]
    assert.equal(typeof props.onPress, 'function', `tab has no handler: ${label}`)
    props.onPress({})
    nodes.length = 0
    tree = panel.render(view, {
      sessionId: 'ses_demo',
      directory: '/demo-project',
      active: true,
      placement: 'side',
      width: 960,
      height: 720,
    })
    rendered = collectNodes(tree)
    assert.ok(rendered.length > 15, `tab ${label} rendered too few nodes`)
  }
  await flush()

  const settingsTree = contributions.AddSettingsPage[0].render(view, {})
  assert.ok(collectNodes(settingsTree).length > 10, 'settings page rendered too few nodes')
  const titlebar = contributions.AddTitlebarItem[0].show()
  assert.equal(titlebar.label, 'Pantheon')
  const pill = contributions.AddComposerPill[0].show({
    sessionId: 'ses_demo',
    directory: '/demo-project',
  })
  assert.match(pill.label, /^Pantheon/)
  assert.ok(Array.isArray(pill.rows) && pill.rows.length >= 3)
  const diagnostics = contributions.AddDialog.find((dialog) => dialog.id === 'diagnostics')
  assert.ok(diagnostics)
  assert.ok(collectNodes(diagnostics.render(view, {})).length > 4)

  console.log(
    `PASS paper-host validation for ${manifest.id} v${manifest.version} (contract ${manifest.contract})`,
  )
  console.log(
    `  entry: ${manifest.entry} · capabilities: ${(manifest.capabilities || []).join(', ') || '(none)'}`,
  )
  console.log(
    `  contributions: ${Object.entries(contributions)
      .map(([k, v]) => `${k}=${v.length}`)
      .join(' ')}`,
  )
  console.log(
    '  dry harness only: no PNGs written; visual validation requires OpenCode Desktop v2.6.0 (manual gate pending).',
  )
}

main().catch((error) => {
  console.error(
    `docs:screenshots:gui paper-host validation failed: ${error?.stack ?? error?.message ?? error}`,
  )
  process.exit(1)
})
