import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = join(ROOT, 'scripts/docs-check-commands.mjs')
const tempDirs = []

function makeTempRepo({
  version = '2.2.0',
  serverCommands = ['pantheon', 'pantheon-forge'],
  tuiCommands = ['pantheon-cockpit'],
  pageEn = '',
  pagePt = '',
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-commands-check-'))
  tempDirs.push(dir)
  mkdirSync(join(dir, 'src/plugins/tui/src'), { recursive: true })
  mkdirSync(join(dir, 'docs/reference'), { recursive: true })
  mkdirSync(join(dir, 'docs/pt-BR/reference'), { recursive: true })

  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'pantheon-opencode', version }))
  writeFileSync(
    join(dir, 'src/plugin.ts'),
    `const CANONICAL_SLASH_COMMANDS = [\n${serverCommands
      .map((name) => `  { name: '${name}', description: 'desc' },`)
      .join('\n')}\n]\n`,
  )
  writeFileSync(
    join(dir, 'src/plugins/tui/src/index.tsx'),
    `function PantheonSettingsCommandLayer() {\n  const cmds = [\n${tuiCommands
      .map((name) => `    { slash: { name: '${name}' } },`)
      .join('\n')}\n  ]\n}\n`,
  )
  writeFileSync(join(dir, 'docs/reference/commands.md'), pageEn)
  writeFileSync(join(dir, 'docs/pt-BR/reference/commands.md'), pagePt)
  for (const folder of ['docs/reference', 'docs/pt-BR/reference'])
    writeFileSync(join(dir, folder, 'tools.md'), '')
  return dir
}

const VALID_BODY = `
<!-- pantheon:docs-version v2.2 -->
Uses /pantheon, /pantheon-forge, /pantheon-cockpit,
ast_search, ast_rewrite, hashline_edit, pantheon_step_ledger,
pantheon_review_verdict, pantheon_agent_forge, memory_search.
`

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('scripts/docs-check-commands.mjs', () => {
  test('passes on synchronized EN and pt-BR pages', async () => {
    const { checkCommandDocs } = await import(SCRIPT)
    const dir = makeTempRepo({ pageEn: VALID_BODY, pagePt: VALID_BODY })
    const result = checkCommandDocs(dir)
    assert.deepEqual(result.findings, [])
    assert.deepEqual(result.discoveredCommands.sort(), [
      'pantheon',
      'pantheon-cockpit',
      'pantheon-forge',
    ])
  })

  test('fails when package.json minor version advances without a page review', async () => {
    const { checkCommandDocs } = await import(SCRIPT)
    const dir = makeTempRepo({
      version: '2.3.0',
      pageEn: VALID_BODY,
      pagePt: VALID_BODY,
    })
    const result = checkCommandDocs(dir)
    assert.ok(result.findings.some((f) => /docs-version v2\.3/.test(f)))
  })

  test('fails when a new server or TUI slash command is missing from either page', async () => {
    const { checkCommandDocs } = await import(SCRIPT)
    const dir = makeTempRepo({
      serverCommands: ['pantheon', 'pantheon-forge', 'pantheon-new-cmd'],
      tuiCommands: ['pantheon-cockpit'],
      pageEn: `${VALID_BODY}\n/pantheon-new-cmd`,
      pagePt: VALID_BODY,
    })
    const result = checkCommandDocs(dir)
    assert.ok(result.findings.some((f) => f.includes('pt-BR') && f.includes('/pantheon-new-cmd')))
  })

  test('fails when obsolete PASS_WITH_NOTES verdict marker appears', async () => {
    const { checkCommandDocs } = await import(SCRIPT)
    const dir = makeTempRepo({
      pageEn: `${VALID_BODY}\nVerdict: PASS_WITH_NOTES`,
      pagePt: VALID_BODY,
    })
    const result = checkCommandDocs(dir)
    assert.ok(result.findings.some((f) => f.includes('PASS_WITH_NOTES')))
  })

  test('the repository pages pass the check', () => {
    const output = execFileSync(process.execPath, [SCRIPT], { cwd: ROOT, encoding: 'utf8' })
    assert.match(output, /docs:check-commands OK/)
  })
})
