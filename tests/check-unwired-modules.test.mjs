import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { checkUnwired, findUnwiredModules } from '../scripts/check-unwired-modules.mjs'

test('only modules that no entry point reaches are reported', () => {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-unwired-'))
  try {
    const files = {
      'src/plugin.ts': "import { a } from './pantheon/a.ts'\nawait import('./pantheon/lazy.js')\n",
      'src/pantheon/a.ts': "export { b } from './b'\n",
      'src/pantheon/b.ts': 'export const b = 1\n',
      'src/pantheon/lazy.ts': 'export {}\n',
      'src/pantheon/by-script.ts': 'export {}\n',
      'src/pantheon/types.d.ts': 'export {}\n',
      'scripts/tool.mjs': "import '../src/pantheon/by-script.ts'\n",
      // Two orphans importing each other are still orphans, and a test does not count as use.
      'src/pantheon/x.ts': "import './y.ts'\n",
      'src/pantheon/y.ts': "import './x.ts'\n",
      'tests/x.test.ts': "import '../src/pantheon/x.ts'\n",
    }
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    assert.deepEqual(findUnwiredModules(root, ['src/plugin.ts']), [
      'src/pantheon/x.ts',
      'src/pantheon/y.ts',
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the ratchet fails on a new orphan and on a stale entry', () => {
  assert.deepEqual(checkUnwired(['a.ts'], ['a.ts']), [])
  assert.match(checkUnwired(['a.ts', 'new.ts'], ['a.ts']).join(), /^new\.ts: nothing shipped/)
  assert.match(checkUnwired([], ['a.ts']).join(), /^a\.ts: now wired or deleted/)
})
