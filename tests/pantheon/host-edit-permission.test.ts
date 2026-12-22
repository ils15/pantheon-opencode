import { strict as assert } from 'node:assert'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { hashTag } from '../../src/pantheon/hashline/xxhash.ts'
import {
  createEditPermissionGate,
  type PermissionAssert,
} from '../../src/pantheon/host-edit-permission.ts'
import { createV2ToolDefinitions, type V2ToolResult } from '../../src/pantheon/tools.ts'

const ORIGINAL = '// a\nfoo(1)\n'
const CONTEXT = { sessionID: 'ses_1', messageID: 'msg_1', id: 'call_1', agent: 'brontes' }
const ORIGIN = {
  sessionID: 'ses_1',
  agent: 'brontes',
  source: { type: 'tool', messageID: 'msg_1', id: 'call_1' },
}

let root: string
let base: string
let requests: Record<string, unknown>[]

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'host-edit-permission-')))
  base = join(root, 'proj')
  mkdirSync(join(base, 'sub'), { recursive: true })
  writeFileSync(join(base, 'a.js'), ORIGINAL)
  writeFileSync(join(base, 'sub', 'b.js'), ORIGINAL)
  writeFileSync(join(root, 'out.js'), ORIGINAL)
  requests = []
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

const record: PermissionAssert = async (request) => {
  requests.push(request)
}

function call(
  name: string,
  input: Record<string, unknown>,
  permission: PermissionAssert | undefined,
): Promise<V2ToolResult> {
  const tool = createV2ToolDefinitions(
    undefined,
    { editPermission: createEditPermissionGate(permission) },
    undefined,
    base,
  ).find((definition) => definition.name === name)
  assert.ok(tool)
  return tool.execute(input, CONTEXT)
}

function hashline(file: string, permission: PermissionAssert | undefined): Promise<V2ToolResult> {
  const ref = `2#${hashTag('foo(1)', 2)}`
  return call(
    'hashline_edit',
    { file, edits: [{ op: 'replace', ref, lines: ['foo(2)'] }] },
    permission,
  )
}

function rewrite(permission: PermissionAssert | undefined, dryRun = false): Promise<V2ToolResult> {
  return call('ast_rewrite', { pattern: 'foo($A)', replacement: 'bar($A)', dryRun }, permission)
}

const read = (...path: string[]): string => readFileSync(join(root, ...path), 'utf8')

describe('host edit permission', () => {
  it('hashline_edit sends the same request as the native edit tool', async () => {
    await hashline('sub/b.js', record)
    assert.deepEqual(requests, [
      { ...ORIGIN, action: 'edit', resources: ['sub/b.js'], save: ['*'] },
    ])
    assert.equal(read('proj', 'sub', 'b.js'), '// a\nfoo(2)\n')
  })

  it('a file outside the workspace also needs external_directory', async () => {
    await hashline(join(root, 'out.js'), record)
    assert.deepEqual(
      requests.map(({ action, resources }) => ({ action, resources })),
      [
        { action: 'external_directory', resources: [`${root}/*`] },
        { action: 'edit', resources: [`${root}/out.js`] },
      ],
    )
  })

  it('a symlink is checked under its own name and its target', async () => {
    symlinkSync(join(root, 'out.js'), join(base, 'link.js'))
    await hashline(join(base, 'link.js'), record)
    assert.deepEqual(
      requests.map(({ action, resources }) => ({ action, resources })),
      [
        { action: 'external_directory', resources: [`${root}/*`] },
        { action: 'edit', resources: [`${root}/out.js`, 'link.js'] },
      ],
    )
  })

  it('a denial leaves the file untouched and reaches the host as the same error', async () => {
    const denial = new Error('Permission denied: edit')
    const deny: PermissionAssert = async () => {
      throw denial
    }
    await assert.rejects(hashline('a.js', deny), (error) => error === denial)
    await assert.rejects(rewrite(deny), (error) => error === denial)
    assert.equal(read('proj', 'a.js'), ORIGINAL)
    assert.equal(read('proj', 'sub', 'b.js'), ORIGINAL)
  })

  it('ast_rewrite asks once for every file it will write', async () => {
    writeFileSync(join(base, 'unrelated.js'), 'other()\n')
    await rewrite(record)
    assert.equal(requests.length, 1)
    assert.deepEqual([...((requests[0]?.resources ?? []) as string[])].sort(), ['a.js', 'sub/b.js'])
    assert.equal(read('proj', 'sub', 'b.js'), '// a\nbar(1)\n')
  })

  it('ast_rewrite keeps changes made while the approval was pending', async () => {
    await rewrite(async () => {
      writeFileSync(join(base, 'a.js'), '// newer\nfoo(1)\n')
    })
    assert.equal(read('proj', 'a.js'), '// newer\nbar(1)\n')
  })

  it('a dry run writes nothing and asks nothing', async () => {
    await rewrite(record, true)
    assert.deepEqual(requests, [])
    assert.equal(read('proj', 'a.js'), ORIGINAL)
  })

  it('refuses to write when the host has no permission API', async () => {
    await assert.rejects(hashline('a.js', undefined), /no permission API/)
    await assert.rejects(rewrite(undefined), /no permission API/)
    assert.equal(read('proj', 'a.js'), ORIGINAL)
  })
})
