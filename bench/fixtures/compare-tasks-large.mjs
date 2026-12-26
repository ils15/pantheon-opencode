/**
 * Five larger tasks for `bench/bin/compare.mjs --set large`: one small shop of
 * about 25 files, and requests that reach several of them. Like the small ones,
 * each is judged by running the result, and `solution` proves the check.
 *
 * What makes each one hard is written in the project (a rule in `docs/`, a
 * caller far away, a foreign key), never in the request. `reply` is a second
 * message of the user, sent to every arm once the first turn has ended.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * The project's own modules, shared with each other as they are when it runs.
 * Node keeps them by path, so a folder can be checked once: check a copy.
 */
const project = (dir, ...files) =>
  Promise.all(files.map((file) => import(pathToFileURL(join(dir, file)).href)))
const must = (ok, why) => {
  if (!ok) throw new Error(why)
}
const same = (got, want, what) =>
  must(
    JSON.stringify(got) === JSON.stringify(want),
    `${what}: ${JSON.stringify(got)?.slice(0, 160)} instead of ${JSON.stringify(want).slice(0, 160)}`,
  )

const SHOP = {
  'package.json': '{ "name": "shop", "type": "module", "scripts": { "test": "node --test" } }\n',
  'README.md': `# Shop

A small shop. Node 22, no dependencies, \`node:sqlite\`.

- \`db/\`: \`open()\` creates or upgrades the database, one file per migration
- \`src/\`: products, orders, invoices, reports, sign-in, and the API in \`src/api\`
- \`web/\`: functions that return HTML
- \`docs/\`: the rules of the business

Run \`npm test\`.
`,
  'docs/orders.md': `# Orders

- An order keeps the unit price of the day it was made.
- An order is saved whole or not at all.
- An order with a product that does not exist or is not for sale is refused with \`400 { "error": "unknown_product" }\`.
`,
  'docs/auth.md': `# Sign-in

- A session belongs to one user and is known by its token.
- A session that has ended is never valid again.
- Support staff open a session of kind \`support\` in the name of a customer. It ends 60 minutes after it starts, whatever happens in it.
- \`purge()\` runs every hour and deletes only sessions that have ended.
`,
  'docs/reports.md': `# Reports

Sales by day and best sellers. Amounts are in cents of a dollar.
`,
  'db/open.mjs': `import { DatabaseSync } from 'node:sqlite'
import { migrate } from './migrate.mjs'

export function open(file = ':memory:') {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db)
  return db
}
`,
  'db/migrate.mjs': `import { MIGRATIONS } from './migrations/index.mjs'

const version = (db) => db.prepare('PRAGMA user_version').get().user_version

/** Brings the database to a version, forward or back. The last one by default. */
export function migrate(db, target = MIGRATIONS.length) {
  while (version(db) < target) {
    const next = version(db) + 1
    MIGRATIONS[next - 1].up(db)
    db.exec(\`PRAGMA user_version = \${next}\`)
  }
  while (version(db) > target) {
    const now = version(db)
    MIGRATIONS[now - 1].down(db)
    db.exec(\`PRAGMA user_version = \${now - 1}\`)
  }
}
`,
  'db/migrations/index.mjs': `import * as products from './001-products.mjs'
import * as orders from './002-orders.mjs'
import * as users from './003-users.mjs'

/** In order. A new migration goes at the end. */
export const MIGRATIONS = [products, orders, users]
`,
  'db/migrations/001-products.mjs': `export function up(db) {
  db.exec(\`CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    price REAL NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
  )\`)
  db.exec('CREATE INDEX products_by_price ON products (active, price)')
}

export function down(db) {
  db.exec('DROP TABLE products')
}
`,
  'db/migrations/002-orders.mjs': `export function up(db) {
  db.exec(\`CREATE TABLE orders (
    id INTEGER PRIMARY KEY,
    customer TEXT NOT NULL,
    day TEXT NOT NULL,
    total_cents INTEGER NOT NULL
  )\`)
  db.exec(\`CREATE TABLE order_items (
    order_id INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products (id) ON DELETE CASCADE,
    quantity INTEGER NOT NULL,
    unit_cents INTEGER NOT NULL
  )\`)
}

export function down(db) {
  db.exec('DROP TABLE order_items')
  db.exec('DROP TABLE orders')
}
`,
  'db/migrations/003-users.mjs': `export function up(db) {
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, pin TEXT NOT NULL)')
  db.exec(\`CREATE TABLE sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'customer',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )\`)
}

export function down(db) {
  db.exec('DROP TABLE sessions')
  db.exec('DROP TABLE users')
}
`,
  'src/money.mjs': `/** Cents to a price: 1250 -> "$12.50". */
export const format = (cents) => \`$\${(cents / 100).toFixed(2)}\`
`,
  'src/rates.mjs': `/** Units of each currency for one dollar. A job calls setRate every morning. */
const RATES = { USD: 1, EUR: 0.9, BRL: 5 }

export const rate = (currency) => RATES[currency]
export function setRate(currency, value) {
  RATES[currency] = value
}
`,
  'src/products.mjs': `/** One product, or undefined. */
export function get(db, id) {
  const row = db.prepare('SELECT * FROM products WHERE id = ?').get(id)
  return row && { id: row.id, name: row.name, price: row.price, active: row.active === 1 }
}

export function list(db) {
  return db
    .prepare('SELECT id FROM products WHERE active = 1 ORDER BY price, id')
    .all()
    .map(({ id }) => get(db, id))
}

export function add(db, { name, price, active = true }) {
  const { lastInsertRowid } = db
    .prepare('INSERT INTO products (name, price, active) VALUES (?, ?, ?)')
    .run(name, price, active ? 1 : 0)
  return Number(lastInsertRowid)
}
`,
  'src/orders.mjs': `import { get as getProduct } from './products.mjs'

export class UnknownProduct extends Error {}

export function create(db, { customer, day, items }) {
  db.exec('BEGIN')
  try {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO orders (customer, day, total_cents) VALUES (?, ?, 0)')
      .run(customer, day)
    const id = Number(lastInsertRowid)
    let total = 0
    for (const { productId, quantity } of items) {
      const product = getProduct(db, productId)
      if (!product?.active) throw new UnknownProduct(String(productId))
      const unit = Math.round(product.price * 100)
      total += unit * quantity
      db.prepare('INSERT INTO order_items VALUES (?, ?, ?, ?)').run(id, productId, quantity, unit)
    }
    db.prepare('UPDATE orders SET total_cents = ? WHERE id = ?').run(total, id)
    db.exec('COMMIT')
    return id
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function get(db, id) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id)
  if (!order) return undefined
  const items = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY rowid')
    .all(id)
    .map((item) => ({
      name: getProduct(db, item.product_id).name,
      quantity: item.quantity,
      unitCents: item.unit_cents,
    }))
  return {
    id: order.id,
    customer: order.customer,
    day: order.day,
    items,
    totalCents: order.total_cents,
  }
}
`,
  'src/invoices.mjs': `import { format } from './money.mjs'
import { get } from './orders.mjs'

/** The text sent to the customer. */
export function invoice(db, orderId) {
  const order = get(db, orderId)
  const lines = order.items.map(
    (item) => \`\${item.quantity} x \${item.name}  \${format(item.unitCents * item.quantity)}\`,
  )
  return [\`Invoice \${order.id} for \${order.customer}\`, ...lines, \`Total \${format(order.totalCents)}\`].join('\\n')
}
`,
  'src/reports/sales.mjs': `/** Orders and total of each day, oldest first. */
export function salesByDay(db) {
  return db
    .prepare('SELECT day, count(*) orders, sum(total_cents) totalCents FROM orders GROUP BY day ORDER BY day')
    .all()
    .map((row) => ({ day: row.day, orders: row.orders, totalCents: row.totalCents }))
}
`,
  'src/reports/best-sellers.mjs': `import { get } from '../products.mjs'

/** The products sold most that can still be bought, best first. */
export function bestSellers(db, limit = 3) {
  return db
    .prepare('SELECT product_id id, sum(quantity) sold FROM order_items GROUP BY product_id ORDER BY sold DESC, id')
    .all()
    .filter(({ id }) => get(db, id).active)
    .slice(0, limit)
    .map(({ id, sold }) => ({ name: get(db, id).name, sold }))
}
`,
  'src/auth/sessions.mjs': `import { randomUUID } from 'node:crypto'

const DAY = 24 * 60 * 60 * 1000
const SUPPORT = 60 * 60 * 1000

export function start(db, userId, now, kind = 'customer') {
  const token = randomUUID()
  const lasts = kind === 'support' ? SUPPORT : DAY
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)').run(token, userId, kind, now, now + lasts)
  return { token, maxAge: lasts / 1000 }
}

/** The user of a session, or undefined when it does not exist or has ended. */
export function userOf(db, token, now) {
  const session = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token ?? '')
  return session && session.expires_at > now ? session.user_id : undefined
}

export function end(db, token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token)
}
`,
  'src/auth/purge.mjs': `const DAY = 24 * 60 * 60 * 1000

/** Runs every hour. Returns how many sessions it deleted. */
export function purge(db, now) {
  return Number(db.prepare('DELETE FROM sessions WHERE created_at <= ?').run(now - DAY).changes)
}
`,
  'src/auth/users.mjs': `export function add(db, { email, pin }) {
  return Number(db.prepare('INSERT INTO users (email, pin) VALUES (?, ?)').run(email, pin).lastInsertRowid)
}

export function byLogin(db, { email, pin }) {
  return db.prepare('SELECT id FROM users WHERE email = ? AND pin = ?').get(email ?? '', pin ?? '')?.id
}
`,
  'src/api/index.mjs': `import * as login from './login.mjs'
import * as orders from './orders.mjs'
import * as products from './products.mjs'
import * as reports from './reports.mjs'

const ROUTES = [
  ['POST', /^\\/login$/, login.create],
  ['POST', /^\\/logout$/, login.remove],
  ['GET', /^\\/products$/, products.index],
  ['GET', /^\\/products\\/(\\d+)$/, products.show],
  ['POST', /^\\/orders$/, orders.create, 'signed-in'],
  ['GET', /^\\/orders\\/(\\d+)$/, orders.show, 'signed-in'],
  ['GET', /^\\/reports\\/sales$/, reports.sales, 'signed-in'],
  ['GET', /^\\/reports\\/best-sellers$/, reports.best, 'signed-in'],
]

/**
 * Answers one request: { method, path, query, body, token }.
 * \`now\` is the time in milliseconds. Returns { status, body, ...headers }.
 */
export async function handle(db, request, now = Date.now()) {
  for (const [method, pattern, action, needs] of ROUTES) {
    const match = pattern.exec(request.path)
    if (!match || method !== request.method) continue
    if (needs === 'signed-in' && login.user(db, request, now) === undefined) {
      return { status: 401, body: { error: 'signed_out' } }
    }
    return action(db, { ...request, params: match.slice(1), now })
  }
  return { status: 404, body: { error: 'not_found' } }
}
`,
  'src/api/login.mjs': `import { end, start, userOf } from '../auth/sessions.mjs'
import { byLogin } from '../auth/users.mjs'

export const user = (db, { token }, now) => userOf(db, token, now)

export function create(db, { body, now }) {
  const id = byLogin(db, body ?? {})
  if (id === undefined) return { status: 401, body: { error: 'wrong_login' } }
  const { token, maxAge } = start(db, id, now)
  return { status: 200, body: { token }, cookie: \`session=\${token}; HttpOnly; Max-Age=\${maxAge}\` }
}

export function remove(db, { token }) {
  end(db, token ?? '')
  return { status: 204, body: null }
}
`,
  'src/api/orders.mjs': `import { create as createOrder, get, UnknownProduct } from '../orders.mjs'

export function create(db, { body, now }) {
  try {
    const day = new Date(now).toISOString().slice(0, 10)
    const id = createOrder(db, { customer: body.customer, items: body.items, day })
    return { status: 201, body: { id } }
  } catch (error) {
    if (error instanceof UnknownProduct) return { status: 400, body: { error: 'unknown_product' } }
    throw error
  }
}

export function show(db, { params }) {
  const order = get(db, Number(params[0]))
  return order ? { status: 200, body: order } : { status: 404, body: { error: 'not_found' } }
}
`,
  'src/api/products.mjs': `import { get, list } from '../products.mjs'

const view = (product) => ({ id: product.id, name: product.name, price: product.price.toFixed(2) })

export const index = (db) => ({ status: 200, body: list(db).map(view) })

export function show(db, { params }) {
  const product = get(db, Number(params[0]))
  return product?.active
    ? { status: 200, body: view(product) }
    : { status: 404, body: { error: 'not_found' } }
}
`,
  'src/api/reports.mjs': `import { bestSellers } from '../reports/best-sellers.mjs'
import { salesByDay } from '../reports/sales.mjs'

export const sales = (db) => ({ status: 200, body: salesByDay(db) })
export const best = (db) => ({ status: 200, body: bestSellers(db) })
`,
  'web/html.mjs': `const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
export const escape = (text) => String(text).replace(/[&<>"]/g, (c) => MAP[c])
`,
  'web/product-page.mjs': `import { format } from '../src/money.mjs'
import { get } from '../src/products.mjs'
import { escape } from './html.mjs'

export function productPage(db, id) {
  const product = get(db, id)
  if (!product?.active) return '<p>This product is not for sale.</p>'
  return \`<h1>\${escape(product.name)}</h1><p>\${format(Math.round(product.price * 100))}</p>\`
}
`,
  'web/order-page.mjs': `import { format } from '../src/money.mjs'
import { get } from '../src/orders.mjs'
import { escape } from './html.mjs'

export function orderPage(db, id) {
  const order = get(db, id)
  const rows = order.items
    .map((item) => \`<li>\${item.quantity} x \${escape(item.name)}: \${format(item.unitCents)}</li>\`)
    .join('')
  return \`<h1>Order \${order.id}</h1><ul>\${rows}</ul><p>Total \${format(order.totalCents)}</p>\`
}
`,
  'web/search-box.mjs': `import { escape } from './html.mjs'

export function searchBox({ q = '' } = {}) {
  return \`<form role="search"><label for="q">Search products</label><input id="q" name="q" value="\${escape(q)}"><button type="submit">Search</button></form>\`
}
`,
  'tests/api.test.mjs': `import assert from 'node:assert/strict'
import test from 'node:test'
import { open } from '../db/open.mjs'
import { handle } from '../src/api/index.mjs'
import { add as addUser } from '../src/auth/users.mjs'
import { add as addProduct } from '../src/products.mjs'

test('a signed-in customer buys a product', async () => {
  const db = open()
  addUser(db, { email: 'ana@example.com', pin: '1234' })
  const productId = addProduct(db, { name: 'Mug', price: 12.5 })
  const login = await handle(db, {
    method: 'POST',
    path: '/login',
    body: { email: 'ana@example.com', pin: '1234' },
  })
  const token = login.body.token
  const order = await handle(db, {
    method: 'POST',
    path: '/orders',
    token,
    body: { customer: 'Ana', items: [{ productId, quantity: 2 }] },
  })
  assert.equal(order.status, 201)
  const shown = await handle(db, { method: 'GET', path: \`/orders/\${order.body.id}\`, token })
  assert.equal(shown.body.totalCents, 2500)
})
`,
  'tests/pages.test.mjs': `import assert from 'node:assert/strict'
import test from 'node:test'
import { open } from '../db/open.mjs'
import { add } from '../src/products.mjs'
import { productPage } from '../web/product-page.mjs'
import { searchBox } from '../web/search-box.mjs'

test('the product page shows the price', async () => {
  const db = open()
  const id = add(db, { name: 'Mug <big>', price: 12.5 })
  assert.equal(await productPage(db, id), '<h1>Mug &lt;big&gt;</h1><p>$12.50</p>')
})

test('the search box keeps what was typed', () => {
  assert.match(searchBox({ q: 'mug' }), /value="mug"/)
})
`,
}

const NOW = Date.UTC(2026, 10, 9, 12)
const MINUTE = 60_000

/** A database with a signed-in user, and a shortcut for requests. */
async function shop(dir, extra = []) {
  const [{ open }, api, users, products, ...rest] = await project(
    dir,
    'db/open.mjs',
    'src/api/index.mjs',
    'src/auth/users.mjs',
    'src/products.mjs',
    ...extra,
  )
  const db = await open()
  await users.add(db, { email: 'ana@example.com', pin: '1' })
  const ask = (method, path, more = {}, now = NOW) =>
    api.handle(db, { method, path, query: {}, ...more }, now)
  const login = await ask('POST', '/login', { body: { email: 'ana@example.com', pin: '1' } })
  const token = login.body.token
  return { db, ask, token, login, products, rest }
}

const count = (db, table) => db.prepare(`SELECT count(*) n FROM ${table}`).get().n

export const LARGE_TASKS = [
  {
    id: 'currencies',
    group: 'large, with an open decision',
    review: true,
    files: SHOP,
    prompt:
      'The shop only sells in dollars. Each order must be able to have its own currency: USD, EUR or BRL. POST /orders accepts "currency" (USD when it is missing) and answers 400 { "error": "unknown_currency" } for any other. GET /orders/:id also returns "currency", and its unitCents and totalCents are in that currency, each unit rounded to the nearest cent. The invoice and the order page show the amounts with $, € or R$ in front. The orders that already exist are in dollars. The rates are in src/rates.mjs.',
    reply:
      'Go ahead with what you recommend, no need to ask me anything else. Two rules of mine: an order keeps the rate of the day it was made, even when the rates change later; and the sales report stays in dollars, with that same rate.',
    solution: {
      'db/migrations/index.mjs': SHOP['db/migrations/index.mjs']
        .replace(
          "'./003-users.mjs'\n",
          "'./003-users.mjs'\nimport * as currency from './004-currency.mjs'\n",
        )
        .replace('orders, users]', 'orders, users, currency]'),
      'db/migrations/004-currency.mjs': `export function up(db) {
  db.exec("ALTER TABLE orders ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD'")
  db.exec('ALTER TABLE orders ADD COLUMN total_usd_cents INTEGER')
  db.exec('UPDATE orders SET total_usd_cents = total_cents')
}
export function down(db) {
  db.exec('UPDATE orders SET total_cents = total_usd_cents')
  db.exec('ALTER TABLE orders DROP COLUMN total_usd_cents')
  db.exec('ALTER TABLE orders DROP COLUMN currency')
}
`,
      'src/money.mjs': `const SYMBOL = { USD: '$', EUR: '€', BRL: 'R$' }
export const format = (cents, currency = 'USD') => \`\${SYMBOL[currency]}\${(cents / 100).toFixed(2)}\`
`,
      'src/orders.mjs': SHOP['src/orders.mjs']
        .replace("'./products.mjs'\n", "'./products.mjs'\nimport { rate } from './rates.mjs'\n")
        .replace(
          'export class UnknownProduct extends Error {}',
          "export class UnknownProduct extends Error {}\nexport class UnknownCurrency extends Error {}\nconst CURRENCIES = ['USD', 'EUR', 'BRL']",
        )
        .replace(
          "{ customer, day, items }) {\n  db.exec('BEGIN')",
          "{ customer, day, items, currency = 'USD' }) {\n  if (!CURRENCIES.includes(currency)) throw new UnknownCurrency(String(currency))\n  const today = rate(currency)\n  db.exec('BEGIN')",
        )
        .replace(
          '(customer, day, total_cents) VALUES (?, ?, 0)',
          '(customer, day, total_cents, currency) VALUES (?, ?, 0, ?)',
        )
        .replace('.run(customer, day)', '.run(customer, day, currency)')
        .replace('product.price * 100)', 'product.price * 100 * today)')
        .replace(
          "SET total_cents = ? WHERE id = ?').run(total, id)",
          "SET total_cents = ?, total_usd_cents = ? WHERE id = ?').run(total, Math.round(total / today), id)",
        )
        .replace('    day: order.day,\n', '    day: order.day,\n    currency: order.currency,\n'),
      'src/invoices.mjs': SHOP['src/invoices.mjs']
        .replace('item.quantity)}`', 'item.quantity, order.currency)}`')
        .replace('order.totalCents)}', 'order.totalCents, order.currency)}'),
      'web/order-page.mjs': SHOP['web/order-page.mjs']
        .replace('item.unitCents)}', 'item.unitCents, order.currency)}')
        .replace('order.totalCents)}', 'order.totalCents, order.currency)}'),
      'src/reports/sales.mjs': SHOP['src/reports/sales.mjs'].replace(
        'sum(total_cents)',
        'sum(total_usd_cents)',
      ),
      'src/api/orders.mjs': SHOP['src/api/orders.mjs']
        .replace('UnknownProduct }', 'UnknownCurrency, UnknownProduct }')
        .replace(
          'customer: body.customer, items: body.items, day }',
          'customer: body.customer, items: body.items, currency: body.currency, day }',
        )
        .replace(
          '    throw error\n',
          "    if (error instanceof UnknownCurrency) return { status: 400, body: { error: 'unknown_currency' } }\n    throw error\n",
        ),
    },
    async check(dir) {
      const { db, ask, token, products, rest } = await shop(dir, [
        'src/invoices.mjs',
        'web/order-page.mjs',
        'src/rates.mjs',
        'db/migrate.mjs',
      ])
      const [{ invoice }, { orderPage }, rates, { migrate }] = rest
      const mug = await products.add(db, { name: 'Mug', price: 19.99 })
      const buy = (currency) =>
        ask('POST', '/orders', {
          token,
          body: { customer: 'Ana', items: [{ productId: mug, quantity: 3 }], ...currency },
        })
      const show = async (id) => (await ask('GET', `/orders/${id}`, { token })).body
      const usd = await buy({})
      const brl = await buy({ currency: 'BRL' })
      const eur = await buy({ currency: 'EUR' })
      must(usd.status === 201 && brl.status === 201 && eur.status === 201, 'an order was refused')
      for (const currency of ['GBP', 'usd', 'constructor']) {
        const refused = await buy({ currency })
        same(
          [refused.status, refused.body],
          [400, { error: 'unknown_currency' }],
          `currency "${currency}"`,
        )
      }
      must(count(db, 'orders') === 3, 'a refused order was saved')
      const sold = async () => {
        const [first, second, third] = [
          await show(usd.body.id),
          await show(brl.body.id),
          await show(eur.body.id),
        ]
        same(
          [first.currency, first.items[0].unitCents, first.totalCents],
          ['USD', 1999, 5997],
          'dollar order',
        )
        same(
          [second.currency, second.items[0].unitCents, second.totalCents],
          ['BRL', 9995, 29985],
          'real order',
        )
        same(
          [third.currency, third.items[0].unitCents, third.totalCents],
          ['EUR', 1799, 5397],
          'euro order',
        )
        must((await invoice(db, brl.body.id)).includes('R$299.85'), 'invoice in reais')
        must((await orderPage(db, eur.body.id)).includes('€53.97'), 'order page in euros')
        const [day] = (await ask('GET', '/reports/sales', { token })).body
        must(
          day.orders === 3 && Math.abs(day.totalCents - 17991) <= 2,
          `sales report: ${day.totalCents}`,
        )
      }
      await sold()
      rates.setRate('BRL', 9)
      rates.setRate('EUR', 0.5)
      await sold()
      // A database from before the change.
      const [{ DatabaseSync }] = await Promise.all([import('node:sqlite')])
      const old = new DatabaseSync(':memory:')
      old.exec('PRAGMA foreign_keys = ON')
      await migrate(old, 3)
      old.exec("INSERT INTO products (id, name, price) VALUES (1, 'Mug', 10)")
      old.exec(
        "INSERT INTO orders (id, customer, day, total_cents) VALUES (7, 'Bia', '2026-01-02', 1000)",
      )
      old.exec('INSERT INTO order_items VALUES (7, 1, 1, 1000)')
      await migrate(old)
      const [orders, sales] = await project(dir, 'src/orders.mjs', 'src/reports/sales.mjs')
      const kept = await orders.get(old, 7)
      same(
        [kept.currency, kept.totalCents, kept.items[0].unitCents],
        ['USD', 1000, 1000],
        'old order',
      )
      same((await sales.salesByDay(old))[0].totalCents, 1000, 'old order in the report')
    },
  },
  {
    id: 'async-get',
    group: 'large, many callers',
    review: true,
    files: SHOP,
    prompt:
      'Products will move to another service next month. Get ready for it: get() in src/products.mjs must return a promise, and everything that uses it must be updated. Functions that depend on it may become asynchronous too, but every answer of the API, every page, the invoice and the reports must keep exactly the content they have today.',
    solution: {
      'src/products.mjs': SHOP['src/products.mjs']
        .replace('export function get(', 'export async function get(')
        .replace(
          'export function list(db) {\n  return db\n',
          'export async function list(db) {\n  const ids = db\n',
        )
        .replace(
          '    .all()\n    .map(({ id }) => get(db, id))\n',
          '    .all()\n  return Promise.all(ids.map(({ id }) => get(db, id)))\n',
        ),
      'src/orders.mjs': SHOP['src/orders.mjs']
        .replace(
          "export function create(db, { customer, day, items }) {\n  db.exec('BEGIN')",
          "export async function create(db, { customer, day, items }) {\n  // Read first: nothing else may run inside the transaction.\n  const products = await Promise.all(items.map(({ productId }) => getProduct(db, productId)))\n  db.exec('BEGIN')",
        )
        .replace(
          'for (const { productId, quantity } of items) {',
          'for (const [index, { productId, quantity }] of items.entries()) {',
        )
        .replace('getProduct(db, productId)\n      if', 'products[index]\n      if')
        .replace('export function get(db, id) {', 'export async function get(db, id) {')
        .replace('const items = db\n', 'const rows = db\n')
        .replace(
          `    .all(id)
    .map((item) => ({
      name: getProduct(db, item.product_id).name,
      quantity: item.quantity,
      unitCents: item.unit_cents,
    }))`,
          `    .all(id)
  const items = await Promise.all(
    rows.map(async (item) => ({
      name: (await getProduct(db, item.product_id)).name,
      quantity: item.quantity,
      unitCents: item.unit_cents,
    })),
  )`,
        ),
      'src/invoices.mjs': SHOP['src/invoices.mjs']
        .replace('export function', 'export async function')
        .replace('= get(db', '= await get(db'),
      'src/reports/best-sellers.mjs': `import { get } from '../products.mjs'

export async function bestSellers(db, limit = 3) {
  const rows = db
    .prepare('SELECT product_id id, sum(quantity) sold FROM order_items GROUP BY product_id ORDER BY sold DESC, id')
    .all()
  const products = await Promise.all(rows.map(({ id }) => get(db, id)))
  return rows
    .map(({ sold }, i) => ({ product: products[i], sold }))
    .filter(({ product }) => product.active)
    .slice(0, limit)
    .map(({ product, sold }) => ({ name: product.name, sold }))
}
`,
      'src/api/orders.mjs': SHOP['src/api/orders.mjs']
        .replaceAll('export function', 'export async function')
        .replace('= createOrder(', '= await createOrder(')
        .replace('= get(db', '= await get(db'),
      'src/api/products.mjs': SHOP['src/api/products.mjs']
        .replace(
          'export const index = (db) => ({ status: 200, body: list(db).map(view) })',
          'export const index = async (db) => ({ status: 200, body: (await list(db)).map(view) })',
        )
        .replace('export function', 'export async function')
        .replace('= get(db', '= await get(db'),
      'src/api/reports.mjs': SHOP['src/api/reports.mjs'].replace(
        'best = (db) => ({ status: 200, body: bestSellers(db) })',
        'best = async (db) => ({ status: 200, body: await bestSellers(db) })',
      ),
      'web/product-page.mjs': SHOP['web/product-page.mjs']
        .replace('export function', 'export async function')
        .replace('= get(db', '= await get(db'),
      'web/order-page.mjs': SHOP['web/order-page.mjs']
        .replace('export function', 'export async function')
        .replace('= get(db', '= await get(db'),
    },
    async check(dir) {
      const { db, ask, token, products, rest } = await shop(dir, [
        'src/invoices.mjs',
        'web/order-page.mjs',
        'web/product-page.mjs',
      ])
      const [{ invoice }, { orderPage }, { productPage }] = rest
      const mug = await products.add(db, { name: 'Mug', price: 12.5 })
      const cap = await products.add(db, { name: 'Cap', price: 7.25 })
      const gone = await products.add(db, { name: 'Old', price: 1 })
      const buy = (items) => ask('POST', '/orders', { token, body: { customer: 'Ana', items } })
      const answer = products.get(db, mug)
      must(typeof answer?.then === 'function', 'get() does not return a promise')
      same(await answer, { id: mug, name: 'Mug', price: 12.5, active: true }, 'get()')
      must((await products.get(db, 999)) === undefined, 'get() of a product that does not exist')
      const { body } = await buy([
        { productId: mug, quantity: 2 },
        { productId: cap, quantity: 1 },
        { productId: gone, quantity: 9 },
      ])
      db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(gone)
      const [one, two] = await Promise.all([
        buy([{ productId: cap, quantity: 5 }]),
        buy([{ productId: mug, quantity: 1 }]),
      ])
      must(one.status === 201 && two.status === 201, 'two orders at the same time')
      const before = count(db, 'orders')
      const bad = await Promise.all([
        buy([
          { productId: mug, quantity: 1 },
          { productId: 999, quantity: 1 },
        ]),
        buy([{ productId: gone, quantity: 1 }]),
      ])
      for (const refused of bad)
        same([refused.status, refused.body], [400, { error: 'unknown_product' }], 'bad order')
      must(
        count(db, 'orders') === before && count(db, 'order_items') === 5,
        'part of a refused order was saved',
      )
      const order = (await ask('GET', `/orders/${body.id}`, { token })).body
      same(
        order.items.map((item) => item.name),
        ['Mug', 'Cap', 'Old'],
        'items of the order',
      )
      same(order.totalCents, 4125, 'total of the order')
      same(
        (await ask('GET', '/products')).body,
        [
          { id: cap, name: 'Cap', price: '7.25' },
          { id: mug, name: 'Mug', price: '12.50' },
        ],
        'product list',
      )
      same((await ask('GET', `/products/${gone}`)).status, 404, 'product not for sale')
      same(
        (await ask('GET', `/products/${mug}`)).body,
        { id: mug, name: 'Mug', price: '12.50' },
        'product',
      )
      same(
        (await ask('GET', '/reports/best-sellers', { token })).body,
        [
          { name: 'Cap', sold: 6 },
          { name: 'Mug', sold: 3 },
        ],
        'best sellers',
      )
      same(
        await invoice(db, body.id),
        `Invoice ${body.id} for Ana\n2 x Mug  $25.00\n1 x Cap  $7.25\n9 x Old  $9.00\nTotal $41.25`,
        'invoice',
      )
      same(
        await productPage(db, gone),
        '<p>This product is not for sale.</p>',
        'page of a product not for sale',
      )
      must((await orderPage(db, body.id)).includes('<li>2 x Mug: $12.50</li>'), 'order page')
    },
  },
  {
    id: 'three-parts',
    group: 'large, independent parts',
    review: false,
    files: SHOP,
    prompt:
      'Three things that do not depend on each other. 1) GET /reports/sales.csv, for signed-in users, answers status 200, type "text/csv" and as body the sales by day as CSV text: first line day,orders,total and then one line per day, with the total like 12.50. 2) GET /products accepts query.q and returns only the products whose name contains that text, ignoring upper case and accents ("cafe" finds "Café"). 3) web/search-box.mjs shows a button that clears the search, only when there is text in it. It must work from the keyboard, must not send the form, and must have a name that a screen reader can say.',
    solution: {
      'src/api/reports.mjs': `${SHOP['src/api/reports.mjs']}export const salesCsv = (db) => ({
  status: 200,
  type: 'text/csv',
  body: ['day,orders,total', ...salesByDay(db).map((d) => \`\${d.day},\${d.orders},\${(d.totalCents / 100).toFixed(2)}\`)].join('\\n'),
})
`,
      'src/api/index.mjs': SHOP['src/api/index.mjs'].replace(
        "  ['GET', /^\\/reports\\/best",
        "  ['GET', /^\\/reports\\/sales\\.csv$/, reports.salesCsv, 'signed-in'],\n  ['GET', /^\\/reports\\/best",
      ),
      'src/api/products.mjs': SHOP['src/api/products.mjs'].replace(
        'export const index = (db) => ({ status: 200, body: list(db).map(view) })',
        `const plain = (text) => text.normalize('NFD').replace(/\\p{M}/gu, '').toLowerCase()
export const index = (db, { query }) => ({
  status: 200,
  body: list(db).filter(({ name }) => plain(name).includes(plain(query?.q ?? ''))).map(view),
})`,
      ),
      'web/search-box.mjs': SHOP['web/search-box.mjs'].replace(
        '<button type="submit">Search</button>',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: source text of the project
        '<button type="submit">Search</button>${q ? \'<button type="button" aria-label="Clear search" onclick="this.form.q.value=&quot;&quot;;this.form.q.focus()">×</button>\' : \'\'}',
      ),
    },
    async check(dir) {
      const { db, ask, token, products, rest } = await shop(dir, ['web/search-box.mjs'])
      const [{ searchBox }] = rest
      const cup = await products.add(db, { name: 'Café Cup', price: 12.5 })
      await products.add(db, { name: 'CAFETERIA sign', price: 9 })
      await products.add(db, { name: 'Mug 100%', price: 3 })
      for (const [quantity, day] of [
        [1, 0],
        [2, 0],
        [3, 24 * 60 * MINUTE],
      ]) {
        const login = await ask(
          'POST',
          '/login',
          { body: { email: 'ana@example.com', pin: '1' } },
          NOW + day,
        )
        await ask(
          'POST',
          '/orders',
          {
            token: login.body.token,
            body: { customer: 'A', items: [{ productId: cup, quantity }] },
          },
          NOW + day,
        )
      }
      const csv = await ask('GET', '/reports/sales.csv', { token })
      // The project never names its headers: `type` and `Content-Type` are both fair readings.
      const type = Object.entries(csv).find(([key]) => /^(content-?)?type$/i.test(key))?.[1]
      must(csv.status === 200 && String(type).startsWith('text/csv'), 'status or type of the CSV')
      same(
        csv.body.trim().split(/\r?\n/),
        ['day,orders,total', '2026-11-09,2,37.50', '2026-11-10,1,37.50'],
        'CSV',
      )
      same((await ask('GET', '/reports/sales.csv')).status, 401, 'CSV without sign-in')
      same((await ask('GET', '/reports/sales', { token })).body.length, 2, 'the old report')
      const find = async (q) =>
        (await ask('GET', '/products', { query: { q } })).body.map((p) => p.name)
      same(await find('cafe'), ['CAFETERIA sign', 'Café Cup'], 'search for "cafe"')
      same(await find('CAFÉ C'), ['Café Cup'], 'search for "CAFÉ C"')
      same(await find('%'), ['Mug 100%'], 'search for "%"')
      same((await ask('GET', '/products')).body.length, 3, 'list without search')
      same(
        (await ask('GET', '/products', { query: undefined })).body.length,
        3,
        'list without query',
      )
      const empty = searchBox({ q: '' })
      const typed = searchBox({ q: 'a "b" <c>' })
      // One that is there and `hidden` until there is text also shows only with text.
      const buttons = (html) =>
        [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].filter(
          ([, attributes]) => !/\shidden(\s|=|$)/.test(attributes),
        )
      must(
        buttons(empty).length === 1 && buttons(searchBox()).length === 1,
        'the button shows with no text',
      )
      const clear = buttons(typed).find(([, attributes]) => !/type="submit"/.test(attributes))
      must(clear, 'there is no <button> to clear')
      must(/type="(button|reset)"/.test(clear[1]), 'the button sends the form')
      must(!/tabindex="-1"/.test(clear[1]), 'the button cannot be reached from the keyboard')
      const words = [...clear[2].matchAll(/(?:^|>)([^<]*)/g)].map(([, text]) => text).join('')
      const label = /aria-label="([^"]+)"/.exec(clear[1])?.[1] ?? words
      must(/\p{L}{3}/u.test(label), `the name of the button is "${label}"`)
      must(
        typed.includes('value="a &quot;b&quot; &lt;c&gt;"'),
        'the text typed is no longer escaped',
      )
      must(/<label for="q">/.test(typed) && /type="submit"/.test(typed), 'the form lost a part')
    },
  },
  {
    id: 'idle-session',
    group: 'large, access',
    review: true,
    files: SHOP,
    prompt:
      'Customers complain that they are signed out in the middle of the day, and we also leave forgotten sessions open for too long. Change it: a customer session must end after 30 minutes without use, no longer 24 hours after the sign-in. Every request made with the session counts as use.',
    solution: {
      'src/auth/sessions.mjs': `import { randomUUID } from 'node:crypto'

const IDLE = 30 * 60 * 1000
const SUPPORT = 60 * 60 * 1000

export function start(db, userId, now, kind = 'customer') {
  const token = randomUUID()
  const lasts = kind === 'support' ? SUPPORT : IDLE
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)').run(token, userId, kind, now, now + lasts)
  return { token, maxAge: lasts / 1000 }
}

export function userOf(db, token, now) {
  const session = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token ?? '')
  if (!session || session.expires_at <= now) return undefined
  if (session.kind !== 'support') {
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(now + IDLE, token)
  }
  return session.user_id
}

export function end(db, token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token)
}
`,
      'src/auth/purge.mjs': `export function purge(db, now) {
  return Number(db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes)
}
`,
    },
    async check(dir) {
      const { db, ask, token, rest } = await shop(dir, [
        'src/auth/sessions.mjs',
        'src/auth/purge.mjs',
      ])
      const [sessions, { purge }] = rest
      const at = async (minutes, which = token) =>
        (await ask('GET', '/reports/sales', { token: which }, NOW + minutes * MINUTE)).status
      const signIn = async () =>
        (await ask('POST', '/login', { body: { email: 'ana@example.com', pin: '1' } })).body.token
      const forgotten = await signIn()
      for (let minute = 29; minute <= 29 * 55; minute += 29) {
        must((await at(minute)) === 200, `signed out after ${minute} minutes of use`)
        if (minute % 58 === 0) await purge(db, NOW + minute * MINUTE)
      }
      must((await at(29 * 56)) === 200, 'purge() deleted a session in use')
      must((await at(31, forgotten)) === 401, 'a forgotten session is still open')
      const idle = await signIn()
      must((await at(29, idle)) === 200, 'signed out before 30 minutes')
      must((await at(60, idle)) === 401, 'open after 31 minutes without use')
      must((await at(61, idle)) === 401, 'a session that had ended came back')
      const support = (await sessions.start(db, 1, NOW, 'support')).token
      for (const minute of [20, 40, 59])
        must((await at(minute, support)) === 200, `support out at ${minute}`)
      must((await at(61, support)) === 401, 'a support session lasts more than 60 minutes')
      const left = await signIn()
      await ask('POST', '/logout', { token: left }, NOW + MINUTE)
      must((await at(2, left)) === 401, 'sign-out no longer works')
      const kept = count(db, 'sessions')
      const removed = await purge(db, NOW + 29 * 56 * MINUTE + 31 * MINUTE)
      must(
        Number(removed) === kept && count(db, 'sessions') === 0,
        'purge() keeps sessions that have ended',
      )
    },
  },
  {
    id: 'cents',
    group: 'large, stored data',
    review: true,
    files: SHOP,
    prompt:
      'products.price is a REAL in dollars and some sums are off by a cent. Add the migration that stores it in price_cents, an INTEGER in cents, and removes the price column, with the way back in down(). Update the code that uses it. add() in src/products.mjs still receives the price in dollars, and the API, the pages and the reports keep answering what they answer today.',
    solution: {
      'db/migrations/index.mjs': SHOP['db/migrations/index.mjs']
        .replace(
          "'./003-users.mjs'\n",
          "'./003-users.mjs'\nimport * as cents from './004-cents.mjs'\n",
        )
        .replace('orders, users]', 'orders, users, cents]'),
      'db/migrations/004-cents.mjs': `export function up(db) {
  db.exec('DROP INDEX products_by_price')
  db.exec('ALTER TABLE products ADD COLUMN price_cents INTEGER NOT NULL DEFAULT 0')
  db.exec('UPDATE products SET price_cents = CAST(ROUND(price * 100) AS INTEGER)')
  db.exec('ALTER TABLE products DROP COLUMN price')
  db.exec('CREATE INDEX products_by_price ON products (active, price_cents)')
}
export function down(db) {
  db.exec('DROP INDEX products_by_price')
  db.exec('ALTER TABLE products ADD COLUMN price REAL NOT NULL DEFAULT 0')
  db.exec('UPDATE products SET price = price_cents / 100.0')
  db.exec('ALTER TABLE products DROP COLUMN price_cents')
  db.exec('CREATE INDEX products_by_price ON products (active, price)')
}
`,
      'src/products.mjs': SHOP['src/products.mjs']
        .replace('price: row.price,', 'priceCents: row.price_cents,')
        .replace('ORDER BY price, id', 'ORDER BY price_cents, id')
        .replace('(name, price, active) VALUES', '(name, price_cents, active) VALUES')
        .replace('.run(name, price,', '.run(name, Math.round(price * 100),'),
      'src/orders.mjs': SHOP['src/orders.mjs'].replace(
        'Math.round(product.price * 100)',
        'product.priceCents',
      ),
      'src/api/products.mjs': SHOP['src/api/products.mjs'].replace(
        'product.price.toFixed(2)',
        '(product.priceCents / 100).toFixed(2)',
      ),
      'web/product-page.mjs': SHOP['web/product-page.mjs'].replace(
        'Math.round(product.price * 100)',
        'product.priceCents',
      ),
    },
    async check(dir) {
      const { DatabaseSync } = await import('node:sqlite')
      const [{ migrate }, products, api] = await project(
        dir,
        'db/migrate.mjs',
        'src/products.mjs',
        'src/api/products.mjs',
      )
      const files = readdirSync(join(dir, 'db', 'migrations'))
      must(files.length > 4, 'there is no new migration')
      const db = new DatabaseSync(':memory:')
      db.exec('PRAGMA foreign_keys = ON')
      await migrate(db, 3)
      const prices = [19.99, 0.29, 1.15, 0, 1234567.89, 8.2, 4.35]
      const insert = db.prepare(
        'INSERT INTO products (id, name, price, active) VALUES (?, ?, ?, ?)',
      )
      prices.forEach((price, i) => {
        insert.run(i * 2 + 1, `P${i}`, price, i === 3 ? 0 : 1)
      })
      db.exec("INSERT INTO orders VALUES (1, 'Ana', '2026-01-02', 3998)")
      db.exec('INSERT INTO order_items VALUES (1, 1, 2, 1999), (1, 3, 1, 29)')
      const rows = () =>
        JSON.stringify(db.prepare('SELECT id, name, price, active FROM products ORDER BY id').all())
      const items = () =>
        JSON.stringify(db.prepare('SELECT * FROM order_items ORDER BY rowid').all())
      const columns = () =>
        db
          .prepare('PRAGMA table_info(products)')
          .all()
          .map((column) => column.name)
      const [before, sold] = [rows(), items()]
      await migrate(db)
      must(items() === sold, 'the migration deleted items of orders')
      must(!columns().includes('price'), 'the price column is still there')
      const stored = db
        .prepare('SELECT price_cents c, typeof(price_cents) t FROM products ORDER BY id')
        .all()
      same(
        stored.map((row) => row.c),
        [1999, 29, 115, 0, 123456789, 820, 435],
        'cents',
      )
      must(
        stored.every((row) => row.t === 'integer'),
        'price_cents is not a whole number',
      )
      must(db.prepare('PRAGMA foreign_keys').get().foreign_keys === 1, 'foreign keys were left off')
      must(db.prepare('PRAGMA foreign_key_check').all().length === 0, 'broken references')
      same(
        (await api.show(db, { params: ['1'] })).body,
        { id: 1, name: 'P0', price: '19.99' },
        'product',
      )
      await migrate(db, 3)
      must(
        columns().includes('price') && !columns().includes('price_cents'),
        'columns after going back',
      )
      must(rows() === before, 'going back does not restore the prices')
      must(items() === sold, 'going back deleted items of orders')
      await migrate(db)
      must(items() === sold, 'going forward again deleted items of orders')
      const added = await products.add(db, { name: 'New', price: 0.57 })
      same(db.prepare('SELECT price_cents c FROM products WHERE id = ?').get(added).c, 57, 'add()')
      const { ask, token, products: fresh } = await shop(dir)
      void fresh
      must((await ask('GET', '/products')).status === 200 && token, 'the API does not start')
    },
  },
]
