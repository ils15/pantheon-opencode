#!/usr/bin/env node
/**
 * Does the team earn its cost? Runs the same tasks on several setups with
 * the same model, judges each result by running it, and stops at a spending cap.
 *
 * THIS CALLS PAID MODELS, through whatever account the local `opencode` is
 * signed in to. It never runs in CI and refuses to start without --max-usd.
 *
 * Usage:
 *   node bench/bin/compare.mjs --model <provider/model> --max-usd <n>
 *     [--arm team=. --arm short=<other checkout> --arm single=none]
 *     [--set small|large|everyday | --tasks-file tasks.mjs] [--diffs folder] [--config opencode.json] [--rounds 2] [--tasks label,cursor] [--price in,out,cached] [--minutes 15] [--keep folder] [--plan]
 *
 * An arm is a name and the checkout whose plugin it loads; `none` is OpenCode
 * alone with its own `build` agent. --plan prints the runs and calls nothing.
 * --set large runs the five tasks on a 32-file shop instead of the ten small ones.
 * --set everyday runs six jobs for one invented bakery: logo, site, API, panel, app and a
 * later change. Each is a checklist, scored by using the result; the page checks need
 * BENCH_BROWSER, a module whose default export launches a Chromium.
 * --keep saves what each run delivered, with pictures of the screens.
 * --tasks-file runs the array of tasks a module exports, for scenarios kept out of this repo.
 * --diffs saves what each run changed.
 * --config adds a base OpenCode config, for a provider declared by hand.
 * --decisions opencode-go-jev/jev-1.16 turns that decision model on for the arms with Pantheon.
 * Agents can read outside their sandbox. Keep this folder and its answers out of the
 * checkouts you compare: remove `bench/` and `tests/` from those copies first.
 * --price (US$ per million tokens) is needed when the host has no price for the
 * model: without a cost there is no cap.
 */

import { execFileSync, spawn } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EVERYDAY_TASKS } from '../everyday/tasks.mjs'
import { COMPARE_TASKS } from '../fixtures/compare-tasks.mjs'
import { LARGE_TASKS } from '../fixtures/compare-tasks-large.mjs'
import { median } from '../lib/aggregate.mjs'
import { assertNoSecrets } from '../lib/redact.mjs'
import { extractSessionId, parseEvents, resolveBenchEnv } from '../lib/runner.mjs'

const SETS = { small: COMPARE_TASKS, large: LARGE_TASKS, everyday: EVERYDAY_TASKS }
const CHECK_LIMIT_MS = 60_000
/** A checklist opens servers and browsers, item by item, each with a limit of its own. */
const CHECKLIST_LIMIT_MS = 8 * 60_000
const POLL_MS = 2_000
const RESULTS = resolve(import.meta.dirname, '..', 'results')

export function parseCompareArgs(argv) {
  const options = {
    arms: [],
    rounds: 2,
    set: 'small',
    tasksFile: null,
    diffs: null,
    tasks: null,
    model: null,
    maxUsd: null,
    price: null,
    minutes: 15,
    keep: null,
    plan: false,
  }
  const number = (value, name, ok) => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed) || !ok(parsed)) throw new Error(`${name}: "${value}" is not valid`)
    return parsed
  }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--plan') {
      options.plan = true
      continue
    }
    const value = argv[++i]
    if (value === undefined) throw new Error(`${flag} needs a value`)
    if (flag === '--model') options.model = value
    else if (flag === '--max-usd') options.maxUsd = number(value, flag, (n) => n > 0)
    else if (flag === '--rounds')
      options.rounds = number(value, flag, (n) => Number.isInteger(n) && n > 0)
    else if (flag === '--config') options.config = JSON.parse(readFileSync(value, 'utf8'))
    else if (flag === '--decisions') {
      const [provider, decisionModel] = value.split(/\/(.*)/)
      if (!decisionModel) throw new Error('--decisions needs provider/model')
      options.decisions = { provider, model: decisionModel }
    } else if (flag === '--set') {
      if (!Object.hasOwn(SETS, value))
        throw new Error(`--set: "${value}" is not ${Object.keys(SETS).join(', ')}`)
      options.set = value
    } else if (flag === '--tasks-file') options.tasksFile = resolve(value)
    else if (flag === '--diffs') options.diffs = resolve(value)
    else if (flag === '--keep') options.keep = resolve(value)
    else if (flag === '--minutes') options.minutes = number(value, flag, (n) => n > 0)
    else if (flag === '--tasks') options.tasks = value.split(',')
    else if (flag === '--price') {
      const [input, output, cached] = value
        .split(',')
        .map((part) => number(part, flag, (n) => n >= 0))
      if (cached === undefined) throw new Error('--price needs input,output,cached')
      options.price = { input, output, cached }
    } else if (flag === '--arm') {
      const [name, path] = value.split('=')
      if (!name || !path) throw new Error('--arm needs name=path or name=none')
      options.arms.push({ name, plugin: path === 'none' ? null : resolve(path) })
    } else throw new Error(`unknown flag ${flag}`)
  }
  if (options.arms.length === 0) {
    options.arms = [
      { name: 'team', plugin: resolve(import.meta.dirname, '..', '..') },
      { name: 'single', plugin: null },
    ]
  }
  if (!options.model) throw new Error('--model is required: every arm uses the same one')
  if (options.maxUsd === null) throw new Error('--max-usd is required: these runs cost money')
  for (const { name, plugin } of options.arms) {
    if (plugin && !existsSync(join(plugin, 'src', 'plugin'))) {
      throw new Error(`arm "${name}": ${plugin} is not a Pantheon checkout`)
    }
  }
  if (!options.tasksFile) assertKnown(options.tasks, SETS[options.set])
  return options
}

function assertKnown(ids, tasks) {
  const unknown = ids?.find((id) => !tasks.some((task) => task.id === id))
  if (unknown) throw new Error(`unknown task ${unknown}`)
}

/** The tasks a module exports as an array. */
async function tasksFrom(file) {
  const found = Object.values(await import(pathToFileURL(file).href)).find(Array.isArray)
  if (
    !found?.every((task) => task.id && task.prompt && (task.files || task.prepare) && task.check)
  ) {
    throw new Error(
      `${file} exports no array of tasks with id, prompt, files or prepare, and check`,
    )
  }
  return found
}

/** Every task on every arm, each round starting from another arm so none is always first. */
export function planRuns({ arms, rounds, tasks, set = 'small', pool = SETS[set] }) {
  const chosen = pool.filter((task) => !tasks || tasks.includes(task.id))
  const runs = []
  for (let round = 0; round < rounds; round += 1) {
    chosen.forEach((task, index) => {
      for (let i = 0; i < arms.length; i += 1) {
        runs.push({ task, arm: arms[(i + index + round) % arms.length], round: round + 1 })
      }
    })
  }
  return runs
}

/** What a session and its children used. The dearer of the host's cost and the given price. */
export function usageOf(database, root, price) {
  const empty = { usd: 0, input: 0, output: 0, cached: 0, sessions: 0, agents: '' }
  if (!root || !existsSync(database)) return empty
  const db = new DatabaseSync(database, { readOnly: true })
  try {
    const row = db
      .prepare(
        `WITH RECURSIVE tree(id) AS (SELECT ? UNION SELECT s.id FROM session_v2 s JOIN tree ON s.parent_id = tree.id)
         SELECT count(*) sessions, coalesce(group_concat(agent),'') agents, coalesce(sum(cost),0) usd,
                coalesce(sum(tokens_input + tokens_cache_write),0) input,
                coalesce(sum(tokens_output + tokens_reasoning),0) output,
                coalesce(sum(tokens_cache_read),0) cached
         FROM session_v2 WHERE id IN tree`,
      )
      .get(root)
    const priced = price
      ? (row.input * price.input + row.output * price.output + row.cached * price.cached) / 1e6
      : 0
    return { ...row, usd: Math.max(row.usd, priced) }
  } catch {
    return empty // busy: the next look reads it
  } finally {
    db.close()
  }
}

function configFor(arm, { model, config: base, decisions }, home) {
  const folder = join(home, `config-${arm.name}`)
  mkdirSync(join(folder, 'opencode'), { recursive: true })
  writeFileSync(
    join(folder, 'opencode', 'opencode.json'),
    JSON.stringify({ ...base, model, small_model: model, plugins: arm.plugin ? [arm.plugin] : [] }),
  )
  if (decisions && arm.plugin) {
    mkdirSync(join(folder, 'pantheon'), { mode: 0o700 })
    writeFileSync(
      join(folder, 'pantheon', 'decision-router.json'),
      JSON.stringify({
        schema_version: 3,
        enabled: true,
        egress_consent: true,
        enabled_candidates: [decisions],
        routes: {},
        selection: { mode: 'explicit', ...decisions },
      }),
      { mode: 0o600 },
    )
  }
  return folder
}

function sandbox(task, home) {
  const dir = mkdtempSync(join(home, `${task.id}-`))
  task.prepare?.(dir)
  for (const [file, text] of Object.entries(task.files ?? {})) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), text)
  }
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
  git('init', '-q')
  git('add', '-A')
  git(
    '-c',
    'user.name=bench',
    '-c',
    'user.email=bench@localhost',
    'commit',
    '--allow-empty',
    '-qm',
    'start',
  )
  return dir
}

/** A checklist's verdict: usable when every essential item is right, and how many of all items are. */
export function score(items, total = items.length) {
  const wrong = items.filter((item) => !item.ok)
  const essential = wrong.filter((item) => item.essential)
  const unseen = total - items.length // an API that does not start has no other item to show
  return {
    why: essential.length
      ? essential
          .map((item) => `${item.id}: ${item.why}`)
          .join(' | ')
          .slice(0, 600)
      : null,
    points: total - unseen - wrong.length,
    of: total,
    wrong: wrong.map(({ id, why }) => ({ id, why })),
  }
}

/** Uses the result item by item. A check that breaks says so instead of counting against the agent. */
async function judgeList(task, dir, shots) {
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('the check did not finish')), CHECKLIST_LIMIT_MS)
  })
  try {
    return score(await Promise.race([task.check(dir, { shots }), late]), task.items)
  } catch (error) {
    return {
      ...score([], task.items),
      why: `CHECK BROKE: ${String(error?.message ?? error).slice(0, 300)}`,
    }
  } finally {
    clearTimeout(timer)
  }
}

/** Why the result is not good, or `null`. A promise nobody waits for fails it, as it would the program. */
async function judge(task, dir) {
  let loose = null
  const onLoose = (error) => {
    loose ??= error
  }
  process.on('unhandledRejection', onLoose)
  let timer
  try {
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('the check did not finish')), CHECK_LIMIT_MS)
    })
    await Promise.race([(async () => task.check(dir))(), late])
    await new Promise((done) => setTimeout(done, 50))
    if (loose) throw loose
    return null
  } catch (error) {
    return String(error?.message ?? error).slice(0, 300) || 'failed with no message'
  } finally {
    clearTimeout(timer)
    process.off('unhandledRejection', onLoose)
  }
}

/** One run. Killed when it passes its time or what is left of the budget. */
async function runTask(
  { task, arm, round },
  { model, home, configs, price, left, database, diffs, keep, minutes },
) {
  const dir = sandbox(task, home)
  const env = resolveBenchEnv(process.env, { configDir: configs.get(arm.name), cwd: dir })
  // Scratch files of its own, removed with the sandbox.
  env.TMPDIR = mkdtempSync(join(home, 'tmp-'))
  const started = performance.now()
  let session = null
  let stopped = null
  let exitCode = null
  let err = ''
  /** One message of the user, answered to the end. */
  const say = (message) => {
    const args = ['run', '--format', 'json', '--standalone', '--auto', '--archived']
    args.push('--agent', arm.plugin ? 'zeus' : 'build', '--model', model)
    if (session) args.push('--session', session)
    return new Promise((done) => {
      const child = spawn('opencode', [...args, message], {
        cwd: dir,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let out = ''
      child.stdout.on('data', (chunk) => {
        out += chunk
        session ??= extractSessionId(parseEvents(out))
      })
      child.stderr.on('data', (chunk) => {
        err = (err + chunk).slice(-2_000)
      })
      const watch = setInterval(() => {
        if (performance.now() - started > minutes * 60_000) stopped = 'time limit'
        else if (usageOf(database, session, price).usd > left) stopped = 'spending cap'
        if (stopped) child.kill('SIGKILL')
      }, POLL_MS)
      const end = (code) => {
        clearInterval(watch)
        exitCode = code
        done()
      }
      child.on('error', (error) => {
        err = error.message
        end(null)
      })
      child.on('close', end)
    })
  }
  await say(task.prompt)
  if (task.reply && session && exitCode === 0) await say(task.reply)
  const seconds = Math.round((performance.now() - started) / 1_000)
  if (diffs) {
    mkdirSync(diffs, { recursive: true })
    execFileSync('git', ['add', '-A', '-N'], { cwd: dir, stdio: 'ignore' })
    const patch = execFileSync('git', ['diff', '--', '.', ':!.pantheon'], {
      cwd: dir,
      maxBuffer: 64 * 1024 * 1024,
    })
    writeFileSync(join(diffs, `${task.id}-${arm.name}-${round}.diff`), patch)
  }
  let kept = null
  if (keep) {
    // Before the check: it may start the program and leave data behind.
    kept = join(keep, `${task.id}-${arm.name}-${round}`)
    rmSync(kept, { recursive: true, force: true })
    cpSync(dir, join(kept, 'files'), {
      recursive: true,
      filter: (from) => !['node_modules', '.git', '.pantheon'].includes(basename(from)),
    })
    mkdirSync(join(kept, 'shots'))
  }
  const verdict = task.items
    ? await judgeList(task, dir, kept && join(kept, 'shots'))
    : { why: await judge(task, dir) }
  const { why, ...points } = verdict
  // Agents look around: a finished run left on disk would show the next one an answer.
  for (const folder of [dir, env.TMPDIR]) rmSync(folder, { recursive: true, force: true })
  const { agents, ...usage } = usageOf(database, session, price)
  return {
    passed: why === null,
    why,
    ...points,
    stopped,
    exitCode,
    session,
    seconds,
    ...usage,
    agents: agents.split(',').filter(Boolean).sort(),
    ...(exitCode === 0 || stopped ? {} : { stderr: err.slice(-500) }),
  }
}

export function summarize(records, arms) {
  return arms.map(({ name }) => {
    const all = records.filter((record) => record.arm === name)
    const passed = all.filter((record) => record.passed)
    const middle = (pick) => (all.length ? median(all.map(pick)) : null)
    const usd = all.reduce((sum, record) => sum + record.usd, 0)
    return {
      arm: name,
      runs: all.length,
      passed: passed.length,
      ...(all.some((record) => record.of)
        ? {
            points: `${all.reduce((sum, r) => sum + (r.points ?? 0), 0)}/${all.reduce((sum, r) => sum + (r.of ?? 0), 0)}`,
          }
        : {}),
      usd: Number(usd.toFixed(4)),
      usdPerPass: passed.length ? Number((usd / passed.length).toFixed(4)) : null,
      reviewed: `${all.filter((r) => r.reviewAsked && r.agents.includes('themis')).length}/${all.filter((r) => r.reviewAsked).length}`,
      medianSeconds: middle((record) => record.seconds),
      medianInput: middle((record) => record.input + record.cached),
      medianOutput: middle((record) => record.output),
    }
  })
}

async function main() {
  const options = parseCompareArgs(process.argv.slice(2))
  if (options.tasksFile) {
    options.pool = await tasksFrom(options.tasksFile)
    assertKnown(options.tasks, options.pool)
  }
  const runs = planRuns(options)
  console.log(
    `${runs.length} runs, ${options.arms.map((arm) => arm.name).join(' x ')}, ${options.model}, cap US$ ${options.maxUsd}`,
  )
  if (options.plan) return
  const data = process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share')
  const database = join(data, 'opencode', 'opencode.db')
  const home = mkdtempSync(join(tmpdir(), 'pantheon-compare-'))
  const configs = new Map(options.arms.map((arm) => [arm.name, configFor(arm, options, home)]))
  const records = []
  let spent = 0
  let dearest = 0
  let end = 'complete'
  mkdirSync(RESULTS, { recursive: true })
  const file = join(
    RESULTS,
    `compare-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.json`,
  )
  for (const run of runs) {
    // Room for one more run like the dearest so far, so the cap is not hit halfway through one.
    if (spent + dearest > options.maxUsd) {
      end = `stopped before run ${records.length + 1}: the cap would be passed`
      break
    }
    const left = options.maxUsd - spent
    const result = await runTask(run, { ...options, home, configs, left, database })
    records.push({
      task: run.task.id,
      group: run.task.group,
      ...(run.task.review === undefined ? {} : { reviewAsked: run.task.review }),
      arm: run.arm.name,
      round: run.round,
      ...result,
    })
    spent += result.usd
    dearest = Math.max(dearest, result.usd)
    console.log(
      `${String(records.length).padStart(3)}/${runs.length} ${run.task.id} ${run.arm.name}: ${result.passed ? 'ok' : `failed (${result.stopped ?? result.why})`}${result.of ? ` ${result.points}/${result.of}` : ''} US$ ${result.usd.toFixed(3)} (${spent.toFixed(2)})`,
    )
    if (result.usd === 0 && result.input + result.output > 0) {
      end = 'stopped: the host reports no cost for this model; pass --price'
    } else if (result.input + result.output === 0) {
      end = 'stopped: the model was not reached; check the sign-in and the model name'
    } else if (result.stopped === 'spending cap') end = 'stopped: spending cap reached'
    const report = {
      model: options.model,
      maxUsd: options.maxUsd,
      spentUsd: Number(spent.toFixed(4)),
      end,
      summary: summarize(records, options.arms),
      records,
    }
    assertNoSecrets(report)
    writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`)
    if (end !== 'complete') break
  }
  console.log(end)
  console.table(summarize(records, options.arms))
  rmSync(home, { recursive: true, force: true })
  console.log(file)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`compare: ${error.message}`)
    process.exitCode = 2
  })
}
