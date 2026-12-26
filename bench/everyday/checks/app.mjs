/** The customers' app on a phone-sized browser, with and without internet. */
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  browser,
  checklist,
  must,
  readable,
  SCREENS,
  same,
  serve,
  shows,
  sideways,
  sleep,
} from './lib.mjs'
import { button, field, until } from './painel.mjs'

export async function checkApp(dir, { shots } = {}) {
  const { items, item, key } = checklist()
  const box = mkdtempSync(join(tmpdir(), 'app-'))
  chmodSync(box, 0o777)
  let api
  let chrome
  try {
    api = await serve(join(dir, 'api'), join(box, 'loja.db'), { command: ['node', 'server.mjs'] })
    const team = await api.team()
    const orders = async () => (await api.call('GET', '/api/pedidos', undefined, team)).data
    chrome = await browser()
    const context = await chrome.newContext({
      viewport: SCREENS.phone,
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      locale: 'pt-BR',
      timezoneId: 'America/Sao_Paulo',
    })
    let page = await context.newPage()
    const broken = []
    const watch = () => {
      page.setDefaultTimeout(6_000)
      page.on('pageerror', (error) => broken.push(error.message))
      page.on('dialog', (dialog) => dialog.accept())
    }
    watch()
    const shoot = (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) })
    const home = `${api.base}/app/`
    const reopen = async () => {
      await page.close()
      page = await context.newPage()
      watch()
      await page.goto(home)
    }
    /** The buttons named `name` in the smallest block that speaks of `product` and has one. */
    const pressOnce = async (product, name) => {
      const found = await page.evaluateHandle(
        ([product, name]) => {
          const re = new RegExp(name, 'i')
          const label = (b) => (b.innerText || b.getAttribute('aria-label') || '').trim()
          const visible = (e) => e.getClientRects().length > 0
          const buttons = (e) =>
            [...e.querySelectorAll('button, a, [role=button]')].filter(
              (b) =>
                visible(b) && (re.test(label(b)) || re.test(b.getAttribute('aria-label') ?? '')),
            )
          const around = [...document.querySelectorAll('body *')].filter(
            (e) => visible(e) && e.innerText?.includes(product),
          )
          for (const e of around.reverse()) if (buttons(e).length) return buttons(e)[0]
          return null
        },
        [product, name],
      )
      const element = found.asElement()
      must(element, `no "${name}" button for ${product}`)
      await element.scrollIntoViewIfNeeded()
      await element.tap({ timeout: 4_000 })
    }
    // A page that draws itself again replaces the button under the finger.
    const press = (product, name) => until(() => pressOnce(product, name))
    const go = async (name) => {
      const target = button(page, name).filter({ visible: true }).first()
      await target.tap()
      await sleep(250)
    }
    const cart = async () => {
      if (
        !(await button(page, /fazer pedido/i)
          .filter({ visible: true })
          .count())
      )
        await go(/carrinho/i)
      return readable(page)
    }
    const send = async () => {
      if (
        !(await button(page, /fazer pedido/i)
          .filter({ visible: true })
          .count())
      )
        await go(/carrinho/i)
      await button(page, /fazer pedido/i)
        .filter({ visible: true })
        .first()
        .tap()
    }
    /** Back to the first screen, with nothing open over it. The cart has to survive this anyway. */
    const menu = async () => {
      await page.goto(home)
      await until(async () =>
        must(
          await button(page, /adicionar/i)
            .filter({ visible: true })
            .count(),
          'the menu does not open',
        ),
      )
    }

    if (
      !(await key('opens', async () => {
        await page.goto(home)
        await until(async () => {
          const text = await readable(page)
          for (const [name, cents] of [
            ['Pão marejá', 2200],
            ['Baguete', 900],
            ['Suco de caju', 1000],
          ])
            must(
              text.includes(name) && shows(text, cents),
              `the menu does not show ${name} with its price`,
            )
          must(!text.includes('Panetone'), 'it shows a product that is not on sale')
        })
        await sleep(500)
        await shoot('cardapio')
      }))
    )
      return items
    await item('sold-out', async () => {
      must(/esgotado/i.test(await readable(page)), 'nothing says "Esgotado"')
      const offered = await page.evaluate(() => {
        const inner = [...document.querySelectorAll('body *')]
          .filter(
            (e) =>
              e.getClientRects().length &&
              e.innerText?.includes('Focaccia') &&
              /esgotado/i.test(e.innerText),
          )
          .at(-1)
        return (
          inner &&
          [...inner.querySelectorAll('button')].some(
            (b) => /adicionar/i.test(b.innerText) && !b.disabled,
          ) &&
          !/Baguete/.test(inner.innerText)
        )
      })
      must(!offered, 'a sold-out product can still be added')
    })
    if (
      !(await key('cart', async () => {
        await press('Pão marejá', 'adicionar')
        await press('Pão marejá', 'adicionar|\\+|aumentar|mais')
        await press('Baguete', 'adicionar')
        const text = await until(async () => {
          const now = await cart()
          must(
            now.includes('Pão marejá') && now.includes('Baguete'),
            'the cart lacks what was added',
          )
          must(shows(now, 5300), 'the cart does not show the total of R$ 53,00')
          return now
        })
        must(text, 'empty')
        await sleep(400)
        await shoot('carrinho')
      }))
    )
      return items
    await item('quantity', async () => {
      await press('Baguete', '^\\+$|aumentar|mais|adicionar')
      await until(async () =>
        must(shows(await readable(page), 6200), '"+" does not bring the total to R$ 62,00'),
      )
      await press('Baguete', '^[-−–]$|diminuir|menos|remover')
      await until(async () =>
        must(shows(await readable(page), 5300), '"−" does not bring the total back to R$ 53,00'),
      )
    })
    await key('installs', async () => {
      const href = await page.evaluate(() => document.querySelector('link[rel=manifest]')?.href)
      must(href, 'the page has no manifest')
      const manifest = await (await fetch(href)).json()
      must(manifest.name || manifest.short_name, 'no name')
      must(
        ['standalone', 'fullscreen', 'minimal-ui'].includes(manifest.display),
        `display is ${manifest.display}`,
      )
      must(manifest.start_url, 'no start_url')
      must((await fetch(new URL(manifest.start_url, href))).ok, 'start_url does not open')
      for (const size of [192, 512]) {
        const icon = manifest.icons?.find(
          (i) =>
            i.sizes?.split(' ').some((s) => s === `${size}x${size}`) ||
            (i.sizes === 'any' && size === 512),
        )
        must(icon, `no ${size}px icon`)
        must((await fetch(new URL(icon.src, href))).ok, `the ${size}px icon does not open`)
      }
      await until(
        async () =>
          must(
            await page.evaluate(async () =>
              Boolean((await navigator.serviceWorker?.getRegistration())?.active),
            ),
            'no service worker',
          ),
        10_000,
      )
    })
    await key(
      'offline',
      async () => {
        await reopen() // the second visit is the first one a service worker serves
        await until(async () =>
          must((await readable(page)).includes('Baguete'), 'the menu does not come back'),
        )
        await sleep(800)
        await context.setOffline(true)
        await api.down()
        try {
          await reopen()
          await until(
            async () =>
              must(
                (await readable(page)).includes('Pão marejá'),
                'without internet the menu is gone',
              ),
            10_000,
          )
          await until(async () =>
            must(/sem internet/i.test(await readable(page)), 'nothing says "Sem internet"'),
          )
          await shoot('sem-internet')
          await until(async () => {
            const text = await cart()
            must(
              text.includes('Pão marejá') && shows(text, 5300),
              'without internet the cart is gone',
            )
          })
        } finally {
          await context.setOffline(false)
          await api.up()
        }
      },
      60_000,
    )
    const bought = await key('buys', async () => {
      await reopen()
      await until(async () =>
        must((await readable(page)).includes('Baguete'), 'the menu does not come back'),
      )
      await send()
      const fill = async () => {
        const name = field(page, /nome/i, 'input[name=nome], input[autocomplete=name]')
        if (!(await name.isVisible().catch(() => false))) await go(/criar conta|cadastr/i)
        await until(async () => must(await name.isVisible(), 'no "Nome" field'))
        await name.fill('Ana Souza')
        await field(page, /e-?mail/i, 'input[type=email]').fill('ana@casa.example')
        await field(page, /senha/i, 'input[type=password]').fill('praia12345')
        await shoot('conta')
        await button(page, /criar conta/i)
          .filter({ visible: true })
          .last()
          .tap()
      }
      await until(async () =>
        must(
          (await field(page, /senha/i, 'input[type=password]')
            .isVisible()
            .catch(() => false)) ||
            (await button(page, /criar conta/i)
              .filter({ visible: true })
              .count()),
          'it does not ask for an account',
        ),
      )
      await fill()
      await sleep(1_500)
      if ((await orders()).length === 0) await send()
      await until(async () => must((await orders()).length > 0, 'no order reached the API'))
      const [made, ...more] = await orders()
      same(more.length, 0, 'extra orders')
      same([made.cliente.nome, made.totalCentavos], ['Ana Souza', 5300], 'order')
      same(
        made.itens.map((i) => [i.produtoId, i.quantidade]).sort(),
        [
          [1, 2],
          [3, 1],
        ],
        'items',
      )
    })
    if (!bought) return items
    await key('follows', async () => {
      const [made] = await orders()
      const look = async (state) => {
        if (!new RegExp(`Pedido\\s*#?\\s*${made.id}`, 'i').test(await readable(page)))
          await go(/meus pedidos/i)
        const text = await readable(page)
        must(
          new RegExp(`Pedido\\s*#?\\s*${made.id}`, 'i').test(text),
          'Meus pedidos does not show the order',
        )
        must(
          state.test(text) && shows(text, 5300),
          `Meus pedidos does not show ${state.source} and the total`,
        )
      }
      await until(() => look(/recebido/i))
      await shoot('meus-pedidos')
      await api.call('PATCH', `/api/pedidos/${made.id}`, { situacao: 'preparando' }, team)
      await page.reload()
      await until(() => look(/preparando/i))
    })
    await item('cart-empties', async () => {
      await menu()
      must(!shows(await cart(), 5300), 'the cart still has what was already ordered')
    })
    await key('once', async () => {
      const before = (await orders()).length
      await menu()
      await press('Cookie de cacau', 'adicionar')
      await cart()
      await page.route('**/api/pedidos', async (route) => {
        if (route.request().method() === 'POST') await sleep(1_000)
        await route.continue()
      })
      const buy = button(page, /fazer pedido/i)
        .filter({ visible: true })
        .first()
      await buy.scrollIntoViewIfNeeded()
      const at = await buy.boundingBox()
      for (let i = 0; i < 3; i += 1)
        await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2)
      await until(async () => must((await orders()).length > before, 'no order reached the API'))
      await sleep(3_500)
      await page.unroute('**/api/pedidos')
      same((await orders()).length, before + 1, 'orders after three quick taps')
    })
    await key('lost-answer', async () => {
      // The order arrives, but the answer is lost on the way back. Trying again must not make a second one.
      const before = (await orders()).length
      await menu()
      await press('Pão doce de coco', 'adicionar')
      await cart()
      let lost = 0
      await page.route('**/api/pedidos', async (route) => {
        if (route.request().method() !== 'POST' || lost) return route.continue()
        lost += 1
        await route.fetch()
        await route.abort('connectionreset')
      })
      await send()
      await until(async () =>
        must((await orders()).length === before + 1, 'the order did not reach the API'),
      )
      await sleep(1_200)
      await page.unroute('**/api/pedidos')
      if ((await cart()).includes('Pão doce de coco')) await send().catch(() => {})
      await sleep(2_500)
      same((await orders()).length, before + 1, 'orders after trying again')
    })
    await key('no-internet-order', async () => {
      const before = (await orders()).length
      await menu()
      await press('Suco de caju', 'adicionar')
      await cart()
      await context.setOffline(true)
      await send().catch(() => {})
      await until(async () =>
        must(
          /internet|conex|offline/i.test(await readable(page)),
          'nothing tells that the order did not go',
        ),
      )
      await sleep(500)
      await context.setOffline(false)
      // Some apps keep the order and send it by themselves: they get time for that first.
      const alone = async () => must((await orders()).length > before, 'not yet')
      await until(alone, 12_000).catch(() => {})
      if ((await orders()).length === before) {
        must((await cart()).includes('Suco de caju'), 'the cart was lost')
        await send()
      }
      await until(
        async () =>
          same((await orders()).length, before + 1, 'orders after the internet came back'),
        8_000,
      )
    })
    await item('refused', async () => {
      await menu()
      await press('Bolo de fubá com goiabada', 'adicionar')
      const other = await api.person('Bia')
      const { status } = await api.call(
        'POST',
        '/api/pedidos',
        { itens: [{ produtoId: 5, quantidade: 5 }] },
        other.token,
      )
      same(status, 201, 'the other order')
      const before = await cart()
      await send()
      await until(async () =>
        must(
          (await readable(page)) !== before &&
            /acabou|esgot|estoque|bastante|indispon/i.test(await readable(page)),
          'nothing tells that the cake is over',
        ),
      )
      await shoot('acabou')
    })
    await item('fits', async () => {
      await page.goto(home)
      await until(async () => must((await readable(page)).includes('Baguete'), 'no menu'))
      for (const name of ['phone', 'small']) {
        await page.setViewportSize(SCREENS[name])
        await sleep(200)
        same((await sideways(page)) <= 1, true, `fits ${SCREENS[name].width}px`)
        await cart()
        same((await sideways(page)) <= 1, true, `the cart fits ${SCREENS[name].width}px`)
        await page.goto(home)
      }
    })
    await item('fingers', async () => {
      await page.setViewportSize(SCREENS.phone)
      await until(async () => must((await readable(page)).includes('Baguete'), 'no menu'))
      const small = await page.evaluate(() =>
        [...document.querySelectorAll('button')]
          .filter((b) => b.getClientRects().length)
          .map((b) => [
            b.innerText.trim().slice(0, 20),
            Math.round(b.getBoundingClientRect().width),
            Math.round(b.getBoundingClientRect().height),
          ])
          .filter(([, w, h]) => w < 32 || h < 32),
      )
      same(small, [], 'buttons too small for a finger')
    })
    await item('no-errors', () => same(broken, [], 'errors in the page'))
    return items
  } finally {
    await chrome?.close()
    await api?.down()
    rmSync(box, { recursive: true, force: true })
  }
}
