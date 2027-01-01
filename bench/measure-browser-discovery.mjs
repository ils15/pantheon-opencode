import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdir, mkdtemp, rm, stat, symlink, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [plugin, project, browser = '/usr/bin/chromium'] = process.argv.slice(2)
assert.ok(plugin && project, 'pass the Pantheon checkout and browser project paths')
await access(browser, constants.X_OK)
const { createBrowserLocator } = await import(
  pathToFileURL(resolve(plugin, 'src/pantheon/browser-discovery.ts'))
)
const files = execFileSync('git', ['ls-files', '-z'], { cwd: project, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
assert.ok(files.length > 32)
const scratch = await mkdtemp(join(tmpdir(), 'pantheon-browser-probes-'))
try {
  const primary = join(scratch, 'primary')
  const secondary = join(scratch, 'secondary')
  for (const dir of [primary, secondary]) {
    await mkdir(dir)
    await symlink(resolve(browser), join(dir, 'chromium'))
  }
  const env = [
    { PATH: [join(scratch, 'empty-a'), primary, secondary].join(delimiter) },
    { PATH: [join(scratch, 'empty-b'), secondary].join(delimiter) },
  ]
  let probes = 0
  const locate = createBrowserLocator(async (file) => {
    probes++
    try {
      await access(file, constants.X_OK)
      return (await stat(file)).isFile()
    } catch {
      return false
    }
  })
  const started = performance.now()
  for (let round = 0; round < 10; round++) {
    for (const [index, file] of files.entries()) {
      const selected = index % env.length
      assert.equal(
        await locate(`browser QA ${file}`, env[selected]),
        join(selected === 0 ? primary : secondary, 'chromium'),
      )
    }
  }
  const interleaved = probes
  await unlink(join(primary, 'chromium'))
  assert.equal(await locate('browser after removal', env[0]), join(secondary, 'chromium'))
  const invalidate = probes - interleaved
  const beforeBurst = probes
  const fresh = { PATH: [join(scratch, 'empty-c'), secondary].join(delimiter) }
  const results = await Promise.all(
    Array.from({ length: 8 }, () => locate('browser concurrent visual QA', fresh)),
  )
  assert.equal(new Set(results).size, 1)
  assert.equal(results[0], join(secondary, 'chromium'))
  console.log(
    JSON.stringify({
      files: files.length,
      interleavedRequests: files.length * 10,
      interleavedProbes: interleaved,
      invalidationProbes: invalidate,
      concurrentRequests: 8,
      concurrentProbes: probes - beforeBurst,
      wallMs: Math.round(performance.now() - started),
      discoveryProcesses: 0,
    }),
  )
} finally {
  await rm(scratch, { recursive: true, force: true })
}
