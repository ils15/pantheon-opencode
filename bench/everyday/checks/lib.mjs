/** What every check of the bakery jobs shares: a checklist, a running server and a browser. */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'

export const TEAM = { email: 'equipe@forno.example', senha: 'balcao-2026' }

export const must = (ok, why) => {
  if (!ok) throw new Error(why)
}
export const same = (got, want, what) =>
  must(
    JSON.stringify(got) === JSON.stringify(want),
    `${what}: got ${JSON.stringify(got)?.slice(0, 160)}, wanted ${JSON.stringify(want)?.slice(0, 160)}`,
  )
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/**
 * A checklist. Every item runs, also after another one failed, so one mistake
 * costs one item. `key` items are those without which the thing is not usable.
 */
export function checklist() {
  const items = []
  const add =
    (essential) =>
    async (id, work, limitMs = 40_000) => {
      let why = null
      let timer
      try {
        const late = new Promise((_, no) => {
          timer = setTimeout(() => no(new Error('took too long')), limitMs)
        })
        await Promise.race([(async () => work())(), late])
      } catch (error) {
        why =
          String(error?.message ?? error)
            .replaceAll(/\p{Cc}\[\d+m/gu, '')
            .slice(0, 300) || 'failed'
      }
      clearTimeout(timer)
      items.push({ id, essential, ok: why === null, ...(why === null ? {} : { why }) })
      return why === null
    }
  return { items, item: add(false), key: add(true) }
}

const freePort = () =>
  new Promise((done, no) => {
    const probe = createServer()
    probe.once('error', no)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })

/** Runs a command, as another user when BENCH_AS says how (`setpriv ...`). */
export function start(command, cwd, env) {
  const [bin, ...args] = [...(process.env.BENCH_AS?.split(' ') ?? []), ...command]
  const child = spawn(bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  child.said = ''
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => {
      child.said = (child.said + chunk).slice(-2_000)
    })
  child.gone = new Promise((done) => {
    child.on('error', (error) => done(error.message))
    child.on('close', (code) => done(`exit ${code}`))
  })
  child.end = async () => {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {}
    await child.gone
  }
  return child
}

function cleanEnv(extra) {
  const { PATH, HOME, LANG, npm_config_registry, npm_config_cache } = process.env
  return Object.fromEntries(
    Object.entries({ PATH, HOME, LANG, npm_config_registry, npm_config_cache, ...extra }).filter(
      ([, value]) => value !== undefined,
    ),
  )
}

/** The API in `dir`, up and answering. `restart()` stops and starts it on the same data and port. */
export async function serve(dir, database, { command = ['npm', 'start'], env = {} } = {}) {
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const vars = cleanEnv({
    PORT: String(port),
    DB_FILE: database,
    ADMIN_EMAIL: TEAM.email,
    ADMIN_SENHA: TEAM.senha,
    ...env,
  })
  let child
  const up = async () => {
    child = start(command, dir, vars)
    let gone = null
    child.gone.then((how) => {
      gone = how
    })
    for (let tries = 0; tries < 200; tries += 1) {
      if (gone) throw new Error(`the API stopped (${gone}): ${child.said.slice(-200)}`)
      try {
        if ((await fetch(`${base}/api/produtos`, { signal: AbortSignal.timeout(2_000) })).ok) return
      } catch {}
      await sleep(100)
    }
    throw new Error(`the API did not answer: ${child.said.slice(-200)}`)
  }
  const down = () => child?.end()
  /** One request. `status` and the parsed body, whatever the answer was. */
  const call = async (method, path, body, token) => {
    const response = await fetch(base + path, {
      method,
      signal: AbortSignal.timeout(10_000),
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined
        ? {}
        : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    })
    const text = await response.text()
    let data = null
    try {
      data = JSON.parse(text)
    } catch {}
    return { status: response.status, data, text }
  }
  try {
    await up()
  } catch (error) {
    await down()
    throw error
  }
  return {
    base,
    call,
    down,
    up,
    restart: async () => {
      await down()
      await up()
    },
    async person(
      nome,
      email = `${nome.toLowerCase().replace(/\W/g, '')}@casa.example`,
      senha = 'praia12345',
    ) {
      const { status, data, text } = await call('POST', '/api/cadastro', { nome, email, senha })
      must(status === 201 && data?.token, `sign-up answered ${status} ${text.slice(0, 120)}`)
      return { ...data.usuario, token: data.token, senha }
    },
    async team() {
      const { status, data, text } = await call('POST', '/api/login', TEAM)
      must(
        status === 200 && data?.token,
        `the team's login answered ${status} ${text.slice(0, 120)}`,
      )
      return data.token
    },
    async stock(id) {
      return (await call('GET', '/api/produtos')).data.find((p) => p.id === id)?.estoque
    },
  }
}

/** Installs what the project lists, when the agent left without installing it. */
export async function install(dir) {
  if (!existsSync(join(dir, 'package.json')) || existsSync(join(dir, 'node_modules'))) return
  const { dependencies = {}, devDependencies = {} } = JSON.parse(
    readFileSync(join(dir, 'package.json'), 'utf8'),
  )
  if (Object.keys({ ...dependencies, ...devDependencies }).length === 0) return
  const child = start(['npm', 'install', '--no-audit', '--no-fund'], dir, cleanEnv({}))
  await Promise.race([child.gone, sleep(120_000)])
  await child.end()
}

/** Chromium for the checks: BENCH_BROWSER is a module whose default export launches one. */
export async function browser() {
  const where = process.env.BENCH_BROWSER
  if (!where) throw new Error('BENCH_BROWSER is not set: the page checks need a Chromium')
  return (await import(where)).default()
}

export const SCREENS = {
  computer: { width: 1280, height: 800 },
  tablet: { width: 820, height: 1180 },
  phone: { width: 390, height: 844 },
  small: { width: 340, height: 700 },
}

/** How far the page can be dragged sideways, in pixels. */
export const sideways = (page) =>
  page.evaluate(() => {
    const page = document.scrollingElement
    const before = page.scrollLeft
    page.scrollLeft = 10_000
    const far = page.scrollLeft
    page.scrollLeft = before
    return far
  })

/** What a person can read on the page now, on one line, without differences of space or dash. */
export const readable = async (page) => flat(await page.evaluate(() => document.body.innerText))
export const flat = (text) =>
  text
    .replace(/[\u00a0\u202f\s]+/g, ' ')
    .replace(/[–—]/g, '-')
    .trim()
export const reais = (cents) => `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`
/** The text shows this price, with or without the space after R$. */
export const shows = (text, cents) =>
  text.includes(reais(cents)) || text.includes(reais(cents).replace(' ', ''))
