import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ApprovalCheckpointStore } from '../src/pantheon/approval-checkpoint-store.ts'
import { PolicyGate } from '../src/pantheon/policy-gates.ts'
import { buildCockpitSnapshot } from '../src/plugins/tui/src/cockpit-state.ts'
import {
  buildAboutTab,
  CANONICAL_SLASH_COMMANDS_REPLICA,
  readCommandAutosuggestState,
  tabRows,
} from '../src/plugins/tui/src/pantheon-settings-state.ts'
import { I18N } from '../src/plugins/tui/src/settings-i18n.ts'
import {
  discoverWorkflowManifests,
  emptyWorkflowDiscovery,
  evaluateWorkflowStructure,
  WORKFLOWS_MAX_MANIFESTS,
} from '../src/plugins/tui/src/workflows-state.ts'
import { cockpitSource } from './helpers/tui-source.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const T0 = 1_700_000_000_000

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-tui-workflows-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function writeManifest(dir, fileName, value) {
  mkdirSync(dir, { recursive: true })
  const text = typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`
  writeFileSync(join(dir, fileName), text)
}

function validManifest(id, version, extra = {}) {
  return {
    id,
    version,
    description: `workflow ${id}`,
    entryAgent: 'zeus',
    inputs: [],
    preconditions: [],
    stages: [
      { id: 'scout', agent: 'apollo', depends_on: [], parallel_safe: true },
      { id: 'build', agent: 'brontes', depends_on: ['scout'], parallel_safe: false },
    ],
    gates: [
      { stage: 'scout', kind: 'human_approval' },
      { stage: 'build', kind: 'test_slice' },
    ],
    ...extra,
  }
}

test('discoverWorkflowManifests: project wins on id, corrupt counted, structural replica labels', () => {
  withDir((ws) => {
    const builtin = join(ws, 'src', 'workflows')
    const project = join(ws, '.opencode', 'workflows')
    writeManifest(builtin, 'pantheon-alpha.json', validManifest('pantheon-alpha', '1.0.0'))
    writeManifest(builtin, 'pantheon-beta.json', validManifest('pantheon-beta', '1.2.3'))
    writeManifest(project, 'pantheon-alpha.json', validManifest('pantheon-alpha', '2.0.0'))
    writeManifest(project, 'pantheon-bad.json', {
      id: 'alpha',
      version: '1.0.0',
      entryAgent: 'zeus',
      stages: [],
    })
    writeManifest(project, 'broken.json', '{not json')

    const found = discoverWorkflowManifests(ws, { builtinDirs: [builtin], projectDir: project })
    const byId = new Map(found.manifests.map((m) => [m.id, m]))
    assert.equal(found.totalManifests, 4, 'alpha + beta + bad-id + corrupt stem')
    assert.equal(found.corruptCount, 1)
    assert.ok(found.duplicateCount >= 1, 'project alpha overrides builtin alpha')
    assert.equal(byId.get('pantheon-alpha')?.version, '2.0.0', 'project manifest wins')
    assert.equal(byId.get('pantheon-alpha')?.source, 'project')
    assert.equal(byId.get('pantheon-alpha')?.structuralStatus, 'structural-ok')
    assert.equal(byId.get('pantheon-alpha')?.stageCount, 2)
    assert.deepEqual(byId.get('pantheon-alpha')?.gateKinds, ['human_approval', 'test_slice'])
    assert.equal(byId.get('pantheon-beta')?.source, 'builtin')
    assert.equal(byId.get('alpha')?.structuralStatus, 'invalid-structure')
    assert.match(byId.get('alpha')?.structuralReason ?? '', /pantheon-/)
    const corrupt = found.manifests.find((m) => m.fileName === 'broken.json')
    assert.equal(corrupt?.structuralStatus, 'invalid-structure')
    assert.match(corrupt?.structuralReason ?? '', /invalid JSON/)
    assert.equal(found.structuralOkCount, 2)
    assert.ok(found.builtinDirsScanned.includes(builtin))
    assert.equal(found.projectDirScanned, project)
  })
})

test('discoverWorkflowManifests: default workspace layout, caps at 50 with overflow, missing dirs honest empty', () => {
  withDir((ws) => {
    const empty = discoverWorkflowManifests(ws)
    assert.equal(empty.totalManifests, 0)
    assert.deepEqual(empty.manifests, [])
    assert.equal(empty.corruptCount, 0)
    assert.equal(empty.overflowCount, 0)
  })

  withDir((ws) => {
    const builtin = join(ws, 'src', 'workflows')
    for (let i = 0; i < WORKFLOWS_MAX_MANIFESTS + 5; i += 1) {
      const id = `pantheon-w${String(i).padStart(3, '0')}`
      writeManifest(builtin, `${id}.json`, validManifest(id, '1.0.0'))
    }
    const found = discoverWorkflowManifests(ws)
    assert.equal(found.manifests.length, WORKFLOWS_MAX_MANIFESTS)
    assert.equal(found.totalManifests, WORKFLOWS_MAX_MANIFESTS + 5)
    assert.equal(found.overflowCount, 5)
    assert.ok(found.manifests.every((m) => m.source === 'builtin'))
  })

  assert.deepEqual(
    evaluateWorkflowStructure({
      id: 'pantheon-x',
      version: '1.0.0',
      entryAgent: 'zeus',
      stages: [],
    }),
    {
      status: 'structural-ok',
    },
  )
  assert.equal(
    evaluateWorkflowStructure({ id: 'pantheon-x', version: 3, entryAgent: 'zeus', stages: [] })
      .status,
    'invalid-structure',
  )
  assert.equal(emptyWorkflowDiscovery().totalManifests, 0)
})

test('canonical slash commands replica is drift-pinned against src/plugin.ts text', () => {
  const pluginSrc = readFileSync(join(root, 'src', 'plugin.ts'), 'utf8')
  const start = pluginSrc.indexOf('const CANONICAL_SLASH_COMMANDS')
  const end = pluginSrc.indexOf('function resolveCanonicalCommandsDir', start)
  assert.ok(start >= 0 && end > start, 'canonical block located in plugin.ts')
  const block = pluginSrc.slice(start, end)
  const parsed = []
  const tokenRe = /name:\s*'([^']+)'|aliases:\s*\[([^\]]*)\]/g
  for (const match of block.matchAll(tokenRe)) {
    if (match[1] !== undefined) {
      parsed.push({ name: match[1] })
    } else {
      const aliases = [...(match[2] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1])
      const current = parsed[parsed.length - 1]
      assert.ok(current, 'aliases attach to a preceding command')
      current.aliases = aliases
    }
  }
  const expected = parsed.map((c) =>
    c.aliases !== undefined && c.aliases.length > 0
      ? { name: c.name, aliases: c.aliases }
      : { name: c.name },
  )
  const replica = CANONICAL_SLASH_COMMANDS_REPLICA.map((c) =>
    c.aliases !== undefined ? { name: c.name, aliases: [...c.aliases] } : { name: c.name },
  )
  assert.equal(replica.length, 9, 'nine canonical commands')
  assert.deepEqual(replica, expected, 'TUI replica matches plugin.ts CANONICAL_SLASH_COMMANDS')
})

test('About tab Commands & automation: aliases, workflows, autosuggest env, counter', () => {
  withDir((ws) => {
    const builtin = join(ws, 'src', 'workflows')
    writeManifest(builtin, 'pantheon-alpha.json', validManifest('pantheon-alpha', '1.0.0'))
    const discovery = discoverWorkflowManifests(ws, {
      builtinDirs: [builtin],
      projectDir: join(ws, 'nope'),
    })

    const tab = buildAboutTab('2.8.0', {
      languagePref: 'en',
      workflowDiscovery: discovery,
      env: { PANTHEON_COMMAND_AUTOSUGGEST: '0' },
    })
    const group = tab.groups.find((g) => g.title === 'Commands & automation')
    assert.ok(group, 'commands group present (appended last)')
    assert.equal(tab.groups[tab.groups.length - 1].title, 'Commands & automation')
    const rows = new Map(tabRows(tab).map((r) => [r.id, r]))
    assert.match(rows.get('about.commands')?.value ?? '', /^9 commands/)
    assert.match(rows.get('about.commands')?.note ?? '', /pantheon-teamwork \(\/teamwork\)/)
    assert.match(rows.get('about.commands')?.note ?? '', /pantheon-forge \(\/forge\)/)
    assert.match(rows.get('about.workflows')?.value ?? '', /1 manifest/)
    assert.match(rows.get('about.workflows')?.value ?? '', /structural-ok/)
    assert.match(rows.get('about.workflows')?.note ?? '', /structural check only/)
    assert.match(rows.get('about.workflows')?.note ?? '', /check:workflows/)
    const alpha = rows.get('about.workflow.pantheon-alpha')
    assert.ok(alpha, 'per-manifest row present')
    assert.match(alpha?.name ?? '', /pantheon-alpha@1\.0\.0/)
    assert.match(alpha?.value ?? '', /2 stages/)
    assert.match(alpha?.note ?? '', /human_approval/)
    assert.equal(rows.get('about.autosuggest')?.value, 'disabled')
    assert.match(rows.get('about.autosuggest')?.note ?? '', /PANTHEON_COMMAND_AUTOSUGGEST/)
    assert.match(rows.get('about.commands.counter')?.value ?? '', /in-memory/)
    assert.match(rows.get('about.commands.counter')?.note ?? '', /not readable from the TUI/)
    for (const row of tabRows(tab)) {
      assert.equal(row.cycle, undefined, `${row.id} is status-only, never editable`)
    }
  })

  const emptyTab = buildAboutTab('2.8.0', {
    languagePref: 'en',
    workflowDiscovery: emptyWorkflowDiscovery(),
    env: {},
  })
  const emptyRows = new Map(tabRows(emptyTab).map((r) => [r.id, r]))
  assert.equal(emptyRows.get('about.workflows')?.value, 'no manifests discovered')
  assert.equal(
    emptyRows.get('about.autosuggest')?.value,
    'enabled',
    'unset env keeps suggestions on',
  )

  const unknown = readCommandAutosuggestState(undefined)
  assert.equal(unknown.source, 'unknown')
  assert.equal(readCommandAutosuggestState({ PANTHEON_COMMAND_AUTOSUGGEST: 'off' }).enabled, false)
  assert.equal(readCommandAutosuggestState({ PANTHEON_COMMAND_AUTOSUGGEST: '1' }).enabled, true)

  const ptTab = buildAboutTab('2.8.0', {
    languagePref: 'pt-BR',
    workflowDiscovery: emptyWorkflowDiscovery(),
    env: { PANTHEON_COMMAND_AUTOSUGGEST: '0' },
  })
  const ptGroup = ptTab.groups.find((g) => g.title === 'Comandos & automação')
  assert.ok(ptGroup, 'PT group title localized')
  const ptRows = new Map(tabRows(ptTab).map((r) => [r.id, r]))
  assert.equal(ptRows.get('about.autosuggest')?.value, 'desativado')
  assert.match(ptRows.get('about.workflows')?.note ?? '', /estrutural/)
})

test('a tampered policy receipt is still listed, marked as not trusted', () => {
  withDir((dir) => {
    const filePath = join(dir, '.pantheon', 'ledger', 'approval-checkpoints.json')
    const store = new ApprovalCheckpointStore({ filePath, workspaceDir: dir })
    new PolicyGate({ store, now: () => T0 }).recordJevReceipt({
      sessionID: 'ses-1',
      decision: 'verify',
      verdict: 'ok',
      effect: 'advisory',
      policyVersion: 3,
    })
    const recent = () =>
      buildCockpitSnapshot({ workspaceDir: dir, now: T0, children: [] }).audit?.decisionsRecent
    assert.equal(recent()?.[0]?.hashValid, true)

    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    parsed.decisions[0].decision = 'forged'
    writeFileSync(filePath, `${JSON.stringify(parsed, null, 2)}\n`)
    assert.equal(recent()?.[0]?.decision, 'forged')
    assert.equal(recent()?.[0]?.hashValid, false)
  })
})

test('i18n keys bilingual and consumed; bundle rule holds (no server imports, workflows reader read-only)', () => {
  for (const [key, entry] of Object.entries(I18N.aboutCommands)) {
    // `Workflows` is the established PT-BR loanword in this codebase — the
    // one key allowed to be identical across languages.
    if (key !== 'workflowsName') {
      assert.notEqual(entry.en, entry.pt, `aboutCommands.${key} differs by language`)
    }
    assert.ok(entry.en.length > 0 && entry.pt.length > 0, `aboutCommands.${key} non-empty`)
  }
  const settingsState = readFileSync(
    join(root, 'src/plugins/tui/src/pantheon-settings-state.ts'),
    'utf8',
  )
  for (const key of Object.keys(I18N.aboutCommands)) {
    assert.ok(
      settingsState.includes(`I18N.aboutCommands.${key}`),
      `aboutCommands.${key} consumed in builder`,
    )
  }
  const cockpitSrc = cockpitSource()
  assert.match(cockpitSrc, /hashValid \? '✓' : '✗'/)

  const workflowsSrc = readFileSync(join(root, 'src/plugins/tui/src/workflows-state.ts'), 'utf8')
  assert.doesNotMatch(workflowsSrc, /from '[^']*src\/pantheon\//)
  assert.doesNotMatch(workflowsSrc, /from '\.\.\/\.\.\/\.\.\/pantheon\//)
  assert.doesNotMatch(workflowsSrc, /writeFileSync|mkdirSync|renameSync|rmSync|appendFileSync/)
  assert.match(workflowsSrc, /structural-ok/)
  assert.match(workflowsSrc, /check:workflows/)
})
