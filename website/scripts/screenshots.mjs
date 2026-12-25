#!/usr/bin/env node
/**
 * Pictures of the built wiki, for reviewing a change by eye.
 *
 * Serves dist/ and photographs each address in light and dark, on a phone and
 * on a desktop. Needs playwright-core and an installed Chrome; CI has both.
 *
 * Usage: node scripts/screenshots.mjs <out-dir> [path ...]
 */
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const [out = 'shots', ...paths] = process.argv.slice(2)
const DIST = resolve(process.env.WIKI_DIST ?? fileURLToPath(new URL('../dist', import.meta.url)))
const BASE = process.env.WIKI_BASE ?? '/pantheon-opencode'
const TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}

const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(BASE, '')
  let file = resolve(DIST, `.${path}`)
  if (file.startsWith(DIST) && existsSync(file) && statSync(file).isDirectory()) {
    file = join(file, 'index.html')
  }
  if (!file.startsWith(DIST) || !existsSync(file)) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const origin = `http://127.0.0.1:${server.address().port}${BASE}`

mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
const problems = []
for (const [device, viewport, scale] of [
  ['desktop', { width: 1360, height: 850 }, 1.5],
  ['phone', { width: 390, height: 844 }, 2],
]) {
  for (const colorScheme of ['dark', 'light']) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: scale,
      colorScheme,
      isMobile: device === 'phone',
      hasTouch: device === 'phone',
    })
    const page = await context.newPage()
    for (const path of paths.length > 0 ? paths : ['/', '/pt-br/']) {
      const name = `${path.replaceAll('/', '-').replace(/^-|-$/g, '') || 'home'}.${device}.${colorScheme}`
      await page.goto(origin + path, { waitUntil: 'networkidle' })
      await page.evaluate(async () => {
        for (const image of document.images) image.loading = 'eager'
        await Promise.all([...document.images].map((image) => image.decode().catch(() => {})))
        await document.fonts.ready
      })
      const extra = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      if (extra > 0) {
        const widest = await page.evaluate(() =>
          [...document.querySelectorAll('body *')]
            .filter((node) => node.getBoundingClientRect().right > innerWidth + 1)
            .slice(0, 6)
            .map((node) => `${node.tagName.toLowerCase()}.${node.className}`),
        )
        problems.push(`${name}: ${extra}px wider than the screen: ${widest.join(', ')}`)
      }
      await page.screenshot({ path: join(out, `${name}.png`), fullPage: true })
      await page.screenshot({ path: join(out, `${name}.top.png`) })
    }
    await context.close()
  }
}
await browser.close()
server.close()
writeFileSync(join(out, 'problems.txt'), `${problems.join('\n')}\n`)
if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
