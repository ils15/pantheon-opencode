/**
 * tui-prefs-namespace.test.mjs — per-server/location TUI prefs namespacing.
 *
 * Covers the storage-key derivation and the one-time legacy migration:
 * - namespaced key when a workspace/location is available, legacy key otherwise;
 * - legacy `tui-prefs` is read once when the namespaced key is absent, copied
 *   into it, and left intact;
 * - an existing namespaced key never reads the legacy key;
 * - the globalThis cache is keyed per namespace (no cross-server handle leak).
 *
 * Run: node --test tests/tui-prefs-namespace.test.mjs
 */
import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import {
  DEFAULT_TUI_PREFS,
  initTuiPrefs,
  LEGACY_TUI_PREFS_STORAGE_KEY,
  resolveTuiPrefsNamespace,
  resolveTuiPrefsStorageKey,
  savedTuiPrefs,
} from '../src/plugins/tui/src/tui-prefs.ts'

const PREFS_SYMBOL = Symbol.for('pantheon.tui.prefs.v1')
/** What the host accepts as a storage key (packages/tui/src/context/storage.tsx). */
const HOST_KEY = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/

function resetPrefsRegistry() {
  delete globalThis[PREFS_SYMBOL]
}

function createStorage(seed = {}) {
  const entries = new Map()
  for (const [key, value] of Object.entries(seed)) {
    entries.set(key, structuredClone(value))
  }
  const calls = []
  return {
    entries,
    calls,
    store(key, options) {
      // The host does the same: it throws, and then nothing the user picks is saved.
      if (!HOST_KEY.test(key)) throw new TypeError(`Invalid storage segment: ${key}`)
      calls.push(key)
      if (!entries.has(key)) entries.set(key, structuredClone(options.initial))
      const state = entries.get(key)
      return [
        state,
        async (mutation) => {
          mutation(state)
        },
      ]
    },
  }
}

function prefsWith(overrides) {
  const prefs = structuredClone(DEFAULT_TUI_PREFS)
  overrides(prefs)
  return prefs
}

afterEach(() => {
  resetPrefsRegistry()
})

describe('storage key derivation', () => {
  it('namespaces by server/location key and defaults to the legacy key', () => {
    const key = resolveTuiPrefsStorageKey('workspace-abc')
    assert.equal(resolveTuiPrefsStorageKey('  workspace-abc  '), key)
    const keys = ['workspace-abc', '/home/me/app', 'D:\\teste', 'https://a.example/x'].map(
      (namespace) => resolveTuiPrefsStorageKey(namespace),
    )
    assert.equal(new Set(keys).size, keys.length)
    for (const name of keys) assert.match(name, HOST_KEY)
    assert.equal(resolveTuiPrefsStorageKey(undefined), LEGACY_TUI_PREFS_STORAGE_KEY)
    assert.equal(resolveTuiPrefsStorageKey(''), LEGACY_TUI_PREFS_STORAGE_KEY)
    assert.equal(resolveTuiPrefsStorageKey('   '), LEGACY_TUI_PREFS_STORAGE_KEY)
  })

  it('resolves namespace from workspaceID first, then directory', () => {
    assert.equal(resolveTuiPrefsNamespace({ workspaceID: 'ws-1', directory: '/repo' }), 'ws-1')
    assert.equal(resolveTuiPrefsNamespace({ directory: '/repo' }), '/repo')
    assert.equal(resolveTuiPrefsNamespace({ workspaceID: '  ', directory: '/repo' }), '/repo')
    assert.equal(resolveTuiPrefsNamespace({}), undefined)
    assert.equal(resolveTuiPrefsNamespace(null), undefined)
    assert.equal(resolveTuiPrefsNamespace('nope'), undefined)
  })
})

describe('initTuiPrefs migration', () => {
  it('migrates legacy tui-prefs once into the namespaced key and keeps legacy intact', () => {
    const legacyPrefs = prefsWith((prefs) => {
      prefs.footer.prompt = false
      prefs.sidebar.blocks.git = false
    })
    const storage = createStorage({ [LEGACY_TUI_PREFS_STORAGE_KEY]: legacyPrefs })
    const context = {
      location: { workspaceID: 'ws-1', directory: '/repo' },
      storage,
    }

    initTuiPrefs(context)

    assert.equal(
      storage.calls.filter((key) => key === LEGACY_TUI_PREFS_STORAGE_KEY).length,
      1,
      'legacy key is read once',
    )
    assert.ok(storage.calls.includes(resolveTuiPrefsStorageKey('ws-1')), 'namespaced key is opened')
    assert.deepEqual(
      storage.entries.get(LEGACY_TUI_PREFS_STORAGE_KEY),
      legacyPrefs,
      'legacy entry stays untouched',
    )

    const migrated = storage.entries.get(resolveTuiPrefsStorageKey('ws-1'))
    assert.equal(migrated.footer.prompt, false)
    assert.equal(migrated.sidebar.blocks.git, false)
    assert.equal(
      Object.keys(migrated).some(
        (key) => !['version', 'layout', 'theme', 'sidebar', 'footer'].includes(key),
      ),
      false,
      'migration removes the open-probe marker from the persisted prefs',
    )
    assert.equal(savedTuiPrefs().footer.prompt, false)
  })

  it('does not read the legacy key when the namespaced key already exists', () => {
    const namespacedPrefs = prefsWith((prefs) => {
      prefs.footer.home = false
    })
    const legacyPrefs = prefsWith((prefs) => {
      prefs.footer.prompt = false
    })
    const storage = createStorage({
      [resolveTuiPrefsStorageKey('ws-2')]: namespacedPrefs,
      [LEGACY_TUI_PREFS_STORAGE_KEY]: legacyPrefs,
    })
    const context = {
      location: { workspaceID: 'ws-2', directory: '/other' },
      storage,
    }

    initTuiPrefs(context)

    assert.deepEqual(storage.calls, [resolveTuiPrefsStorageKey('ws-2')])
    assert.equal(
      storage.calls.includes(LEGACY_TUI_PREFS_STORAGE_KEY),
      false,
      'legacy key is never read once the namespaced key exists',
    )
    assert.equal(savedTuiPrefs().footer.home, false)
    assert.equal(savedTuiPrefs().footer.prompt, true)
    assert.deepEqual(storage.entries.get(LEGACY_TUI_PREFS_STORAGE_KEY), legacyPrefs)
  })

  it('falls back to the legacy key when no location is available', () => {
    const legacyPrefs = prefsWith((prefs) => {
      prefs.sidebar.context.gauge = 'percent'
    })
    const storage = createStorage({ [LEGACY_TUI_PREFS_STORAGE_KEY]: legacyPrefs })
    const context = { storage }

    initTuiPrefs(context)

    assert.deepEqual(storage.calls, [LEGACY_TUI_PREFS_STORAGE_KEY])
    assert.equal(savedTuiPrefs().sidebar.context.gauge, 'percent')
  })

  it('keeps the globalThis cache per namespace', () => {
    const prefsA = prefsWith((prefs) => {
      prefs.footer.prompt = false
    })
    const prefsB = prefsWith((prefs) => {
      prefs.footer.home = false
    })
    const storage = createStorage({
      [resolveTuiPrefsStorageKey('ws-a')]: prefsA,
      [resolveTuiPrefsStorageKey('ws-b')]: prefsB,
    })
    const context = {
      location: { workspaceID: 'ws-a', directory: '/a' },
      storage,
    }

    initTuiPrefs(context, 'ws-a')
    assert.equal(savedTuiPrefs().footer.prompt, false)
    assert.equal(savedTuiPrefs().footer.home, true)

    initTuiPrefs(context, 'ws-b')
    assert.equal(savedTuiPrefs().footer.prompt, true)
    assert.equal(savedTuiPrefs().footer.home, false)

    initTuiPrefs(context, 'ws-a')
    assert.equal(savedTuiPrefs().footer.prompt, false)
    assert.equal(storage.calls.filter((key) => key === resolveTuiPrefsStorageKey('ws-a')).length, 1)
    assert.equal(storage.calls.filter((key) => key === resolveTuiPrefsStorageKey('ws-b')).length, 1)
  })
})
