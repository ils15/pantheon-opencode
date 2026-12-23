import { strict as assert } from 'node:assert'
import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { createAstTools } from '../../src/pantheon/ast-tools.ts'
import { createHashlineEditTool } from '../../src/pantheon/hashline/tool.ts'
import { hashTag } from '../../src/pantheon/hashline/xxhash.ts'

// "// caf\xE9" in Latin-1: the last byte is not valid UTF-8.
const LATIN1 = Buffer.from('// caf\xe9\nfoo(1)\n', 'latin1')

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'edit-integrity-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function hashline(file: string): Promise<string> {
  const ref = `2#${hashTag('foo(1)', 2)}`
  const result = await createHashlineEditTool(dir).execute(
    { file, edits: [{ op: 'replace', ref, lines: ['foo(2)'] }] },
    { sessionID: 'ses_1', directory: dir },
  )
  return typeof result === 'string' ? result : result.output
}

async function rewrite(): Promise<Record<string, unknown>> {
  const tool = createAstTools(dir).find((candidate) => candidate.name === 'ast_rewrite')
  assert.ok(tool)
  const result = await tool.execute(
    { pattern: 'foo($A)', replacement: 'bar($A)' },
    { directory: dir },
  )
  return JSON.parse(result.output) as Record<string, unknown>
}

describe('edits keep the rest of the file intact', () => {
  it('hashline_edit refuses a file that is not UTF-8', async () => {
    writeFileSync(join(dir, 'a.js'), LATIN1)
    assert.match(await hashline('a.js'), /not valid UTF-8/)
    assert.deepEqual(readFileSync(join(dir, 'a.js')), LATIN1)
  })

  it('ast_rewrite skips and reports a file that is not UTF-8, and rewrites the others', async () => {
    writeFileSync(join(dir, 'a.js'), LATIN1)
    writeFileSync(join(dir, 'b.js'), 'foo(1)\n')
    const result = await rewrite()
    assert.equal(result.ok, true)
    assert.deepEqual(result.filesModified, ['b.js'])
    assert.deepEqual(result.skippedNotUtf8, ['a.js'])
    assert.equal(result.replacements, 1)
    assert.deepEqual(readFileSync(join(dir, 'a.js')), LATIN1)
  })

  it('ast_rewrite fails when every match is in a file it cannot decode', async () => {
    writeFileSync(join(dir, 'a.js'), LATIN1)
    const result = await rewrite()
    assert.equal(result.ok, false)
    assert.match(String(result.error), /not valid UTF-8/)
  })

  it('keeps a byte order mark and non-ASCII text', async () => {
    writeFileSync(join(dir, 'a.js'), '\ufeff// café\nfoo(1)\n')
    await hashline('a.js')
    assert.equal(readFileSync(join(dir, 'a.js'), 'utf8'), '\ufeff// café\nfoo(2)\n')
  })

  it('hashline_edit keeps the file mode', { skip: process.platform === 'win32' }, async () => {
    const file = join(dir, 'run.js')
    writeFileSync(file, '// a\nfoo(1)\n')
    chmodSync(file, 0o775)
    await hashline('run.js')
    assert.equal(statSync(file).mode & 0o7777, 0o775)
    assert.deepEqual(readdirSync(dir), ['run.js'])
  })

  it('hashline_edit writes through a symlink instead of replacing it', {
    skip: process.platform === 'win32',
  }, async () => {
    writeFileSync(join(dir, 'real.js'), '// a\nfoo(1)\n')
    symlinkSync('real.js', join(dir, 'link.js'))
    await hashline('link.js')
    assert.equal(lstatSync(join(dir, 'link.js')).isSymbolicLink(), true)
    assert.equal(readFileSync(join(dir, 'real.js'), 'utf8'), '// a\nfoo(2)\n')
  })

  it('hashline_edit refuses a relative symlink that leaves the worktree', {
    skip: process.platform === 'win32',
  }, async () => {
    const outside = mkdtempSync(join(tmpdir(), 'edit-integrity-out-'))
    try {
      writeFileSync(join(outside, 'o.js'), '// a\nfoo(1)\n')
      symlinkSync(join(outside, 'o.js'), join(dir, 'link.js'))
      assert.match(await hashline('link.js'), /containment denied/)
      assert.equal(readFileSync(join(outside, 'o.js'), 'utf8'), '// a\nfoo(1)\n')
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })
})
