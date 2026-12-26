#!/usr/bin/env node
/**
 * Turns docs/ into the wiki's content. docs/ stays the only place to edit.
 *
 * For each page in page-map.mjs, in both languages:
 *   - the `# Title` becomes the page title, and the paragraph right under it
 *     the description that search engines and link previews show;
 *   - links to other wiki pages become site addresses, and links to anything
 *     else in the repository become GitHub addresses;
 *   - GitHub notes (`> [!NOTE]`) become the site's own notes;
 *   - pictures keep pointing at docs/assets, so none is copied into git.
 *
 * It also writes src/data/facts.json, the facts the home page shows: the
 * version, the published pages, what each agent may do, read from the agents'
 * own definitions, and the measured numbers, read from docs/gains/measured.md.
 * A wiki page with a broken link fails the build.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DOCS, publishedSlugs, sources } from './page-map.mjs'

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = resolve(SITE, '..')
const OUT = join(SITE, 'src', 'content', 'docs')
const GITHUB = 'https://github.com/ils15/pantheon-opencode/blob/main'
const BASE = process.env.WIKI_BASE ?? '/pantheon-opencode'

const slugs = publishedSlugs()
const pageOf = new Map(
  slugs.flatMap((slug) => {
    const { en, pt } = sources(slug)
    return [
      [en, `${BASE}/${slug}/`],
      [pt, `${BASE}/pt-br/${slug}/`],
    ]
  }),
)
const problems = []

/** Apply `change` to the text outside fenced code blocks. */
function outsideCode(source, change) {
  return source
    .split(/(^```[\s\S]*?^```[^\n]*$)/m)
    .map((part, index) => (index % 2 === 1 ? part : change(part)))
    .join('')
}

function resolveLink(target, from, outFile) {
  if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)) return target
  const [path, hash = ''] = target.split('#')
  const file = resolve(dirname(from), path)
  const anchor = hash ? `#${hash}` : ''
  if (!existsSync(file)) {
    problems.push(`${relative(REPO, from)}: ${target} does not exist`)
    return target
  }
  if (/\.(?:png|svg|jpe?g|webp|gif)$/i.test(file)) {
    return relative(dirname(outFile), file).split(sep).join('/')
  }
  return (pageOf.get(file) ?? `${GITHUB}/${relative(REPO, file).split(sep).join('/')}`) + anchor
}

/** In a table, a short command or option stays on one line on a phone. */
const keepShortCodeWhole = (text) =>
  text.replace(/^\|.*$/gm, (row) =>
    row.replace(/`((?:--|\/)[a-z-]{2,20})`/g, '<code class="pt-whole">$1</code>'),
  )
const NOTES = { NOTE: 'note', TIP: 'tip', IMPORTANT: 'note', WARNING: 'caution', CAUTION: 'danger' }

const convertNotes = (text) =>
  text.replace(/^> \[!(\w+)\]\n((?:^>.*\n?)+)/gm, (whole, kind, body) =>
    NOTES[kind] ? `:::${NOTES[kind]}\n${body.replace(/^> ?/gm, '').trimEnd()}\n:::\n` : whole,
  )

function convert(file, outFile) {
  const source = readFileSync(file, 'utf8')
  const [, title, rest] = /^(?:<!--[\s\S]*?-->\s*)?# (.+)\n([\s\S]*)$/.exec(source) ?? []
  if (!title) throw new Error(`${relative(REPO, file)}: the page must start with "# Title"`)
  const lead = /^\s*([^\n#>`|![-][^\n]*(?:\n[^\n]+)*)/.exec(rest)?.[1] ?? ''
  const description = lead
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const body = outsideCode(rest, (text) =>
    keepShortCodeWhole(convertNotes(text)).replace(
      /(!?\[[^\]]*\])\(([^)\s]+)\)/g,
      (_, label, target) => `${label}(${resolveLink(target, file, outFile)})`,
    ),
  )
  const front = {
    title,
    description,
    editUrl: `https://github.com/ils15/pantheon-opencode/edit/main/${relative(REPO, file).split(sep).join('/')}`,
  }
  return `---\n${JSON.stringify(front, null, 2)}\n---\n${body}`
}

rmSync(OUT, { recursive: true, force: true })
for (const slug of slugs) {
  const { en, pt } = sources(slug)
  for (const [file, out] of [
    [en, join(OUT, `${slug}.md`)],
    [pt, join(OUT, 'pt-br', `${slug}.md`)],
  ]) {
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, convert(file, out))
  }
}

const roster = JSON.parse(readFileSync(join(REPO, 'src/agents/roster.json'), 'utf8'))
const shell = (value) =>
  value === 'deny' ? 'no' : typeof value === 'string' ? 'yes' : Object.keys(value).join(', ')

/** The rows of the table under a heading of the measured results, as cells. */
const measured = readFileSync(join(DOCS, 'gains', 'measured.md'), 'utf8')
function rows(heading) {
  const section = measured.split(/^## /m).find((part) => part.startsWith(`${heading}\n`)) ?? ''
  return section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2) // the head and the line under it
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    )
}
const number = (cell) => Number(/[\d.,]*\d/.exec(cell)?.[0].replaceAll(',', ''))
const carried = rows('What each agent carries').map(([agent, before, now]) => ({
  id: /`@(\w+)`/.exec(agent)[1],
  before: number(before),
  now: number(now),
}))
const jobs = rows('The same jobs with a real model').map(([, correct, cost, time]) => ({
  correct: correct.split(' of ').map(Number),
  cost: number(cost),
  seconds: number(time),
}))
const alone = number(/OpenCode without Pantheon sends ([\d,]+) tokens/.exec(measured)?.[1] ?? '')
if (carried.length !== 8 || jobs.length !== 4)
  throw new Error('docs/gains/measured.md: the tables the home page shows have changed')

const manifest = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
const facts = {
  version: manifest.version,
  license: manifest.license,
  skills: readdirSync(join(REPO, 'src', 'skills')).filter((name) => !name.includes('.')).length,
  carried,
  alone,
  jobs,
  pages: slugs,
  agents: Object.fromEntries(
    Object.entries(roster.agents).map(([id, { permission }]) => [
      id,
      { edits: permission.edit === 'allow', shell: shell(permission.bash) },
    ]),
  ),
}
mkdirSync(join(SITE, 'src', 'data'), { recursive: true })
writeFileSync(join(SITE, 'src', 'data', 'facts.json'), `${JSON.stringify(facts, null, 2)}\n`)

if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`wiki: ${slugs.length} pages in 2 languages from ${relative(REPO, DOCS)}/`)
