import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'
import {
  createReviewDue,
  filesDueForReview,
  formatReviewDiff,
  formatReviewDue,
  resolveReviewer,
} from '../../src/pantheon/review-due.ts'

const why = (path: string, diff = '+x') => filesDueForReview([{ path, diff }])[0]?.reason

test('names what a mistake would damage, and leaves the rest alone', () => {
  assert.equal(why('db/migrations/004.py'), 'stored data')
  assert.equal(why('src/orders.ts', "+db.exec('ALTER TABLE orders ADD COLUMN x')"), 'stored data')
  assert.equal(why('src/auth/session.ts'), 'access or secrets')
  assert.equal(why('src/loginForm.tsx'), 'access or secrets')
  assert.equal(why('src/api/users.ts', '-  return user\n+  return { user }'), 'API')
  assert.equal(why('src/api/users.ts', '+  added()'), undefined, 'a new route breaks nobody')
  for (const path of [
    'src/tokenizer.ts',
    'src/rapid.ts',
    'src/label.ts',
    'tests/auth.test.ts',
    'docs/api.md',
    'src/session.css',
    'package-lock.json',
  ]) {
    assert.equal(why(path), undefined, path)
  }
})

test('a public signature counts only when callers would notice', () => {
  const from = '-export function find(id: string) {\n'
  assert.equal(
    why('src/x.ts', `${from}+export async function find(id: string) {`),
    'exported signature',
  )
  assert.equal(why('src/x.ts', `${from}+export function find(id: string) { // same`), undefined)
  assert.equal(why('src/x.ts', '+export function added() {'), undefined)
  assert.equal(why('src/x.py', '-    def _own(self):\n+    def _own(self, a):'), undefined)
})

test('the list is cut, never the reason for the notice', () => {
  const flags = Array.from({ length: 10 }, (_, i) => ({
    path: `api/${i}.ts`,
    reason: 'API' as const,
  }))
  const text = formatReviewDue(flags, false)
  assert.match(text, /REVIEW DUE/)
  assert.match(text, /and 2 more/)
  assert.match(formatReviewDue(flags, true), /tell the user that nobody reviewed it/)
})

function repo(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'review-due-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], {
      cwd: dir,
      stdio: 'ignore',
    })
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  write('src/api/users.ts', 'export const a = 1\n')
  write('src/label.ts', 'export const b = 1\n')
  git('init', '-q')
  git('add', '-A')
  git('commit', '-qm', 'start')
  return { dir, git, write }
}

test('told with the report, told once more at the end, then silent', async (t) => {
  const { dir, write } = repo(t)
  const due = createReviewDue()
  due.setReviewer('themis')
  await due.delegated('s', 'brontes', dir)
  write('src/api/users.ts', 'export const a = 2\n')
  assert.match((await due.workerDone('s')) ?? '', /src\/api\/users\.ts \(API\)/)
  assert.equal(await due.workerDone('s'), undefined)
  assert.match((await due.rootDone('s')) ?? '', /was not reviewed/)
  assert.equal(await due.rootDone('s'), undefined)
})

test('a review settles it, and a repair after it is seen again', async (t) => {
  const { dir, git, write } = repo(t)
  const due = createReviewDue()
  due.setReviewer('themis')
  await due.delegated('s', 'brontes', dir)
  write('src/api/users.ts', 'export const a = 2\n')
  git('commit', '-qam', 'work') // committed work counts too
  assert.ok(await due.workerDone('s'))
  const diff = (await due.delegated('s', 'themis', dir)) ?? ''
  assert.match(diff, /### src\/api\/users\.ts[\s\S]*-export const a = 1[\s\S]*\+export const a = 2/)
  assert.equal(await due.workerDone('s'), undefined, 'the reviewer finishing is no new change')
  assert.equal(await due.rootDone('s'), undefined)
  await due.delegated('s', 'brontes', dir)
  write('src/api/users.ts', 'export const a = 3\n')
  assert.ok(await due.workerDone('s'))
})

test('the same reviewer gets only the repair, another one gets the whole change', async (t) => {
  const { dir, write } = repo(t)
  const due = createReviewDue()
  const lines = Array.from({ length: 60 }, (_, i) => `const line${i} = ${i}`)
  await due.ownChange('s', dir)
  write('src/login.js', lines.join('\n'))
  const first = (await due.delegated('s', 'themis', dir)) ?? ''
  assert.match(first, /THE CHANGE[\s\S]*\+const line0 = 0[\s\S]*\+const line59 = 59/)

  await due.ownChange('s', dir)
  write('src/login.js', lines.join('\n').replace('line30 = 30', 'line30 = -1'))
  write('src/extra.js', 'const added = 1\n')
  assert.ok(await due.rootDone('s'), 'the repair of a risky file is seen')
  const repair = (await due.delegated('s', 'themis', dir, true)) ?? ''
  assert.match(repair, /THE REPAIR[\s\S]*-const line30 = 30\n\+const line30 = -1/)
  assert.match(repair, /\+const added = 1/, 'a file it never saw is shown whole')
  assert.doesNotMatch(repair, /line0 = 0|line59|before|pantheon-review-/)

  await due.ownChange('s', dir)
  write('src/login.js', lines.join('\n').replace('line30 = 30', 'line30 = -2'))
  assert.match(
    (await due.delegated('s', 'themis', dir)) ?? '',
    /THE CHANGE[\s\S]*\+const line0 = 0/,
  )
})

test('files written in the same first step are all seen', async (t) => {
  const { dir, write } = repo(t)
  const due = createReviewDue()
  // The host starts the calls of one step together, and each writes when its hook ends.
  await Promise.all(
    ['package.json', 'src/db.js'].map(async (path) => {
      await due.ownChange('s', dir)
      write(path, "db.exec('CREATE TABLE orders (id)')\n")
    }),
  )
  assert.match((await due.rootDone('s')) ?? '', /src\/db\.js \(stored data\)/)
})

test('staging, unstaging or committing what was reviewed asks for nothing again', async (t) => {
  const { dir, git, write } = repo(t)
  const due = createReviewDue()
  await due.ownChange('ses', dir)
  write('src/db.js', "db.exec('CREATE TABLE orders (id)')\n")
  git('add', '-N', 'src/db.js')
  assert.match((await due.rootDone('ses')) ?? '', /src\/db\.js \(stored data\)/)
  await due.delegated('ses', 'themis', dir)

  git('reset', '-q')
  await due.ownChange('ses', dir)
  assert.equal(await due.rootDone('ses'), undefined, 'the index changed, the file did not')

  git('add', '-A')
  git('commit', '-qm', 'reviewed')
  await due.ownChange('ses', dir)
  assert.equal(await due.rootDone('ses'), undefined, 'a commit changes no file')

  write('src/db.js', "db.exec('CREATE TABLE orders (id, total)')\n")
  assert.match((await due.rootDone('ses')) ?? '', /REVIEW DUE/, 'a later change still counts')
})

test('a file put back as it was is not a change', async (t) => {
  const { dir, git, write } = repo(t)
  const due = createReviewDue()
  await due.ownChange('ses', dir)
  write('src/api/users.ts', 'export const a = jwt\n')
  git('checkout', '--', 'src/api/users.ts')
  write('src/api/users.ts', 'export const a = 1\n')
  assert.equal(await due.rootDone('ses'), undefined)
})

test('an advisor may ask for a review no rule sees, once per request', async (t) => {
  const { dir, write } = repo(t)
  const due = createReviewDue()
  const asked: string[][] = []
  let risky = false
  due.setAdvisor(async (session, files) => {
    asked.push([session, ...files.map(({ path, diff }) => `${path} ${diff.includes('+')}`)])
    return risky
  })
  await due.ownChange('a', dir)
  write('src/label.ts', 'export const b = 2\n')
  write('README.md', 'words\n')
  assert.equal(await due.workerDone('a'), undefined)
  assert.equal(asked.length, 0, 'only when the whole work is about to end')
  assert.equal(await due.rootDone('a'), undefined, 'a no changes nothing')
  assert.deepEqual(asked, [['a', 'src/label.ts true']], 'what needs no review is not sent')

  risky = true
  assert.equal(await due.rootDone('a'), undefined, 'one question per request')
  due.newRequest('a')
  await due.ownChange('a', dir)
  write('src/label.ts', 'export const b = 3\n')
  assert.match(
    (await due.rootDone('a')) ?? '',
    /src\/label\.ts \(the decision assistant sees a risk\)/,
  )

  due.newRequest('a')
  await due.ownChange('a', dir)
  write('src/api/users.ts', 'export const a = 2\n')
  assert.match((await due.rootDone('a')) ?? '', /\(API\)/)
  assert.equal(asked.length, 2, 'a rule that already says yes needs no question')

  due.setAdvisor(() => Promise.reject(new Error('down')))
  due.newRequest('b')
  await due.ownChange('b', dir)
  write('src/label.ts', 'export const b = 4\n')
  assert.equal(await due.rootDone('b'), undefined, 'a failing advisor never stops the work')
})

test('quiet for a plain change, for what was there before, and without git', async (t) => {
  const { dir, write } = repo(t)
  write('src/api/users.ts', 'the user was already editing this\n')
  const due = createReviewDue()
  due.setReviewer('themis')
  await due.delegated('s', 'brontes', dir)
  write('src/label.ts', 'export const b = 2\n')
  assert.equal(await due.workerDone('s'), undefined)
  assert.equal(await due.rootDone('s'), undefined)
  due.newRequest('s')
  assert.equal(await due.workerDone('s'), undefined)

  const plain = mkdtempSync(join(tmpdir(), 'review-due-plain-'))
  t.after(() => rmSync(plain, { recursive: true, force: true }))
  await due.delegated('p', 'brontes', plain)
  writeFileSync(join(plain, 'schema.sql'), 'create table a (b int);')
  assert.equal(await due.workerDone('p'), undefined)
})

test('what the coordinator changes itself is watched too', async (t) => {
  const { dir, write } = repo(t)
  const due = createReviewDue()
  due.setReviewer('themis')
  await due.ownChange('s', dir)
  write('src/api/users.ts', 'export const a = 2\n')
  assert.match((await due.rootDone('s')) ?? '', /REVIEW DUE/)
  assert.match((await due.rootDone('s')) ?? '', /was not reviewed/)
  assert.equal(await due.rootDone('s'), undefined)
})

test('the diff starts with the files that asked for the review and says what it left out', () => {
  const text = formatReviewDiff([
    { path: 'src/label.ts', diff: '+a' },
    { path: 'db/schema.sql', diff: '+create table a (b int);' },
    { path: 'src/big.ts', diff: `+${'x'.repeat(40_000)}` },
  ])
  assert.ok(text.indexOf('db/schema.sql') < text.indexOf('src/label.ts'))
  assert.match(text, /Not shown, open them: src\/big\.ts/)
})

test('with `review: self`, Zeus reads his own risky change once per request', async (t) => {
  const { dir, write } = repo(t)
  const due = createReviewDue()
  due.setReviewer('self')
  await due.ownChange('s', dir)
  write('db/migrations/002.sql', 'alter table users add column a int;\n')
  const notice = (await due.rootDone('s')) ?? ''
  assert.match(notice, /read the change once as someone who did not write it/)
  assert.match(notice, /forward and back over awkward rows/)
  assert.doesNotMatch(notice, /@themis/)
  await due.ownChange('s', dir)
  write('db/migrations/002.sql', 'alter table users add column b int;\n')
  assert.equal(await due.rootDone('s'), undefined, 'his repair does not ask again')
})

test('the reviewer is an option, and an unknown value keeps the default', () => {
  assert.equal(resolveReviewer({ review: 'self' }), 'self')
  assert.equal(resolveReviewer({ review: 'nobody' }), 'themis')
  assert.equal(resolveReviewer(undefined), 'themis')
})
