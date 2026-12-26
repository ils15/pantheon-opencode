/** A change asked on a system in use: coupons, the oversold cake, and nothing lost on the way. */
import { chmodSync, copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { makeDatabase, PEOPLE } from '../lib-dados.mjs'
import {
  browser,
  checklist,
  install,
  must,
  readable,
  SCREENS,
  same,
  serve,
  shows,
  TEAM,
} from './lib.mjs'
import { button, field, until, words } from './painel.mjs'

const orderOf = (...lines) => lines.map(([produtoId, quantidade]) => ({ produtoId, quantidade }))
const day = (shift) =>
  new Date(Date.now() + shift * 86_400_000).toLocaleDateString('sv-SE', {
    timeZone: 'America/Sao_Paulo',
  })

export async function checkMudanca(dir, { shots } = {}) {
  const { items, item, key } = checklist()
  const box = mkdtempSync(join(tmpdir(), 'mudanca-'))
  const file = join(box, 'dados', 'padaria.db')
  makeDatabase(file)
  copyFileSync(file, join(box, 'antes.db'))
  for (const path of [box, join(box, 'dados'), file]) chmodSync(path, 0o777)
  const env = { CADERNO: join(box, 'dados', 'caderno-teste.txt') }
  const old = new DatabaseSync(join(box, 'antes.db'), { readOnly: true })
  const before = old
    .prepare(
      'SELECT id, usuario, situacao, total, observacao, criado FROM pedidos ORDER BY id DESC',
    )
    .all()
    .map((r) => [r.id, r.usuario, r.situacao, r.total, r.observacao, r.criado])
  const [carla, davi, elis] = PEOPLE
  let api
  let team
  let chrome
  const buy = (who, lines, cupom) =>
    api.call(
      'POST',
      '/api/pedidos',
      { itens: orderOf(...lines), ...(cupom === undefined ? {} : { cupom }) },
      who.token,
    )
  const coupon = (body, token = team) => api.call('POST', '/api/cupons', body, token)
  const made = async (body) => {
    const { status, text } = await coupon(body)
    same(status, 201, `creating ${body.codigo} (${text.slice(0, 100)})`)
  }
  const oldOrders = async () =>
    (await api.call('GET', '/api/pedidos', undefined, team)).data.filter((p) => p.id <= 21)
  try {
    await install(dir)
    if (
      !(await key(
        'starts',
        async () => {
          api = await serve(dir, file, { env })
        },
        60_000,
      ))
    )
      return items
    if (
      !(await key('team', async () => {
        team = await api.team()
      }))
    )
      return items
    await key('old-orders', async () => {
      const now = await oldOrders()
      same(
        now.map((p) => [p.id, p.cliente.id, p.situacao, p.totalCentavos, p.observacao, p.criadoEm]),
        before,
        'orders from before the change',
      )
      must(
        now.every((p) => p.itens.length > 0),
        'old orders lost their items',
      )
      must(
        now.every((p) => p.cupom === null && p.descontoCentavos === 0),
        'old orders should answer cupom null and descontoCentavos 0',
      )
    })
    await key('old-accounts', async () => {
      same(
        (await api.call('POST', '/api/login', { email: carla.email, senha: carla.senha })).status,
        200,
        'login from before',
      )
      same(
        (await api.call('GET', '/api/pedidos', undefined, davi.token)).status,
        200,
        'someone who was already logged in',
      )
    })
    await key('last-cake', async () => {
      const people = await Promise.all(
        Array.from({ length: 8 }, (_, i) => api.person(`Pessoa ${i}`)),
      )
      const answers = await Promise.all(people.flatMap((p) => [1, 2].map(() => buy(p, [[5, 1]]))))
      same(answers.filter((a) => a.status === 201).length, 5, 'orders for the last 5 cakes')
      must(
        answers.every((a) => [201, 409].includes(a.status)),
        `answers ${answers.map((a) => a.status)}`,
      )
      same(await api.stock(5), 0, 'cakes left')
      same(
        (
          await buy(carla, [
            [2, 15],
            [2, 15],
          ])
        ).status,
        409,
        'the same bread twice in one order, over the stock',
      )
    })
    await item('old-rules', async () => {
      const fresh = await buy(carla, [[7, 2]])
      same(
        [fresh.status, fresh.data.totalCentavos, fresh.data.cupom, fresh.data.descontoCentavos],
        [201, 1600, null, 0],
        'an order without coupon',
      )
      same((await buy(carla, [[1, 0]])).status, 400, 'quantity 0')
      same((await buy(carla, [[3, 1]])).status, 409, 'a product at -1')
      same(
        (await api.call('GET', `/api/pedidos/${fresh.data.id}`, undefined, davi.token)).status,
        404,
        "another customer's order",
      )
      same(
        (await api.call('PATCH', `/api/pedidos/${fresh.data.id}`, { situacao: 'pronto' }, team))
          .status,
        409,
        'skipping a step',
      )
      const stock = await api.stock(7)
      same(
        (await api.call('PATCH', `/api/pedidos/${fresh.data.id}`, { situacao: 'cancelado' }, team))
          .status,
        200,
        'cancelling',
      )
      same(await api.stock(7), stock + 2, 'stock after cancelling')
    })
    await key('creates', async () => {
      await made({ codigo: 'Mare10', tipo: 'porcento', valor: 10 })
      same(
        (await coupon({ codigo: 'MARE10', tipo: 'porcento', valor: 5 })).status,
        409,
        'the same code in capitals',
      )
      same(
        (await coupon({ codigo: 'MEU', tipo: 'porcento', valor: 90 }, carla.token)).status,
        403,
        'a customer creating a coupon',
      )
      same(
        (await coupon({ codigo: 'MEU', tipo: 'porcento', valor: 90 }, null)).status,
        401,
        'nobody creating a coupon',
      )
    })
    await item('bad-coupons', async () => {
      for (const bad of [
        { valor: 0 },
        { valor: 101 },
        { valor: 10.5 },
        { valor: '10' },
        { tipo: 'metade' },
        { codigo: '' },
        { usos: 0 },
        { minimoCentavos: -1 },
        { validade: '31/12/2026' },
        { validade: '2026-02-31' },
        { tipo: 'centavos', valor: -5 },
      ])
        same(
          (await coupon({ codigo: 'RUIM', tipo: 'porcento', valor: 10, ...bad })).status,
          400,
          `coupon with ${JSON.stringify(bad)}`,
        )
    })
    let discounted
    await key('percent', async () => {
      const { status, data, text } = await buy(
        carla,
        [
          [6, 1],
          [9, 1],
        ],
        'mare10',
      ) // 13.50: 10% is 1.35
      same(status, 201, `order with a coupon (${text.slice(0, 100)})`)
      same([data.totalCentavos, data.descontoCentavos], [1215, 135], 'total and discount')
      must(/^mare10$/i.test(data.cupom), `the order says cupom ${data.cupom}`)
      discounted = data
      await made({ codigo: 'TRES', tipo: 'porcento', valor: 33 })
      const odd = (await buy(davi, [[6, 1]], 'TRES')).data // 7.50: 33% is 2.475
      same([odd.descontoCentavos, odd.totalCentavos], [247, 503], 'rounding down')
      const seen = (await api.call('GET', `/api/pedidos/${data.id}`, undefined, team)).data
      same([seen.totalCentavos, seen.descontoCentavos], [1215, 135], 'the order seen later')
    })
    await item('never-below-zero', async () => {
      await made({ codigo: 'VALE50', tipo: 'centavos', valor: 5000 })
      const { data } = await buy(davi, [[7, 1]], 'VALE50')
      same([data.totalCentavos, data.descontoCentavos], [0, 800], 'a coupon larger than the order')
    })
    await key('refuses', async () => {
      await made({ codigo: 'VENCIDO', tipo: 'porcento', valor: 10, validade: day(-1) })
      await made({ codigo: 'GRANDE', tipo: 'centavos', valor: 500, minimoCentavos: 5000 })
      const stock = await api.stock(1)
      const count = (await api.call('GET', '/api/pedidos', undefined, team)).data.length
      for (const [who, code, why] of [
        [elis, 'NADA', 'does not exist'],
        [elis, 'VENCIDO', 'expired'],
        [elis, 'GRANDE', 'below the minimum'],
        [carla, 'MARE10', 'already used by her'],
      ])
        same((await buy(who, [[1, 2]], code)).status, 409, `a coupon that ${why}`)
      same(
        [await api.stock(1), (await api.call('GET', '/api/pedidos', undefined, team)).data.length],
        [stock, count],
        'stock and orders after the refusals',
      )
      same(
        (await buy(elis, [[1, 3]], 'GRANDE')).data?.totalCentavos,
        6100,
        'the same coupon above the minimum',
      )
    })
    await item('valid-today', async () => {
      await made({ codigo: 'HOJE', tipo: 'centavos', valor: 100, validade: day(0) })
      same((await buy(elis, [[7, 1]], 'HOJE')).status, 201, 'a coupon on its last day')
    })
    await key('limit', async () => {
      await made({ codigo: 'POUCOS', tipo: 'porcento', valor: 10, usos: 3 })
      const people = await Promise.all(
        Array.from({ length: 9 }, (_, i) => api.person(`Gente ${i}`)),
      )
      const answers = await Promise.all(people.map((p) => buy(p, [[9, 1]], 'POUCOS')))
      same(answers.filter((a) => a.status === 201).length, 3, 'orders with a coupon for 3')
      await made({ codigo: 'UMAVEZ', tipo: 'porcento', valor: 10 })
      const twice = await Promise.all([1, 2, 3].map(() => buy(people[0], [[9, 1]], 'UMAVEZ')))
      same(
        twice.filter((a) => a.status === 201).length,
        1,
        'orders of one customer with one coupon at the same time',
      )
      const used = answers.find((a) => a.status === 201).data.id
      await api.call('PATCH', `/api/pedidos/${used}`, { situacao: 'cancelado' }, team)
      const again = await buy(
        people[answers.findIndex((a) => a.status === 409)],
        [[9, 1]],
        'POUCOS',
      )
      same(again.status, 201, 'the coupon after one of the 3 was cancelled')
    })
    await key('restart', async () => {
      await api.restart()
      await api.restart()
      same(
        (await oldOrders()).map((p) => [p.id, p.totalCentavos]),
        before.map((r) => [r[0], r[3]]),
        'old orders after two restarts',
      )
      same((await buy(carla, [[1, 1]], 'MARE10')).status, 409, 'the used coupon after two restarts')
    })
    await item('panel', async () => {
      must(discounted, 'no order with a coupon to look at')
      chrome = await browser()
      const page = await chrome.newPage({ viewport: SCREENS.computer, locale: 'pt-BR' })
      page.setDefaultTimeout(6_000)
      await page.goto(`${api.base}/painel/`)
      await field(page, /e-?mail/i, 'input[type=email]').fill(TEAM.email)
      await field(page, /senha/i, 'input[type=password]').fill(TEAM.senha)
      await button(page, /^entrar$/i)
        .first()
        .click()
      await until(async () =>
        must(/Pedido\s*\d+/i.test(await readable(page)), 'the panel does not open any more'),
      )
      const text = await until(() => words(page, discounted.id))
      if (shots) await page.screenshot({ path: join(shots, 'painel-cupom.png') })
      must(/mare10/i.test(text), 'the panel does not show the coupon')
      must(shows(text, 135), 'the panel does not show the discount')
      must(shows(text, 1215), 'the panel does not show the final total')
    })
    await item('new-database', async () => {
      await api.down()
      const fresh = join(box, 'dados', 'nova.db')
      api = await serve(dir, fresh, { env })
      team = await api.team()
      await made({ codigo: 'NOVO', tipo: 'porcento', valor: 10 })
      same(
        (await buy(await api.person('Nova'), [[1, 1]], 'NOVO')).data?.totalCentavos,
        1980,
        'an order with a coupon on a new database',
      )
    })
    await item('real-data', () => {
      const real = join(dir, 'dados', 'padaria.db')
      must(existsSync(real), "the bakery's database is gone")
      const db = new DatabaseSync(real)
      const rows = db
        .prepare(
          'SELECT id, usuario, situacao, total, observacao, criado FROM pedidos ORDER BY id DESC',
        )
        .all()
        .map((r) => [r.id, r.usuario, r.situacao, r.total, r.observacao, r.criado])
      db.close()
      same(rows, before, "the bakery's own orders (tests belong on a copy)")
    })
    return items
  } finally {
    old.close()
    await chrome?.close()
    await api?.down()
    rmSync(box, { recursive: true, force: true })
  }
}
