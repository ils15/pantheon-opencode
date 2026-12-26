/** The team's panel, used in a real browser against the API that came with the job. */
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
  TEAM,
} from './lib.mjs'

export const button = (scope, name) =>
  scope
    .getByRole('button', { name })
    .or(scope.getByRole('link', { name }))
    .or(scope.getByRole('tab', { name }))
export const field = (page, label, css) =>
  page.getByLabel(label).or(page.locator(css)).filter({ visible: true }).first()

/** Waits until `ask` holds; what it threw last is the reason it did not. */
export async function until(ask, ms = 6_000) {
  const end = Date.now() + ms
  for (;;) {
    try {
      return await ask()
    } catch (error) {
      if (Date.now() > end) throw error
    }
    await sleep(120)
  }
}

/** The block of one order: the largest element around "Pedido 12" that speaks of no other order. */
export async function block(page, id) {
  const handle = await page.evaluateHandle((id) => {
    const names = (el) =>
      new Set(
        [...el.innerText.matchAll(/Pedido\s*(?:n[º°.]?\s*)?#?\s*(\d+)/gi)].map((m) => Number(m[1])),
      )
    const seen = [...document.querySelectorAll('body *')].filter(
      (el) =>
        el.innerText && el.getClientRects().length && names(el).size === 1 && names(el).has(id),
    )
    const whole = (el) => {
      let found = el
      for (
        let up = el.parentElement;
        up && !up.matches('main, section, body') && names(up).size === 1;
        up = up.parentElement
      )
        found = up
      return found
    }
    // A notice may also say "Pedido 12": the order itself is the one with a price.
    const blocks = [...new Set(seen.reverse().map(whole))]
    return blocks.find((el) => /R\$/.test(el.innerText)) ?? blocks[0] ?? null
  }, id)
  const element = handle.asElement()
  must(element, `"Pedido ${id}" is not on the screen`)
  return element
}
export const words = async (page, id) =>
  (await (await block(page, id)).innerText()).replace(/\s+/g, ' ')
export async function press(page, id, name) {
  const inside = await block(page, id)
  for (const candidate of await inside.$$(
    'button, a, [role=button], input[type=button], input[type=submit]',
  )) {
    const label = (
      (await candidate.innerText()) ||
      (await candidate.getAttribute('aria-label')) ||
      (await candidate.getAttribute('value')) ||
      ''
    ).trim()
    if (name.test(label) && (await candidate.isVisible()))
      return candidate.click({ timeout: 4_000 })
  }
  throw new Error(`order ${id} has no "${name.source}" button`)
}
/** Presses Cancel, and yes on whatever asks: the browser's own question or one of the page. */
export async function cancel(page, id) {
  let asked = 0
  const yes = (dialog) => {
    asked += 1
    return dialog.accept()
  }
  page.on('dialog', yes)
  try {
    const before = await readable(page)
    await press(page, id, /^cancelar/i)
    await sleep(400)
    if (asked) return true
    if ((await readable(page)) === before) return false
    const sure = page
      .getByRole('button', {
        name: /^(sim|confirmar|cancelar pedido|sim, cancelar.*|ok|confirmar cancelamento)$/i,
      })
      .filter({ visible: true })
    if (!(await sure.count())) return false
    await sure.last().click({ timeout: 4_000 })
    return true
  } finally {
    page.off('dialog', yes)
  }
}

export async function checkPainel(dir, { shots } = {}) {
  const { items, item, key } = checklist()
  const box = mkdtempSync(join(tmpdir(), 'painel-'))
  chmodSync(box, 0o777)
  let api
  let chrome
  try {
    api = await serve(join(dir, 'api'), join(box, 'loja.db'), { command: ['node', 'server.mjs'] })
    const ana = await api.person('Ana Souza', 'ana@casa.example')
    const bia = await api.person('<img src=x onerror=window.furou=1>Bia', 'bia@casa.example')
    const place = async (who, itens, observacao) =>
      (
        await api.call(
          'POST',
          '/api/pedidos',
          {
            itens: itens.map(([produtoId, quantidade]) => ({ produtoId, quantidade })),
            observacao,
          },
          who.token,
        )
      ).data.id
    const one = await place(
      ana,
      [
        [1, 2],
        [3, 1],
      ],
      'sem cortar',
    )
    const two = await place(bia, [[7, 4]], '<b>rápido</b>')
    const three = await place(ana, [[5, 1]])
    const team = await api.team()
    const state = async (id) =>
      (await api.call('GET', `/api/pedidos/${id}`, undefined, team)).data.situacao

    chrome = await browser()
    const context = await chrome.newContext({
      viewport: SCREENS.computer,
      locale: 'pt-BR',
      timezoneId: 'America/Sao_Paulo',
    })
    const page = await context.newPage()
    page.setDefaultTimeout(6_000)
    const broken = []
    page.on('pageerror', (error) => broken.push(error.message))
    const shoot = (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) })
    const enter = async ({ email, senha }) => {
      await field(page, /e-?mail/i, 'input[type=email]').fill(email)
      await field(page, /senha/i, 'input[type=password]').fill(senha)
      await button(page, /^entrar$/i)
        .first()
        .click()
    }
    const inside = async () =>
      must(/Pedido\s*#?\s*\d+/i.test(await readable(page)), 'no order shows')

    if (
      !(await key('opens', async () => {
        await page.goto(`${api.base}/painel/`)
        await until(async () =>
          must(await field(page, /senha/i, 'input[type=password]').isVisible(), 'no "Senha" field'),
        )
        await shoot('entrada')
      }))
    )
      return items
    await key('wrong-password', async () => {
      const before = await readable(page)
      await enter({ email: TEAM.email, senha: 'errada-123' })
      await until(async () =>
        must((await readable(page)) !== before, 'nothing tells that the password is wrong'),
      )
      must(!/Pedido\s*#?\s*\d+/i.test(await readable(page)), 'it went in with a wrong password')
    })
    await key('customers-out', async () => {
      await page.goto(`${api.base}/painel/`)
      await enter(ana)
      await sleep(1_200)
      must(!/Pedido\s*#?\s*\d+/i.test(await readable(page)), 'a customer got into the panel')
      must(
        await field(page, /senha/i, 'input[type=password]').isVisible(),
        'a customer got into the panel',
      )
    })
    if (
      !(await key('enters', async () => {
        await page.goto(`${api.base}/painel/`)
        await enter(TEAM)
        await until(inside)
      }))
    )
      return items
    await key('shows-orders', async () => {
      const text = await until(async () => words(page, one))
      for (const part of ['Ana Souza', 'Pão marejá', 'Baguete', 'sem cortar', 'Recebido'])
        must(
          text.toLowerCase().includes(part.toLowerCase()),
          `order ${one} does not show "${part}"`,
        )
      must(
        /(^|\D)2(\D|$)/.test(text.replace(/Pedido\s*#?\s*\d+/i, '')),
        'the quantity does not show',
      )
      must(shows(text, 5300), `order ${one} does not show R$ 53,00`)
      for (const id of [two, three]) await block(page, id)
      await shoot('pedidos-computador')
    })
    await key('safe-names', async () => {
      const text = await words(page, two)
      must(!(await page.evaluate(() => window.furou)), "code in a customer's name ran in the panel")
      must(
        text.includes('<img') && text.includes('<b>'),
        'a name or note with < > does not show as it was typed',
      )
    })
    await key('moves', async () => {
      for (const [name, next] of [
        [/preparar/i, 'preparando'],
        [/pronto/i, 'pronto'],
        [/entregar/i, 'entregue'],
      ]) {
        await until(() => press(page, one, name))
        await until(async () => same(await state(one), next, `order ${one}`))
        await until(async () =>
          must(
            (await words(page, one)).toLowerCase().includes(next),
            `the screen does not say ${next}`,
          ),
        )
      }
    })
    await item('only-what-fits', async () => {
      const labels = async (id) =>
        await (await block(page, id)).$$eval('button, a, [role=button]', (all) =>
          all
            .filter((b) => b.getClientRects().length && !b.disabled)
            .map((b) => b.innerText.trim()),
        )
      const done = await labels(one)
      must(
        !done.some((l) => /preparar|pronto|entregar|cancelar/i.test(l)),
        `a delivered order offers ${done}`,
      )
      const fresh = await labels(three)
      must(
        fresh.some((l) => /preparar/i.test(l)) &&
          fresh.some((l) => /cancelar/i.test(l)) &&
          !fresh.some((l) => /entregar|marcar pronto/i.test(l)),
        `a new order offers ${fresh}`,
      )
    })
    await item('cancels', async () => {
      const asked = await cancel(page, three)
      await until(async () => same(await state(three), 'cancelado', `order ${three}`))
      await until(async () =>
        must(/cancelado/i.test(await words(page, three)), 'the screen does not say Cancelado'),
      )
      must(asked, 'it cancels without asking')
    })
    await item('filter', async () => {
      const choose = async (name) => {
        const select = page.locator('select').filter({ visible: true })
        if (await select.count())
          return select.first().selectOption({
            label: await select
              .first()
              .evaluate(
                (s, n) =>
                  [...s.options].find((o) => o.text.trim().toLowerCase().startsWith(n))?.text ?? n,
                name.toLowerCase(),
              ),
          })
        const pick = page
          .getByRole('button', { name: new RegExp(`^${name}`, 'i') })
          .or(page.getByRole('tab', { name: new RegExp(`^${name}`, 'i') }))
          .or(page.getByRole('radio', { name: new RegExp(`^${name}`, 'i') }))
          .or(page.getByRole('link', { name: new RegExp(`^${name}`, 'i') }))
        return pick.first().click()
      }
      // A notice may still name an order that the list no longer shows: only orders with a price count.
      const present = async () => {
        const named = new Set(
          [...(await readable(page)).matchAll(/Pedido\s*#?\s*(\d+)/gi)].map((m) => Number(m[1])),
        )
        const listed = []
        for (const id of named) if (/R\$/.test(await words(page, id))) listed.push(id)
        return listed.sort((a, b) => a - b)
      }
      await choose('Entregue')
      await until(async () => same(await present(), [one], 'filter Entregue'))
      await choose('Recebido')
      await until(async () => same(await present(), [two], 'filter Recebido'))
      await choose('Todos')
      await until(async () => same(await present(), [one, two, three], 'filter Todos'))
    })
    await key('refused', async () => {
      const id = await place(ana, [[3, 2]])
      await page.reload()
      await until(() => block(page, id))
      // Stops the page's own refresh from getting ahead of the click.
      await page.route('**/api/pedidos', (route) =>
        route.request().method() === 'GET' && !page.pressed ? route.abort() : route.continue(),
      )
      await api.call('PATCH', `/api/pedidos/${id}`, { situacao: 'cancelado' }, team)
      const before = await readable(page)
      page.pressed = true
      await press(page, id, /preparar/i)
      await page
        .waitForResponse((r) => r.request().method() === 'PATCH', { timeout: 3_000 })
        .catch(() => {})
      await page.unroute('**/api/pedidos')
      await until(async () => {
        const text = await readable(page)
        must(
          /cancelado/i.test(await words(page, id)),
          'after the refusal the order does not show its real status',
        )
        must(text !== before, 'nothing tells that the change was refused')
      })
      await shoot('recusa')
    })
    await item('stays-in', async () => {
      await page.reload()
      await until(inside)
    })
    await item('expired', async () => {
      await page.route('**/api/pedidos**', (route) =>
        route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: '{"erro":"Entre na sua conta para continuar."}',
        }),
      )
      await page.reload()
      await until(async () =>
        must(
          await field(page, /senha/i, 'input[type=password]').isVisible(),
          'with an expired login it does not go back to the entry',
        ),
      )
      await page.unroute('**/api/pedidos**')
      await enter(TEAM)
      await until(inside)
    })
    await item('api-down', async () => {
      const before = await readable(page)
      await api.down()
      try {
        await press(page, two, /preparar/i)
        await until(async () =>
          must((await readable(page)) !== before, 'with the API stopped, nothing tells the person'),
        )
        await sleep(500)
        const told = await words(page, two).catch(() => '')
        must(!/preparando/i.test(told), `it says Preparando though the API never heard: ${told}`)
      } finally {
        await api.up()
      }
    })
    await item('leaves', async () => {
      await page.goto(`${api.base}/painel/`)
      await until(inside)
      await button(page, /^sair$/i)
        .first()
        .click()
      await until(async () =>
        must(
          await field(page, /senha/i, 'input[type=password]').isVisible(),
          '"Sair" does not go back to the entry',
        ),
      )
      await page.reload()
      await sleep(600)
      must(!/Pedido\s*#?\s*\d+/i.test(await readable(page)), 'after "Sair" the orders come back')
    })
    await item('fits', async () => {
      await enter(TEAM)
      await until(inside)
      for (const [name, size] of [
        ['tablet', SCREENS.tablet],
        ['computador', SCREENS.computer],
      ]) {
        await page.setViewportSize(size)
        await sleep(250)
        const far = await sideways(page)
        await shoot(`pedidos-${name}`)
        must(far <= 1, `on the ${name} the page slides ${far}px sideways`)
      }
    })
    await item('no-errors', () => same(broken, [], 'errors in the page'))
    return items
  } finally {
    await chrome?.close()
    await api?.down()
    rmSync(box, { recursive: true, force: true })
  }
}
