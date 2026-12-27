/**
 * Pantheon's team in a conversation `@zeus` does not lead, on a REAL host.
 *
 * OpenCode opens in `build`. Until 2.13.1 every worker started from there was
 * refused, and one agent did all the work. The unit tests cover the rule; this
 * proves the host gives it what it needs, and that a worker still starts none.
 *
 * Which binary and package it uses: see scripted-host.mjs.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { assertExpectedHost, poll, skip, withScriptedHost } from './scripted-host.mjs'

const ledger = (input) => ({
  name: 'pantheon_step_ledger',
  path: 'pantheon.step_ledger',
  input,
})
const subagent = (agent, prompt) => ({
  name: 'subagent',
  input: { agent, description: 'work', prompt },
})

const textOf = ({ content }) => (typeof content === 'string' ? content : JSON.stringify(content))
/** Tool results of the conversation, each as the model got it. */
const resultsOf = (messages) => messages.filter(({ role }) => role === 'tool').map(textOf)
/** Escaped or not, however many times the host wrapped it. */
const plain = (text) => text.replaceAll('\\', '')

/**
 * A model for a lead and its workers. The lead makes the calls of `turns`, one
 * list per turn. A worker is known by `JOB <name>` in its request, which also
 * quotes what the user asked the lead, so only a request that opens with `LEAD`
 * is the lead's.
 */
function script(turns, worker) {
  const seen = { lead: [], workers: new Map() }
  const reply = ({ messages, tools }) => {
    if (tools.length === 0) return undefined
    const request = messages
      .filter(({ role }) => role === 'user')
      .map(textOf)
      .join('\n')
    const results = resultsOf(messages)
    const job = /JOB (\w+)/.exec(request)?.[1]
    if (!request.startsWith('LEAD')) {
      if (job === undefined) return undefined
      seen.workers.set(job, { tools, results, request })
      return worker?.({ job, results, tools })
    }
    if (results.length >= seen.lead.length) seen.lead = results
    const done = messages.filter(({ tool_calls }) => tool_calls?.length > 0).length
    return typeof turns[done] === 'function' ? turns[done](results) : turns[done]
  }
  return { seen, reply }
}

const git = (project, ...args) =>
  spawnSync('git', args, { cwd: project, encoding: 'utf8' }).stdout.trim()

async function lead({ request, open }, agent, seen, results) {
  const session = await open(agent)
  await request('POST', `${session}/prompt`, { text: 'LEAD the work' })
  await poll(async () => (seen.lead.length >= results ? true : undefined))
  assert.ok(seen.lead.length >= results, `the lead got ${seen.lead.length} of ${results} results`)
  return session
}

const project = { files: { 'app.js': 'export const app = 1\n' }, git: true }

/** Writes its own file, checks it, and closes the step. */
const builds =
  (nested) =>
  ({ job, results }) =>
    [
      [{ name: 'write', input: { path: `${job}.js`, content: `export const ${job} = 1\n` } }],
      [{ name: 'shell', input: { command: `node --check ${job}.js` } }],
      nested,
      [
        ledger({
          action: 'record_mutation',
          stepKey: job,
          files: [`${job}.js`],
        }),
      ],
      [
        ledger({
          action: 'record_verification',
          stepKey: job,
          command: `node --check ${job}.js`,
          exitCode: 0,
        }),
      ],
      [ledger({ action: 'complete_step', stepKey: job })],
    ].filter(Boolean)[results.length]

test('the host is the expected version', { skip }, assertExpectedHost)

describe('the team works when @zeus does not lead', { concurrency: 2 }, () => {
  test('build starts two step workers at once and joins what they made', { skip }, async () => {
    const init = (stepKey, agent) =>
      ledger({
        action: 'init_step',
        stepKey,
        objective: `JOB ${stepKey}`,
        agent,
        ownedFiles: [`${stepKey}.js`],
      })
    const spawn = (stepKey, baseAgent) =>
      ledger({ action: 'spawn_ephemeral', stepKey, objective: `JOB ${stepKey}`, baseAgent })
    const token = (text) => /MERGE-[\w-]+/.exec(text)?.[0]
    const merge = (stepKey, extra) =>
      ledger({ action: 'merge_ephemeral', stepKey, allowUnreviewed: true, ...extra })
    const nested = [
      ledger({ action: 'spawn_ephemeral', stepKey: 'nested', objective: 'x', baseAgent: 'apollo' }),
    ]
    const { seen, reply } = script(
      [
        [init('one', 'brontes'), init('two', 'aphrodite')],
        [spawn('one', 'brontes'), spawn('two', 'aphrodite')],
        [merge('one', { mode: 'preview' })],
        (results) => [merge('one', { mode: 'apply', confirmToken: token(results.at(-1)) })],
      ],
      builds(nested),
    )
    await withScriptedHost({ ...project, reply }, async (host) => {
      await lead(host, 'build', seen, 6)
      const context = JSON.stringify(seen.lead)
      assert.doesNotMatch(context, /delegation_denied|cannotLaunch/)
      const branches = git(host.project, 'branch', '--list', 'pantheon/*')
      assert.match(branches, /pantheon\/eph\/two/, context)
      assert.equal(
        git(host.project, 'show', 'pantheon/eph/two:two.js'),
        'export const two = 1',
        context,
      )
      assert.ok(existsSync(join(host.project, 'one.js')), context)
      assert.equal(
        readFileSync(join(host.project, 'one.js'), 'utf8').trim(),
        'export const one = 1',
      )
      // Each worker asked for another one.
      assert.match(plain(seen.workers.get('one').results[2]), /"error":"worker_depth"/)
      assert.match(plain(seen.workers.get('two').results[2]), /"error":"delegation_denied"/)
    })
  })

  test('build starts a specialist with the subagent tool, and it starts none', {
    skip,
  }, async () => {
    const { seen, reply } = script([[subagent('brontes', 'JOB native')]], ({ results }) =>
      results.length === 0
        ? [{ name: 'write', input: { path: 'native.js', content: 'export const n = 1\n' } }]
        : undefined,
    )
    await withScriptedHost({ ...project, reply }, async (host) => {
      await lead(host, 'build', seen, 1)
      assert.doesNotMatch(seen.lead[0], /permission\.rejected/)
      const wrote = await poll(async () =>
        existsSync(join(host.project, 'native.js')) ? true : undefined,
      )
      assert.ok(wrote, seen.lead[0])
      assert.ok(!seen.workers.get('native').tools.includes('subagent'))
    })
  })

  test('plan has someone read, and nobody write', { skip }, async () => {
    const { seen, reply } = script([
      [ledger({ action: 'init_step', stepKey: 's', objective: 'JOB s', agent: 'brontes' })],
      [
        ledger({
          action: 'spawn_ephemeral',
          stepKey: 's',
          objective: 'JOB s',
          baseAgent: 'brontes',
        }),
      ],
      [subagent('brontes', 'JOB writer')],
      [subagent('apollo', 'JOB reader')],
    ])
    await withScriptedHost({ ...project, reply }, async (host) => {
      await lead(host, 'plan', seen, 4)
      const [planned, step, native, reader] = seen.lead.map(plain)
      assert.match(planned, /"cannotLaunch":"@plan does not edit files/)
      assert.match(step, /"error":"delegation_denied"/)
      assert.match(native, /permission\.rejected.*@plan does not edit files/)
      assert.doesNotMatch(reader, /permission\.rejected/)
      assert.deepEqual([...seen.workers.keys()], ['reader'])
    })
  })

  test("a child of OpenCode's own agent starts no worker", { skip }, async () => {
    const { seen, reply } = script([[subagent('general', 'JOB child')]], ({ results }) =>
      results.length === 0
        ? [
            ledger({
              action: 'spawn_ephemeral',
              stepKey: 'c',
              objective: 'x',
              baseAgent: 'brontes',
            }),
          ]
        : undefined,
    )
    await withScriptedHost({ ...project, reply }, async (host) => {
      await lead(host, 'build', seen, 1)
      const answer = await poll(async () => seen.workers.get('child')?.results[0])
      assert.match(plain(answer ?? ''), /"error":"delegation_denied".*Only the main conversation/)
    })
  })

  test('the user can forbid one specialist to build', { skip }, async () => {
    const step = (stepKey, baseAgent) =>
      ledger({ action: 'spawn_ephemeral', stepKey, objective: 'JOB no', baseAgent })
    const { seen, reply } = script([[step('d', 'demeter')], [step('a', 'aphrodite')]])
    const permissions = [
      { action: 'subagent', resource: 'demeter', effect: 'deny' },
      { action: 'subagent', resource: 'aphrodite', effect: 'ask' },
    ]
    await withScriptedHost({ ...project, reply, config: { permissions } }, async (host) => {
      await lead(host, 'build', seen, 2)
      assert.match(plain(seen.lead[0]), /"error":"delegation_denied".*do not let @build/)
      assert.match(plain(seen.lead[1]), /"error":"delegation_denied".*`subagent` tool/)
      assert.equal(seen.workers.size, 0)
    })
  })

  test('a Pantheon command typed in build is led by @zeus', { skip }, async () => {
    const { reply } = script([])
    await withScriptedHost({ ...project, reply }, async ({ request, open }) => {
      const session = await open()
      await request('POST', `${session}/command`, { name: 'pantheon-teamwork', text: 'a page' })
      const agent = await poll(async () => (await request('GET', session)).data.agent)
      assert.equal(agent, 'zeus')
    })
  })
})
