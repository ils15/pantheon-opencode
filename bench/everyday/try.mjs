/** Proves the checks for free: `node try.mjs [task] [--untouched] [--shots folder] [--dir a finished folder]`. */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { EVERYDAY_TASKS } from './tasks.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { untouched: { type: 'boolean' }, shots: { type: 'string' }, dir: { type: 'string' } },
})
for (const task of EVERYDAY_TASKS.filter(
  (t) => !positionals.length || positionals.includes(t.id),
)) {
  const dir = values.dir ? resolve(values.dir) : mkdtempSync(join(tmpdir(), `prove-${task.id}-`))
  const shots = values.shots && join(resolve(values.shots), task.id)
  if (shots) mkdirSync(shots, { recursive: true })
  if (!values.dir) {
    task.prepare(dir)
    if (!values.untouched) task.solution(dir)
  }
  const items = await task.check(dir, { shots })
  console.log(
    `${task.id}: ${items.filter((i) => i.ok).length}/${items.length}, ${items.length && items.every((i) => i.ok || !i.essential) ? 'usable' : 'NOT usable'}`,
  )
  for (const i of items)
    if (!i.ok || positionals.length)
      console.log(`  ${i.ok ? 'ok  ' : 'FAIL'} ${i.essential ? '*' : ' '} ${i.id} ${i.why ?? ''}`)
  if (!values.dir) rmSync(dir, { recursive: true, force: true })
}
