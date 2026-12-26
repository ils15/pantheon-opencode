#!/usr/bin/env node
/**
 * Keeps the addresses of the previous site working.
 *
 * That site lived under /latest/. Each of its pages gets a small page that
 * leads to the new one, or to the file on GitHub when the wiki has none.
 *
 * Usage: node scripts/redirects.mjs <dir of the published site>
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DOCS } from './page-map.mjs'

const BASE = process.env.WIKI_BASE ?? '/pantheon-opencode'
const GITHUB = 'https://github.com/ils15/pantheon-opencode/blob/main/docs'
const site = resolve(process.argv[2] ?? '')
if (!process.argv[2] || !existsSync(join(site, 'index.html'))) {
  throw new Error('Pass the folder of the published site, with the new wiki already in it.')
}

const MOVED = {
  '': '',
  'AGENT-CAPABILITY-MATRIX': 'reference/agents',
  ARTIFACTS: 'screens/documents',
  COMPATIBILITY: 'reference/compatibility',
  INSTALLATION: 'start/install',
  MEMORY: 'concepts/memory',
  OVERVIEW: 'start/what-is-pantheon',
  'PERMISSIONS-QUALITY-DELEGATION': 'concepts/limits',
  QUICKSTART: 'start/first-task',
  'ROUTE-VALIDATION': 'guides/models-and-cost',
  SETTINGS: 'screens/settings',
  UPGRADING: 'help/upgrade',
  agents: 'reference/agents',
  'guides/cli-tool': 'start/first-task',
  'guides/cookbook': 'guides/small-change',
  'guides/deepwork': 'guides/big-project',
  'guides/execution-modes': 'concepts/parallel',
  'guides/external-agents': 'guides/other-agents',
  'guides/first-project': 'start/first-project',
  'guides/vision': 'guides/images',
  'mcp-tools': 'reference/tools',
  'reference/env-vars': 'reference/environment',
  'reference/glossary': 'help/glossary',
  'reference/performance': 'gains/measured',
  'reference/whats-new': 'help/whats-new',
}

/** The newest of the old versions still on the site has every old address. */
const versions = readdirSync(site)
  .filter((name) => /^v\d+\.\d+\.\d+$/.test(name))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
const newest = versions.at(-1)
rmSync(join(site, 'latest'), { recursive: true, force: true })
if (!newest) process.exit(0)

const pages = readdirSync(join(site, newest), { recursive: true, encoding: 'utf8' })
  .filter((file) => file === 'index.html' || file.endsWith('/index.html'))
  .map((file) => file.replace(/\/?index\.html$/, ''))

for (const page of pages) {
  const portuguese = page === 'pt-BR' || page.startsWith('pt-BR/') || page.endsWith('.pt-BR')
  const name = page.replace(/^pt-BR\/?/, '').replace(/\.pt-BR$/, '')
  const root = `${BASE}/${portuguese ? 'pt-br/' : ''}`
  // The same file, or the English one when the translation is gone.
  const file = [page, name].find((path) => existsSync(join(DOCS, `${path}.md`)))
  const target =
    name in MOVED
      ? `${root}${MOVED[name] && `${MOVED[name]}/`}`
      : file
        ? `${GITHUB}/${file}.md`
        : root
  const output = join(site, 'latest', page, 'index.html')
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(
    output,
    `<!doctype html><meta charset="utf-8"><title>Pantheon</title><link rel="canonical" href="${target}"><meta http-equiv="refresh" content="0; url=${target}"><a href="${target}">${target}</a>\n`,
  )
}
console.log(`redirects: ${pages.length} old addresses of ${newest}`)
