#!/usr/bin/env node
/**
 * Reads the built wiki and fails when a visitor would find something missing:
 *   - a home page that does not list every published page, in either language;
 *   - an empty list, table or section;
 *   - a link to a page or a heading that does not exist;
 *   - a picture that is not there or has no description.
 *
 * It looks at the built HTML because a page can be built from good text and
 * still come out empty.
 *
 * Usage: node scripts/check-site.mjs [dir of the built site]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { publishedSlugs } from './page-map.mjs'

const DIST = resolve(process.argv[2] ?? fileURLToPath(new URL('../dist', import.meta.url)))
const BASE = process.env.WIKI_BASE ?? '/pantheon-opencode'
const slugs = publishedSlugs()
const problems = []

// A preview lists the pages that are not written yet, without a link.
if (process.env.WIKI_PREVIEW === '1') process.exit(0)

/** What a reader sees between the tags. */
const text = (html) =>
  [...html.matchAll(/(?:^|>)([^<]+)/g)]
    .map(([, words]) => words.replaceAll('&nbsp;', ' ').trim())
    .filter(Boolean)
    .join(' ')
const attribute = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]

const pages = new Map(
  readdirSync(DIST, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.html'))
    .map((file) => [file, readFileSync(join(DIST, file), 'utf8')]),
)
const headings = new Map(
  [...pages].map(([file, html]) => [
    file,
    new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1])),
  ]),
)

/** The built file behind an address of this site, or undefined. */
function fileOf(path) {
  const inside = decodeURIComponent(path.slice(BASE.length)).replace(/^\//, '')
  return [inside, join(inside, 'index.html')].find(
    (file) => existsSync(join(DIST, file)) && statSync(join(DIST, file)).isFile(),
  )
}

for (const [file, html] of pages) {
  const say = (problem) => problems.push(`${file}: ${problem}`)
  const main = /<main\b[\s\S]*?<\/main>/.exec(html)?.[0] ?? ''
  if (!main) say('has no content')

  for (const [tag] of html.matchAll(/<a\b[^>]*>/g)) {
    const href = attribute(tag, 'href')?.replaceAll('&amp;', '&')
    if (href === undefined || href === '') {
      say(`a link that leads nowhere: ${tag.slice(0, 120)}`)
      continue
    }
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue
    const [path, anchor] = href.split('#')
    if (path && !path.startsWith(BASE)) {
      say(`link outside the site: ${href}`)
      continue
    }
    const target = path ? fileOf(path) : file
    if (!target) say(`link to a page that does not exist: ${href}`)
    // Starlight's own not-found page has no top to skip to.
    else if (anchor && anchor !== '_top' && !headings.get(target)?.has(decodeURIComponent(anchor)))
      say(`link to a heading that does not exist: ${href}`)
  }

  for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
    const files = [
      attribute(tag, 'src'),
      ...(attribute(tag, 'srcset') ?? '').split(',').map((item) => item.trim().split(' ')[0]),
    ].filter((src) => src?.startsWith('/'))
    for (const src of files) if (!fileOf(src)) say(`missing picture: ${src}`)
    if (!/\salt\b/.test(tag)) say(`picture without a description: ${attribute(tag, 'src')}`)
  }

  for (const [, tag, body] of main.matchAll(
    /<(ul|ol|tbody|table|nav|figure)\b[^>]*>([\s\S]*?)<\/\1>/g,
  ))
    if (!text(body) && !/<(?:img|svg|input)\b/.test(body)) say(`an empty <${tag}>`)

  // A heading with nothing before the next one of the same or a higher level.
  const parts = main.split(/(<h[1-6]\b[\s\S]*?<\/h[1-6]>)/)
  for (let index = 3; index < parts.length; index += 2) {
    const level = (heading) => Number(heading[2])
    const between = parts[index - 1].replace(/<a class="sl-anchor-link"[\s\S]*?<\/a>/g, '')
    if (
      level(parts[index - 2]) > 1 &&
      level(parts[index]) <= level(parts[index - 2]) &&
      !text(between) &&
      !/<(?:img|svg|pre)\b/.test(between)
    )
      say(`nothing under "${text(parts[index - 2])}"`)
  }
}

for (const [file, root] of [
  ['index.html', `${BASE}/`],
  ['pt-br/index.html', `${BASE}/pt-br/`],
]) {
  const html = pages.get(file) ?? ''
  const list = (name) =>
    new RegExp(`<(?:ul|div) class="${name}"[\\s\\S]*?</section>`).exec(html)?.[0] ?? ''
  if (!list('next').includes('<a ')) problems.push(`${file}: "where to go" has no links`)
  for (const slug of slugs)
    if (!list('all').includes(`href="${root}${slug}/"`))
      problems.push(`${file}: "every page" does not list ${slug}`)
}
for (const slug of slugs)
  for (const file of [`${slug}/index.html`, `pt-br/${slug}/index.html`])
    if (!pages.has(file)) problems.push(`${file} was not built`)

if (problems.length > 0) {
  console.error(problems.join('\n'))
  console.error(`check-site: ${problems.length} problems`)
  process.exit(1)
}
console.log(`check-site: ${pages.size} pages, nothing empty and no broken link`)
