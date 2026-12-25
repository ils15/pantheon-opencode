import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import Module, { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { guiViewSource } from './helpers/tui-source.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const guiDir = join(root, 'src', 'plugins', 'tui', 'gui')
const manifestPath = join(guiDir, 'plugin.toml')
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const LEGACY_GUI_IMPORT = ['@opencode', 'plugin', 'gui'].join('/')
const LEGACY_BUNDLE = ['gui-experimental', 'cjs'].join('.')

function parseToml(text) {
  const top = {}
  const sections = []
  let current = null
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('#')) continue
    const arraySection = /^\[\[([A-Za-z0-9_-]+)\]\]$/.exec(line)
    if (arraySection) {
      current = {}
      sections.push({ name: arraySection[1], value: current })
      continue
    }
    const section = /^\[([A-Za-z0-9_-]+)\]$/.exec(line)
    if (section) {
      top[section[1]] = top[section[1]] || {}
      current = top[section[1]]
      continue
    }
    const match = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line)
    assert.ok(match, `unsupported TOML line in plugin.toml: ${line}`)
    const [, key, rawValue] = match
    const value = rawValue.trim()
    let parsed
    if (value.startsWith('"')) parsed = JSON.parse(value)
    else if (value.startsWith('[')) parsed = JSON.parse(value)
    else parsed = value
    if (current === null) top[key] = parsed
    else current[key] = parsed
  }
  return { top, sections }
}

function sectionValues(sections, name) {
  return sections.filter((section) => section.name === name).map((section) => section.value)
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

function collectText(node, out = []) {
  if (node === null || node === undefined) return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const item of node) collectText(item, out)
    return out
  }
  if (typeof node !== 'object') return out
  if (node.type === 'text' && typeof node.args[0] === 'string') out.push(node.args[0])
  if (node.args && typeof node.args[0] === 'object' && node.args[0] !== null) {
    for (const value of Object.values(node.args[0])) {
      if (typeof value === 'string' || typeof value === 'number') out.push(String(value))
      else if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === 'string' || typeof item === 'number') out.push(String(item))
          else if (item && typeof item === 'object') {
            for (const nested of Object.values(item)) {
              if (typeof nested === 'string' || typeof nested === 'number') out.push(String(nested))
            }
          }
        }
      }
    }
  }
  const children = node.args && Array.isArray(node.args[1]) ? node.args[1] : []
  for (const child of children) collectText(child, out)
  return out
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}

test('plugin.toml declares required manifest fields, stores, settings search and default-deny capabilities', () => {
  const toml = readFileSync(manifestPath, 'utf8')
  const { top, sections } = parseToml(toml)
  const allowedKeys = new Set([
    'id',
    'name',
    'version',
    'contract',
    'description',
    'entry',
    'app',
    'os',
    'channels',
    'capabilities',
    'authors',
    'homepage',
    'license',
    'stores',
    'settings_search',
  ])
  for (const key of Object.keys(top)) {
    assert.ok(allowedKeys.has(key), `plugin.toml has unsupported key: ${key}`)
  }
  assert.match(top.id, /^[a-z][a-z0-9-]{0,63}$/)
  assert.equal(top.id, 'pantheon')
  assert.equal(typeof top.name, 'string')
  assert.ok(top.name.length > 0)
  assert.match(top.version, /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/)
  assert.equal(top.version, rootPkg.version, 'manifest version must track package version')
  assert.match(top.contract, /^\d+\.\d+$/)
  assert.equal(top.entry, 'init.js')
  assert.match(top.entry, /^[A-Za-z0-9_./-]+\.js$/)
  assert.deepEqual(top.capabilities, ['network', 'server-rpc'])
  assert.ok(
    !top.capabilities.includes('server-write'),
    'server-write is broader than the bridge needs; server-rpc is the one to request',
  )
  const capabilityEnum = new Set([
    'process',
    'network',
    'workspace-write',
    'terminal',
    'server-write',
    'server-rpc',
    'servers',
    'secrets',
    'embeds',
    'windows',
    'microphone',
    'clipboard-read',
    'power',
  ])
  for (const capability of top.capabilities) {
    assert.ok(capabilityEnum.has(capability), `unknown capability: ${capability}`)
  }
  assert.match(toml, /RpcDomain\.register/)
  assert.match(toml, /server-rpc/)
  assert.doesNotMatch(toml, /Desktop v2\.6\.0|intentionally NOT declared|a confirmar/i)
  assert.equal(top.license, 'MIT')
  assert.equal(typeof top.homepage, 'string')

  const stores = sectionValues(sections, 'stores')
  assert.equal(stores.length, 1)
  assert.equal(stores[0].name, 'prefs')
  assert.equal(stores[0].scope, 'global')

  const searches = sectionValues(sections, 'settings_search')
  assert.deepEqual(searches.map((entry) => entry.id).sort(), [
    'pantheon.about',
    'pantheon.autonomy',
    'pantheon.changelog',
    'pantheon.decisionRouter',
    'pantheon.doctor',
    'pantheon.endpoint',
    'pantheon.full',
    'pantheon.gates',
    'pantheon.j1',
    'pantheon.language',
    'pantheon.overview',
    'pantheon.presets',
    'pantheon.tui',
    'pantheon.updates',
  ])
  for (const entry of searches) {
    assert.equal(entry.page, 'pantheon')
    assert.ok(entry.title.length > 0)
    assert.match(entry.keywords, /\S/)
  }
})

test('root export points at the manifest folder and legacy GUI bundle/build config are removed', () => {
  assert.equal(
    rootPkg.exports['./gui-experimental'],
    './src/plugins/tui/gui/plugin.toml',
    './gui-experimental must export the Psychoscript manifest',
  )
  assert.ok(existsSync(join(root, rootPkg.exports['./gui-experimental'])))
  assert.ok(
    rootPkg.files.includes('src/plugins/tui/**') || rootPkg.files.includes('src/plugins/**'),
    'package files must include the GUI plugin folder',
  )
  assert.ok(
    !rootPkg.files.includes('src/plugins/tui/gui'),
    'src/plugins/tui/** already covers the GUI folder',
  )
  assert.equal(existsSync(join(guiDir, 'init.js')), true)
  assert.equal(existsSync(join(guiDir, 'bridge.js')), true)
  assert.equal(existsSync(join(guiDir, 'view.js')), true)
  assert.equal(existsSync(join(guiDir, 'paths.js')), true)
  const tuiPkg = JSON.parse(
    readFileSync(join(root, 'src', 'plugins', 'tui', 'package.json'), 'utf8'),
  )
  assert.equal(tuiPkg.scripts.build, 'tsdown')
  assert.doesNotMatch(tuiPkg.scripts.typecheck, /tsconfig\.gui/)
  assert.equal(existsSync(join(root, 'src', 'plugins', 'tui', 'tsdown.gui.config.ts')), false)
  assert.equal(existsSync(join(root, 'src', 'plugins', 'tui', 'tsconfig.gui.json')), false)
  assert.equal(
    existsSync(join(root, 'src', 'plugins', 'tui', 'dist', LEGACY_BUNDLE)),
    false,
    'legacy CJS GUI bundle must not ship',
  )
  const capture = readFileSync(join(root, 'scripts', 'capture-gui-screenshots.mjs'), 'utf8')
  assert.doesNotMatch(capture, new RegExp(LEGACY_GUI_IMPORT.replaceAll('/', '\\/')))
  assert.doesNotMatch(capture, new RegExp(LEGACY_BUNDLE.replaceAll('.', '\\.')))
  assert.match(capture, /@opencode\/plugin/)
  assert.match(capture, /plugin\.toml/)
  const sandbox = readFileSync(join(root, 'scripts', 'test-desktop-sandbox.sh'), 'utf8')
  assert.match(sandbox, /gui\/plugin\.toml/)
  assert.doesNotMatch(sandbox, /dist\/gui-experimental/)
  assert.doesNotMatch(sandbox, new RegExp(LEGACY_BUNDLE.replaceAll('.', '\\.')))
})

test('GUI plugin sources are plain CommonJS with no legacy or privileged Node/DOM imports', () => {
  const files = readdirSync(guiDir)
    .filter((name) => name.endsWith('.js'))
    .sort()
  assert.deepEqual(files, [
    'bridge.js',
    'helpers.js',
    'init.js',
    'pages.js',
    'paths.js',
    'sessions.js',
    'view.js',
  ])
  for (const name of files) {
    const abs = join(guiDir, name)
    execFileSync(process.execPath, ['--check', abs], { stdio: 'pipe' })
    const source = readFileSync(abs, 'utf8')
    assert.match(source, /module\.exports\s*=/, `${name} must be CommonJS`)
    assert.doesNotMatch(source, /^\s*import\s+(?:[\w*{"]|\()/m, `${name} must not use ESM import`)
    assert.doesNotMatch(
      source,
      /^\s*export\s+(?:default|const|function|class|\{)/m,
      `${name} must not use ESM export`,
    )
    assert.doesNotMatch(
      source,
      /require\(['"]@opencode\/plugin\/gui/,
      `${name} has legacy GUI SDK import`,
    )
    assert.doesNotMatch(source, new RegExp(LEGACY_GUI_IMPORT.replaceAll('/', '\\/')))
    assert.doesNotMatch(
      source,
      /require\(['"](?:electron|solid-js|node:fs|node:child_process|node:sqlite)['"]\)/,
    )
    assert.doesNotMatch(
      source,
      /@opencode\/plugin\/gui-experimental/,
      `${name} must not import type-only paths at runtime`,
    )
    assert.doesNotMatch(source, /\bfetch\s*\(/)
    assert.doesNotMatch(source, /\b(?:document|localStorage|XMLHttpRequest)\./)
    assert.doesNotMatch(source, /\bprocess\.(?:env|exit|cwd|versions)\b/)
  }
  const initSource = readFileSync(join(guiDir, 'init.js'), 'utf8')
  const specifiers = [...initSource.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map((m) => m[1])
  assert.deepEqual(specifiers, [
    '@opencode/plugin',
    '@opencode/ui',
    './bridge',
    './paths',
    './view',
    './sessions',
  ])
  assert.match(initSource, /plugin\.defineWindow\(/)
  const guiPkg = JSON.parse(readFileSync(join(guiDir, 'package.json'), 'utf8'))
  assert.equal(guiPkg.type, 'commonjs')
  assert.equal(guiPkg.private, true)
  const viewSource = guiViewSource()
  for (const node of [
    'ui.col',
    'ui.row',
    'ui.text',
    'ui.button',
    'ui.field',
    'ui.switch',
    'ui.settingsRow',
    'ui.settingsList',
    'ui.markdown',
    'ui.metric',
    'ui.spacer',
    'ui.tabs',
    'ui.table',
  ]) {
    assert.match(viewSource, new RegExp(node.replace('.', '\\.')), `view is missing ${node}`)
  }
  assert.doesNotMatch(viewSource, /guiIsLight|guiAccents|createSignal|solid-js|<svg/)
})

test('paper host loads init.js, registers mapped contributions and renders snapshot tabs read-only', async () => {
  const previousTask = globalThis.task
  const scheduled = []
  const timers = []
  globalThis.task = {
    spawn(callback) {
      const promise = Promise.resolve().then(callback)
      scheduled.push(promise)
      return { cancel() {} }
    },
    // Timers are recorded, never fired: running them at once would turn a poll into a busy loop.
    delay(seconds, callback) {
      timers.push({ seconds, callback })
      return { cancel() {} }
    },
    defer(callback) {
      return this.spawn(callback)
    },
    wait() {
      return Promise.resolve(0)
    },
    cancel() {},
  }
  const fixture = {
    schema: 'pantheon.cockpit.v1',
    version: '2.8.1',
    kind: 'headless',
    source: 'on-disk',
    parity: 'not-tui-snapshot',
    generatedAt: new Date().toISOString(),
    stepsCorrupt: false,
    steps: [
      {
        stepKey: 'T1:schema',
        objectiveLength: 39,
        agent: 'demeter',
        state: 'done',
        dependsOn: [],
        blockedBy: [],
        lastMutationAt: 1,
        lastVerifiedAt: 2,
        updatedAt: new Date().toISOString(),
        mutatedFileCount: 2,
      },
      {
        stepKey: 'T3:ui',
        objectiveLength: 30,
        agent: 'aphrodite',
        state: 'in_progress',
        dependsOn: ['T1:schema'],
        blockedBy: [],
        lastMutationAt: 3,
        lastVerifiedAt: null,
        updatedAt: new Date().toISOString(),
        mutatedFileCount: 1,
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
      head: 1,
      channels: ['general'],
      threads: [],
      messages: [
        {
          seq: 1,
          timestamp: 1,
          channel: 'general',
          threadId: 'main',
          from: 'zeus',
          mentions: ['athena'],
          tag: 'plan',
          bodyLength: 42,
        },
      ],
      messageLimit: 50,
      bodiesRedacted: true,
    },
  }
  const contributions = {}
  const logs = []
  const storeValues = new Map()
  const sessions = [
    { id: 'ses_demo', serverId: 'local', title: 'Main', status: 'idle' },
    {
      id: 'ses_child',
      serverId: 'local',
      parentId: 'ses_demo',
      title: 'Write migration',
      agent: 'demeter',
      status: 'waiting-permission',
    },
  ]
  const store = {
    Value(name, defaultValue) {
      if (!storeValues.has(name)) {
        let current = defaultValue
        let version = 0
        storeValues.set(name, {
          name,
          Get: () => current,
          Set: (next) => {
            current = next
            version += 1
          },
          Version: () => version,
          Changed: mockSignal(),
        })
      }
      return storeValues.get(name)
    },
  }
  const workspaceCalls = []
  const files = {
    '.pantheon/deepwork': [
      { name: 'demo', path: '.pantheon/deepwork/demo', isDir: true, size: 0, modified: 1 },
      { name: 'escape', path: '.pantheon/deepwork/../secret', isDir: true, size: 0, modified: 1 },
    ],
    '.pantheon/deepwork/demo': [
      {
        name: 'PLAN.md',
        path: '.pantheon/deepwork/demo/PLAN.md',
        isDir: false,
        size: 64,
        modified: 3,
      },
      { name: 'other.md', path: '../secret.md', isDir: false, size: 10, modified: 4 },
    ],
    '.pantheon/reports': [
      {
        name: 'audit-report.md',
        path: '.pantheon/reports/audit-report.md',
        isDir: false,
        size: 32,
        modified: 2,
      },
      { name: 'absolute.md', path: '/etc/passwd.md', isDir: false, size: 10, modified: 4 },
      { name: 'outside.md', path: 'docs/outside.md', isDir: false, size: 10, modified: 4 },
      {
        name: 'ctrl.md',
        path: '.pantheon/reports/bad\u0000.md',
        isDir: false,
        size: 10,
        modified: 4,
      },
      {
        name: 'huge.md',
        path: '.pantheon/reports/huge.md',
        isDir: false,
        size: 600000,
        modified: 5,
      },
    ],
    'docs/adr': [],
  }
  const services = {
    Store: store,
    Layout: {
      OpenPanel: (id, options) => logs.push(`openPanel:${id}:${options?.sessionId ?? ''}`),
      TogglePanel: (id) => logs.push(`togglePanel:${id}`),
      OpenSettings: (page) => logs.push(`openSettings:${page}`),
    },
    Dialog: { Open: (id) => logs.push(`dialog:${id}`), Close: () => logs.push('dialog.close') },
    Toast: { Info: () => {}, Success: () => {}, Error: () => {} },
    System: { CopyText: () => {} },
    App: { Locale: () => 'en', LocaleChanged: mockSignal(), VisibilityChanged: mockSignal() },
    Theme: { IsDark: () => true, Changed: mockSignal() },
    Sessions: {
      Routed: () => ({ id: 'ses_demo', serverId: 'local' }),
      Get: (id) => sessions.find((session) => session.id === id) ?? null,
      List: () => sessions,
    },
    Tabs: {
      Open: (spec) => {
        logs.push(`tabs.open:${spec.server}:${spec.sessionId}`)
        return 'tab-1'
      },
    },
    Workspace: {
      ListDirAsync: async (path) => {
        workspaceCalls.push({ op: 'list', path })
        return files[path] || []
      },
      ReadFileAsync: async (path) => {
        workspaceCalls.push({ op: 'read', path })
        return { text: path.endsWith('PLAN.md') ? '# Passkey Auth\n' : '# Audit\n' }
      },
      FileChanged: mockSignal(),
    },
    Http: {
      FetchAsync: async (request) => ({
        ok: true,
        status: 200,
        headers: {},
        text: JSON.stringify(fixture),
        json: fixture,
        request,
      }),
    },
    Server: {
      RpcAsync: async () => ({ ok: false, status: 503, text: '', error: 'rpc_not_registered' }),
    },
    Console: { Warn: (line) => logs.push(String(line)) },
  }
  const ctx = {
    id: 'pantheon',
    half: 'window',
    contract: '1.22',
    options: { cockpitPort: 4747 },
    GetService: (name) => services[name] || null,
    CreateSignal: mockSignal,
    CreateEditor: (initial = '') => {
      let text = initial
      let version = 0
      return {
        Text: () => text,
        SetText: (next) => {
          text = String(next ?? '')
          version += 1
        },
        Version: () => version,
      }
    },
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
      contributions[name] = contributions[name] || []
      contributions[name].push(spec)
      return { Withdraw() {}, Refresh() {} }
    }
  }
  const nodes = []
  const ui = new Proxy(
    {
      hex: (color) => color,
      each: (items, _key, _version, build) => items.map((item, i) => build(item, i)),
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop]
        return (...args) => {
          const node = { type: prop, args }
          nodes.push(node)
          return node
        }
      },
    },
  )
  const origLoad = Module._load
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === '@opencode/plugin') {
      return {
        contract: '1.22',
        defineWindow: (setup) => ({ kind: 'window', setup }),
        defineApp: (setup) => ({ kind: 'app', setup }),
      }
    }
    if (request === '@opencode/ui') return ui
    return origLoad.call(this, request, parent, isMain)
  }
  try {
    const req = createRequire(join(root, 'package.json'))
    const half = req(join(guiDir, 'init.js'))
    assert.equal(half.kind, 'window')
    half.setup(ctx)
    await Promise.allSettled(scheduled)
    await flush()
    assert.equal(storeValues.has('prefs'), true, 'plugin must persist prefs in declared store')
    assert.equal(contributions.AddPanel.length, 1)
    assert.equal(contributions.AddPanel[0].id, 'cockpit')
    assert.equal(contributions.AddPanel[0].wide, true)
    assert.equal(contributions.AddTitlebarItem[0].id, 'pantheon.cockpit')
    assert.equal(contributions.AddComposerPill[0].id, 'pantheon.status')
    assert.equal(contributions.AddSettingsPage[0].id, 'pantheon')
    assert.deepEqual(
      contributions.AddCommand.map((command) => command.slash?.name),
      ['pantheon-cockpit', 'pantheon-waiting', 'pantheon-artifacts', 'pantheon-settings'],
    )
    assert.deepEqual(contributions.AddDialog.map((dialog) => dialog.id).sort(), [
      'cockpit',
      'diagnostics',
    ])

    const view = {
      dark: true,
      reducedMotion: false,
      Memo: (_key, _version, build) => build(),
      Handler: (callback) => callback,
    }
    const renderPanel = () =>
      contributions.AddPanel[0].render(view, {
        sessionId: 'ses_demo',
        directory: '/tmp/demo-project',
        active: true,
        placement: 'side',
        width: 960,
        height: 720,
      })

    let text = collectText(renderPanel()).join('\n')
    assert.match(text, /^Pantheon$/m)
    assert.match(text, /Working now/)
    assert.match(text, /Updated at \d\d:\d\d\n/)
    assert.doesNotMatch(text, /127\.0\.0\.1|a confirmar/)
    assert.match(text, /\d of 2 steps done/)

    storeValues.get('prefs').Set({ tab: 'flightdeck', locale: 'auto', full: false })
    text = collectText(renderPanel()).join('\n')
    assert.match(text, /T1:schema/)
    assert.match(text, /T3:ui/)
    assert.match(text, /T1:schema\ndemeter · [^\n]*\nDone\n/)
    assert.match(text, /T3:ui\naphrodite · [^\n]*\nIn progress\n/)

    storeValues.get('prefs').Set({ tab: 'board', locale: 'auto', full: false })
    text = collectText(renderPanel()).join('\n')
    assert.match(text, /Write to the team/)
    assert.match(text, /\nzeus\nplan\n/)
    assert.match(text, /Text hidden \(42 characters\)/)
    assert.match(text, /OpenCode did not allow posting|Posting is off/)

    storeValues.get('prefs').Set({ tab: 'artifacts', locale: 'auto', full: false })
    await flush()
    let artifactsTree = renderPanel()
    text = collectText(artifactsTree).join('\n')
    assert.match(text, /demo\nPlan/)
    assert.match(text, /audit-report\nReport/)
    assert.doesNotMatch(text, /escape|absolute|outside|other\.md|huge\.md/)
    assert.doesNotMatch(text, /envelope|a confirmar/)
    const pathsModule = req(join(guiDir, 'paths.js'))
    for (const call of workspaceCalls.filter((entry) => entry.op === 'list')) {
      assert.equal(pathsModule.validateArtifactDirPath(call.path).ok, true, call.path)
    }
    assert.ok(
      !workspaceCalls.some((entry) => entry.path.includes('..') || entry.path.startsWith('/')),
    )
    const findNode = (node, wanted) => {
      if (!node || typeof node !== 'object') return null
      if (wanted(node)) return node
      for (const arg of Array.isArray(node) ? node : node.args || []) {
        const found = findNode(arg, wanted)
        if (found) return found
      }
      return null
    }
    const table = findNode(artifactsTree, (node) => node.type === 'table')
    assert.ok(table, 'documents table missing')
    workspaceCalls.length = 0
    table.args[0].onRowPress({ key: '.pantheon/deepwork/demo/PLAN.md' })
    await flush()
    artifactsTree = renderPanel()
    text = collectText(artifactsTree).join('\n')
    assert.match(text, /# Passkey Auth/)
    assert.deepEqual(workspaceCalls, [{ op: 'read', path: '.pantheon/deepwork/demo/PLAN.md' }])

    const settingsText = collectText(contributions.AddSettingsPage[0].render(view, {})).join('\n')
    assert.match(settingsText, /pantheon\.overview|Pantheon Cockpit overview/)
    assert.match(settingsText, /Full cockpit snapshot \(unredacted\)/)
    assert.match(settingsText, /127\.0\.0\.1:4747/)
    assert.doesNotMatch(settingsText, /Save current prefs to server settings/)

    const titlebar = contributions.AddTitlebarItem[0].show()
    assert.equal(titlebar.label, 'Pantheon')
    const pill = contributions.AddComposerPill[0].show({ sessionId: 'ses_demo' })
    // The host falls back to a download arrow, which reads as a pending update.
    assert.equal(titlebar.icon, 'window-analytics')
    assert.equal(pill.label, 'Pantheon · 1 waiting for you')
    pill.rows.find((row) => row.id === 'open-waiting').run()
    assert.ok(logs.includes('tabs.open:local:ses_child'))
    assert.deepEqual(
      timers.map((timer) => timer.seconds),
      [20],
      'one poll timer, and no refresh queued without a session event',
    )
    assert.ok(pill.rows.some((row) => row.id === 'open-artifacts'))

    const diagnostics = contributions.AddDialog.find((dialog) => dialog.id === 'diagnostics')
    const diagnosticsText = collectText(diagnostics.render(view, {})).join('\n')
    assert.match(diagnosticsText, /pantheon\.cockpit\.v1/)
    assert.match(diagnosticsText, /Capabilities: network, server-rpc/)
    assert.match(diagnosticsText, /server registration exists with feature-detect/)
    assert.match(diagnosticsText, /RPC probe has not succeeded|RPC writes disabled/)
    assert.doesNotMatch(diagnosticsText, /server-rpc intentionally omitted|Desktop v2\.6\.0/)
    assert.match(diagnosticsText, /window preferences live in the host Store \(prefs\)/)
    assert.match(diagnosticsText, /value never shown|not configured/)
  } finally {
    Module._load = origLoad
    if (previousTask === undefined) delete globalThis.task
    else globalThis.task = previousTask
  }
})

test('bridge reads the loopback snapshot, rejects bad tokens, and gates RPC behind explicit opt-in', async () => {
  const req = createRequire(join(root, 'package.json'))
  const bridgeModule = req(join(guiDir, 'bridge.js'))
  const snapshot = {
    schema: 'pantheon.cockpit.v1',
    version: '2.8.1',
    kind: 'headless',
    source: 'on-disk',
    parity: 'not-tui-snapshot',
    generatedAt: new Date().toISOString(),
    stepsCorrupt: false,
    steps: [],
    graph: { waves: [], cycles: [], ready: [], unmet: {}, dangling: [], unplaced: [] },
    orchestration: { hops: 0 },
    board: {
      head: 0,
      channels: [],
      threads: [],
      messages: [],
      messageLimit: 50,
      bodiesRedacted: true,
    },
  }
  let request = null
  const http = {
    FetchAsync: async (value) => {
      request = value
      return { ok: true, status: 200, json: snapshot, text: JSON.stringify(snapshot) }
    },
  }
  const bridge = bridgeModule.createBridge({ http, server: null, options: { cockpitPort: '4747' } })
  const result = await bridge.snapshot({ full: true })
  assert.equal(result.ok, true)
  assert.equal(result.source, 'http')
  assert.equal(result.snapshot.schema, 'pantheon.cockpit.v1')
  assert.equal(request.url, 'http://127.0.0.1:4747/snapshot?full=1')
  assert.equal(request.method, 'GET')
  assert.equal(request.headers['x-pantheon-cockpit-token'], undefined)
  assert.equal(bridge.info().rpcEnabled, false)
  assert.equal(bridge.info().tokenConfigured, false)

  const secret = ['token', 'value', 'do-not-leak'].join('-')
  let tokenRequest = null
  const tokenBridge = bridgeModule.createBridge({
    http: {
      FetchAsync: async (value) => {
        tokenRequest = value
        return { ok: false, status: 401, text: '', error: '' }
      },
    },
    server: null,
    options: { cockpitToken: secret, transport: 'http' },
  })
  const denied = await tokenBridge.snapshot()
  assert.equal(denied.ok, false)
  assert.equal(denied.code, 'unauthorized')
  assert.equal(tokenRequest.headers['x-pantheon-cockpit-token'], secret)
  assert.doesNotMatch(denied.message, new RegExp(secret))

  let badTokenRequested = false
  const badTokenBridge = bridgeModule.createBridge({
    http: {
      FetchAsync: async () => {
        badTokenRequested = true
        return { ok: true, status: 200, json: snapshot, text: '' }
      },
    },
    server: null,
    options: { cockpitToken: `${secret}\r\nX-Injected: 1` },
  })
  assert.equal(badTokenBridge.info().tokenConfigured, false)
  assert.equal(badTokenBridge.info().tokenRejected, true)
  const badToken = await badTokenBridge.snapshot()
  assert.equal(badToken.ok, false)
  assert.equal(badToken.code, 'invalid_token')
  assert.equal(badTokenRequested, false)
  assert.doesNotMatch(badToken.message, new RegExp(secret))
  assert.equal(
    bridgeModule.normalizeOptions({ cockpitToken: '   ' }).tokenRejected,
    true,
    'whitespace-only token is rejected locally',
  )

  const disabled = await bridgeModule
    .createBridge({
      http: {
        FetchAsync: async () => ({ ok: false, status: 0, error: 'connect failed', text: '' }),
      },
      server: null,
      options: {},
    })
    .snapshot()
  assert.equal(disabled.ok, false)
  assert.match(disabled.message, /PANTHEON_COCKPIT=1/)

  const badSchema = await bridgeModule
    .createBridge({
      http: {
        FetchAsync: async () => ({ ok: true, status: 200, json: { schema: 'wrong.v1' }, text: '' }),
      },
      server: null,
      options: {},
    })
    .snapshot()
  assert.equal(badSchema.ok, false)
  assert.equal(badSchema.code, 'invalid_schema')

  // Default (no cockpitRpc) never calls Server.RpcAsync, even when HTTP fails.
  const defaultRpcCalls = []
  const defaultServer = {
    RpcAsync: async (...args) => {
      defaultRpcCalls.push(args)
      return { ok: true, status: 200, json: snapshot, text: JSON.stringify(snapshot) }
    },
  }
  const defaultBridge = bridgeModule.createBridge({
    http: {
      FetchAsync: async () => ({ ok: false, status: 0, text: '', error: 'offline' }),
    },
    server: defaultServer,
    options: {},
  })
  const offline = await defaultBridge.snapshot({ full: false })
  assert.equal(offline.ok, false)
  assert.equal(defaultRpcCalls.length, 0)
  assert.equal((await defaultBridge.postBoardMessage({ body: 'hello' })).code, 'rpc_disabled')
  assert.equal((await defaultBridge.saveSettings({ tab: 'team' })).code, 'rpc_disabled')
  assert.equal((await defaultBridge.saveSettings({ theme: 'dark' })).code, 'unknown_setting_key')
  assert.equal((await defaultBridge.saveSettings({ tab: 'bogus' })).code, 'invalid_input')
  assert.equal((await defaultBridge.saveSettings({})).code, 'invalid_input')
  assert.equal(
    (await defaultBridge.runAction('read-artifact', { path: '.pantheon/deepwork/demo/PLAN.md' }))
      .code,
    'rpc_disabled',
  )
  assert.equal(defaultRpcCalls.length, 0)

  const rpcCalls = []
  const server = {
    RpcAsync: async (rpcId, method, input) => {
      rpcCalls.push({ rpcId, method, input })
      if (method === 'snapshot') {
        return { ok: true, status: 200, json: snapshot, text: JSON.stringify(snapshot) }
      }
      return { ok: true, status: 200, json: { accepted: true }, text: '{"accepted":true}' }
    },
  }
  const rpcBridge = bridgeModule.createBridge({
    http: { FetchAsync: async () => ({ ok: false, status: 0, text: '', error: 'offline' }) },
    server,
    options: { cockpitRpc: true },
  })
  assert.equal(rpcBridge.info().rpcEnabled, true)
  assert.equal(rpcBridge.info().rpcReady, false)
  // Writes stay disabled until the registration/health probe succeeds.
  assert.equal((await rpcBridge.postBoardMessage({ body: 'hello' })).code, 'rpc_not_registered')
  assert.equal(rpcCalls.length, 0)
  const probe = await rpcBridge.probeRpc()
  assert.equal(probe.ok, true)
  assert.equal(rpcBridge.info().rpcReady, true)
  const posted = await rpcBridge.postBoardMessage({ body: ' hello ', channel: 'general' })
  assert.equal(posted.ok, true)
  assert.deepEqual(rpcCalls[0], {
    rpcId: 'pantheon.bridge',
    method: 'snapshot',
    input: { full: false },
  })
  assert.deepEqual(rpcCalls[1], {
    rpcId: 'pantheon.bridge',
    method: 'postBoardMessage',
    input: { body: 'hello', channel: 'general' },
  })
  const saved = await rpcBridge.saveSettings({ tab: 'board', locale: 'pt', full: true })
  assert.equal(saved.ok, true)
  assert.deepEqual(rpcCalls[rpcCalls.length - 1], {
    rpcId: 'pantheon.bridge',
    method: 'saveSettings',
    input: { tab: 'board', locale: 'pt', full: true },
  })
  assert.equal((await rpcBridge.saveSettings({ theme: 'dark' })).code, 'unknown_setting_key')
  assert.equal((await rpcBridge.saveSettings({ tab: 'bogus' })).code, 'invalid_input')
  assert.equal((await rpcBridge.postBoardMessage({ body: '   ' })).code, 'invalid_input')
  assert.equal((await rpcBridge.postBoardMessage({ body: 'x'.repeat(8001) })).code, 'invalid_input')
  assert.equal(
    (await rpcBridge.postBoardMessage({ body: 'hi', bogus: true })).code,
    'invalid_input',
  )
  assert.equal(
    (await rpcBridge.postBoardMessage({ body: 'hi', tag: 'bogus-tag' })).code,
    'invalid_input',
  )
  const tagged = await rpcBridge.postBoardMessage({ body: 'hi', channel: 'general', tag: 'note' })
  assert.equal(tagged.ok, true)
  assert.deepEqual(rpcCalls[rpcCalls.length - 1].input, {
    body: 'hi',
    channel: 'general',
    tag: 'note',
  })
  const searched = await rpcBridge.runAction('read-memory-search', {
    query: ' passkey ',
    namespace: ' project ',
    top_k: 200,
  })
  assert.equal(searched.ok, true)
  assert.deepEqual(rpcCalls[rpcCalls.length - 1], {
    rpcId: 'pantheon.bridge',
    method: 'runAction',
    input: {
      action: 'read-memory-search',
      input: { query: 'passkey', namespace: 'project', top_k: 50 },
    },
  })
  assert.equal(
    (await rpcBridge.runAction('read-memory-search', { query: 'x', bogus: 1 })).code,
    'invalid_input',
  )
  assert.equal(
    (await rpcBridge.runAction('read-memory-search', { query: '' })).code,
    'invalid_input',
  )
  assert.equal(
    (
      await rpcBridge.runAction('read-artifact', {
        path: '.pantheon/deepwork/demo/PLAN.md',
        extra: 1,
      })
    ).code,
    'invalid_input',
  )
  assert.equal((await rpcBridge.runAction('approve', {})).code, 'action_not_allowed')

  // read-artifact validates confinement before calling RPC.
  for (const badPath of [
    '../secret.md',
    '/etc/passwd.md',
    'docs/outside.md',
    '.pantheon/deepwork/demo/../../secret.md',
    '.pantheon/deepwork/demo/evil.exe',
    'C:/secret.md',
    'PLAN.md',
  ]) {
    const before = rpcCalls.length
    const refused = await rpcBridge.runAction('read-artifact', { path: badPath })
    assert.equal(refused.ok, false, badPath)
    assert.equal(refused.code, 'invalid_path', badPath)
    assert.equal(rpcCalls.length, before, `no RPC for rejected path ${badPath}`)
  }
  const beforeAllowed = rpcCalls.length
  const allowed = await rpcBridge.runAction('read-artifact', {
    path: '.pantheon/deepwork/demo/PLAN.md',
  })
  assert.equal(allowed.ok, true)
  assert.equal(rpcCalls.length, beforeAllowed + 1)
  assert.deepEqual(rpcCalls[rpcCalls.length - 1].input, {
    action: 'read-artifact',
    input: { path: '.pantheon/deepwork/demo/PLAN.md' },
  })

  const fallbackBridge = bridgeModule.createBridge({
    http: { FetchAsync: async () => ({ ok: false, status: 0, text: '', error: 'offline' }) },
    server,
    options: { cockpitRpc: true },
  })
  const fallback = await fallbackBridge.snapshot({ full: false })
  assert.equal(fallback.ok, true)
  assert.equal(fallback.source, 'rpc')

  const normalized = bridgeModule.normalizeOptions({
    cockpitPort: 0,
    cockpitHost: '0.0.0.0',
    cockpitRpc: 'true',
  })
  assert.equal(normalized.port, 4747)
  assert.equal(normalized.host, '127.0.0.1')
  assert.equal(normalized.rpc, false, 'rpc opt-in must be a boolean true')
})

test('bridge full snapshot request passes {full:true} and never returns a redacted probe result', async () => {
  const req = createRequire(join(root, 'package.json'))
  const bridgeModule = req(join(guiDir, 'bridge.js'))
  const base = {
    schema: 'pantheon.cockpit.v1',
    version: '2.8.1',
    kind: 'headless',
    source: 'on-disk',
    parity: 'not-tui-snapshot',
    generatedAt: new Date().toISOString(),
    stepsCorrupt: false,
    steps: [],
    graph: { waves: [], cycles: [], ready: [], unmet: {}, dangling: [], unplaced: [] },
    orchestration: { hops: 0 },
    board: {
      head: 0,
      channels: [],
      threads: [],
      messages: [],
      messageLimit: 50,
      bodiesRedacted: true,
    },
  }
  const full = {
    ...base,
    board: {
      ...base.board,
      bodiesRedacted: false,
      messages: [
        {
          seq: 1,
          timestamp: 1,
          channel: 'general',
          threadId: 'main',
          from: 'zeus',
          mentions: ['zeus@example'],
          body: 'full-body',
          bodyLength: 9,
        },
      ],
    },
  }
  const calls = []
  const server = {
    RpcAsync: async (rpcId, method, input) => {
      calls.push({ rpcId, method, input })
      if (method === 'snapshot') {
        const snapshot = input && input.full === true ? full : base
        return { ok: true, status: 200, json: snapshot, text: JSON.stringify(snapshot) }
      }
      if (method === 'postBoardMessage' && input && input.body === 'forbidden') {
        return { ok: false, status: 403, error: 'denied', text: '' }
      }
      return { ok: true, status: 200, json: { ok: true }, text: '{"ok":true}' }
    },
  }
  const http = {
    FetchAsync: async () => ({ ok: false, status: 0, text: '', error: 'offline' }),
  }
  const bridge = bridgeModule.createBridge({
    http,
    server,
    options: { cockpitRpc: true, transport: 'rpc' },
  })
  const probe = await bridge.probeRpc()
  assert.equal(probe.ok, true)
  assert.equal(probe.snapshot.board.bodiesRedacted, true)
  assert.deepEqual(calls[0], {
    rpcId: 'pantheon.bridge',
    method: 'snapshot',
    input: { full: false },
  })
  const fullResult = await bridge.snapshot({ full: true })
  assert.equal(fullResult.ok, true)
  assert.equal(fullResult.source, 'rpc')
  assert.equal(fullResult.snapshot.board.bodiesRedacted, false)
  assert.equal(fullResult.snapshot.board.messages[0].body, 'full-body')
  assert.deepEqual(calls[1], {
    rpcId: 'pantheon.bridge',
    method: 'snapshot',
    input: { full: true },
  })
  const autoBridge = bridgeModule.createBridge({
    http,
    server,
    options: { cockpitRpc: true, transport: 'auto' },
  })
  const autoFull = await autoBridge.snapshot({ full: true })
  assert.equal(autoFull.ok, true)
  assert.equal(autoFull.source, 'rpc')
  assert.equal(autoFull.snapshot.board.bodiesRedacted, false)
  assert.deepEqual(calls[calls.length - 1].input, { full: true })
  const denied = await bridge.postBoardMessage({ body: 'forbidden' })
  assert.equal(denied.ok, false)
  assert.equal(denied.code, 'forbidden')
  assert.equal(denied.message.includes('403'), true)
})

test('workspace path guards reject traversal, absolute, outside and control paths and allow artifacts', () => {
  const req = createRequire(join(root, 'package.json'))
  const paths = req(join(guiDir, 'paths.js'))
  assert.deepEqual(
    [...paths.ARTIFACT_ROOTS],
    ['.pantheon/deepwork', '.pantheon/reports', 'docs/adr'],
  )
  assert.deepEqual([...paths.ARTIFACT_FILE_EXTENSIONS], ['.md', '.markdown'])
  assert.equal(paths.MAX_ARTIFACT_BYTES, 512 * 1024)
  for (const bad of [
    '',
    '.',
    '..',
    '../secret.md',
    '.pantheon/deepwork/../secret.md',
    '/etc/passwd.md',
    'C:/secret.md',
    'C:\\secret.md',
    '~/.ssh/id_rsa',
    '.pantheon/deepwork/demo/PLAN.md\u0000x',
    '.pantheon/deepwork/demo/PLAN.md\n',
    'docs/other.md',
    'src/plugin.ts',
    'a/b',
    null,
    42,
    '.pantheon/deepwork',
    '.pantheon/reports/not-markdown.txt',
    `${'.pantheon/deepwork/'}${'a'.repeat(600)}.md`,
  ]) {
    assert.equal(paths.validateArtifactFilePath(bad).ok, false, JSON.stringify(bad))
  }
  for (const good of [
    '.pantheon/deepwork',
    '.pantheon/deepwork/demo',
    '.pantheon/deepwork/demo/PLAN.md',
    '.pantheon/reports',
    '.pantheon/reports/audit-report.md',
    'docs/adr',
    'docs/adr/0001-passkey.md',
  ]) {
    assert.equal(paths.validateWorkspaceRelativePath(good).ok, true, good)
  }
  assert.equal(paths.validateArtifactDirPath('.pantheon/deepwork').ok, true)
  assert.equal(paths.validateArtifactDirPath('.pantheon/deepwork/demo').ok, true)
  assert.equal(paths.validateArtifactDirPath('docs').ok, false)
  assert.equal(
    paths.validateNestedArtifactDirPath('.pantheon/deepwork', '.pantheon/deepwork/demo').ok,
    true,
  )
  assert.equal(
    paths.validateNestedArtifactDirPath('.pantheon/deepwork', '.pantheon/reports').ok,
    false,
  )
  assert.equal(paths.validateArtifactFilePath('.pantheon/deepwork/demo/PLAN.md').ok, true)
  assert.equal(paths.validateArtifactFilePath('.pantheon/reports/audit-report.md').ok, true)
  assert.equal(paths.validateArtifactFilePath('docs/adr/0001-passkey.md').ok, true)
  assert.equal(paths.validateArtifactFilePath('docs/adr/0001-passkey.markdown').ok, true)
})

test('docs and harnesses describe the Psychoscript plugin and the pending Desktop v2.6.0 manual gate', () => {
  const platforms = readFileSync(join(root, 'docs', 'PLATFORMS.md'), 'utf8')
  const visual = readFileSync(join(root, 'docs', 'design', 'visual-identity.md'), 'utf8')
  const strategy = readFileSync(
    join(root, 'docs', 'internal', 'visual-improvement-strategy.md'),
    'utf8',
  )
  assert.match(platforms, /Psychoscript/)
  assert.match(platforms, /plugin\.toml/)
  assert.match(platforms, /Desktop `?v?2\.6/)
  assert.match(platforms, /pantheon\.bridge/)
  assert.match(platforms, /pantheon\.gui\.settings/)
  assert.match(visual, /Psychoscript/)
  assert.match(visual, /plugin\.toml/)
  assert.match(visual, /Desktop v2\.6\.0/)
  assert.match(strategy, /Psychoscript|plugin\.toml/)
  assert.match(strategy, /Desktop v2\.6\.0/)
  for (const text of [platforms, visual, strategy]) {
    assert.doesNotMatch(text, new RegExp(LEGACY_BUNDLE.replaceAll('.', '\\.')))
  }
  for (const rel of [
    'docs/ARTIFACTS.md',
    'docs/QUICKSTART.md',
    'docs/SETTINGS.md',
    'docs/guides/cookbook.md',
    'docs/pt-BR/ARTIFACTS.md',
    'docs/pt-BR/QUICKSTART.md',
    'docs/pt-BR/SETTINGS.md',
    'docs/pt-BR/guides/cookbook.md',
  ]) {
    const doc = readFileSync(join(root, rel), 'utf8')
    assert.match(doc, /Psychoscript/, rel)
    assert.match(doc, /v?2\.6/, rel)
    assert.match(doc, /cockpitRpc|network|server-rpc/, rel)
    assert.doesNotMatch(doc, new RegExp(LEGACY_BUNDLE.replaceAll('.', '\\.')), rel)
  }
  const artifacts = readFileSync(join(root, 'docs', 'ARTIFACTS.md'), 'utf8')
  assert.match(artifacts, /Pre-v2\.6 legacy|Legacy screenshots/i)
  assert.match(artifacts, /read-memory-search/)
  assert.match(artifacts, /server-rpc/i)
  assert.match(artifacts, /\.pantheon\/deepwork/)
  const artifactsPt = readFileSync(join(root, 'docs', 'pt-BR', 'ARTIFACTS.md'), 'utf8')
  assert.match(artifactsPt, /Capturas legadas/)
  assert.match(artifactsPt, /read-memory-search/)
  const cookbook = readFileSync(join(root, 'docs', 'guides', 'cookbook.md'), 'utf8')
  assert.match(cookbook, /read-memory-search|Docs & Plans/)
  const settings = readFileSync(join(root, 'docs', 'SETTINGS.md'), 'utf8')
  assert.match(settings, /Legacy Desktop screenshots/)
  const settingsPt = readFileSync(join(root, 'docs', 'pt-BR', 'SETTINGS.md'), 'utf8')
  assert.match(settingsPt, /Capturas legadas do Desktop/)
  const capture = readFileSync(join(root, 'scripts', 'capture-gui-screenshots.mjs'), 'utf8')
  assert.match(capture, /paper host/i)
  assert.match(capture, /no PNGs written/i)
  assert.doesNotMatch(capture, new RegExp(LEGACY_GUI_IMPORT.replaceAll('/', '\\/')))
})
