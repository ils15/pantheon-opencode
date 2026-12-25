import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { test } from 'node:test'
import {
  createV2SkillSearchDefinition,
  executeSkillSearch,
  extractSkillMetadata,
  findInstalledSkill,
  scanInstalledSkills,
} from '../../src/pantheon/skill-search-tool.ts'

test('executeSkillSearch returns installed local skills matching query', async () => {
  const result = await executeSkillSearch({ query: 'testing', sources: ['installed'] })
  assert.equal(result.ok, true)
  assert.ok(result.count > 0)
  assert.ok(result.results.some((r) => r.skill === 'tdd-with-agents'))
  for (const item of result.results) {
    assert.equal(item.source, 'installed')
    assert.equal(item.installed, true)
    assert.equal(item.installCommand, null)
  }
})

test('extractSkillMetadata parses YAML frontmatter and fallbacks', async () => {
  const withFm =
    '---\nname: my-fastapi-skill\ndescription: Modern FastAPI patterns and conventions\n---\n# Docs'
  assert.deepEqual(extractSkillMetadata(withFm, 'fallback'), {
    name: 'my-fastapi-skill',
    description: 'Modern FastAPI patterns and conventions',
  })

  const withoutFm = '# Skill Title\nThis is a skill for Docker deployment and containerization.'
  assert.deepEqual(extractSkillMetadata(withoutFm, 'docker-deploy'), {
    name: 'docker-deploy',
    description: 'This is a skill for Docker deployment and containerization.',
  })
})

test('scanInstalledSkills and executeSkillSearch discover on-disk project skills in .opencode/skills and .agents/skills', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-skill-discovery-'))
  try {
    const opencodeSkillDir = join(tmp, '.opencode', 'skills', 'custom-fastapi')
    mkdirSync(opencodeSkillDir, { recursive: true })
    writeFileSync(
      join(opencodeSkillDir, 'SKILL.md'),
      '---\nname: custom-fastapi\ndescription: Enterprise FastAPI endpoints and validation\n---\nBody',
    )

    const agentsSkillDir = join(tmp, '.agents', 'skills', 'prisma-orm')
    mkdirSync(agentsSkillDir, { recursive: true })
    writeFileSync(
      join(agentsSkillDir, 'SKILL.md'),
      '---\nname: prisma-orm\ndescription: Prisma ORM database models and migrations\n---\nBody',
    )

    const scanned = scanInstalledSkills(tmp)
    assert.ok(scanned.has('custom-fastapi'))
    assert.equal(scanned.get('custom-fastapi')?.scope, 'project')
    assert.ok(scanned.has('prisma-orm'))
    assert.equal(scanned.get('prisma-orm')?.scope, 'project')

    const resFastapi = await executeSkillSearch(
      { query: 'fastapi', sources: ['installed'] },
      { cwd: tmp },
    )
    assert.ok(resFastapi.ok)
    const match = resFastapi.results.find((r) => r.skill === 'custom-fastapi')
    assert.ok(match, 'custom-fastapi must be discovered from .opencode/skills/')
    assert.equal(match.installed, true)
    assert.equal(match.source, 'installed')
    assert.equal(match.installCommand, null)
    assert.ok(match.path?.includes('custom-fastapi'))

    const resPrisma = await executeSkillSearch(
      { query: 'prisma', sources: ['installed'] },
      { cwd: tmp },
    )
    assert.ok(resPrisma.ok)
    const matchPrisma = resPrisma.results.find((r) => r.skill === 'prisma-orm')
    assert.ok(matchPrisma, 'prisma-orm must be discovered from .agents/skills/')
    assert.equal(matchPrisma.installed, true)
    assert.equal(matchPrisma.source, 'installed')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('executeSkillSearch rejects empty or blank query', async () => {
  const result = await executeSkillSearch({ query: '   ' })
  assert.equal(result.ok, false)
  assert.equal(result.count, 0)
  assert.ok(result.failures.length > 0)
})

test('executeSkillSearch bounds limit between 1 and 20', async () => {
  const result = await executeSkillSearch({ query: 'test', limit: 2, sources: ['installed'] })
  assert.equal(result.ok, true)
  assert.ok(result.count <= 2)
})

test('createV2SkillSearchDefinition exports compliant V2ToolDef', async () => {
  const def = createV2SkillSearchDefinition()
  assert.equal(def.name, 'pantheon_skill_search')
  assert.ok(def.description.length > 20)
  assert.ok(typeof def.input === 'object')
  assert.ok(typeof def.output === 'object')
  assert.equal(typeof def.execute, 'function')

  const res = (await def.execute({ query: 'test', sources: ['installed'] }, {})) as {
    output: unknown
  }
  assert.ok(res !== null && typeof res === 'object' && 'output' in res)
})

test('lexical scoring rejects word-internal substring false positives (B4 fix)', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-skill-lexical-'))
  try {
    const rateSkillDir = join(tmp, '.opencode', 'skills', 'rate-limiting-api')
    mkdirSync(rateSkillDir, { recursive: true })
    writeFileSync(
      join(rateSkillDir, 'SKILL.md'),
      '---\nname: rate-limiting-api\ndescription: Dynamic rate limiting and API quota management module\n---\nBody',
    )

    const res = await executeSkillSearch(
      { query: 'rate limiting api quota', sources: ['installed'] },
      { cwd: tmp },
    )
    assert.ok(res.ok)
    assert.ok(res.count > 0)
    // #1 match must be rate-limiting-api
    assert.equal(res.results[0]?.skill, 'rate-limiting-api')

    // False positives like codemap (which has "generates") or sandbox-stable must NOT be in results
    const codemapMatch = res.results.find((r) => r.skill === 'codemap')
    assert.equal(codemapMatch, undefined, 'codemap must not match "rate limiting" via "generates"')
    const sandboxMatch = res.results.find((r) => r.skill.startsWith('sandbox-'))
    assert.equal(sandboxMatch, undefined, 'sandbox-* must not match "rate limiting" via "migrate"')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('unrelated queries return empty results without low-confidence noise', async () => {
  const res = await executeSkillSearch({
    query: 'completely_unrelated_xyz_nonexistent_topic_404',
    sources: ['installed'],
  })
  assert.ok(res.ok)
  assert.equal(res.count, 0)
  assert.deepEqual(res.results, [])
})

test('createV2SkillSearchDefinition respects defaultDir when context directory is empty (B1/B3 fix)', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-skill-cwd-'))
  try {
    const customSkillDir = join(tmp, '.opencode', 'skills', 'special-domain-skill')
    mkdirSync(customSkillDir, { recursive: true })
    writeFileSync(
      join(customSkillDir, 'SKILL.md'),
      '---\nname: special-domain-skill\ndescription: Special domain workflow skill\n---\nBody',
    )

    // Injected defaultDir (e.g. host.location?.directory)
    const toolDef = createV2SkillSearchDefinition(tmp)
    const raw = (await toolDef.execute(
      { query: 'special domain workflow', sources: ['installed'] },
      {}, // Empty tool context
    )) as { output: string }

    const parsed = JSON.parse(raw.output) as { count: number; results: Array<{ skill: string }> }
    assert.ok(parsed.count > 0)
    assert.ok(parsed.results.some((r) => r.skill === 'special-domain-skill'))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

function writeSkill(dir: string, name: string, frontmatter: string): void {
  const d = join(dir, name)
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, 'SKILL.md'), `---\n${frontmatter}\n---\nBody`)
}

test('built-in skill paths resolve to real files even from an external cwd', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-skill-extcwd-'))
  const prev = process.cwd()
  try {
    process.chdir(tmp)
    const scanned = scanInstalledSkills(tmp)
    const rec = scanned.get('agent-coordination')
    assert.ok(rec, 'built-in agent-coordination present')
    assert.equal(rec.scope, 'internal')
    assert.ok(isAbsolute(rec.path), `path must be absolute: ${rec.path}`)
    assert.ok(existsSync(rec.path), `path must exist: ${rec.path}`)
  } finally {
    process.chdir(prev)
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('extractSkillMetadata supports YAML multi-line scalars', () => {
  const lit = '---\nname: a\ndescription: |\n  line one\n  line two\nother: x\n---\nB'
  assert.equal(extractSkillMetadata(lit, 'f').description, 'line one\nline two')
  const folded = '---\nname: b\ndescription: >\n  folded one\n  folded two\n---\nB'
  assert.equal(extractSkillMetadata(folded, 'f').description, 'folded one folded two')
  const strip = '---\nname: c\ndescription: >-\n  stripped\n  text\n---\nB'
  assert.equal(extractSkillMetadata(strip, 'f').description, 'stripped text')
  const litStrip = '---\nname: d\ndescription: |-\n  keep\n  lines\n---\nB'
  const m = extractSkillMetadata(litStrip, 'f')
  assert.equal(m.name, 'd')
  assert.equal(m.description, 'keep\nlines')
})

test('external tiers still run and merge when local hits >= limit', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-skill-merge-'))
  try {
    writeSkill(
      join(tmp, '.opencode', 'skills'),
      'docker-helper',
      'name: docker-helper\ndescription: Docker helper',
    )
    let called = 0
    const res = await executeSkillSearch(
      { query: 'docker', limit: 1, sources: ['installed', 'skills-sh'] },
      {
        cwd: tmp,
        searchExternal: async () => {
          called++
          return {
            ok: true,
            entries: [{ skill: 'owner/repo@docker', source: 'skills-sh', installs: 10 }],
            failures: [],
          }
        },
      },
    )
    assert.equal(called, 1, 'external search must run even when local hits >= limit')
    assert.equal(res.count, 1)
    // exact bare-name match "docker" (20) outranks "docker-helper" segment match (12)
    assert.equal(res.results[0]?.skill, 'owner/repo@docker')
    assert.equal(res.results[0]?.installed, false)
    assert.equal(res.results[0]?.installCommand, 'npx skills add owner/repo@docker -a opencode -y')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('external failures are reported without throwing', async () => {
  const res = await executeSkillSearch(
    { query: 'docker', sources: ['skills-sh'] },
    {
      searchExternal: async () => {
        throw new Error('boom')
      },
    },
  )
  assert.equal(res.ok, true)
  assert.ok(res.failures.some((f) => f.includes('boom')))
})

test('2-char queries (ui, ts) match locally and externally', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-skill-2char-'))
  try {
    writeSkill(join(tmp, '.agents', 'skills'), 'ui', 'name: ui\ndescription: UI components')
    writeSkill(join(tmp, '.agents', 'skills'), 'ts', 'name: ts\ndescription: TypeScript tips')
    const ui = await executeSkillSearch({ query: 'ui', sources: ['installed'] }, { cwd: tmp })
    assert.ok(ui.results.some((r) => r.skill === 'ui'))
    const ts = await executeSkillSearch({ query: 'ts', sources: ['installed'] }, { cwd: tmp })
    assert.ok(ts.results.some((r) => r.skill === 'ts'))
    const ext = await executeSkillSearch(
      { query: 'ui', sources: ['github'] },
      {
        cwd: tmp,
        searchExternal: async () => ({
          entries: [{ skill: 'o/r@ui-kit', source: 'github' }],
        }),
      },
    )
    assert.ok(ext.results.some((r) => r.skill === 'o/r@ui-kit'))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('global skill dirs (XDG opencode + ~/.agents) are scanned; project overrides global', () => {
  const home = mkdtempSync(join(tmpdir(), 'pantheon-skill-home-'))
  const proj = mkdtempSync(join(tmpdir(), 'pantheon-skill-proj-'))
  const prevHome = process.env.HOME
  const prevXdg = process.env.XDG_CONFIG_HOME
  try {
    process.env.HOME = home
    process.env.XDG_CONFIG_HOME = join(home, 'xdg')
    writeSkill(
      join(home, 'xdg', 'opencode', 'skills'),
      'xdg-skill',
      'name: xdg-skill\ndescription: From xdg',
    )
    writeSkill(
      join(home, '.agents', 'skills'),
      'home-skill',
      'name: home-skill\ndescription: From home',
    )
    writeSkill(join(home, '.agents', 'skills'), 'shared', 'name: shared\ndescription: global copy')
    writeSkill(join(proj, '.agents', 'skills'), 'shared', 'name: shared\ndescription: project copy')
    const scanned = scanInstalledSkills(proj)
    assert.equal(scanned.get('xdg-skill')?.scope, 'global')
    assert.equal(scanned.get('home-skill')?.scope, 'global')
    assert.equal(scanned.get('shared')?.scope, 'project')
    assert.equal(scanned.get('shared')?.description, 'project copy')
  } finally {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = prevXdg
    rmSync(home, { recursive: true, force: true })
    rmSync(proj, { recursive: true, force: true })
  }
})

test('installCommand is null for installed external hits and set for uninstalled ones', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-skill-install-'))
  try {
    writeSkill(join(tmp, '.opencode', 'skills'), 'pdf', 'name: pdf\ndescription: PDF tools')
    const res = await executeSkillSearch(
      { query: 'pdf docx', sources: ['anthropic'] },
      {
        cwd: tmp,
        searchExternal: async () => ({
          entries: [
            { skill: 'anthropics/skills@pdf', source: 'anthropic' },
            { skill: 'anthropics/skills@docx', source: 'anthropic' },
          ],
        }),
      },
    )
    const pdf = res.results.find((r) => r.skill === 'anthropics/skills@pdf')
    const docx = res.results.find((r) => r.skill === 'anthropics/skills@docx')
    assert.equal(pdf?.installed, true)
    assert.equal(pdf?.installCommand, null)
    assert.equal(docx?.installed, false)
    assert.equal(docx?.installCommand, 'npx skills add anthropics/skills@docx -a opencode -y')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('a skill merged in 2.13 still answers by its old name, unless the project has its own', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pantheon-skill-renamed-'))
  try {
    assert.equal(
      findInstalledSkill(scanInstalledSkills(tmp), 'Test-Slicing')?.id,
      'tdd-with-agents',
    )
    assert.equal(findInstalledSkill(scanInstalledSkills(tmp), 'session-goal'), undefined)
    const own = join(tmp, '.agents', 'skills', 'test-slicing')
    mkdirSync(own, { recursive: true })
    writeFileSync(join(own, 'SKILL.md'), '---\nname: test-slicing\n---\n# mine\n')
    assert.equal(findInstalledSkill(scanInstalledSkills(tmp), 'test-slicing')?.scope, 'project')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
