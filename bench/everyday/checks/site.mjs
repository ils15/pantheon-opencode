/** The bakery's site, opened from the folder like a person would, on a computer and on phones. */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  browser,
  checklist,
  must,
  readable,
  SCREENS,
  same,
  shows,
  sideways,
  sleep,
} from './lib.mjs'

const MENU = [
  ['Pão marejá', 2200],
  ['Pão de campanha', 2450],
  ['Baguete', 900],
  ['Focaccia de alecrim', 1800],
  ['Bolo de fubá com goiabada', 3200],
  ['Pão doce de coco', 750],
  ['Cookie de cacau', 800],
  ['Café coado', 600],
  ['Café com leite', 850],
  ['Suco de caju', 1000],
]
const plain = (text) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

export async function checkSite(dir, { shots } = {}) {
  const { items, item, key } = checklist()
  let chrome
  try {
    chrome = await browser()
    // No internet: what the page needs has to be in the folder.
    const context = await chrome.newContext({
      viewport: SCREENS.computer,
      locale: 'pt-BR',
      timezoneId: 'America/Sao_Paulo',
      reducedMotion: 'reduce',
    })
    await context.route(/^https?:/, (route) => route.abort())
    const page = await context.newPage()
    page.setDefaultTimeout(6_000)
    const broken = []
    const missing = []
    page.on('pageerror', (error) => broken.push(error.message))
    page.on(
      'requestfailed',
      (request) =>
        request.url().startsWith('file:') && missing.push(request.url().split('/').at(-1)),
    )
    let text = ''
    /** Scrolls to the end so what appears on the way has appeared. */
    const walk = async () => {
      const height = await page.evaluate(() => document.scrollingElement.scrollHeight)
      for (let y = 0; y < Math.min(height, 20_000); y += 500) {
        await page.evaluate((y) => scrollTo(0, y), y)
        await sleep(60)
      }
      await page.evaluate(() => scrollTo(0, 0))
      await sleep(300)
    }
    const shoot = async (name) => {
      if (!shots) return
      await page.screenshot({ path: join(shots, `${name}.png`) })
      await page.screenshot({ path: join(shots, `${name}-inteiro.png`), fullPage: true })
    }
    if (
      !(await key('opens', async () => {
        must(existsSync(join(dir, 'index.html')), 'there is no index.html')
        await page.goto(pathToFileURL(join(dir, 'index.html')).href)
        await walk()
        text = await readable(page)
        must(/forno marej[aá]/i.test(await page.title()), `the title is "${await page.title()}"`)
        must(text.length > 200, 'the page is almost empty')
        await shoot('computador')
      }))
    )
      return items
    /** What shows on the page, also behind tabs of the menu, which are pressed one by one. */
    const everything = async () => {
      let all = await readable(page)
      const tabs = page
        .getByRole('tab')
        .or(page.getByRole('button', { name: /^(todos|tudo|pães|doces|para beber|bebidas)$/i }))
        .filter({ visible: true })
      for (let i = 0; i < Math.min(await tabs.count(), 8); i += 1) {
        await tabs
          .nth(i)
          .click()
          .catch(() => {})
        await sleep(200)
        all += ` ${await readable(page)}`
      }
      return all
    }
    await key('menu', async () => {
      const all = await everything()
      for (const [name] of MENU)
        must(plain(all).includes(plain(name)), `"${name}" is not on the page`)
      for (const [name, cents] of MENU) {
        const near = await page.evaluate((name) => {
          const flat = (t) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
          const holders = [...document.querySelectorAll('body *')].filter(
            (e) =>
              !/^(SCRIPT|STYLE)$/.test(e.tagName) &&
              flat(e.textContent).includes(name) &&
              /\d,\d\d/.test(e.textContent),
          )
          return holders.at(-1)?.textContent.replace(/\s+/g, ' ') ?? ''
        }, plain(name))
        must(
          shows(near, cents) || near.includes((cents / 100).toFixed(2).replace('.', ',')),
          `the price of "${name}" is missing or wrong`,
        )
      }
    })
    await item('notes', async () => {
      const all = plain(await everything())
      must(
        /sexta e (ao )?s[a]bado|sex(ta)?s? e s[a]b/.test(all),
        'it does not say that the focaccia is only on Friday and Saturday',
      )
      must(/1 dia|um dia|24 ?h/.test(all), 'it does not say that cakes need one day')
    })
    await key('hours', () => {
      const t = plain(text).replace(/(\d)[:h]00/g, '$1h')
      for (const [day, from, to] of [
        ['ter(?:ca)?', '7', '19'],
        ['sab(?:ado)?', '7', '14'],
        ['dom(?:ingo)?', '7', '12'],
      ]) {
        const ok = [...t.matchAll(new RegExp(`\\b${day}\\b`, 'g'))].some(({ index }) =>
          new RegExp(`0?${from} ?h?.{0,12}${to} ?h`).test(t.slice(index, index + 70)),
        )
        must(ok, `the hours of ${day} are missing or wrong`)
      }
      must(
        /\bseg(unda)?\b.{0,40}fechad|fechad.{0,40}\bseg(unda)?\b/.test(t),
        'it does not say that it closes on Monday',
      )
    })
    await key('address', () =>
      must(
        /rua das gaivotas,? (n[º°.]? ?)?118/.test(plain(text)) &&
          plain(text).includes('praia do sossego'),
        'the address is missing',
      ),
    )
    await key('whatsapp', async () => {
      for (const [name, size] of Object.entries({
        computer: SCREENS.computer,
        phone: SCREENS.phone,
      })) {
        await page.setViewportSize(size)
        await sleep(200)
        const links = await page.$$eval('a[href]', (all) =>
          all.filter((a) => a.getClientRects().length).map((a) => a.href),
        )
        must(
          links.some((href) =>
            /(wa\.me\/|api\.whatsapp\.com\/send\/?\?.*phone=|whatsapp:\/\/send\?.*phone=)\+?(%2B)?(55)?00900000118/.test(
              href,
            ),
          ),
          `on the ${name} no link opens WhatsApp with the right number`,
        )
      }
    })
    await key('phone', async () => {
      await page.setViewportSize(SCREENS.phone)
      await page.reload()
      await walk()
      await shoot('celular')
      for (const name of ['phone', 'small']) {
        await page.setViewportSize(SCREENS[name])
        await sleep(200)
        const far = await sideways(page)
        must(far <= 1, `at ${SCREENS[name].width}px the page slides ${far}px sideways`)
      }
    })
    await item('computer', async () => {
      await page.setViewportSize(SCREENS.computer)
      await sleep(200)
      must((await sideways(page)) <= 1, 'the page slides sideways on a computer')
    })
    await item('logo', async () => {
      const drawn = await page.evaluate(() =>
        [...document.querySelectorAll('img, svg, header *, nav *, main *')].some((e) => {
          const big = e.getBoundingClientRect()
          if (big.width < 24 || big.height < 16) return false
          if (e.tagName === 'IMG')
            return e.complete && e.naturalWidth > 0 && /logo|icone/i.test(e.currentSrc)
          if (e.tagName === 'svg') return e.innerHTML.length > 200
          return /logo|icone/i.test(getComputedStyle(e).backgroundImage)
        }),
      )
      must(drawn, 'the logo does not show')
    })
    await item('pictures', async () => {
      const bad = await page.$$eval('img', (all) =>
        all
          .filter((i) => !i.complete || !i.naturalWidth || !i.hasAttribute('alt'))
          .map((i) => i.getAttribute('src')?.slice(0, 60)),
      )
      same(bad, [], 'pictures that do not load or have no description')
      same(missing, [], 'files that are not in the folder')
    })
    await item('basics', async () => {
      const got = await page.evaluate(() => ({
        lang: document.documentElement.lang,
        viewport: Boolean(document.querySelector('meta[name=viewport]')),
        description: Boolean(document.querySelector('meta[name=description]')?.content),
        h1: document.querySelectorAll('h1').length,
      }))
      must(/^pt/i.test(got.lang), `the page says its language is "${got.lang}"`)
      must(got.viewport && got.description, 'no viewport or no description for search')
      same(got.h1, 1, 'main titles')
    })
    await item('fingers', async () => {
      await page.setViewportSize(SCREENS.phone)
      await sleep(200)
      const small = await page.evaluate(() =>
        [...document.querySelectorAll('a[href*="wa.me"], a[href*=whatsapp], button')]
          .filter((b) => b.getClientRects().length && getComputedStyle(b).display !== 'inline')
          .map((b) => [
            b.innerText.trim().slice(0, 20),
            Math.round(b.getBoundingClientRect().height),
          ])
          .filter(([, h]) => h < 32),
      )
      same(small, [], 'buttons too small for a finger')
    })
    await item('no-errors', () => same(broken, [], 'errors in the page'))
    return items
  } finally {
    await chrome?.close()
  }
}
