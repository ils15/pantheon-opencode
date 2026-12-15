import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = join(ROOT, 'scripts/docs-check-cookbook.mjs')
const tempDirs = []

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

function makeTempRepo({ serverEntries, tuiSlash, cookbookEn = '', cookbookPt = '' }) {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-registry-check-'))
  tempDirs.push(dir)
  mkdirSync(join(dir, 'src/plugins/tui/src'), { recursive: true })
  mkdirSync(join(dir, 'docs/guides'), { recursive: true })
  mkdirSync(join(dir, 'docs/pt-BR/guides'), { recursive: true })
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'pantheon-opencode', version: '2.2.0' }),
  )
  writeFileSync(
    join(dir, 'src/plugin.ts'),
    `const CANONICAL_SLASH_COMMANDS = [\n${serverEntries.join('\n')}\n]\n`,
  )
  writeFileSync(join(dir, 'src/plugins/tui/src/index.tsx'), tuiSlash)
  writeFileSync(join(dir, 'docs/guides/cookbook.md'), cookbookEn)
  writeFileSync(join(dir, 'docs/pt-BR/guides/cookbook.md'), cookbookPt)
  return dir
}

const VALID_BODY = `
<!-- pantheon:cookbook-version v2.2 -->
Uses /pantheon, /pantheon-cockpit, /cockpit,
ast_search, ast_rewrite, hashline_edit, pantheon_step_ledger,
pantheon_worktree, pantheon_review_verdict, detect_stack,
pantheon_agent_forge, memory_search, APPROVE, APPROVE_WITH_NOTES, BLOCK.
`

describe('command registry extraction (replaces 2500-char TUI window)', () => {
  test('sees slash entries past the old 2500-char window and their aliases', async () => {
    const { extractCommandRegistry } = await import(SCRIPT)
    const padding = 'x'.repeat(3000)
    const tuiSource = `
function PantheonSettingsCommandLayer() {
  // ${padding}
  const cmds = [
    { slash: { name: 'pantheon-cockpit', aliases: ['cockpit'] } },
    { slash: { name: 'pantheon-settings' } },
  ]
}
`
    const registry = extractCommandRegistry({ pluginSource: '', tuiSource })
    const tui = registry.tui
    assert.deepEqual(tui.map((c) => c.name).sort(), ['pantheon-cockpit', 'pantheon-settings'])
    assert.deepEqual(tui.find((c) => c.name === 'pantheon-cockpit').aliases, ['cockpit'])
  })

  test('extracts server aliases declared on CANONICAL_SLASH_COMMANDS entries', async () => {
    const { extractCommandRegistry } = await import(SCRIPT)
    const pluginSource = `const CANONICAL_SLASH_COMMANDS = [
  { name: 'pantheon-model', description: 'd', aliases: ['model'] },
  {
    name: 'pantheon',
    description: 'd',
  },
]
`
    const registry = extractCommandRegistry({ pluginSource, tuiSource: '' })
    assert.deepEqual(
      registry.server.map((c) => c.name),
      ['pantheon-model', 'pantheon'],
    )
    assert.deepEqual(registry.server[0].aliases, ['model'])
    assert.deepEqual(registry.aliases, ['model'])
  })
})

describe('command registry validation', () => {
  test('flags duplicate names, alias collisions, and invalid tokens', async () => {
    const { validateCommandRegistry } = await import(SCRIPT)
    const findings = validateCommandRegistry({
      commands: [
        { name: 'pantheon', aliases: [], source: 'server' },
        { name: 'pantheon', aliases: [], source: 'tui' },
        { name: 'pantheon-cockpit', aliases: ['pantheon', 'Bad_Alias'], source: 'tui' },
        { name: 'pantheon-artifacts', aliases: ['pantheon'], source: 'tui' },
      ],
    })
    assert.ok(findings.some((f) => /duplicate/.test(f) && f.includes('pantheon')))
    assert.ok(findings.some((f) => /collides|duplicate/.test(f) && f.includes('pantheon')))
    assert.ok(findings.some((f) => /invalid/.test(f) && f.includes('Bad_Alias')))
  })

  test('flags retired command names resurrected as name or alias', async () => {
    const { validateCommandRegistry, RETIRED_COMMAND_NAMES } = await import(SCRIPT)
    for (const retired of [
      'pantheon-updates',
      'pantheon-whats-new',
      'whats-new',
      'dispatch',
      'pantheon-dispatch',
    ]) {
      assert.ok(RETIRED_COMMAND_NAMES.includes(retired), `${retired} must be in the retired set`)
    }
    const findings = validateCommandRegistry({
      commands: [
        { name: 'pantheon-updates', aliases: [], source: 'tui' },
        { name: 'pantheon-cockpit', aliases: ['whats-new'], source: 'tui' },
      ],
    })
    assert.ok(findings.some((f) => /retired/.test(f) && f.includes('pantheon-updates')))
    assert.ok(findings.some((f) => /retired/.test(f) && f.includes('whats-new')))
  })

  test('accepts the current server(9) + TUI(4) shape without a golden exact set', async () => {
    const { extractCommandRegistry, validateCommandRegistry } = await import(SCRIPT)
    const registry = extractCommandRegistry({
      pluginSource: readFileSync(join(ROOT, 'src/plugin.ts'), 'utf8'),
      tuiSource: readFileSync(join(ROOT, 'src/plugins/tui/src/index.tsx'), 'utf8'),
    })
    assert.deepEqual(validateCommandRegistry(registry), [])
    const byName = new Map(registry.commands.map((c) => [c.name, c]))
    for (const name of [
      'pantheon',
      'pantheon-deepwork',
      'pantheon-teamwork',
      'pantheon-audit',
      'pantheon-focus',
      'pantheon-forge',
      'pantheon-model',
      'pantheon-optimize',
      'pantheon-vision',
    ]) {
      assert.equal(byName.get(name)?.source, 'server', `/ ${name} must be a server command`)
    }
    for (const name of [
      'pantheon-todo',
      'pantheon-settings',
      'pantheon-artifacts',
      'pantheon-cockpit',
    ]) {
      assert.equal(byName.get(name)?.source, 'tui', `/${name} must be a TUI command`)
    }
    assert.deepEqual(byName.get('pantheon-cockpit').aliases, ['cockpit'])
    assert.deepEqual(byName.get('pantheon-artifacts').aliases, ['artifacts'])
    assert.deepEqual(byName.get('pantheon-teamwork').aliases, ['teamwork'])
    assert.deepEqual(byName.get('pantheon-focus').aliases, ['focus'])
    assert.deepEqual(byName.get('pantheon-forge').aliases, ['forge'])
    assert.deepEqual(byName.get('pantheon-audit').aliases, ['audit'])
  })
})

describe('cookbook parity covers aliases, not just names', () => {
  test('fails when an alias is documented in EN but missing from pt-BR', async () => {
    const { checkCookbookParity } = await import(SCRIPT)
    const dir = makeTempRepo({
      serverEntries: [`  { name: 'pantheon', description: 'desc' },`],
      tuiSlash: `function PantheonSettingsCommandLayer() {\n  const cmds = [\n    { slash: { name: 'pantheon-cockpit', aliases: ['cockpit'] } },\n  ]\n}\n`,
      cookbookEn: VALID_BODY,
      cookbookPt: VALID_BODY.replace('/cockpit', '/cockpit-x'),
    })
    const result = checkCookbookParity(dir)
    assert.ok(
      result.findings.some((f) => f.includes('pt-BR') && f.includes('/cockpit') && /alias/.test(f)),
      `expected pt-BR alias finding, got: ${result.findings.join(' | ')}`,
    )
    assert.deepEqual(result.discoveredAliases, ['cockpit'])
  })
})

describe('legacy-audit command lists match shipped reality', () => {
  test('canonical list = shipped commands/*.md; pantheon-settings is not obsolete', () => {
    const source = readFileSync(join(ROOT, 'src/plugins/tui/src/legacy-audit.ts'), 'utf8')
    const listOf = (constName) => {
      const m = new RegExp(
        `const ${constName}[^=]*=\\s*Object.freeze\\(\\[([\\s\\S]*?)\\]\\)`,
      ).exec(source)
      assert.ok(m, `${constName} must exist`)
      return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])
    }
    const canonical = listOf('CANONICAL_COMMAND_MD_FILES')
    const obsolete = listOf('OBSOLETE_COMMAND_MD_FILES')
    for (const file of canonical) {
      assert.ok(
        existsSync(join(ROOT, 'commands', file)),
        `canonical ${file} must ship in commands/`,
      )
    }
    assert.ok(!canonical.includes('pantheon-consolidate.md'), 'absent file must not be canonical')
    assert.ok(
      !obsolete.includes('pantheon-settings.md'),
      'TUI-registered slash must not be obsolete',
    )
    const tui = readFileSync(join(ROOT, 'src/plugins/tui/src/index.tsx'), 'utf8')
    assert.match(tui, /slash:\s*\{\s*name:\s*'pantheon-settings'/)
  })
})

describe('draft.add alias spike (host contract)', () => {
  test('host CommandDraft has no aliases field, so server aliases register as separate delegating draft.add entries', () => {
    const pluginSource = readFileSync(join(ROOT, 'src/plugin.ts'), 'utf8')
    // Spike finding (documented in plugin.ts): @opencode-ai/plugin 1.19.6
    // CommandDraft exposes list/get/update/remove only and CommandV2Info has
    // no aliases field — aliases must be separate draft.add registrations.
    assert.match(pluginSource, /aliases/)
    assert.match(pluginSource, /alias of \/\$\{cmd\.name\}|alias of/)
    const canonical = /const CANONICAL_SLASH_COMMANDS[\s\S]*?=\s*\[([\s\S]*?)\n\]/.exec(
      pluginSource,
    )
    assert.ok(canonical, 'CANONICAL_SLASH_COMMANDS block must exist')
    // /pantheon-model stays registered (dual path: commands/*.md + draft.add)
    // but carries a VISIBLE deprecation hint — never a silent removal.
    assert.match(canonical[1], /name:\s*'pantheon-model'/)
    assert.match(canonical[1], /deprecat/i)
    assert.ok(existsSync(join(ROOT, 'commands/pantheon-model.md')))
    const md = readFileSync(join(ROOT, 'commands/pantheon-model.md'), 'utf8')
    assert.match(md, /deprecat/i)
  })
})
