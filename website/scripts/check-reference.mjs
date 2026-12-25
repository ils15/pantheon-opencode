#!/usr/bin/env node
/**
 * Fails when a reference page and the code disagree about what exists: agents,
 * who edits and runs commands, skills, commands and tools, in both languages.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (...path) => readFileSync(join(REPO, ...path), 'utf8')
const list = (...path) => readdirSync(join(REPO, ...path))
const problems = []

/** The names in backticks in the first column of a page's tables. */
const firstColumn = (page) =>
  new Set(
    page
      .split('\n')
      .filter((line) => line.startsWith('| '))
      .flatMap((line) => [...line.split('|')[1].matchAll(/`([^`]+)`/g)].map((match) => match[1])),
  )

function compare(page, kind, expected, found) {
  for (const name of expected)
    if (!found.has(name)) problems.push(`${page}: ${kind} ${name} is missing`)
  for (const name of found)
    if (!expected.has(name)) problems.push(`${page}: ${kind} ${name} does not exist`)
}

const roster = JSON.parse(read('src', 'agents', 'roster.json')).agents
const skills = new Set(list('src', 'skills').filter((name) => !name.includes('.')))
const commands = new Set(list('commands').map((name) => `/${name.replace(/\.md$/, '')}`))
for (const screen of ['cockpit', 'artifacts', 'todo', 'settings'])
  commands.add(`/pantheon-${screen}`)
const sources = readdirSync(join(REPO, 'src', 'pantheon'), { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => read('src', 'pantheon', name))
  .join('\n')
const tools = new Set(
  [
    ...sources.matchAll(
      /(?:name:|BOUNDED_READ_TOOL =) '((?:pantheon|ast|code|memory|context|hashline|vision)_\w+)'/g,
    ),
  ].map((match) => match[1]),
)

for (const folder of ['docs', 'docs/pt-BR']) {
  const page = (name) => `${folder}/reference/${name}.md`
  const agents = read(page('agents')).split('\n## ')[0]
  compare(
    page('agents'),
    'agent',
    new Set(Object.keys(roster).map((id) => `@${id}`)),
    firstColumn(agents),
  )
  for (const [id, { permission }] of Object.entries(roster)) {
    const [, , edits = '', runs = ''] = (
      agents.split('\n').find((line) => line.startsWith(`| \`@${id}\``)) ?? ''
    ).split('|')
    const says = (cell) => /^(Yes|Sim)$/.test(cell.trim())
    if (says(edits) !== (permission.edit === 'allow'))
      problems.push(`${page('agents')}: @${id} and "edit" disagree with the roster`)
    const none = /^(No|Não)$/.test(runs.trim())
    if (none !== (permission.bash === 'deny'))
      problems.push(`${page('agents')}: @${id} and "bash" disagree with the roster`)
  }
  compare(page('skills'), 'skill', skills, new Set([...firstColumn(read(page('skills')))]))
  const named = [...firstColumn(read(page('commands')))]
    .filter((name) => name.startsWith('/'))
    .map((name) => name.split(' ')[0])
  compare(page('commands'), 'command', commands, new Set(named))
  compare(page('tools'), 'tool', tools, firstColumn(read(page('tools'))))
}

if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(
  `Reference pages match the code: ${Object.keys(roster).length} agents, ${skills.size} skills, ${commands.size} commands.`,
)
