import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { validateCodeModeManifest } from '../scripts/doctor.mjs'

function fixture(t, entries = 1) {
  const dir = join(tmpdir(), `pantheon-doctor-${process.pid}-${Date.now()}-${Math.random()}`)
  mkdirSync(dir, { recursive: true })
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const scripts = {}
  for (let index = 0; index < entries; index += 1) {
    const name = `script-${index}.py`
    const content = `print(${index})\n`
    writeFileSync(join(dir, name), content)
    scripts[name] = createHash('sha256').update(content).digest('hex')
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ version: 1, scripts }))
  return { dir, scripts }
}

function writeManifest(dir, data) {
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(data))
}

test('doctor manifest validator exports the required checks', () => {
  assert.equal(typeof validateCodeModeManifest, 'function')
})

test('doctor rejects malformed manifest data', () => {
  assert.equal(validateCodeModeManifest('/tmp/code-mode-does-not-exist').ok, false)
})

test('test_doctor_manifest_16_16', (t) => {
  const { dir } = fixture(t, 16)
  assert.deepEqual(validateCodeModeManifest(dir), { ok: true, count: 16, total: 16 })
})

test('test_doctor_manifest_missing_exits_nonzero', (t) => {
  const { dir } = fixture(t)
  rmSync(join(dir, 'manifest.json'))
  assert.equal(validateCodeModeManifest(dir).ok, false)
})

test('test_doctor_manifest_malformed_json_exits_nonzero', (t) => {
  const { dir } = fixture(t)
  writeFileSync(join(dir, 'manifest.json'), '{not json')
  assert.equal(validateCodeModeManifest(dir).ok, false)
})

test('test_doctor_manifest_invalid_version_exits_nonzero', (t) => {
  const { dir, scripts } = fixture(t)
  writeManifest(dir, { version: 2, scripts })
  assert.match(validateCodeModeManifest(dir).message, /version must be 1/)
})

test('test_doctor_manifest_invalid_digest_type_exits_nonzero', (t) => {
  const { dir } = fixture(t)
  writeManifest(dir, { version: 1, scripts: { 'script-0.py': 42 } })
  assert.match(validateCodeModeManifest(dir).message, /invalid digest/)
})

test('test_doctor_manifest_invalid_digest_length_exits_nonzero', (t) => {
  const { dir } = fixture(t)
  writeManifest(dir, { version: 1, scripts: { 'script-0.py': 'a' } })
  assert.match(validateCodeModeManifest(dir).message, /invalid digest/)
})

test('test_doctor_manifest_mismatch_exits_nonzero', (t) => {
  const { dir, scripts } = fixture(t)
  scripts['script-0.py'] = 'a'.repeat(64)
  writeManifest(dir, { version: 1, scripts })
  assert.match(validateCodeModeManifest(dir).message, /mismatch/)
})

test('test_doctor_manifest_missing_script_exits_nonzero', (t) => {
  const { dir, scripts } = fixture(t)
  scripts['missing.py'] = 'a'.repeat(64)
  writeManifest(dir, { version: 1, scripts })
  assert.match(validateCodeModeManifest(dir).message, /missing\.py/)
})

test('test_doctor_manifest_reports_divergent_names', (t) => {
  const { dir, scripts } = fixture(t)
  scripts['script-0.py'] = 'a'.repeat(64)
  writeManifest(dir, { version: 1, scripts })
  assert.match(validateCodeModeManifest(dir).message, /script-0\.py/)
})

test('test_doctor_manifest_extra_unlisted_script_exits_nonzero', (t) => {
  const { dir, scripts } = fixture(t)
  writeFileSync(join(dir, 'extra.sh'), '#!/bin/sh\n')
  writeManifest(dir, { version: 1, scripts })
  assert.match(validateCodeModeManifest(dir).message, /extra\.sh/)
})

test('doctor ignores local eval scripts outside the runtime manifest', (t) => {
  const { dir } = fixture(t)
  writeFileSync(join(dir, 'eval-local.py'), 'print("local eval")\n')
  assert.deepEqual(validateCodeModeManifest(dir), { ok: true, count: 1, total: 1 })
})

test('doctor accepts a project with no code-mode script, and warns about an unapproved one', (t) => {
  const { dir } = fixture(t)
  const run = (project) => {
    const doctor = join(import.meta.dirname, '..', 'scripts', 'doctor.mjs')
    const home = join(dir, 'home')
    mkdirSync(home, { recursive: true })
    const { stdout } = spawnSync(process.execPath, [doctor, '--profile=lite', '--verbose'], {
      cwd: project,
      encoding: 'utf8',
      env: { ...process.env, HOME: home, PANTHEON_HOME: home, PANTHEON_PROJECT: project },
    })
    return stdout.split('F.2 Code-Mode Scripts')[1].split('H2 Installed Version')[0]
  }
  const project = join(dir, 'project')
  const codeMode = join(project, '.pantheon', 'code-mode')
  mkdirSync(project)
  assert.match(run(project), /No code-mode scripts in this project/)
  mkdirSync(codeMode, { recursive: true })
  writeFileSync(join(codeMode, 'report.mjs'), 'console.log(1)\n')
  assert.match(run(project), /⚠️ Code-mode manifest missing.*approve_code_script/)
  assert.doesNotMatch(run(project), /❌/)
})
