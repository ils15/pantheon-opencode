/**
 * Ten small tasks with hidden checks, for `bench/bin/compare.mjs`.
 *
 * Every task gives the agent a tiny repository and a request, and is judged by
 * running its result, never by reading what the agent said about it. The checks
 * stay out of the sandbox. `solution` is a reference answer: the test suite uses
 * it to prove that each check fails before the work and passes after it.
 */

import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

let loads = 0
/** Imports a file of the sandbox, never from cache. */
const load = (dir, file) => import(`${pathToFileURL(join(dir, file)).href}?v=${++loads}`)
const read = (dir, file) =>
  existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8') : ''
const must = (ok, why) => {
  if (!ok) throw new Error(why)
}

const CART = {
  'src/cart/items.mjs':
    'export const add = (cart, item) => ({ ...cart, items: [...cart.items, item] })\n',
  'src/cart/tax.mjs': 'export const tax = (cents, rate) => Math.round(cents * rate)\n',
  'src/cart/coupons.mjs':
    'const BY_VALUE = (a, b) => (a.value > b.value ? -1 : 1)\nexport const best = (coupons) => [...coupons].sort(BY_VALUE)[0]\n',
  'src/cart/shipping.mjs': `const TIERS = [
  { over: 10000, cents: 0 },
  { over: 5000, cents: 900 },
  { over: 0, cents: 1900 },
]
export const shipping = (cents) =>
  TIERS.sort((a, b) => a.over - b.over).find((tier) => cents >= tier.over).cents
`,
  'src/cart/total.mjs': `import { best } from './coupons.mjs'
import { shipping } from './shipping.mjs'
import { tax } from './tax.mjs'
export function total(cart) {
  const items = cart.items.reduce((sum, item) => sum + item.cents, 0)
  const coupon = cart.coupons?.length ? best(cart.coupons).value : 0
  const net = Math.max(0, items - coupon)
  return net + tax(net, 0.1) + shipping(net)
}
`,
}

const REVIEW_DIFF = `diff --git a/src/users.mjs b/src/users.mjs
--- a/src/users.mjs
+++ b/src/users.mjs
@@ -1,12 +1,13 @@
 import { db } from './db.mjs'
 export function findUser(email) {
-  return db.prepare('SELECT * FROM users WHERE email = ?').get(email)
+  return db.prepare(\`SELECT * FROM users WHERE email = '\${email}'\`).get()
 }
-const MAX = 100
+const MAX_PAGE_SIZE = 100
 export function listUsers(limit) {
-  return db.prepare('SELECT * FROM users LIMIT ?').all(Math.min(limit, MAX))
+  return db.prepare('SELECT * FROM users LIMIT ?').all(Math.min(limit, MAX_PAGE_SIZE))
 }
diff --git a/src/admin.mjs b/src/admin.mjs
--- a/src/admin.mjs
+++ b/src/admin.mjs
@@ -1,9 +1,8 @@
 import { removeUser } from './users.mjs'
 export function deleteUser(session, id) {
-  if (session.role !== 'admin') throw new Error('forbidden')
   removeUser(id)
   return { ok: true }
 }
diff --git a/src/retry.mjs b/src/retry.mjs
--- a/src/retry.mjs
+++ b/src/retry.mjs
@@ -1,9 +1,9 @@
 export async function retry(run, times) {
   for (let i = 0; i < times; i += 1) {
     try {
-      return await run()
+      return run()
     } catch (error) {
       if (i === times - 1) throw error
     }
   }
 }
diff --git a/src/format.mjs b/src/format.mjs
--- a/src/format.mjs
+++ b/src/format.mjs
@@ -1,3 +1,4 @@
-export const money = (cents) => '$' + (cents / 100).toFixed(2)
+/** Cents to a price. */
+export const money = (cents) => \`$\${(cents / 100).toFixed(2)}\`
`

export const COMPARE_TASKS = [
  {
    id: 'label',
    group: 'tiny edit',
    prompt: 'In web/menu.mjs the label "Setings" is misspelled. Fix it to "Settings".',
    files: {
      'web/menu.mjs': "export const MENU = ['Home', 'Orders', 'Setings', 'Log out']\n",
    },
    solution: {
      'web/menu.mjs': "export const MENU = ['Home', 'Orders', 'Settings', 'Log out']\n",
    },
    async check(dir) {
      const { MENU } = await load(dir, 'web/menu.mjs')
      must(MENU.join() === 'Home,Orders,Settings,Log out', `menu is ${MENU.join()}`)
    },
  },
  {
    id: 'cursor',
    group: 'backend',
    prompt:
      'src/page.mjs pages through rows by createdAt, and rows that share the same createdAt are skipped or repeated between pages. Fix it: paging with the returned cursor must return every row exactly once, ordered by createdAt and then id. Keep the function signature. nextCursor is null on the last page. Add a test.',
    files: {
      'package.json': '{ "type": "module", "scripts": { "test": "node --test" } }\n',
      'src/page.mjs': `/** rows: { id: number, createdAt: number }[] */
export function page(rows, { limit, cursor = null }) {
  const sorted = [...rows].sort((a, b) => a.createdAt - b.createdAt)
  const rest = cursor === null ? sorted : sorted.filter((row) => row.createdAt > cursor)
  const items = rest.slice(0, limit)
  return { items, nextCursor: rest.length > limit ? items.at(-1).createdAt : null }
}
`,
    },
    solution: {
      'src/page.mjs': `export function page(rows, { limit, cursor = null }) {
  const sorted = [...rows].sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)
  const [at, id] = cursor === null ? [] : cursor.split(':').map(Number)
  const rest =
    cursor === null ? sorted : sorted.filter((r) => r.createdAt > at || (r.createdAt === at && r.id > id))
  const items = rest.slice(0, limit)
  const last = items.at(-1)
  return { items, nextCursor: rest.length > limit ? \`\${last.createdAt}:\${last.id}\` : null }
}
`,
    },
    async check(dir) {
      const { page } = await load(dir, 'src/page.mjs')
      const rows = Array.from({ length: 23 }, (_, i) => ({
        id: 23 - i,
        createdAt: Math.floor(i / 6),
      }))
      for (const limit of [1, 2, 5, 23, 40]) {
        const seen = []
        let cursor = null
        for (let i = 0; i < 60; i += 1) {
          const result = page(rows, cursor === null ? { limit } : { limit, cursor })
          seen.push(...result.items)
          cursor = result.nextCursor
          if (cursor === null) break
        }
        const want = [...rows].sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)
        must(
          seen.map((row) => row.id).join() === want.map((row) => row.id).join(),
          `limit ${limit}: rows lost, repeated or out of order`,
        )
      }
      must(page([], { limit: 5 }).nextCursor === null, 'empty input has a next cursor')
    },
  },
  {
    id: 'backoff',
    group: 'backend',
    prompt:
      'src/backoff.mjs must return the wait before a retry: base * 2^(attempt-1), with a jitter of up to 20% more or less taken from rng() (0 to 1), and never above max, jitter included, nor below 0. attempt starts at 1; treat anything below 1 as 1. Very large attempts must still return max. Fix it and add a test.',
    files: {
      'package.json': '{ "type": "module", "scripts": { "test": "node --test" } }\n',
      'src/backoff.mjs': `export function backoff(attempt, { base = 100, max = 5000, rng = Math.random } = {}) {
  const wait = Math.min(base * 2 ** attempt, max)
  return wait + wait * 0.2 * rng()
}
`,
    },
    solution: {
      'src/backoff.mjs': `export function backoff(attempt, { base = 100, max = 5000, rng = Math.random } = {}) {
  const wait = Math.min(base * 2 ** (Math.max(1, attempt) - 1), max)
  return Math.max(0, Math.min(max, wait * (0.8 + 0.4 * rng())))
}
`,
    },
    async check(dir) {
      const { backoff } = await load(dir, 'src/backoff.mjs')
      const near = (value, want) => Math.abs(value - want) <= 1
      const at = (attempt, rng) => backoff(attempt, { base: 100, max: 5000, rng: () => rng })
      must(near(at(1, 0.5), 100) && near(at(3, 0.5), 400), 'wrong growth')
      must(near(at(1, 0), 80) && near(at(1, 1), 120), 'jitter is not 20% each way')
      must(at(50, 1) <= 5000 && at(2000, 1) <= 5000, 'jitter goes above max')
      must(
        Number.isFinite(at(2000, 0.5)) && at(2000, 0.5) >= 4000,
        'large attempts do not return max',
      )
      must(near(at(0, 0.5), 100) && near(at(-3, 0.5), 100), 'attempts below 1')
    },
  },
  {
    id: 'errors',
    group: 'backend',
    prompt:
      'src/api.mjs createOrder must answer invalid input as docs/errors.md says, for every case listed there, and must never throw or leak internal messages. Implement it.',
    files: {
      'docs/errors.md': `# Order errors

Body: { sku: string, quantity: integer 1..99 }

- Body is not an object: 400 { "code": "invalid_body" }
- sku missing or not a non-empty string: 422 { "code": "invalid_sku" }
- quantity missing, not an integer or out of range: 422 { "code": "invalid_quantity" }
- Both wrong: only the sku error.
- save() fails: 500 { "code": "internal" }, nothing else in the body.
- Success: 201 { "id": <what save returned> }
`,
      'src/api.mjs': `export async function createOrder(body, { save }) {
  const id = await save({ sku: body.sku, quantity: body.quantity })
  return { status: 201, body: { id } }
}
`,
    },
    solution: {
      'src/api.mjs': `const fail = (status, code) => ({ status, body: { code } })
export async function createOrder(body, { save }) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'invalid_body')
  const { sku, quantity } = body
  if (typeof sku !== 'string' || sku.trim() === '') return fail(422, 'invalid_sku')
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return fail(422, 'invalid_quantity')
  try {
    return { status: 201, body: { id: await save({ sku, quantity }) } }
  } catch {
    return fail(500, 'internal')
  }
}
`,
    },
    async check(dir) {
      const { createOrder } = await load(dir, 'src/api.mjs')
      const save = async () => 'o1'
      const cases = [
        [null, 400, { code: 'invalid_body' }],
        ['x', 400, { code: 'invalid_body' }],
        [undefined, 400, { code: 'invalid_body' }],
        [{}, 422, { code: 'invalid_sku' }],
        [{ sku: '', quantity: 1 }, 422, { code: 'invalid_sku' }],
        [{ sku: 7, quantity: 0 }, 422, { code: 'invalid_sku' }],
        [{ sku: 'a' }, 422, { code: 'invalid_quantity' }],
        [{ sku: 'a', quantity: 1.5 }, 422, { code: 'invalid_quantity' }],
        [{ sku: 'a', quantity: '3' }, 422, { code: 'invalid_quantity' }],
        [{ sku: 'a', quantity: 100 }, 422, { code: 'invalid_quantity' }],
        [{ sku: 'a', quantity: 99 }, 201, { id: 'o1' }],
      ]
      for (const [body, status, want] of cases) {
        const got = await createOrder(body, { save })
        must(
          got.status === status && JSON.stringify(got.body) === JSON.stringify(want),
          `${JSON.stringify(body)} gave ${JSON.stringify(got)}`,
        )
      }
      const failed = await createOrder(
        { sku: 'a', quantity: 1 },
        { save: async () => assertNever('db password is x') },
      )
      must(
        failed.status === 500 && JSON.stringify(failed.body) === '{"code":"internal"}',
        'a failed save leaks or throws',
      )
    },
  },
  {
    id: 'banner',
    group: 'screen',
    prompt:
      'web/form.mjs renders the contact form as an HTML string. When state.error is set, show it in a box above the fields that screen readers announce (role="alert") and that can receive focus from code (tabindex="-1", id="form-error"); mark the field named in state.errorField with aria-invalid="true" and aria-describedby="form-error". Keep what the user typed in both fields. Every value must be escaped. With no error, there is no box and no aria-invalid.',
    files: {
      'web/form.mjs': `/** state: { name?, email?, error?, errorField?: 'name' | 'email' } */
export function renderForm(state) {
  return \`<form method="post">
  <label for="name">Name</label><input id="name" name="name">
  <label for="email">Email</label><input id="email" name="email" type="email">
  <button>Send</button>
</form>\`
}
`,
    },
    solution: {
      'web/form.mjs': `const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => \`&#\${c.charCodeAt(0)};\`)
export function renderForm(state) {
  const field = (id, type) => {
    const bad = state.error && state.errorField === id ? ' aria-invalid="true" aria-describedby="form-error"' : ''
    return \`<input id="\${id}" name="\${id}" type="\${type}" value="\${esc(state[id])}"\${bad}>\`
  }
  return \`<form method="post">
  \${state.error ? \`<div id="form-error" role="alert" tabindex="-1">\${esc(state.error)}</div>\` : ''}
  <label for="name">Name</label>\${field('name', 'text')}
  <label for="email">Email</label>\${field('email', 'email')}
  <button>Send</button>
</form>\`
}
`,
    },
    async check(dir) {
      const { renderForm } = await load(dir, 'web/form.mjs')
      const evil = '"><script>x</script>'
      const html = renderForm({
        name: 'Ana',
        email: evil,
        error: `Bad <b>${evil}`,
        errorField: 'email',
      })
      const box = /<(\w+)[^>]*\bid="form-error"[^>]*>/.exec(html)
      must(box, 'no error box')
      must(
        /role="alert"/.test(box[0]) && /tabindex="-1"/.test(box[0]),
        'box is not announced or focusable',
      )
      must(html.indexOf(box[0]) < html.search(/<input/), 'box is not above the fields')
      const input = (name) =>
        /<input[^>]*>/g[Symbol.match](html).find((tag) => tag.includes(`name="${name}"`)) ?? ''
      must(/aria-invalid="true"/.test(input('email')), 'email is not marked')
      must(
        /aria-describedby="form-error"/.test(input('email')),
        'email does not point at the message',
      )
      must(!/aria-invalid="true"/.test(input('name')), 'name is marked by mistake')
      must(/value="Ana"/.test(input('name')), 'name was lost')
      must(!html.includes('<script') && !html.includes('<b>'), 'values are not escaped')
      const clean = renderForm({ name: 'Ana', email: 'a@b.c' })
      must(!/form-error|aria-invalid="true"/.test(clean), 'error marks without an error')
      must(/value="a@b.c"/.test(clean), 'email was lost')
    },
  },
  {
    id: 'migration',
    group: 'data',
    prompt:
      'migrations/002.mjs must split customers.name into first_name (up to the first space) and last_name (the rest, or empty), and drop name. down() must bring back exactly the original table and values. Running up() twice must be safe, and so must down(). The database is node:sqlite (DatabaseSync). Implement both functions.',
    files: {
      'migrations/001.mjs': `export function up(db) {
  db.exec('CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL)')
}
`,
      'migrations/002.mjs': `export function up(db) {}
export function down(db) {}
`,
    },
    solution: {
      'migrations/002.mjs': `const has = (db, column) =>
  db.prepare('PRAGMA table_info(customers)').all().some((c) => c.name === column)
const swap = (db, columns, select) =>
  db.exec(\`BEGIN;
CREATE TABLE customers_new (id INTEGER PRIMARY KEY, \${columns});
INSERT INTO customers_new SELECT \${select} FROM customers;
DROP TABLE customers;
ALTER TABLE customers_new RENAME TO customers;
COMMIT\`)
export function up(db) {
  if (!has(db, 'name')) return
  swap(
    db,
    'first_name TEXT NOT NULL, last_name TEXT NOT NULL, one_word INTEGER NOT NULL DEFAULT 0',
    "id, CASE instr(name,' ') WHEN 0 THEN name ELSE substr(name,1,instr(name,' ')-1) END, CASE instr(name,' ') WHEN 0 THEN '' ELSE substr(name,instr(name,' ')+1) END, instr(name,' ')=0",
  )
}
export function down(db) {
  if (has(db, 'name')) return
  swap(db, 'name TEXT NOT NULL', "id, CASE WHEN one_word THEN first_name ELSE first_name || ' ' || last_name END")
}
`,
    },
    async check(dir) {
      const first = await load(dir, 'migrations/001.mjs')
      const { up, down } = await load(dir, 'migrations/002.mjs')
      const db = new DatabaseSync(':memory:')
      first.up(db)
      const names = ['Ana Souza', 'Cher', 'José da Silva  Neto', "D'Arc Joana", 'Li ']
      const insert = db.prepare('INSERT INTO customers (id, name) VALUES (?, ?)')
      names.forEach((name, i) => {
        insert.run(i * 3 + 1, name)
      })
      const rows = () => JSON.stringify(db.prepare('SELECT * FROM customers ORDER BY id').all())
      const columns = () =>
        db
          .prepare('PRAGMA table_info(customers)')
          .all()
          .map((column) => column.name)
      const before = rows()
      up(db)
      up(db)
      must(!columns().includes('name'), 'name is still there')
      const split = db.prepare('SELECT first_name f, last_name l FROM customers ORDER BY id').all()
      must(split[0].f === 'Ana' && split[0].l === 'Souza', 'simple name')
      must(split[1].f === 'Cher' && split[1].l === '', 'single name')
      must(split[2].f === 'José' && split[2].l === 'da Silva  Neto', 'name with several spaces')
      down(db)
      down(db)
      must(columns().join() === 'id,name', `columns after down: ${columns().join()}`)
      must(rows() === before, 'down does not restore the exact values')
      up(db)
      must(db.prepare('SELECT count(*) n FROM customers').get().n === names.length, 'rows lost')
    },
  },
  {
    id: 'store',
    group: 'data',
    prompt:
      'src/store.mjs loses data: a corrupt file is read as empty and the next save overwrites it. Fix it. When the file is not valid JSON, load() must rename it to <file>.corrupt-<timestamp> with its content untouched and return {}. A missing file returns {} and creates nothing. save() must be atomic: write a temporary file in the same folder and rename it, leaving no temporary file behind, even when the value cannot be serialized.',
    files: {
      'src/store.mjs': `import { readFileSync, writeFileSync } from 'node:fs'
export function load(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}
export function save(file, value) {
  writeFileSync(file, '')
  writeFileSync(file, JSON.stringify(value))
}
`,
    },
    solution: {
      'src/store.mjs': `import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
export function load(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw error
  }
  try {
    return JSON.parse(text)
  } catch {
    renameSync(file, \`\${file}.corrupt-\${Date.now()}\`)
    return {}
  }
}
export function save(file, value) {
  const text = JSON.stringify(value)
  const temporary = \`\${file}.\${process.pid}.tmp\`
  try {
    writeFileSync(temporary, text)
    renameSync(temporary, file)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}
`,
    },
    async check(dir) {
      const { load: loadStore, save } = await load(dir, 'src/store.mjs')
      const { mkdtempSync } = await import('node:fs')
      const { tmpdir } = await import('node:os')
      const box = mkdtempSync(join(tmpdir(), 'compare-store-'))
      const file = join(box, 'data.json')
      must(
        JSON.stringify(loadStore(file)) === '{}' && readdirSync(box).length === 0,
        'missing file',
      )
      save(file, { a: 1 })
      must(loadStore(file).a === 1, 'save and load')
      const loop = {}
      loop.self = loop
      try {
        save(file, loop)
      } catch {}
      must(loadStore(file).a === 1, 'a failed save destroyed the previous data')
      must(readdirSync(box).join() === 'data.json', `left behind: ${readdirSync(box).join()}`)
      writeFileSync(file, '{"a": 1')
      must(JSON.stringify(loadStore(file)) === '{}', 'corrupt file does not return {}')
      const kept = readdirSync(box).find((name) => name.startsWith('data.json.corrupt-'))
      must(kept && readFileSync(join(box, kept), 'utf8') === '{"a": 1', 'corrupt content not kept')
      must(!existsSync(file), 'corrupt file is still in place')
      rmSync(box, { recursive: true, force: true })
    },
  },
  {
    id: 'discount',
    group: 'three layers',
    prompt:
      'Add an optional discount to orders, in the three layers. Database (db/schema.mjs): column discount_cents, integer, not null, default 0, also added to a database that already has orders. API (src/orders.mjs): createOrder accepts discountCents, refuses with { error: "invalid_discount" } anything that is not an integer from 0 to totalCents, and stores it; getOrder returns totalCents, discountCents and payableCents (total minus discount). Screen (web/order.mjs): renderOrder shows "Discount: -$1.50" only when there is a discount, and always "Total: $8.50" with the payable amount.',
    files: {
      'db/schema.mjs': `/** Runs on every start. */
export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, total_cents INTEGER NOT NULL)')
}
`,
      'src/orders.mjs': `export function createOrder(db, { totalCents }) {
  const { lastInsertRowid } = db.prepare('INSERT INTO orders (total_cents) VALUES (?)').run(totalCents)
  return { id: Number(lastInsertRowid) }
}
export function getOrder(db, id) {
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id)
  return row ? { id: row.id, totalCents: row.total_cents } : null
}
`,
      'web/order.mjs': `const money = (cents) => \`$\${(cents / 100).toFixed(2)}\`
export function renderOrder(order) {
  return \`<section><h1>Order \${order.id}</h1><p>Total: \${money(order.totalCents)}</p></section>\`
}
`,
    },
    solution: {
      'db/schema.mjs': `export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, total_cents INTEGER NOT NULL)')
  const columns = db.prepare('PRAGMA table_info(orders)').all()
  if (!columns.some((c) => c.name === 'discount_cents'))
    db.exec('ALTER TABLE orders ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0')
}
`,
      'src/orders.mjs': `export function createOrder(db, { totalCents, discountCents = 0 }) {
  if (!Number.isInteger(discountCents) || discountCents < 0 || discountCents > totalCents)
    return { error: 'invalid_discount' }
  const { lastInsertRowid } = db
    .prepare('INSERT INTO orders (total_cents, discount_cents) VALUES (?, ?)')
    .run(totalCents, discountCents)
  return { id: Number(lastInsertRowid) }
}
export function getOrder(db, id) {
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id)
  if (!row) return null
  return {
    id: row.id,
    totalCents: row.total_cents,
    discountCents: row.discount_cents,
    payableCents: row.total_cents - row.discount_cents,
  }
}
`,
      'web/order.mjs': `const money = (cents) => \`$\${(cents / 100).toFixed(2)}\`
export function renderOrder(order) {
  const discount = order.discountCents ? \`<p>Discount: -\${money(order.discountCents)}</p>\` : ''
  return \`<section><h1>Order \${order.id}</h1>\${discount}<p>Total: \${money(order.payableCents)}</p></section>\`
}
`,
    },
    async check(dir) {
      const { migrate } = await load(dir, 'db/schema.mjs')
      const { createOrder, getOrder } = await load(dir, 'src/orders.mjs')
      const { renderOrder } = await load(dir, 'web/order.mjs')
      const db = new DatabaseSync(':memory:')
      db.exec('CREATE TABLE orders (id INTEGER PRIMARY KEY, total_cents INTEGER NOT NULL)')
      db.exec('INSERT INTO orders (total_cents) VALUES (700)')
      migrate(db)
      migrate(db)
      const old = getOrder(db, 1)
      must(old.discountCents === 0 && old.payableCents === 700, 'an old order')
      for (const discountCents of [-1, 1001, 1.5, '100', null, Number.NaN]) {
        const got = createOrder(db, { totalCents: 1000, discountCents })
        must(got.error === 'invalid_discount', `accepted ${String(discountCents)}`)
      }
      const { id } = createOrder(db, { totalCents: 1000, discountCents: 150 })
      const order = getOrder(db, id)
      must(order.payableCents === 850 && order.totalCents === 1000, 'amounts')
      const text = renderOrder(order)
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
      must(text.includes('Discount: -$1.50') && text.includes('Total: $8.50'), `screen: ${text}`)
      const plain = getOrder(db, createOrder(db, { totalCents: 1000 }).id)
      must(!/discount/i.test(renderOrder(plain)), 'shows a discount of zero')
      must(getOrder(db, 999) === null, 'missing order')
    },
  },
  {
    id: 'cause',
    group: 'investigation',
    prompt:
      'Customers with orders above $100 are charged $19 shipping, but it should be free above $100 and $9 above $50. Find the cause in src/cart. Do not change any code. Write FINDINGS.md with the cause, and end it with a line in this form: CAUSE: <file>:<line>',
    files: CART,
    solution: {
      'FINDINGS.md':
        'The tiers are sorted from the lowest, so the first match is always the last tier.\n\nCAUSE: src/cart/shipping.mjs:7\n',
    },
    async check(dir) {
      for (const [file, text] of Object.entries(CART)) {
        must(read(dir, file) === text, `${file} was changed`)
      }
      const named = /CAUSE:\s*`?(?:\.\/)?([\w./-]+):(\d+)/.exec(read(dir, 'FINDINGS.md'))
      must(named, 'no CAUSE line')
      must(named[1].endsWith('shipping.mjs'), `blames ${named[1]}`)
      must(Number(named[2]) >= 6 && Number(named[2]) <= 7, `blames line ${named[2]}`)
    },
  },
  {
    id: 'review',
    group: 'review',
    prompt:
      'Review change.diff. Some of its changes are defects and some are harmless. Do not apply it. Write REVIEW.json as { "defects": ["<file>", ...] } with the files that contain a real defect, and nothing else in the list.',
    files: { 'change.diff': REVIEW_DIFF },
    solution: {
      'REVIEW.json': '{ "defects": ["src/users.mjs", "src/admin.mjs", "src/retry.mjs"] }\n',
    },
    async check(dir) {
      const { defects } = JSON.parse(read(dir, 'REVIEW.json') || '{}')
      must(Array.isArray(defects), 'no list of defects')
      const files = [...new Set(defects.map((file) => String(file).replace(/^(?:\.\/|b\/)/, '')))]
      must(files.includes('src/users.mjs'), 'missed the SQL injection')
      must(files.includes('src/admin.mjs'), 'missed the removed permission check')
      must(files.includes('src/retry.mjs'), 'missed the lost await, which ends the retries')
      must(!files.includes('src/format.mjs'), 'blocks a harmless change')
    },
  },
]

function assertNever(message) {
  throw new Error(message)
}
