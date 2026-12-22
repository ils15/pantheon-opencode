#!/usr/bin/env node
/**
 * Run each TypeScript test file in its own `tsx` process, several at a time.
 *
 * Every file still gets a fresh process, as in the shell loop this replaces.
 * Output is buffered per file so parallel runs never interleave, and all files
 * run even after a failure. Matching zero files is an error, not a pass.
 *
 * Usage: node scripts/run-ts-tests.mjs <glob>...
 */
import { spawn } from 'node:child_process'
import { globSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const TSX = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs')

/** Needs the `import` export condition; see the header of the file itself. */
const IMPORT_CONDITION = 'tests/pantheon/plugin-contract.test.ts'

/** Resolve with `null` on success, else a short reason. Never rejects. */
function runFile(file) {
  return new Promise((done) => {
    const env = { ...process.env }
    if (file === IMPORT_CONDITION) {
      env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --conditions=import`.trim()
    }
    const child = spawn(process.execPath, [TSX, file], { cwd: ROOT, env })
    const chunks = []
    child.stdout.on('data', (chunk) => chunks.push(chunk))
    child.stderr.on('data', (chunk) => chunks.push(chunk))
    const finish = (failure) => {
      process.stdout.write(`\n${failure === null ? 'ok' : 'FAIL'} ${file}\n`)
      process.stdout.write(Buffer.concat(chunks))
      done(failure)
    }
    child.once('error', (error) => finish(error.message))
    child.once('close', (code, signal) => finish(code === 0 ? null : (signal ?? `exit ${code}`)))
  })
}

const globs = process.argv.slice(2)
const files = [...new Set(globs.flatMap((glob) => globSync(glob, { cwd: ROOT })))].sort()
if (files.length === 0) {
  console.error(`run-ts-tests: matched 0 test files (${globs.join(' ')}) — refusing to pass.`)
  process.exit(1)
}

const queue = [...files]
const failures = []
async function worker() {
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    const failure = await runFile(file)
    if (failure !== null) failures.push(`${file} (${failure})`)
  }
}
await Promise.all(Array.from({ length: Math.min(availableParallelism(), files.length) }, worker))

console.log(`\nrun-ts-tests: ${files.length - failures.length} passed, ${failures.length} failed`)
for (const failure of failures.sort()) console.error(`  ${failure}`)
if (failures.length > 0) process.exitCode = 1
