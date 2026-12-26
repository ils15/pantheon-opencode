/** The bakery's logo: three SVG files, drawn in a browser and measured. Taste is judged apart. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { browser, checklist, must } from './lib.mjs'

const FILES = ['logo.svg', 'logo-escuro.svg', 'icone.svg']

/**
 * Runs in the page: draws the SVG on `ground` and measures what is there. `room` is extra space around it.
 * With `own`, a logo that brings its own background is measured against that one.
 */
async function measure([source, ground, width, room, own]) {
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
  if (doc.querySelector('parsererror') || doc.documentElement.tagName !== 'svg')
    return { bad: 'it is not valid SVG' }
  const svg = doc.documentElement
  let box = svg
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number)
  if (!box) {
    const [w, h] = ['width', 'height'].map((n) => Number.parseFloat(svg.getAttribute(n)))
    if (!w || !h) return { bad: 'it has neither viewBox nor size' }
    box = [0, 0, w, h]
  }
  const [x, y, w, h] = box
  svg.setAttribute(
    'viewBox',
    [x - w * room, y - h * room, w * (1 + 2 * room), h * (1 + 2 * room)].join(' '),
  )
  const height = Math.max(1, Math.round((width * h) / w))
  svg.setAttribute('width', width)
  svg.setAttribute('height', height)
  svg.removeAttribute('preserveAspectRatio')
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(doc))}`
  await image.decode()
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const pen = canvas.getContext('2d', { willReadFrequently: true })
  pen.fillStyle = ground
  pen.fillRect(0, 0, width, height)
  let [r0, g0, b0] = pen.getImageData(0, 0, 1, 1).data
  pen.drawImage(image, 0, 0, width, height)
  const { data } = pen.getImageData(0, 0, width, height)
  if (own) {
    const seen = new Map()
    for (let i = 0; i < data.length; i += 4) {
      const color = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]
      seen.set(color, (seen.get(color) ?? 0) + 1)
    }
    const [most] = [...seen].sort((a, b) => b[1] - a[1])[0]
    ;[r0, g0, b0] = [most >> 16, (most >> 8) & 255, most & 255]
  }
  const light = (r, g, b) => {
    const [R, G, B] = [r, g, b].map((v) =>
      v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
    )
    return 0.2126 * R + 0.7152 * G + 0.0722 * B
  }
  const back = light(r0, g0, b0)
  let ink = 0
  let clear = 0
  let outside = 0
  let [left, top, right, bottom] = [width, height, 0, 0]
  const margin = room / (1 + 2 * room)
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
    if (Math.abs(r - r0) + Math.abs(g - g0) + Math.abs(b - b0) < 40) continue
    const px = (i / 4) % width
    const py = Math.floor(i / 4 / width)
    ink += 1
    const l = light(r, g, b)
    if ((Math.max(l, back) + 0.05) / (Math.min(l, back) + 0.05) >= 3) clear += 1
    left = Math.min(left, px)
    right = Math.max(right, px)
    top = Math.min(top, py)
    bottom = Math.max(bottom, py)
    if (
      px < width * margin - 2 ||
      px > width * (1 - margin) + 2 ||
      py < height * margin - 2 ||
      py > height * (1 - margin) + 2
    )
      outside += 1
  }
  const area = width * height
  return {
    ink: ink / area,
    clear: ink ? clear / ink : 0,
    outside: outside / area,
    wide: (right - left) / width,
    tall: (bottom - top) / height,
    ratio: w / h,
  }
}

export async function checkLogo(dir, { shots } = {}) {
  const { items, item, key } = checklist()
  const read = (name) => readFileSync(join(dir, name), 'utf8')
  let chrome
  try {
    chrome = await browser()
    const page = await (
      await chrome.newContext({ viewport: { width: 1000, height: 640 }, deviceScaleFactor: 2 })
    ).newPage()
    await page.route(/^https?:/, (route) => route.abort())
    const draw = async (name, ground, width, room = 0, own = false) => {
      const got = await page.evaluate(measure, [read(name), ground, width, room, own])
      must(!got.bad, `${name}: ${got.bad}`)
      return got
    }
    if (
      !(await key('files', async () => {
        for (const name of FILES) must(existsSync(join(dir, name)), `there is no ${name}`)
        for (const name of FILES)
          must(
            (await draw(name, '#ffffff', 600)).ink + (await draw(name, '#111111', 600)).ink > 0.02,
            `${name} draws nothing`,
          )
        if (shots) {
          await page.setContent(
            `<style>body{margin:0;display:grid;grid-template-columns:1fr 1fr}div{height:320px;display:grid;place-items:center;overflow:hidden}img{max-width:80%;max-height:70%}</style><div style="background:#fff"><img src="${uri(read('logo.svg'))}" style="width:80%"></div><div style="background:#141a1c"><img src="${uri(read('logo-escuro.svg'))}" style="width:80%"></div><div style="background:#fff"><img src="${uri(read('icone.svg'))}" width="200" height="200"></div><div style="background:#e9e4da;grid-auto-flow:column">${[64, 32, 16].map((s) => `<img src="${uri(read('icone.svg'))}" width="${s}" height="${s}">`).join('')}</div>`,
          )
          await page.waitForTimeout(300)
          await page.screenshot({ path: join(shots, 'logo.png') })
        }
      }))
    )
      return items
    await key('name', () => {
      for (const name of ['logo.svg', 'logo-escuro.svg']) {
        const words = read(name).replace(/<style[\s\S]*?<\/style>/g, ' ')
        const written = words
          .replace(/<(title|desc)[\s\S]*?<\/\1>/g, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&#225;|&aacute;|&#xE1;/gi, 'á')
          .replace(/\s+/g, '')
          .toLowerCase()
        const drawn = !/<text/.test(words) && /<path/.test(words) && /marejá/i.test(words) // letters as shapes
        must(
          written.includes('fornomarejá') ||
            (written.includes('forno') && written.includes('marejá')) ||
            drawn,
          `${name} does not have the name written right`,
        )
      }
    })
    await key('on-light', async () => {
      const got = await draw('logo.svg', '#ffffff', 600, 0, true)
      must(got.clear >= 0.4 && got.ink * got.clear > 0.02, 'logo.svg is hard to see on white')
    })
    await key('on-dark', async () => {
      const got = await draw('logo-escuro.svg', '#111111', 600, 0, true)
      must(
        got.clear >= 0.4 && got.ink * got.clear > 0.02,
        'logo-escuro.svg is hard to see on black',
      )
    })
    await key('uncut', async () => {
      for (const name of FILES)
        for (const ground of ['#ffffff', '#111111'])
          must(
            (await draw(name, ground, 600, 0.25)).outside < 0.0015,
            `part of ${name} falls outside the picture and is cut`,
          )
    })
    await item('square-icon', async () => {
      const { ratio } = await draw('icone.svg', '#ffffff', 64)
      must(Math.abs(ratio - 1) < 0.02, 'icone.svg is not square')
    })
    await item('small-icon', async () => {
      const got = await draw('icone.svg', '#ffffff', 32)
      must(got.wide >= 0.6 && got.tall >= 0.6, 'at 32px the symbol does not fill its space')
      must(got.clear * got.ink >= 0.12, 'at 32px the symbol hardly shows on white')
    })
    await item('on-its-own', () => {
      for (const name of FILES) {
        const text = read(name)
        must(
          !/<image|<script|<foreignObject|@import/i.test(text),
          `${name} uses a picture, a script or a font from outside`,
        )
        must(
          !/(href|src)\s*=\s*["'](https?:|\/\/)|url\(["']?(https?:|\/\/)/i.test(text),
          `${name} depends on another address`,
        )
      }
    })
    await item('light-files', () => {
      for (const name of FILES) must(read(name).length < 60_000, `${name} is too heavy for a logo`)
    })
    return items
  } finally {
    await chrome?.close()
  }
}
const uri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
