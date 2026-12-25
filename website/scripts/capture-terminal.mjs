#!/usr/bin/env node
/**
 * Photographs Pantheon's screens in a real OpenCode terminal.
 *
 * Opens OpenCode in tmux, in a throwaway home and a copy of an example project,
 * presses the keys of each scene and saves what is on the screen as an SVG in
 * docs/assets/live/. Nothing calls a model: the configured one does not exist.
 *
 * Usage: node website/scripts/capture-terminal.mjs [--bin <opencode>] [--out <dir>] [scene...]
 * Needs tmux and the repository's own dependencies (npm ci).
 */
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { normalizePlanData, writePlan } from '../../src/pantheon/deepwork/plan-tracker.ts'
import { ansiToSvg } from './ansi-svg.mjs'

const REPO = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const { values: args, positionals: wanted } = parseArgs({
  allowPositionals: true,
  options: {
    bin: { type: 'string', default: 'opencode' },
    out: { type: 'string', default: join(REPO, 'docs', 'assets', 'live') },
  },
})
const SMALL = [112, 30]
const WIDE = [146, 34]
const pause = (ms) => new Promise((done) => setTimeout(done, ms))

const TEXT = {
  en: {
    lang: 'C.UTF-8',
    ready: 'Pantheon',
    settings: ['Models', 'Appearance', 'Autonomy', 'Updates', 'Diagnostics'],
    plan: [
      'CSV export',
      'Let people download the metrics',
      'The export test passes',
      'The dashboard has an export button',
      'Export route',
      'Export button',
    ],
    report: '# Security audit\n\nNo open problem in the sign-in or in the export route.\n',
    adr: '# 001: Dates in UTC\n\nThe app runs in three time zones, so the API only speaks UTC.\n',
  },
  'pt-BR': {
    lang: 'pt_BR.UTF-8',
    ready: 'Pantheon',
    settings: ['Modelos', 'Visual', 'Autonomia', 'Atualizações', 'Diagnóstico'],
    plan: [
      'Exportação CSV',
      'Deixar as pessoas baixarem as métricas',
      'O teste da exportação passa',
      'O painel tem um botão de exportar',
      'Rota de exportação',
      'Botão de exportar',
    ],
    report:
      '# Auditoria de segurança\n\nNenhum problema aberto no login nem na rota de exportação.\n',
    adr: '# 001: Datas em UTC\n\nO sistema roda em três fusos, então a API só fala UTC.\n',
  },
}

async function project(root, text, locale) {
  const dir = join(root, 'my-dashboard')
  cpSync(join(REPO, 'examples', 'saas-dashboard'), dir, { recursive: true })
  rmSync(join(dir, '.pantheon'), { recursive: true, force: true })
  const git = (...rest) =>
    execFileSync('git', ['-c', 'user.name=me', '-c', 'user.email=me@example.com', ...rest], {
      cwd: dir,
    })
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-qm', 'starting point')
  const file = (path, body) => {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), body)
  }
  file(
    'opencode.json',
    JSON.stringify({
      plugins: [REPO],
      default_agent: 'zeus',
      model: 'example/model',
      small_model: 'example/model',
      provider: {
        example: {
          npm: '@ai-sdk/openai-compatible',
          name: 'Example',
          id: 'example',
          options: { baseURL: 'http://127.0.0.1:9/v1', apiKey: 'none' },
          models: {
            model: {
              name: 'Example model',
              tool_call: true,
              limit: { context: 128000, output: 8192 },
            },
          },
        },
      },
    }),
  )
  file('.pantheon/reports/2026-12-20-security.md', text.report)
  file('docs/adr/001-dates-in-utc.md', text.adr)
  const [title, intent, goal1, goal2, task1, task2] = text.plan
  const now = new Date().toISOString()
  const check = 'node --test tests/metrics-api.test.mjs'
  await writePlan(
    dir,
    normalizePlanData(
      {
        plan_id: 'csv-export',
        title,
        intent,
        done_when: [goal1, goal2],
        tasks: [
          {
            id: 'T01',
            title: task1,
            agent: 'brontes',
            covers: ['G1'],
            depends_on: [],
            state: 'done',
            acceptance: [
              {
                kind: 'test',
                check,
                fails_now: true,
                verified: true,
                evidence: {
                  source: 'observed',
                  command: check,
                  exit_code: 0,
                  recorded_at: now,
                  agent: 'brontes',
                },
              },
            ],
          },
          {
            id: 'T02',
            title: task2,
            agent: 'aphrodite',
            covers: ['G2'],
            depends_on: ['T01'],
            state: 'in_progress',
            acceptance: [{ kind: 'test', check: 'npm test', fails_now: true }],
          },
        ],
        metadata: { created_at: now, updated_at: now, version: 1 },
      },
      'csv-export',
      locale,
    ),
    locale,
  )
  return dir
}

function terminal(root, cwd, text) {
  const dir = (name) => {
    const path = join(root, name)
    mkdirSync(path, { recursive: true })
    return path
  }
  const socket = `pantheon-shots-${process.pid}`
  const tmux = (...rest) =>
    execFileSync('tmux', ['-u', '-L', socket, '-f', '/dev/null', ...rest], { encoding: 'utf8' })
  const env = {
    PATH: process.env.PATH,
    TERM: 'tmux-256color',
    COLORTERM: 'truecolor',
    LANG: text.lang,
    LC_ALL: text.lang,
    HOME: dir('home'),
    XDG_CONFIG_HOME: dir('config'),
    XDG_DATA_HOME: dir('data'),
    XDG_STATE_HOME: dir('state'),
    XDG_CACHE_HOME: dir('cache'),
    XDG_RUNTIME_DIR: dir('runtime'),
    OPENCODE_DISABLE_AUTOUPDATE: '1',
  }
  const start = Object.entries(env).map(([key, value]) => `${key}=${value}`)
  tmux(
    'new-session',
    '-d',
    '-x',
    String(SMALL[0]),
    '-y',
    String(SMALL[1]),
    '-c',
    cwd,
    'env',
    '-i',
    ...start,
    args.bin,
  )
  tmux('set', '-g', 'status', 'off')
  tmux('set', '-ga', 'terminal-overrides', ',*:Tc')
  let size = SMALL
  const screen = (colors) => tmux('capture-pane', '-p', ...(colors ? ['-e'] : []))
  return {
    size: () => size,
    resize([columns, rows]) {
      size = [columns, rows]
      tmux('resize-window', '-x', String(columns), '-y', String(rows))
      return pause(1500)
    },
    press: (...keys) => tmux('send-keys', ...keys),
    type: (words) => tmux('send-keys', '-l', words),
    screen,
    async until(words) {
      for (let i = 0; i < 160; i++) {
        if (screen().includes(words)) return pause(700)
        await pause(250)
      }
      throw new Error(`"${words}" never showed up. The screen was:\n${screen()}`)
    },
    close: () => {
      try {
        tmux('kill-server')
      } catch {}
      // OpenCode leaves a service of its own running for this home.
      try {
        execFileSync('pkill', ['-f', '--', `${args.bin} serve --service`])
      } catch {}
    },
  }
}

/** The scenes run in this order, in one session. */
const SCENES = {
  // A new version shows this window once, on top of the home screen.
  async 'whats-new'(term) {
    return () => term.press('Escape')
  },
  async home() {
    await pause(1000)
  },
  async commands(term) {
    term.type('/pantheon')
    await pause(1500)
    return () => term.press('C-u')
  },
  async documents(term) {
    term.type('/pantheon-artifacts')
    await pause(1200)
    term.press('Enter')
    await term.until('PLAN.md')
  },
  async 'document-open'(term) {
    term.press('Enter')
    await pause(1500)
    return async () => {
      term.press('Escape')
      await pause(800)
    }
  },
  async 'settings-models'(term) {
    await term.resize(WIDE)
    term.type('/pantheon-settings')
    await pause(1200)
    term.press('Enter')
    await pause(2000)
    await tabs(term, 2)
  },
  'settings-appearance': (term) => tabs(term, 1),
  'settings-autonomy': (term) => tabs(term, 1),
  'settings-updates': (term) => tabs(term, 2),
  'settings-diagnostics': (term) => tabs(term, 2),
}
/** The part of the screen worth showing: first column, first row, columns, rows. */
const CROPS = {
  'whats-new': [10, 5, 92, 25],
  commands: [18, 5, 78, 14],
  documents: [0, 0, 112, 16],
  home: [0, 9, 112, 21],
}
async function tabs(term, count) {
  for (let i = 0; i < count; i++) {
    term.press('Tab')
    await pause(400)
  }
  await pause(900)
}

for (const [locale, text] of Object.entries(TEXT)) {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-shots-'))
  const cwd = await project(root, text, locale)
  const term = terminal(root, cwd, text)
  try {
    await term.until(text.ready)
    await pause(3000)
    for (const [name, scene] of Object.entries(SCENES)) {
      const leave = await scene(term)
      const suffix = locale === 'en' ? '' : `.${locale}`
      if (wanted.length === 0 || wanted.includes(name)) {
        mkdirSync(args.out, { recursive: true })
        const shot = term.screen(true).replaceAll(cwd, '~/my-dashboard')
        writeFileSync(
          join(args.out, `${name}${suffix}.svg`),
          ansiToSvg(shot, {
            title: `Pantheon: ${name}`,
            columns: term.size()[0],
            crop: CROPS[name],
          }),
        )
        writeFileSync(join(args.out, `${name}${suffix}.txt`), term.screen())
      }
      await leave?.()
      await pause(500)
    }
  } catch (error) {
    process.exitCode = 1
    console.error(`${locale}: ${error.message}`)
  } finally {
    term.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  }
}
