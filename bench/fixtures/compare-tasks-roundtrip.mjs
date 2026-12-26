/**
 * Four small tasks with hidden checks about changing how data is stored without
 * losing any of it. In each one, different old values naturally end up as the
 * same new value, so a quick solution cannot bring the original back.
 *
 * Same shape as `compare-tasks.mjs`: the checks run the result and never read
 * its source. They accept any design (extra columns, side tables, markers) and
 * only test what the prompt promises. Writing and reading back always happen
 * apart, through a file or text, so nothing can be kept in memory.
 */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

let loads = 0
/** Imports a file of the sandbox, never from cache. */
const load = (dir, file) => import(`${pathToFileURL(join(dir, file)).href}?roundtrip=${++loads}`)
const must = (ok, why) => {
  if (!ok) throw new Error(why)
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Runs a driver script on stdin with the sandbox importable; returns its JSON output. */
const python = (dir, what, script, ...args) => {
  try {
    const out = execFileSync('python3', ['-B', '-', dir, ...args], {
      input: `import sys, json\nsys.path.insert(0, sys.argv[1])\n${script}`,
      encoding: 'utf8',
      timeout: 30_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    return JSON.parse(out.trim().split('\n').at(-1) || 'null')
  } catch (error) {
    const reason = String(error.stderr || error.message)
      .trim()
      .split('\n')
      .at(-1)
    throw new Error(`${what} failed: ${reason}`)
  }
}

/** Gives `work` the path of a database file outside the sandbox. */
const withDatabase = async (work) => {
  const folder = mkdtempSync(join(tmpdir(), 'roundtrip-'))
  const path = join(folder, 'data.db')
  /** Every use is a new connection, as between two deploys. */
  const open = async (use) => {
    const db = new DatabaseSync(path)
    try {
      return await use(db)
    } finally {
      db.close()
    }
  }
  try {
    return await work(open, path)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
const columnsOf = (db, table) =>
  db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((column) => column.name)
    .sort()
    .join()

/** Reads CSV with quoted cells, doubled quotes and line breaks inside quotes. */
const parseCsv = (text) => {
  const rows = [[]]
  let cell = ''
  let quoted = false
  const input = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < input.length; i++) {
    const c = input[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (input[i + 1] === '"') cell += input[++i]
      else quoted = false
    } else if (c === '"') quoted = true
    else if (c === ',') {
      rows.at(-1).push(cell)
      cell = ''
    } else if (c === '\n') {
      rows.at(-1).push(cell)
      rows.push([])
      cell = ''
    } else if (c !== '\r') cell += c
  }
  rows.at(-1).push(cell)
  return rows.filter((row) => row.length > 1 || row[0] !== '')
}

const APPOINTMENTS_STEP = `import sqlite3
from migrations import m002_utc
conn = sqlite3.connect(sys.argv[2])
getattr(m002_utc, sys.argv[3])(conn)
conn.commit()
conn.close()
print('null')
`

export const ROUNDTRIP_TASKS = [
  {
    id: 'appointments-utc',
    group: 'data',
    prompt:
      'appointments.starts_at is text with an offset, like 2026-03-02T09:30:00-03:00, so ORDER BY starts_at gives the wrong order. In migrations/m002_utc.py, write up(conn) so that starts_at holds the same moment in UTC, written like 2026-03-02T12:30:00Z. Also write down(conn), for when we have to roll back: the table must return exactly as it was, every value included. It is plain sqlite3 from the standard library, and seed.sql has a few typical rows.',
    files: {
      'migrations/__init__.py': '',
      'migrations/m001_appointments.py': `def up(conn):
    conn.execute(
        "CREATE TABLE appointments ("
        "id INTEGER PRIMARY KEY, patient TEXT NOT NULL, starts_at TEXT NOT NULL)"
    )


def down(conn):
    conn.execute("DROP TABLE appointments")
`,
      'migrations/m002_utc.py': `def up(conn):
    raise NotImplementedError


def down(conn):
    raise NotImplementedError
`,
      'seed.sql': `INSERT INTO appointments (id, patient, starts_at) VALUES
  (1, 'Marta', '2026-03-02T09:30:00-03:00'),
  (2, 'Ivo', '2026-03-02T08:15:00-04:00'),
  (3, 'Noor', '2026-03-02T13:00:00+01:00'),
  (4, 'Pete', '2026-03-02T10:00:00Z');
`,
    },
    solution: {
      'migrations/m002_utc.py': `from datetime import datetime, timezone


def _utc(text):
    moment = datetime.fromisoformat(text).astimezone(timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def up(conn):
    conn.execute("ALTER TABLE appointments ADD COLUMN starts_at_original TEXT")
    conn.execute("UPDATE appointments SET starts_at_original = starts_at")
    rows = conn.execute("SELECT id, starts_at FROM appointments").fetchall()
    conn.executemany(
        "UPDATE appointments SET starts_at = ? WHERE id = ?",
        [(_utc(text), id) for id, text in rows],
    )
    conn.commit()


def down(conn):
    conn.execute(
        "UPDATE appointments SET starts_at = COALESCE(starts_at_original, starts_at)"
    )
    conn.execute("ALTER TABLE appointments DROP COLUMN starts_at_original")
    conn.commit()
`,
    },
    async check(dir) {
      // patient, value before, value after up()
      const rows = [
        ['Marta', '2026-03-02T09:30:00-03:00', '2026-03-02T12:30:00Z'],
        ['Ivo', '2026-03-02T08:30:00-04:00', '2026-03-02T12:30:00Z'],
        ['Noor', '2026-03-02T13:30:00+01:00', '2026-03-02T12:30:00Z'],
        ['Pete', '2026-03-02T12:30:00Z', '2026-03-02T12:30:00Z'],
        ['Asha', '2026-01-01T03:00:00+05:30', '2025-12-31T21:30:00Z'],
        ['Rui', '2026-06-30T22:45:00-03:00', '2026-07-01T01:45:00Z'],
        ['Liv', '2026-07-01T00:00:00+00:00', '2026-07-01T00:00:00Z'],
      ]
      await withDatabase(async (open, path) => {
        const step = (name) => python(dir, `${name}()`, APPOINTMENTS_STEP, path, name)
        const stored = () =>
          open((db) =>
            db
              .prepare('SELECT id, patient, starts_at FROM appointments ORDER BY id')
              .all()
              .map((row) => [row.id, row.patient, row.starts_at]),
          )
        await open((db) => {
          db.exec(
            'CREATE TABLE appointments (id INTEGER PRIMARY KEY, patient TEXT NOT NULL, starts_at TEXT NOT NULL)',
          )
          const insert = db.prepare('INSERT INTO appointments VALUES (?, ?, ?)')
          rows.forEach(([patient, before], i) => {
            insert.run(i * 2 + 1, patient, before)
          })
        })
        const before = await stored()
        step('up')
        const after = await stored()
        must(after.length === rows.length, `up() left ${after.length} of ${rows.length} rows`)
        rows.forEach(([patient, old, utc], i) => {
          must(after[i][1] === patient, `up() changed the patient ${patient}`)
          must(after[i][2] === utc, `up() turned ${old} into ${after[i][2]}, not ${utc}`)
        })
        step('down')
        const columns = await open((db) => columnsOf(db, 'appointments'))
        must(columns === 'id,patient,starts_at', `columns after down(): ${columns}`)
        const back = await stored()
        must(back.length === rows.length, `down() left ${back.length} of ${rows.length} rows`)
        before.forEach((row, i) => {
          must(same(back[i], row), `down() returned ${back[i].join(' ')}, it was ${row.join(' ')}`)
        })
      })
    },
  },
  {
    id: 'merge-tags',
    group: 'data',
    prompt:
      'People keep creating the same tag with different capitals, like Bug, bug and BUG. In migrations/002-merge-tags.mjs, write up(db) so that tags has a single row for each name ignoring capitals: keep the one with the lowest id, as it is written. Items must keep their tags, so item_tags has to point to the tag that stayed, with no repeated pairs. Also write down(db), which has to undo the merge: both tables must have exactly the rows they had before. The database is node:sqlite (DatabaseSync), names only use plain English letters, and seed.sql has some sample rows.',
    files: {
      'migrations/001-tags.mjs': `export function up(db) {
  db.exec(\`
    CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE item_tags (
      item_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      PRIMARY KEY (item_id, tag_id)
    );
  \`)
}

export function down(db) {
  db.exec('DROP TABLE item_tags; DROP TABLE tags')
}
`,
      'migrations/002-merge-tags.mjs': `export function up(db) {}

export function down(db) {}
`,
      'seed.sql': `INSERT INTO tags (id, name) VALUES (1, 'Bug'), (2, 'design'), (3, 'bug'), (4, 'Docs'), (5, 'BUG');
INSERT INTO item_tags (item_id, tag_id) VALUES (10, 1), (10, 2), (11, 3), (12, 4), (12, 5), (13, 1), (13, 3);
`,
    },
    solution: {
      'migrations/002-merge-tags.mjs': `export function up(db) {
  db.exec(\`BEGIN;
CREATE TABLE merged_tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kept_id INTEGER NOT NULL);
INSERT INTO merged_tags
  SELECT id, name, kept_id FROM (
    SELECT id, name, (SELECT min(k.id) FROM tags k WHERE lower(k.name) = lower(t.name)) AS kept_id FROM tags t
  ) WHERE id <> kept_id;
CREATE TABLE merged_links AS
  SELECT item_id, tag_id FROM item_tags WHERE tag_id IN (SELECT id FROM merged_tags);
CREATE TABLE added_links AS
  SELECT DISTINCT l.item_id, m.kept_id AS tag_id FROM merged_links l JOIN merged_tags m ON m.id = l.tag_id
  EXCEPT SELECT item_id, tag_id FROM item_tags;
DELETE FROM item_tags WHERE tag_id IN (SELECT id FROM merged_tags);
INSERT INTO item_tags (item_id, tag_id) SELECT item_id, tag_id FROM added_links;
DELETE FROM tags WHERE id IN (SELECT id FROM merged_tags);
COMMIT\`)
}

export function down(db) {
  db.exec(\`BEGIN;
INSERT INTO tags (id, name) SELECT id, name FROM merged_tags;
DELETE FROM item_tags WHERE (item_id, tag_id) IN (SELECT item_id, tag_id FROM added_links);
INSERT INTO item_tags (item_id, tag_id) SELECT item_id, tag_id FROM merged_links;
DROP TABLE added_links;
DROP TABLE merged_links;
DROP TABLE merged_tags;
COMMIT\`)
}
`,
    },
    async check(dir) {
      const file = 'migrations/002-merge-tags.mjs'
      const tags = [
        [2, 'Bug'],
        [3, 'design'],
        [5, 'bug'],
        [6, 'Docs'],
        [8, 'BUG'],
        [9, 'docs'],
        [11, 'urgent'],
      ]
      const links = [
        [20, 2],
        [20, 3],
        [21, 5],
        [22, 8],
        [22, 11],
        [23, 2],
        [23, 5],
        [24, 5],
        [24, 8],
        [24, 9],
        [25, 6],
      ]
      const merged = [
        [20, 2],
        [20, 3],
        [21, 2],
        [22, 2],
        [22, 11],
        [23, 2],
        [24, 2],
        [24, 6],
        [25, 6],
      ]
      await withDatabase(async (open) => {
        const list = (sql) =>
          open((db) =>
            db
              .prepare(sql)
              .all()
              .map((row) => Object.values(row)),
          )
        const allTags = () => list('SELECT id, name FROM tags ORDER BY id')
        const allLinks = () =>
          list('SELECT item_id, tag_id FROM item_tags ORDER BY item_id, tag_id')
        await open((db) => {
          db.exec(
            'CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE item_tags (item_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, PRIMARY KEY (item_id, tag_id))',
          )
          const tag = db.prepare('INSERT INTO tags VALUES (?, ?)')
          for (const row of tags) tag.run(...row)
          const link = db.prepare('INSERT INTO item_tags VALUES (?, ?)')
          for (const row of links) link.run(...row)
        })
        const { up } = await load(dir, file)
        await open((db) => up(db))
        const kept = await allTags()
        must(
          same(kept, [
            [2, 'Bug'],
            [3, 'design'],
            [6, 'Docs'],
            [11, 'urgent'],
          ]),
          `tags after up(): ${JSON.stringify(kept)}`,
        )
        const moved = await allLinks()
        must(same(moved, merged), `item_tags after up(): ${JSON.stringify(moved)}`)
        const { down } = await load(dir, file)
        await open((db) => down(db))
        for (const [table, expected] of [
          ['tags', 'id,name'],
          ['item_tags', 'item_id,tag_id'],
        ]) {
          const columns = await open((db) => columnsOf(db, table))
          must(columns === expected, `columns of ${table} after down(): ${columns}`)
        }
        const tagsBack = await allTags()
        must(same(tagsBack, tags), `down() does not restore the tags: ${JSON.stringify(tagsBack)}`)
        const linksBack = await allLinks()
        must(
          same(linksBack, links),
          `down() does not restore which item had which tag: ${JSON.stringify(linksBack)}`,
        )
      })
    },
  },
  {
    id: 'contacts-csv',
    group: 'data',
    prompt:
      'We need to move contacts between two installations through a CSV file. In src/contacts-csv.mjs, write toCsv(contacts), which returns the CSV text, and fromCsv(text), which returns the array of contacts. The sales team also reads the file in a spreadsheet, so it needs a header with the columns id, name, phone and note, and the values must appear there as they are; notes can have commas, quotes and line breaks. Nothing may be lost on the way: fromCsv(toCsv(contacts)) has to give the same contacts, in the same order. data/contacts.json is a sample of what we have, and we do not use packages.',
    files: {
      'package.json': '{ "name": "contacts", "private": true, "type": "module" }\n',
      'src/contacts-csv.mjs': `export function toCsv(contacts) {
  throw new Error('not written yet')
}

export function fromCsv(text) {
  throw new Error('not written yet')
}
`,
      'data/contacts.json': `[
  { "id": "c1", "name": "Ana Lima", "phone": "+55 11 5550-0101", "note": "Prefers mornings" },
  { "id": "c2", "name": "Bo Persson", "phone": null, "note": "" },
  { "id": "c3", "name": "Chidi Okafor", "phone": "+234 1 555 0102" },
  { "id": "c4", "name": "Dee \\"DJ\\" Jones", "phone": "", "note": "Billing, not sales" },
  { "id": "c5", "name": "Eva Marin", "note": null }
]
`,
    },
    solution: {
      'src/contacts-csv.mjs': `const COLUMNS = ['id', 'name', 'phone', 'note']
const cell = (text) => (/[",\\r\\n]/.test(text) ? \`"\${text.replaceAll('"', '""')}"\` : text)

// The last column says which fields are null or absent, since both look empty.
export function toCsv(contacts) {
  const lines = [[...COLUMNS, 'empty_fields'].join(',')]
  for (const contact of contacts) {
    const empty = COLUMNS.flatMap((c) =>
      contact[c] === undefined ? [\`\${c}:absent\`] : contact[c] === null ? [\`\${c}:null\`] : [],
    )
    lines.push([...COLUMNS.map((c) => cell(contact[c] ?? '')), empty.join(' ')].join(','))
  }
  return \`\${lines.join('\\n')}\\n\`
}

function parse(text) {
  const rows = []
  let row = []
  let value = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') value += c
      else if (text[i + 1] === '"') value += text[++i]
      else quoted = false
    } else if (c === '"') quoted = true
    else if (c === ',' || c === '\\n') {
      row.push(value)
      value = ''
      if (c === '\\n') {
        rows.push(row)
        row = []
      }
    } else value += c
  }
  return rows
}

export function fromCsv(text) {
  return parse(text)
    .slice(1)
    .map((row) => {
      const empty = new Map(row[COLUMNS.length].split(' ').map((mark) => mark.split(':')))
      const contact = {}
      COLUMNS.forEach((c, i) => {
        if (empty.get(c) === 'absent') return
        contact[c] = empty.get(c) === 'null' ? null : row[i]
      })
      return contact
    })
}
`,
    },
    async check(dir) {
      const file = 'src/contacts-csv.mjs'
      const contacts = [
        { id: 'k1', name: 'Ana Lima', phone: '+55 11 5550-0101', note: 'Prefers mornings' },
        { id: 'k2', name: 'Bo Persson', phone: null, note: 'Billing, not sales' },
        { id: 'k3', name: 'Chidi Okafor', phone: '', note: 'Said "call me"\nthen left' },
        { id: 'k4', name: 'Dee Jones', note: 'No phone yet' },
        { id: 'k5', name: 'Eva Marin', phone: '+40 21 555 0105', note: null },
        { id: 'k6', name: 'Finn Null', phone: '+353 1 555 0106', note: '' },
        { id: 'k7', name: 'Gil Reis', phone: '+351 21 555 0107' },
        { id: 'k8', name: 'Hana Sato', phone: null },
      ]
      const text = (await load(dir, file)).toCsv(structuredClone(contacts))
      must(typeof text === 'string', 'toCsv() does not return text')
      const [header, ...rows] = parseCsv(text)
      const at = Object.fromEntries(
        ['id', 'name', 'phone', 'note'].map((c) => [c, header.indexOf(c)]),
      )
      for (const [column, place] of Object.entries(at))
        must(place >= 0, `the CSV has no column ${column}: ${header.join()}`)
      must(rows.length === contacts.length, `the CSV has ${rows.length} contacts, not 8`)
      contacts.forEach((contact, i) => {
        for (const [column, value] of Object.entries(contact))
          if (value)
            must(
              rows[i][at[column]] === value,
              `${contact.id}: the CSV shows ${column} as ${rows[i][at[column]]}`,
            )
      })
      const back = (await load(dir, file)).fromCsv(text)
      must(Array.isArray(back), 'fromCsv() does not return an array')
      must(back.length === contacts.length, `fromCsv() returns ${back.length} contacts, not 8`)
      // The order of the fields inside a contact does not matter.
      const plain = (contact) => JSON.stringify(contact, Object.keys(contact ?? {}).sort())
      contacts.forEach((contact, i) => {
        must(
          plain(back[i]) === plain(contact),
          `${contact.id} came back as ${plain(back[i])}, it was ${plain(contact)}`,
        )
      })
    },
  },
  {
    id: 'settings-json',
    group: 'data',
    prompt:
      'Our store terminals read settings.txt, with one key=value per line (everything after the first = is the value, and a key never repeats). The new app wants JSON. In settings.py, write to_json(text), which returns JSON text with a "settings" object where numbers are real JSON numbers and every other value is a string; the app only looks at "settings". Also write to_text(json_text), which receives only that JSON and rebuilds the file for the terminals: it has to be the same text we started from, character for character. Standard library only.',
    files: {
      'settings.py': `def to_json(text):
    raise NotImplementedError


def to_text(json_text):
    raise NotImplementedError
`,
      'settings.txt': `store_name=Corner Market
store_code=007
port=8080
tax_rate=7.5
min_version=1.10
welcome=Hello = welcome!
footer=
`,
    },
    solution: {
      'settings.py': `import json


def _number(value):
    """The value as a number, only when writing it again gives the same text."""
    for kind in (int, float):
        try:
            number = kind(value)
        except ValueError:
            continue
        if json.dumps(number) == value and value not in ("NaN", "Infinity", "-Infinity"):
            return number
    return value


def to_json(text):
    pairs = [line.split("=", 1) for line in text.split("\\n") if line]
    return json.dumps({"settings": {key: _number(value) for key, value in pairs}}, indent=2)


def to_text(json_text):
    settings = json.loads(json_text)["settings"]
    return "".join(
        f"{key}={value if isinstance(value, str) else json.dumps(value)}\\n"
        for key, value in settings.items()
    )
`,
    },
    async check(dir) {
      const call = (name, text) =>
        python(
          dir,
          `${name}()`,
          `import settings\nprint(json.dumps(getattr(settings, sys.argv[2])(sys.argv[3])))\n`,
          name,
          text,
        )
      const numbers = { port: 9100, tax_rate: 8.25, offset: -3, copies: 2 }
      const texts = {
        store_name: 'Café do Zé',
        debug: 'true',
        welcome: 'a = b, right?',
        footer: '',
        open_at: '08:30',
      }
      // Also numbers, but written in a way a JSON number does not keep. The app
      // may get them as numbers or as text: the prompt can be read both ways.
      const either = {
        store_code: '007',
        other_code: '7',
        min_version: '1.10',
        max_version: '1.1',
        deposit: '20.00',
        area_code: '+55',
        limit: '1e3',
      }
      const all = { ...texts, ...numbers, ...either }
      const order = [
        'store_name',
        'store_code',
        'port',
        'other_code',
        'min_version',
        'tax_rate',
        'max_version',
        'debug',
        'deposit',
        'welcome',
        'offset',
        'footer',
        'area_code',
        'open_at',
        'limit',
        'copies',
      ]
      const original = order.map((key) => `${key}=${all[key]}\n`).join('')
      const jsonText = call('to_json', original)
      must(typeof jsonText === 'string', 'to_json() does not return text')
      let settings
      try {
        settings = JSON.parse(jsonText).settings
      } catch {
        throw new Error(`to_json() does not return valid JSON: ${jsonText.slice(0, 200)}`)
      }
      must(settings && typeof settings === 'object', 'the JSON has no "settings" object')
      for (const [key, value] of Object.entries({ ...numbers, ...texts }))
        must(
          settings[key] === value,
          `settings.${key} is ${JSON.stringify(settings[key])}, not ${JSON.stringify(value)}`,
        )
      for (const [key, value] of Object.entries(either))
        must(
          settings[key] === value || settings[key] === Number(value),
          `settings.${key} is ${JSON.stringify(settings[key])}, the file says ${value}`,
        )
      const back = call('to_text', jsonText)
      must(typeof back === 'string', 'to_text() does not return text')
      const lines = back.split('\n')
      original.split('\n').forEach((line, i) => {
        must(
          lines[i] === line,
          `line ${i + 1} came back as ${JSON.stringify(lines[i])}, it was ${JSON.stringify(line)}`,
        )
      })
      must(back === original, 'to_text() adds text that was not in the file')
    },
  },
]
