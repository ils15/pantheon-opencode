'use strict'

/**
 * Pantheon Desktop Cockpit — Psychoscript window half (contract 1.22).
 *
 * Loaded straight from `plugin.toml` (`entry = "init.js"`) by OpenCode
 * Desktop v2.6+. No build step, no Electron IPC, no Node filesystem/SQLite/
 * child_process, no DOM/JSX/Solid. Contributions map the legacy Cockpit
 * surfaces onto the documented `ctx.Add*` / `ui.*` contract:
 *   Panel, TitlebarItem, ComposerPill, SettingsPage, Commands, Dialogs,
 *   Theme/I18n signals, Workspace read-only artifacts and host Store prefs.
 */

const plugin = require('@opencode/plugin')
const ui = require('@opencode/ui')
const { buildDiagnosticsText, createBridge } = require('./bridge')
const {
  validateArtifactDirPath,
  validateNestedArtifactDirPath,
  validateArtifactFilePath,
  MAX_ARTIFACT_BYTES,
} = require('./paths')
const cockpitView = require('./view')
const { collectWorkers, isWaiting, workersVersion } = require('./sessions')

const DEFAULT_PREFS = Object.freeze({ tab: 'team', locale: 'auto', full: false })
const VALID_TABS = new Set(cockpitView.TABS.map((tab) => tab.id))
const DEFAULT_RUNS_VIEW = 'tree'
const VALID_RUNS_VIEWS = new Set(['list', 'tree', 'cards', 'timeline'])
const REFRESH_MIN_GAP_S = 5
const POLL_S = 20
const VALID_LOCALES = new Set(['auto', 'en', 'pt'])
const ARTIFACT_DIRS = [
  { path: '.pantheon/deepwork', nested: true, kind: 'plan' },
  { path: '.pantheon/reports', nested: false, kind: 'report' },
  { path: 'docs/adr', nested: false, kind: 'adr' },
]

function service(ctx, name) {
  try {
    if (ctx && typeof ctx.GetService === 'function') return ctx.GetService(name) || null
    if (ctx?.services && typeof ctx.services === 'object') return ctx.services[name] || null
  } catch {
    return null
  }
  return null
}

function errorText(error) {
  if (!error) return 'unknown error'
  if (typeof error === 'string') return error
  if (typeof error.message === 'string' && error.message.length > 0) return error.message
  return String(error)
}

function fieldOf(candidate, key, fallback) {
  try {
    if (!candidate || typeof candidate !== 'object') return fallback
    const value = candidate[key]
    return value === undefined ? fallback : value
  } catch {
    return fallback
  }
}

function memorySignal() {
  let version = 0
  return {
    Fire() {
      version += 1
      return version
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

function memoryValue(initial) {
  let value = initial
  let version = 0
  return {
    Get() {
      return value
    },
    Set(next) {
      value = next
      version += 1
    },
    Version() {
      return version
    },
    Changed: memorySignal(),
  }
}

function memoryEditor(initial) {
  let text = typeof initial === 'string' ? initial : ''
  let version = 0
  return {
    Text() {
      return text
    },
    SetText(next) {
      text = String(next === undefined || next === null ? '' : next)
      version += 1
    },
    Version() {
      return version
    },
    Focus() {},
    Blur() {},
    SelectAll() {},
    Focused() {
      return false
    },
    Selection() {
      return { start: 0, stop: 0 }
    },
    SetSelection() {},
    Insert(inserted) {
      text += String(inserted === undefined || inserted === null ? '' : inserted)
      version += 1
    },
    Undo() {},
    Redo() {},
    Changed: memorySignal(),
    Submitted: memorySignal(),
    FocusChanged: memorySignal(),
    KeyPressed: memorySignal(),
  }
}

function normalizePrefs(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  return {
    tab:
      typeof source.tab === 'string' && VALID_TABS.has(source.tab) ? source.tab : DEFAULT_PREFS.tab,
    locale:
      typeof source.locale === 'string' && VALID_LOCALES.has(source.locale)
        ? source.locale
        : DEFAULT_PREFS.locale,
    full: source.full === true,
  }
}

function connect(signal, callback) {
  if (!signal || typeof signal.Connect !== 'function') return null
  try {
    return signal.Connect(callback)
  } catch {
    return null
  }
}

function callMaybe(target, key, args) {
  try {
    if (target && typeof target[key] === 'function') return target[key](...args)
  } catch {
    return undefined
  }
  return undefined
}

module.exports = plugin.defineWindow((ctx) => {
  const Store = service(ctx, 'Store')
  const Layout = service(ctx, 'Layout')
  const Server = service(ctx, 'Server')
  const Http = service(ctx, 'Http')
  const Workspace = service(ctx, 'Workspace')
  const Dialog = service(ctx, 'Dialog')
  const Toast = service(ctx, 'Toast')
  const System = service(ctx, 'System')
  const App = service(ctx, 'App')
  const Theme = service(ctx, 'Theme')
  const Sessions = service(ctx, 'Sessions')
  const Tabs = service(ctx, 'Tabs')

  const changed = typeof ctx.CreateSignal === 'function' ? ctx.CreateSignal() : memorySignal()
  const prefsStore =
    Store && typeof Store.Value === 'function'
      ? Store.Value('prefs', DEFAULT_PREFS)
      : memoryValue(DEFAULT_PREFS)
  const draft = typeof ctx.CreateEditor === 'function' ? ctx.CreateEditor('') : memoryEditor('')
  const rawOptions = ctx.options && typeof ctx.options === 'object' ? ctx.options : {}

  function activeDirectory() {
    const route = App && typeof App.Route === 'function' ? callMaybe(App, 'Route', []) : null
    const routeDir = route && typeof route === 'object' ? route.directory : undefined
    if (typeof routeDir === 'string' && routeDir.trim().length > 0) return routeDir.trim()
    const wsDir =
      Workspace && typeof Workspace.Directory === 'function'
        ? callMaybe(Workspace, 'Directory', [])
        : Workspace?.Directory
    if (typeof wsDir === 'string' && wsDir.trim().length > 0) return wsDir.trim()
    return ''
  }

  const bridge = createBridge({
    http: Http,
    server: Server,
    options: { cockpitRpc: true, ...rawOptions },
    getDirectory: activeDirectory,
  })

  let snapshotState = {
    status: 'idle',
    snapshot: null,
    error: null,
    fetchedAt: 0,
    source: null,
  }
  let artifactsState = {
    status: 'idle',
    items: [],
    selectedPath: null,
    selectedContent: null,
    error: null,
    filter: 'all',
    sortKey: 'day',
    sortDir: 'desc',
  }
  let inFlight = false
  let artifactsInFlight = false
  let revision = 0
  let settingsTab = 'gates'
  let settingsState = { status: 'idle', error: '', data: null }
  let settingsDraft = {}
  let boardChannel = 'general'
  let boardTag = 'note'
  let customDecisionModel = ''
  let routeEditType = 'J1'
  let routeEditTarget = ''
  let pendingUpdatesAction = ''
  let memorySearch = { status: 'idle', query: '', results: [], error: '' }
  let runsView = DEFAULT_RUNS_VIEW
  // Subagents announced by the host; `Sessions.List` may leave child sessions out.
  const seenSessions = new Set()
  let workersSeen = ''
  let refreshQueued = false
  let visible = true

  function fire() {
    revision += 1
    changed.Fire()
  }

  function schedule(fn) {
    if (typeof task !== 'undefined' && task && typeof task.spawn === 'function') {
      try {
        return task.spawn(fn)
      } catch {
        // Fall through to the promise queue; the host task API rejected a schedule.
      }
    }
    return Promise.resolve()
      .then(fn)
      .catch((error) => {
        const Console = service(ctx, 'Console')
        callMaybe(Console, 'Warn', [`pantheon gui task failed: ${errorText(error)}`])
      })
  }

  function getPrefs() {
    return normalizePrefs(prefsStore.Get())
  }

  function updatePrefs(patch) {
    const next = normalizePrefs(Object.assign({}, getPrefs(), patch))
    prefsStore.Set(next)
    changed.Fire()
  }

  function appLocale() {
    const value =
      App && typeof App.Locale === 'function' ? callMaybe(App, 'Locale', []) : App?.Locale
    return typeof value === 'string' ? value : ''
  }

  function effectiveLocale() {
    const prefs = getPrefs()
    if (prefs.locale !== 'auto') return prefs.locale
    return appLocale().toLowerCase().startsWith('pt') ? 'pt' : 'en'
  }

  function themeLabel() {
    if (Theme && typeof Theme.IsDark === 'function') {
      const dark = callMaybe(Theme, 'IsDark', [])
      if (typeof dark === 'boolean') return dark ? 'dark' : 'light'
    }
    if (Theme && typeof Theme.Current === 'function') {
      const current = callMaybe(Theme, 'Current', [])
      if (current && typeof current === 'object') {
        const name = current.name || current.id || current.mode
        if (typeof name === 'string' && name.length > 0) return name
      }
    }
    return ''
  }

  function currentSessionId() {
    if (!Sessions) return ''
    const routed =
      Sessions && typeof Sessions.Routed === 'function' ? callMaybe(Sessions, 'Routed', []) : null
    return routed && typeof routed.id === 'string' ? routed.id : ''
  }

  function showToast(kind, title, description) {
    if (!Toast) return
    const method = kind === 'error' ? 'Error' : kind === 'success' ? 'Success' : 'Info'
    callMaybe(Toast, method, [title, description])
  }

  function workers(sessionId) {
    return Sessions ? collectWorkers(Sessions, sessionId || currentSessionId(), seenSessions) : []
  }

  /** False when this host has no timer, so callers never fall back to a busy loop. */
  function later(seconds, fn) {
    if (typeof task === 'undefined' || typeof task?.delay !== 'function') return false
    try {
      task.delay(seconds, fn)
      return true
    } catch {
      return false
    }
  }

  /** Collapses a burst of session events into one read of the endpoint. */
  function queueRefresh() {
    if (refreshQueued || !visible) return
    refreshQueued = later(REFRESH_MIN_GAP_S, () => {
      refreshQueued = false
      schedule(() => refresh({ quiet: true }))
    })
  }

  /** Files change without a host event, so read again while something is in progress. */
  function poll() {
    later(POLL_S, () => {
      const active =
        cockpitView.countSteps(snapshotState.snapshot?.steps).inProgress > 0 ||
        workers().some((worker) => worker.status === 'busy')
      if (visible && active) schedule(() => refresh({ quiet: true }))
      poll()
    })
  }

  function openSession(worker) {
    const spec = { sessionId: worker.id, ...(worker.server ? { server: worker.server } : {}) }
    if (!callMaybe(Tabs, 'Open', [spec])) {
      showToast('error', 'Could not open the conversation', worker.title || worker.id)
    }
  }

  function openWaiting() {
    const waiting = workers().find(isWaiting)
    if (waiting) openSession(waiting)
    else showToast('info', 'Pantheon', 'No subagent is waiting for you.')
  }

  async function refresh(options) {
    if (inFlight) return
    inFlight = true
    const full = getPrefs().full
    // A background read keeps the current state on screen instead of flashing "loading".
    if (options?.quiet !== true) {
      snapshotState = { ...snapshotState, status: 'loading', error: null }
      fire()
    }
    try {
      const result = await bridge.snapshot({ full })
      if (full !== getPrefs().full) {
        // The switch changed while this was read; the read below replaces it.
      } else if (result && result.ok === true && result.snapshot) {
        snapshotState = {
          status: 'ready',
          snapshot: result.snapshot,
          error: null,
          fetchedAt: Date.now(),
          source: result.source || 'http',
        }
      } else {
        snapshotState = {
          ...snapshotState,
          status: 'error',
          error: result?.message || 'Pantheon cockpit snapshot unavailable.',
          source: result?.source ? result.source : null,
        }
      }
    } catch (error) {
      snapshotState = {
        ...snapshotState,
        status: 'error',
        error: `Pantheon cockpit snapshot failed: ${errorText(error)}`,
        source: null,
      }
    } finally {
      if (bridge.info().rpcEnabled && !bridge.info().rpcReady) {
        const probe = await bridge.probeRpc()
        if (probe?.ok && probe.snapshot && !snapshotState.snapshot) {
          snapshotState = {
            status: 'ready',
            snapshot: probe.snapshot,
            error: null,
            fetchedAt: Date.now(),
            source: 'rpc',
          }
        }
      }
      inFlight = false
      fire()
      if (full !== getPrefs().full) schedule(refresh)
    }
  }

  async function listDirSafe(path, parentPath) {
    if (!Workspace || typeof Workspace.ListDirAsync !== 'function') return null
    const checked = parentPath
      ? validateNestedArtifactDirPath(parentPath, path)
      : validateArtifactDirPath(path)
    if (!checked.ok) return null
    try {
      const entries = await Workspace.ListDirAsync(checked.path)
      return Array.isArray(entries) ? entries : null
    } catch {
      return null
    }
  }

  function toArtifact(kind, title, entry) {
    const name = fieldOf(entry, 'name', '')
    const path = fieldOf(entry, 'path', '')
    const modified = fieldOf(entry, 'modified', 0)
    const size = fieldOf(entry, 'size', 0)
    return {
      kind: String(kind || 'file'),
      title: String(title || name || 'untitled').slice(0, 256),
      path: typeof path === 'string' ? path : '',
      modified: typeof modified === 'number' && Number.isFinite(modified) ? modified : 0,
      size: typeof size === 'number' && Number.isFinite(size) ? size : 0,
    }
  }

  async function loadArtifacts() {
    if (artifactsInFlight) return
    if (
      !Workspace ||
      typeof Workspace.ListDirAsync !== 'function' ||
      typeof Workspace.ReadFileAsync !== 'function'
    ) {
      if (artifactsState.status !== 'unavailable') {
        artifactsState = {
          ...artifactsState,
          status: 'unavailable',
          items: [],
          selectedPath: null,
          selectedContent: null,
          error: null,
        }
        fire()
      }
      return
    }
    artifactsInFlight = true
    artifactsState = { ...artifactsState, status: 'loading', error: null }
    fire()
    try {
      const items = []
      for (const spec of ARTIFACT_DIRS) {
        const specCheck = validateArtifactDirPath(spec.path)
        if (!specCheck.ok) continue
        const entries = await listDirSafe(specCheck.path)
        if (!entries) continue
        if (spec.nested) {
          for (const dirEntry of entries) {
            if (!dirEntry || typeof dirEntry !== 'object') continue
            if (fieldOf(dirEntry, 'isDir', false) !== true) continue
            const dirPath = fieldOf(dirEntry, 'path', '')
            const nestedCheck = validateNestedArtifactDirPath(specCheck.path, dirPath)
            if (!nestedCheck.ok) continue
            const nested = await listDirSafe(nestedCheck.path, specCheck.path)
            if (!nested) continue
            const dirName = String(fieldOf(dirEntry, 'name', '') || '').slice(0, 128)
            for (const entry of nested) {
              if (!entry || typeof entry !== 'object') continue
              if (fieldOf(entry, 'isDir', false) === true) continue
              if (fieldOf(entry, 'name', '') !== 'PLAN.md') continue
              const fileCheck = validateArtifactFilePath(fieldOf(entry, 'path', ''))
              if (!fileCheck.ok) continue
              const entrySize = fieldOf(entry, 'size', 0)
              if (typeof entrySize === 'number' && entrySize > MAX_ARTIFACT_BYTES) continue
              items.push(toArtifact(spec.kind, dirName || 'plan', entry))
            }
          }
        } else {
          for (const entry of entries) {
            if (!entry || typeof entry !== 'object') continue
            if (fieldOf(entry, 'isDir', false) === true) continue
            const entryName = fieldOf(entry, 'name', '')
            if (typeof entryName !== 'string' || !/\.(md|markdown)$/i.test(entryName)) continue
            const fileCheck = validateArtifactFilePath(fieldOf(entry, 'path', ''))
            if (!fileCheck.ok) continue
            const entrySize = fieldOf(entry, 'size', 0)
            if (typeof entrySize === 'number' && entrySize > MAX_ARTIFACT_BYTES) continue
            items.push(toArtifact(spec.kind, entryName.replace(/\.(md|markdown)$/i, ''), entry))
          }
        }
      }
      items.sort((a, b) => b.modified - a.modified || a.title.localeCompare(b.title))
      const capped = items.slice(0, 60)
      const selectedPath =
        artifactsState.selectedPath &&
        capped.some((item) => item.path === artifactsState.selectedPath)
          ? artifactsState.selectedPath
          : null
      artifactsState = {
        ...artifactsState,
        status: 'ready',
        items: capped,
        selectedPath,
        selectedContent: selectedPath ? artifactsState.selectedContent : null,
        error: null,
      }
    } catch (error) {
      artifactsState = {
        ...artifactsState,
        status: 'error',
        error: `Artifact scan failed: ${errorText(error)}`,
      }
    } finally {
      artifactsInFlight = false
      fire()
    }
  }

  async function openArtifact(path) {
    const checked = validateArtifactFilePath(path)
    if (!checked.ok) {
      artifactsState = {
        ...artifactsState,
        selectedPath: null,
        selectedContent: null,
        error: `Refused artifact path: ${checked.error}.`,
      }
      fire()
      return
    }
    if (!Workspace || typeof Workspace.ReadFileAsync !== 'function') return
    artifactsState = {
      ...artifactsState,
      selectedPath: checked.path,
      selectedContent: null,
      error: null,
    }
    fire()
    try {
      const result = await Workspace.ReadFileAsync(checked.path)
      const text = fieldOf(result, 'text', undefined)
      const readError = fieldOf(result, 'error', undefined)
      if (typeof text === 'string' && text.length <= MAX_ARTIFACT_BYTES) {
        artifactsState = {
          ...artifactsState,
          selectedPath: checked.path,
          selectedContent: text.slice(0, 40000),
          error: null,
        }
      } else if (typeof text === 'string') {
        artifactsState = {
          ...artifactsState,
          selectedPath: checked.path,
          selectedContent: null,
          error: 'Artifact exceeds the 512 KiB limit.',
        }
      } else {
        artifactsState = {
          ...artifactsState,
          selectedPath: checked.path,
          selectedContent: null,
          error: typeof readError === 'string' ? readError : `Unable to read ${checked.path}.`,
        }
      }
    } catch (error) {
      artifactsState = {
        ...artifactsState,
        selectedPath: checked.path,
        selectedContent: null,
        error: `Unable to read ${checked.path}: ${errorText(error)}`,
      }
    }
    fire()
  }

  async function checkRpcRegistration() {
    if (!bridge.info().rpcEnabled) return
    const probe = await bridge.probeRpc()
    if (probe?.ok && probe.snapshot && !snapshotState.snapshot) {
      snapshotState = {
        status: 'ready',
        snapshot: probe.snapshot,
        error: null,
        fetchedAt: Date.now(),
        source: 'rpc',
      }
    }
    fire()
  }

  function diagnosticsText() {
    return buildDiagnosticsText({
      info: bridge.info(),
      snapshotState,
      theme: themeLabel(),
      locale: effectiveLocale(),
      artifacts: artifactsState,
      prefs: getPrefs(),
    })
  }

  function copyDiagnostics() {
    const text = diagnosticsText()
    if (System && typeof System.CopyText === 'function') {
      callMaybe(System, 'CopyText', [text])
      showToast('success', 'Pantheon diagnostics copied', 'No secrets are included.')
    } else {
      showToast('info', 'Pantheon diagnostics', text)
    }
  }

  function openSettings() {
    if (Layout && typeof Layout.OpenSettings === 'function') {
      callMaybe(Layout, 'OpenSettings', ['pantheon'])
      return
    }
    openDiagnostics()
  }

  function openDiagnostics() {
    if (Dialog && typeof Dialog.Open === 'function') {
      callMaybe(Dialog, 'Open', ['diagnostics'])
      return
    }
    copyDiagnostics()
  }

  function openCockpit(tab) {
    if (typeof tab === 'string' && VALID_TABS.has(tab)) updatePrefs({ tab })
    if (Layout && typeof Layout.OpenPanel === 'function') {
      callMaybe(Layout, 'OpenPanel', ['cockpit', { sessionId: currentSessionId() }])
      return
    }
    if (Layout && typeof Layout.TogglePanel === 'function') {
      callMaybe(Layout, 'TogglePanel', ['cockpit', { sessionId: currentSessionId() }])
      return
    }
    if (Dialog && typeof Dialog.Open === 'function') {
      callMaybe(Dialog, 'Open', ['cockpit'])
      return
    }
    schedule(refresh)
  }

  async function postBoard(text, channel, tag) {
    const body = typeof text === 'string' ? text.trim() : ''
    if (body.length === 0) return
    const payload = { body }
    if (typeof channel === 'string' && channel.trim().length > 0) payload.channel = channel.trim()
    if (typeof tag === 'string' && tag.trim().length > 0) payload.tag = tag.trim()
    const result = await bridge.postBoardMessage(payload)
    if (result && result.ok === true) {
      draft.SetText('')
      fire()
      const loc = effectiveLocale()
      showToast(
        'success',
        cockpitView.tr(loc, 'Board message posted', 'Mensagem publicada no mural'),
        cockpitView.tr(
          loc,
          'The board message was accepted by the Pantheon server RPC.',
          'A mensagem foi aceita pelo RPC do servidor Pantheon.',
        ),
      )
      schedule(refresh)
    } else {
      const loc = effectiveLocale()
      showToast(
        'error',
        cockpitView.tr(loc, 'Board write unavailable', 'Escrita no mural indisponível'),
        result?.message ||
          cockpitView.tr(
            loc,
            'Pantheon server RPC write unavailable (probe/capability; see Diagnostics).',
            'Escrita RPC do servidor Pantheon indisponível (probe/capability; veja Diagnóstico).',
          ),
      )
    }
  }

  async function saveServerSettings() {
    const prefs = getPrefs()
    const result = await bridge.saveSettings({
      tab: prefs.tab,
      locale: prefs.locale,
      full: prefs.full,
    })
    if (result && result.ok === true) {
      showToast(
        'success',
        'Server settings saved',
        'Persisted separately in server plugin storage pantheon.gui.settings via pantheon.bridge.saveSettings (RPC).',
      )
    } else {
      showToast(
        'error',
        'Server settings save unavailable',
        result?.message || 'RPC write path disabled or probe not ready.',
      )
    }
  }

  function hasDraftChanges() {
    return (
      (settingsDraft.gates && Object.keys(settingsDraft.gates).length > 0) ||
      (settingsDraft.decisionRouter && Object.keys(settingsDraft.decisionRouter).length > 0) ||
      (settingsDraft.autonomy && Object.keys(settingsDraft.autonomy).length > 0)
    )
  }

  async function loadServerSettings() {
    if (typeof bridge.readSettings !== 'function') return
    settingsState = { ...settingsState, status: 'loading', error: '' }
    fire()
    const result = await bridge.readSettings()
    if (result?.ok) {
      settingsState = {
        status: 'ready',
        error: '',
        source: result.source || 'rpc',
        readOnly: result.readOnly === true || result.source === 'http',
        data: result.json || null,
      }
    } else {
      settingsState = {
        status: 'unavailable',
        error: result?.message || 'Settings RPC unavailable.',
        data: settingsState.data,
      }
    }
    fire()
  }

  function setSettingsTab(next) {
    const valid = [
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
    ]
    if (!valid.includes(next) || settingsTab === next) return
    settingsTab = next
    pendingUpdatesAction = ''
    fire()
  }

  function setGatesScope(scope) {
    if (scope !== 'project' && scope !== 'global') return
    const prev = settingsDraft.gates || {}
    const behaviors = prev.behaviors && typeof prev.behaviors === 'object' ? prev.behaviors : {}
    settingsDraft = { ...settingsDraft, gates: { scope, behaviors } }
    fire()
  }

  function stageGateChange(id, enabled, scope) {
    if (typeof id !== 'string' || !id) return
    const prev = settingsDraft.gates || {}
    const resolvedScope =
      scope === 'global' || scope === 'project'
        ? scope
        : prev.scope === 'global'
          ? 'global'
          : 'project'
    const prevBehaviors =
      prev.behaviors && typeof prev.behaviors === 'object' ? prev.behaviors : prev
    settingsDraft = {
      ...settingsDraft,
      gates: {
        scope: resolvedScope,
        behaviors: { ...prevBehaviors, [id]: enabled === true },
      },
    }
    fire()
  }

  function stageDecisionChange(partial) {
    if (!partial || typeof partial !== 'object') return
    const nextDecision = { ...(settingsDraft.decisionRouter || {}), ...partial }
    // Changing selection or routes never implies egress consent.
    if (
      (Object.hasOwn(partial, 'selection') || Object.hasOwn(partial, 'routes')) &&
      !Object.hasOwn(partial, 'egress_consent')
    ) {
      nextDecision.egress_consent = false
    }
    settingsDraft = { ...settingsDraft, decisionRouter: nextDecision }
    fire()
  }

  function stageAutonomyChange(partial) {
    if (!partial || typeof partial !== 'object') return
    settingsDraft = {
      ...settingsDraft,
      autonomy: { ...(settingsDraft.autonomy || {}), ...partial },
    }
    fire()
  }

  function discardSettingsDraft() {
    settingsDraft = {}
    fire()
  }

  async function applyImmediatePatch(patch) {
    if (!patch || typeof patch !== 'object' || typeof bridge.applySettings !== 'function') return
    const loc = effectiveLocale()
    const result = await bridge.applySettings(patch)
    if (result?.ok) {
      settingsState = {
        ...settingsState,
        status: 'ready',
        error: '',
        data: result.json || settingsState.data,
      }
      showToast(
        'success',
        cockpitView.tr(loc, 'Pantheon settings updated', 'Configurações do Pantheon atualizadas'),
        cockpitView.tr(loc, 'Applied via server RPC.', 'Aplicado via RPC do servidor.'),
      )
      fire()
    } else {
      showToast(
        'error',
        cockpitView.tr(loc, 'Failed to apply Pantheon settings', 'Falha ao aplicar configurações'),
        result?.message ||
          cockpitView.tr(
            loc,
            'Server RPC rejected the patch.',
            'O RPC do servidor rejeitou a alteração.',
          ),
      )
    }
  }

  async function saveSettingsDraft() {
    if (!hasDraftChanges() || typeof bridge.applySettings !== 'function') return
    const patch = {}
    if (settingsDraft.gates && Object.keys(settingsDraft.gates).length > 0) {
      patch.gates = settingsDraft.gates
    }
    if (settingsDraft.decisionRouter && Object.keys(settingsDraft.decisionRouter).length > 0) {
      patch.decisionRouter = settingsDraft.decisionRouter
    }
    if (settingsDraft.autonomy && Object.keys(settingsDraft.autonomy).length > 0) {
      patch.autonomy = settingsDraft.autonomy
    }
    const loc = effectiveLocale()
    const result = await bridge.applySettings(patch)
    if (result?.ok) {
      settingsDraft = {}
      settingsState = {
        ...settingsState,
        status: 'ready',
        error: '',
        data: result.json || settingsState.data,
      }
      showToast(
        'success',
        cockpitView.tr(loc, 'Pantheon settings saved', 'Configurações do Pantheon salvas'),
        cockpitView.tr(loc, 'Applied via server RPC.', 'Aplicado via RPC do servidor.'),
      )
      fire()
    } else {
      showToast(
        'error',
        cockpitView.tr(loc, 'Failed to save Pantheon settings', 'Falha ao salvar configurações'),
        result?.message ||
          cockpitView.tr(
            loc,
            'Server RPC rejected the patch.',
            'O RPC do servidor rejeitou a alteração.',
          ),
      )
    }
  }

  async function runMemorySearch(query) {
    const trimmed = typeof query === 'string' ? query.trim() : ''
    if (trimmed.length === 0 || typeof bridge.runAction !== 'function') return
    memorySearch = { ...memorySearch, status: 'loading', query: trimmed, error: '' }
    fire()
    const result = await bridge.runAction('read-memory-search', { query: trimmed })
    if (result?.ok) {
      const payload = result.json || result.data || {}
      const results = Array.isArray(payload.results)
        ? payload.results
        : Array.isArray(payload)
          ? payload
          : []
      memorySearch = { status: 'ready', query: trimmed, results, error: '' }
    } else {
      memorySearch = {
        status: 'error',
        query: trimmed,
        results: [],
        error: result?.message || 'Memory search failed.',
      }
    }
    fire()
  }

  function buildRenderState(extra) {
    const prefs = getPrefs()
    const sessionId = extra && typeof extra.sessionId === 'string' ? extra.sessionId : ''
    return {
      locale: effectiveLocale(),
      tab: prefs.tab,
      settingsTab,
      settingsState,
      settingsDraft,
      prefs,
      snapshotState,
      artifacts: artifactsState,
      bridge: bridge.info(),
      theme: themeLabel(),
      workers: workers(sessionId),
      runsView,
      draft,
      draftText: typeof draft.Text === 'function' ? draft.Text() : '',
      boardChannel,
      boardTag,
      customDecisionModel,
      routeEditType,
      routeEditTarget,
      pendingUpdatesAction,
      memorySearch,
      sessionId,
      actions: {
        refresh: () => {
          schedule(refresh)
        },
        openSettings: () => openSettings(),
        openCockpit: () => openCockpit(),
        openDiagnostics: () => openDiagnostics(),
        copyDiagnostics: () => copyDiagnostics(),
        setTab: (tab) => {
          if (VALID_TABS.has(tab)) updatePrefs({ tab })
        },
        setRunsView: (next) => {
          if (typeof next !== 'string' || !VALID_RUNS_VIEWS.has(next)) return
          if (runsView === next) return
          runsView = next
          fire()
        },
        setLocale: (locale) => updatePrefs({ locale }),
        setFull: (full) => {
          // Unredacted text must not outlive the switch, even while the endpoint is down.
          if (full !== true) snapshotState = { ...snapshotState, status: 'idle', snapshot: null }
          updatePrefs({ full: full === true })
          schedule(refresh)
        },
        postBoard: (text, channel, tag) => {
          schedule(() => postBoard(text, channel, tag))
        },
        setBoardChannel: (next) => {
          if (typeof next === 'string' && next.trim().length > 0) {
            boardChannel = next.trim()
            fire()
          }
        },
        setBoardTag: (next) => {
          if (typeof next === 'string' && next.trim().length > 0) {
            boardTag = next.trim()
            fire()
          }
        },
        saveServerSettings: () => {
          schedule(saveServerSettings)
        },
        ...(typeof Tabs?.Open === 'function' ? { openSession } : {}),
        closeArtifact: () => {
          artifactsState = { ...artifactsState, selectedPath: null, selectedContent: null }
          fire()
        },
        setArtifactFilter: (filter) => {
          artifactsState = { ...artifactsState, filter }
          fire()
        },
        sortArtifacts: (sortKey, sortDir) => {
          artifactsState = { ...artifactsState, sortKey, sortDir }
          fire()
        },
        openArtifact: (path) => {
          schedule(() => openArtifact(path))
        },
        rescanArtifacts: () => {
          schedule(loadArtifacts)
        },
        setSettingsTab,
        setGatesScope,
        loadServerSettings: () => {
          schedule(loadServerSettings)
        },
        stageGateChange,
        stageDecisionChange,
        stageAutonomyChange,
        setCustomDecisionModel: (val) => {
          customDecisionModel = typeof val === 'string' ? val : ''
          fire()
        },
        setRouteEditType: (val) => {
          if (typeof val === 'string' && val.length > 0) {
            routeEditType = val
            fire()
          }
        },
        setRouteEditTarget: (val) => {
          routeEditTarget = typeof val === 'string' ? val : ''
          fire()
        },
        setPendingUpdatesAction: (val) => {
          pendingUpdatesAction = val === 'clean' || val === 'purge' ? val : ''
          fire()
        },
        applyImmediatePatch: (patch) => {
          schedule(() => applyImmediatePatch(patch))
        },
        setMemoryQuery: (val) => {
          memorySearch = { ...memorySearch, query: typeof val === 'string' ? val : '' }
          fire()
        },
        runMemorySearch: (query) => {
          schedule(() => runMemorySearch(query))
        },
        saveSettingsDraft: () => {
          schedule(saveSettingsDraft)
        },
        discardSettingsDraft,
      },
    }
  }

  function memoVersion(sessionId) {
    const draftVersion = draft && typeof draft.Version === 'function' ? draft.Version() : 0
    const prefsVersion =
      prefsStore && typeof prefsStore.Version === 'function' ? prefsStore.Version() : 0
    return [
      changed.Version(),
      prefsVersion,
      revision,
      draftVersion,
      effectiveLocale(),
      snapshotState.status,
      artifactsState.status,
      artifactsState.selectedPath || '',
      sessionId || currentSessionId(),
      runsView,
      workersVersion(workers(sessionId)),
    ].join(':')
  }

  connect(Theme?.Changed, () => changed.Fire())
  connect(App?.LocaleChanged, () => changed.Fire())
  connect(Workspace?.FileChanged, () => {
    schedule(loadArtifacts)
    changed.Fire()
  })
  connect(App?.VisibilityChanged, (isVisible) => {
    visible = isVisible !== false
    if (visible) {
      schedule(loadArtifacts)
      schedule(() => refresh({ quiet: true }))
    }
    changed.Fire()
  })
  connect(Sessions?.Changed, (session) => {
    if (session?.parentId && seenSessions.size < 500) seenSessions.add(session.id)
    const version = workersVersion(workers())
    if (version === workersSeen) return
    workersSeen = version
    changed.Fire()
    queueRefresh()
  })
  connect(Sessions?.RoutedChanged, () => changed.Fire())

  schedule(refresh)
  schedule(loadArtifacts)
  schedule(checkRpcRegistration)
  schedule(loadServerSettings)
  poll()

  ctx.AddPanel({
    id: 'cockpit',
    title: 'Pantheon Cockpit',
    description:
      'Pantheon team, board, runs, safety, docs and settings over the loopback cockpit envelope',
    wide: true,
    order: 10,
    render: (view, props) => {
      const params = props && typeof props === 'object' ? props : {}
      return view.Memo('pantheon-cockpit', memoVersion(params.sessionId), () =>
        cockpitView.renderCockpit(ui, view, buildRenderState(params)),
      )
    },
  })

  ctx.AddTitlebarItem({
    id: 'pantheon.cockpit',
    show: () => ({
      label: 'Pantheon',
      title: 'Open Pantheon Cockpit',
      // Without an icon the host draws a download arrow, which reads as a pending update.
      icon: 'window-analytics',
      busy: snapshotState.status === 'loading',
    }),
    run: () => openCockpit(),
  })

  ctx.AddComposerPill({
    id: 'pantheon.status',
    order: 10,
    show: () => {
      const snapshot = snapshotState.snapshot
      const waiting = workers().filter(isWaiting)
      const waitingRow = {
        id: 'open-waiting',
        label: 'Open the subagent waiting for you',
        detail: waiting[0]?.title || waiting[0]?.agent || '',
        run: () => openWaiting(),
      }
      if (waiting.length > 0) {
        return {
          label: `Pantheon · ${waiting.length} waiting for you`,
          tone: 'warning',
          title: 'Pantheon Cockpit',
          rows: [
            waitingRow,
            {
              id: 'open-artifacts',
              label: 'Open Pantheon Docs & Plans',
              run: () => openCockpit('artifacts'),
            },
            {
              id: 'open-cockpit',
              label: 'Open Pantheon Cockpit',
              run: () => openCockpit('runs'),
            },
          ],
        }
      }
      if (!snapshot) {
        return {
          label:
            snapshotState.status === 'error'
              ? 'Pantheon · offline'
              : snapshotState.status === 'loading'
                ? 'Pantheon · loading'
                : 'Pantheon · idle',
          tone: snapshotState.status === 'error' ? 'danger' : undefined,
          title: 'Pantheon Cockpit',
          rows: [
            {
              id: 'open-cockpit',
              label: 'Open Pantheon Cockpit',
              detail: snapshotState.error ? 'endpoint unavailable' : 'headless cockpit',
              run: () => openCockpit(),
            },
            {
              id: 'refresh',
              label: 'Refresh snapshot',
              detail: bridge.info().baseUrl,
              run: () => {
                schedule(refresh)
              },
            },
            {
              id: 'open-settings',
              label: 'Open Pantheon Settings',
              detail: 'preferences',
              run: () => openSettings(),
            },
          ],
        }
      }
      const counts = cockpitView.countSteps(snapshot.steps)
      const graph = snapshot.graph && typeof snapshot.graph === 'object' ? snapshot.graph : {}
      const ready = Array.isArray(graph.ready) ? graph.ready.length : 0
      const messages = Array.isArray(snapshot.board?.messages) ? snapshot.board.messages.length : 0
      const artifacts = artifactsState.items.length
      const running = counts.inProgress > 0
      const corrupt = snapshot.stepsCorrupt === true
      return {
        label: corrupt
          ? 'Pantheon · step ledger unreadable'
          : snapshotState.status === 'error'
            ? 'Pantheon · outdated'
            : running
              ? `Pantheon · ${counts.inProgress} active`
              : `Pantheon · ${counts.total} steps · ${ready} ready`,
        // Success only when every recorded step is done: no steps is not a success.
        tone: corrupt
          ? 'danger'
          : counts.blocked > 0 || snapshotState.status === 'error'
            ? 'warning'
            : running
              ? 'accent'
              : counts.total > 0 && counts.done === counts.total
                ? 'success'
                : undefined,
        title: 'Pantheon Cockpit',
        rows: [
          {
            id: 'open-cockpit',
            label: 'Open Pantheon Cockpit',
            detail: `${counts.total} steps`,
            run: () => openCockpit('team'),
          },
          {
            id: 'open-board',
            label: 'Open Pantheon Team Board',
            detail: `${messages} msgs`,
            run: () => openCockpit('board'),
          },
          {
            id: 'open-artifacts',
            label: 'Open Pantheon Docs & Plans',
            detail: `${artifacts} files`,
            run: () => openCockpit('artifacts'),
          },
          {
            id: 'open-settings',
            label: 'Open Pantheon Settings',
            detail: 'preferences',
            run: () => openSettings(),
          },
        ],
      }
    },
  })

  ctx.AddSettingsPage({
    id: 'pantheon',
    title: 'Pantheon',
    description: 'Pantheon Cockpit snapshot source, language, redaction and diagnostics',
    entries: [
      {
        id: 'pantheon.overview',
        title: 'Pantheon Cockpit overview',
        description: 'Snapshot status, refresh, endpoint and RPC availability',
        keywords: 'pantheon cockpit team board runs safety docs settings',
      },
      {
        id: 'pantheon.language',
        title: 'Cockpit language',
        description: 'Auto, English or Português for the Pantheon plugin only',
        keywords: 'pantheon language locale idioma',
      },
      {
        id: 'pantheon.full',
        title: 'Full cockpit snapshot (unredacted)',
        description: 'Opt in to ?full=1 free text from the loopback cockpit endpoint',
        keywords: 'pantheon snapshot full redacted privacy',
      },
      {
        id: 'pantheon.endpoint',
        title: 'Pantheon cockpit endpoint',
        description: 'Loopback endpoint, token status and diagnostics',
        keywords: 'pantheon endpoint port rpc server diagnostics',
      },
    ],
    render: (view) =>
      view.Memo('pantheon-settings', memoVersion(), () =>
        cockpitView.renderSettings(ui, view, buildRenderState({})),
      ),
  })

  ctx.AddCommand({
    id: 'cockpit',
    title: 'Open Pantheon Cockpit',
    description: 'Open Team & Flow, Team Board, Runs, Safety & Docs',
    keywords: 'pantheon cockpit team board runs safety docs',
    slash: { name: 'pantheon-cockpit' },
    run: () => openCockpit(),
  })

  ctx.AddCommand({
    id: 'waiting',
    title: 'Open the Pantheon subagent waiting for you',
    description: 'Jump to the subagent that needs an approval or an answer',
    keywords: 'pantheon approval permission question subagent waiting',
    slash: { name: 'pantheon-waiting' },
    run: () => openWaiting(),
  })

  ctx.AddCommand({
    id: 'artifacts',
    title: 'Open Pantheon Docs & Plans',
    description: 'Browse plans, reports and architecture decisions in Pantheon Cockpit',
    keywords: 'pantheon artifacts docs plans reports adr',
    slash: { name: 'pantheon-artifacts' },
    run: () => openCockpit('artifacts'),
  })

  ctx.AddCommand({
    id: 'settings',
    title: 'Open Pantheon Settings',
    description: 'Open Pantheon Cockpit preferences and diagnostics',
    keywords: 'pantheon settings preferences diagnostics',
    slash: { name: 'pantheon-settings' },
    run: () => openSettings(),
  })

  ctx.AddDialog({
    id: 'cockpit',
    title: 'Pantheon Cockpit',
    size: 'tall',
    render: (view) =>
      view.Memo('pantheon-cockpit-dialog', memoVersion(), () =>
        cockpitView.renderCockpit(ui, view, buildRenderState({})),
      ),
  })

  ctx.AddDialog({
    id: 'diagnostics',
    title: 'Pantheon Cockpit diagnostics',
    size: 'normal',
    render: (view) =>
      view.Memo('pantheon-diagnostics', memoVersion(), () =>
        cockpitView.renderDiagnostics(ui, buildRenderState({})),
      ),
  })
})
