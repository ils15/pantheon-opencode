/**
 * Says when a finished change needs a review, so the rule does not depend on a
 * prompt being followed.
 *
 * Git is read before the coordinator's first edit or delegation and again when
 * the work is about to finish. If what changed in between touches stored data, an
 * API, access or secrets, the coordinator is told. If it is about to finish without having asked for the review, it is
 * told a second and last time. Nothing is blocked. After a review the count
 * starts again, so a repair or a later phase is seen too.
 *
 * The reviewer gets the diff with its brief, from here, so nobody has to copy it
 * or look for it. When the same reviewer looks again after a repair, it gets only
 * what changed since its last look.
 *
 * When no rule applies and the user turned decisions on, an advisor is asked once
 * per request (jev-review-check.ts). It can only add a review.
 *
 * Without a git repository there is nothing to compare and no notice is sent.
 *
 * @module review-due
 */

import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changedPaths, fileStamp, snapshot } from './shell-tree-watch.ts'

const GIT_TIMEOUT_MS = 3_000
const MAX_DIFF_BYTES = 2 * 1024 * 1024
const MAX_FILE_BYTES = 256 * 1024
const MAX_LISTED = 8
/** About 8,000 tokens: a review that needs more has to open files anyway. */
const MAX_REVIEW_DIFF_CHARS = 32_000
const MAX_MISSIONS = 128
/** First notices per request of the user: the change, and the repairs of two refusals. */
const MAX_NOTICES = 3

export type ReviewReason =
  | 'stored data'
  | 'API'
  | 'access or secrets'
  | 'exported signature'
  | 'the decision assistant sees a risk'

export interface ReviewFlag {
  readonly path: string
  readonly reason: ReviewReason
}

export interface ChangedFile {
  readonly path: string
  /** Added and removed lines, each with its `+` or `-`. Empty when unknown. */
  readonly diff: string
}

const IGNORED_PATH =
  /^\.pantheon\/|(^|\/)(tests?|__tests__|spec|fixtures|docs|node_modules)\/|\.(test|spec)\.[^/]+$|(^|\/)test_[^/]+$|\.(md|mdx|txt|lock|snap|css|scss|less|svg|png)$|(^|\/)(package-lock\.json|pnpm-lock\.yaml)$/i

const DATA_PATH =
  /(^|\/)(migrations?|alembic|prisma|drizzle)\/|(^|\/)schema\.[^/]+$|\.(sql|prisma)$/i
const API_WORDS = new Set([
  'api',
  'controller',
  'controllers',
  'endpoint',
  'endpoints',
  'graphql',
  'openapi',
  'proto',
  'route',
  'router',
  'routers',
  'routes',
  'swagger',
])
const ACCESS_WORDS = new Set([
  'acl',
  'auth',
  'authn',
  'authorization',
  'authz',
  'cors',
  'credential',
  'credentials',
  'csrf',
  'jwt',
  'login',
  'oauth',
  'password',
  'passwords',
  'permission',
  'permissions',
  'rbac',
  'secret',
  'secrets',
  'session',
  'sessions',
])

const DATA_LINE = /\b(create|alter|drop|truncate)\s+(table|index|view|trigger)\b|\badd\s+column\b/i
const ACCESS_LINE =
  /\b(jwt|bcrypt|argon2|scrypt|createHmac|timingSafeEqual|set-cookie|access-control-allow-\w+)\b/i
const EXPORTED_LINE =
  /^(export\s+(default\s+)?(async\s+)?(function|class)\s.*|export\s+const\s+\w+\s*=\s*(async\s*)?\(.*|def\s+[a-z]\w*\(.*|func\s+(\([^)]*\)\s*)?[A-Z].*|pub\s+(async\s+)?fn\s.*)/

function words(path: string): string[] {
  return path
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
}

/** The signature part of a line: what callers see, without the body. */
function signature(line: string): string | undefined {
  const text = line.trimEnd()
  if (!EXPORTED_LINE.test(text)) return undefined
  return text
    .replace(/\s*(=>|\{|:\s*$).*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** A new route breaks nobody; a changed or removed one can. */
function removesCode(line: string): boolean {
  return line.startsWith('-') && /[a-z0-9]/i.test(line) && !/^-\s*(\/\/|#|\*|import\b)/.test(line)
}

/** Which changed files ask for a review, and why. One reason per file. */
export function filesDueForReview(files: readonly ChangedFile[]): ReviewFlag[] {
  const flags: ReviewFlag[] = []
  for (const { path, diff } of files) {
    if (IGNORED_PATH.test(path)) continue
    const names = words(path)
    const lines = diff.split('\n').filter((line) => /^[+-](?![+-]{2} )/.test(line))
    const body = lines.map((line) => line.slice(1))
    const added = new Set(
      lines.filter((line) => line.startsWith('+')).map((line) => signature(line.slice(1))),
    )
    const lostSignature = lines.some((line) => {
      if (!line.startsWith('-')) return false
      const old = signature(line.slice(1))
      return old !== undefined && !added.has(old)
    })
    const reason: ReviewReason | undefined =
      DATA_PATH.test(path) || body.some((line) => DATA_LINE.test(line))
        ? 'stored data'
        : names.some((word) => ACCESS_WORDS.has(word)) ||
            body.some((line) => ACCESS_LINE.test(line))
          ? 'access or secrets'
          : names.some((word) => API_WORDS.has(word)) && lines.some(removesCode)
            ? 'API'
            : lostSignature
              ? 'exported signature'
              : undefined
    if (reason) flags.push({ path, reason })
  }
  return flags
}

function git(cwd: string, args: readonly string[]): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(
      'git',
      ['--no-optional-locks', ...args],
      { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_DIFF_BYTES },
      (error, stdout) => done(error ? undefined : stdout),
    )
  })
}

interface Baseline {
  readonly rootDir: string
  readonly head: string
  readonly files: ReadonlyMap<string, string>
}

async function readBaseline(rootDir: string): Promise<Baseline | undefined> {
  const [head, files] = await Promise.all([
    git(rootDir, ['rev-parse', '--verify', 'HEAD']),
    snapshot(rootDir),
  ])
  return head === undefined || files === undefined
    ? undefined
    : { rootDir, head: head.trim(), files }
}

/** Files changed since the baseline, committed or not, with `context` lines around each change. */
async function changedSince(base: Baseline, context = 0): Promise<ChangedFile[]> {
  const now = await snapshot(base.rootDir)
  if (now === undefined) return []
  const committed = await git(base.rootDir, ['diff', '--name-only', '-z', base.head, 'HEAD'])
  // Committing what was already seen leaves the file as it was: same content, no news.
  const paths = [
    ...new Set([
      ...changedPaths(base.files, now),
      ...(committed ?? '').split('\0').filter(Boolean),
    ]),
  ].filter((path) => base.files.get(path) !== fileStamp(base.rootDir, path))
  return Promise.all(
    paths.map(async (path) => {
      const diff = await git(base.rootDir, [
        'diff',
        '--no-ext-diff',
        `--unified=${context}`,
        base.head,
        '--',
        path,
      ])
      if (diff) return { path, diff }
      // No difference in a file the start already had: it was put back as it was.
      const known = await git(base.rootDir, ['cat-file', '-e', `${base.head}:${path}`])
      if (known !== undefined) return { path, diff: '' }
      try {
        const text = readFileSync(join(base.rootDir, path), 'utf8')
        const added = text.slice(0, MAX_FILE_BYTES).split('\n')
        return { path, diff: added.map((line) => `+${line}`).join('\n') }
      } catch {
        return { path, diff: '' }
      }
    }),
  )
}

function readText(rootDir: string, path: string): string | undefined {
  try {
    const text = readFileSync(join(rootDir, path), 'utf8')
    return text.length > MAX_FILE_BYTES ? undefined : text
  } catch {
    return undefined
  }
}

/** The difference between a text seen before and the file as it is now. */
async function diffFrom(
  before: string,
  rootDir: string,
  path: string,
): Promise<string | undefined> {
  const dir = mkdtempSync(join(tmpdir(), 'pantheon-review-'))
  try {
    const old = join(dir, 'before')
    writeFileSync(old, before, { mode: 0o600 })
    return await new Promise((done) => {
      execFile(
        'git',
        ['diff', '--no-index', '--no-ext-diff', '--unified=6', '--', old, join(rootDir, path)],
        { cwd: dir, timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_DIFF_BYTES },
        // Status 1 is how git says that the two differ.
        (error, stdout) => done(error && error.code !== 1 ? undefined : stdout),
      )
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** What the reviewer reads: the files that asked for the review first, cut at a budget. */
export function formatReviewDiff(files: readonly ChangedFile[], again = false): string {
  const due = new Set(filesDueForReview(files).map(({ path }) => path))
  const ordered = [...files].sort((a, b) => Number(due.has(b.path)) - Number(due.has(a.path)))
  const left: string[] = []
  let text = ''
  for (const { path, diff } of ordered) {
    const part = `### ${path}\n${diff.replace(/^diff --git[\s\S]*?(?=^@@)/m, '').trimEnd()}\n`
    if (diff === '' || text.length + part.length > MAX_REVIEW_DIFF_CHARS) left.push(path)
    else text += part
  }
  return [
    again
      ? '[Pantheon] THE REPAIR: what changed since your last look, as a diff. What you already read is not repeated.'
      : '[Pantheon] THE CHANGE, as a diff. Files that asked for this review come first.',
    text.trimEnd(),
    ...(left.length > 0 ? [`Not shown, open them: ${left.join(', ')}`] : []),
  ].join('\n')
}

/** Who looks at a risky change before the user gets the answer. */
export type Reviewer = 'themis' | 'self'
const DEFAULT_REVIEWER: Reviewer = 'themis'

/** Read `ctx.options.review`; anything unknown means the default. */
export function resolveReviewer(options: unknown): Reviewer {
  const raw = (options as { review?: unknown } | null | undefined)?.review
  return raw === 'self' || raw === 'themis' ? raw : DEFAULT_REVIEWER
}

export function formatReviewDue(
  flags: readonly ReviewFlag[],
  last: boolean,
  reviewer: Reviewer = 'themis',
): string {
  const listed = flags.slice(0, MAX_LISTED).map(({ path, reason }) => `- ${path} (${reason})`)
  if (flags.length > MAX_LISTED) listed.push(`- and ${flags.length - MAX_LISTED} more`)
  const stored = flags.some(({ reason }) => reason === 'stored data')
  return [
    '[Pantheon] REVIEW DUE',
    'This change touches what a mistake would damage:',
    ...listed,
    reviewer === 'self'
      ? 'Before you answer, read the change once as someone who did not write it: `git diff`, and the new files. For each one, look for the input that breaks it, old rows or callers it forgets, two requests at the same time, someone getting in, and a rule of the docs it ignores.'
      : last
        ? 'It was not reviewed. Dispatch @themis now, or tell the user that nobody reviewed it.'
        : 'When the work is complete, dispatch @themis before you answer the user. Send which checks passed and what none of them covers; the request and the diff go with it. Then answer with what was done and where, not with the verdict.',
    ...(reviewer === 'self' && stored
      ? [
          'Stored data: run it forward and back over awkward rows (empty, missing, spaces at the edges, more than one word) and compare every value with the original.',
        ]
      : []),
    ...(reviewer === 'self'
      ? [
          'Repair what you find and check the repair. Then answer the user, without telling about this look.',
        ]
      : []),
  ].join('\n')
}

interface Mission {
  base?: Baseline
  /** The files as they were are being read; nothing may change them before it ends. */
  ready: Promise<void>
  flags: ReviewFlag[]
  state: 'watching' | 'told' | 'settled'
  notices: number
  /** The advisor answered for this request. */
  advised: boolean
  /** The changed files as the reviewer last read them. */
  seen: Map<string, string>
}

/** Whether a change no rule flagged still looks risky. */
export type RiskAdvisor = (rootID: string, files: readonly ChangedFile[]) => Promise<boolean>

export interface ReviewDue {
  /** With `self`, one notice asks the coordinator to read its own change again. */
  setReviewer(reviewer: Reviewer): void
  /** Who to ask about a change no rule flags. */
  setAdvisor(advisor: RiskAdvisor | undefined): void
  /** The user sent a message to this conversation: what came before is settled. */
  newRequest(rootID: string): void
  /**
   * The coordinator is about to start a worker. For the reviewer, answers the diff to read;
   * `again` means that the same reviewer goes on, so it gets only what changed since.
   */
  delegated(
    rootID: string,
    agent: string,
    rootDir: string,
    again?: boolean,
  ): Promise<string | undefined>
  /** The coordinator is about to change files itself. */
  ownChange(rootID: string, rootDir: string): Promise<void>
  /** A worker is about to finish. Text for the coordinator, or `undefined`. */
  workerDone(rootID: string): Promise<string | undefined>
  /** The coordinator is about to finish. Text for it, or `undefined`. */
  rootDone(rootID: string): Promise<string | undefined>
  forget(rootID: string): void
}

/** Shared by the hooks that see delegations and the ones that see a turn end. */
export const reviewDue: ReviewDue = createReviewDue()

export function createReviewDue(): ReviewDue {
  const missions = new Map<string, Mission>()
  let reviewer: Reviewer = DEFAULT_REVIEWER
  let advisor: RiskAdvisor | undefined

  /** Starts watching, or goes on after a review. */
  async function watch(rootID: string, rootDir: string): Promise<void> {
    const known = missions.get(rootID)
    if (known) {
      if (known.state === 'settled') known.state = 'watching'
      // Several files written in one step: the first call is still reading how they were.
      await known.ready
      return
    }
    const mission: Mission = {
      ready: Promise.resolve(),
      flags: [],
      state: 'watching',
      notices: 0,
      advised: false,
      seen: new Map(),
    }
    missions.set(rootID, mission)
    const oldest = missions.size > MAX_MISSIONS ? missions.keys().next().value : undefined
    if (oldest !== undefined) missions.delete(oldest)
    mission.ready = readBaseline(rootDir)
      .then((base) => {
        if (base) mission.base = base
      })
      .catch(() => {})
    await mission.ready
  }

  /** The files to look at when no rule flagged any, and the advisor sees a risk. */
  async function advised(
    rootID: string,
    mission: Mission,
    changed: readonly ChangedFile[],
  ): Promise<ReviewFlag[]> {
    const files = changed.filter(({ path, diff }) => diff !== '' && !IGNORED_PATH.test(path))
    if (!advisor || mission.advised || files.length === 0) return []
    mission.advised = true
    const risky = await advisor(rootID, files).catch(() => false)
    return risky
      ? files.map(({ path }) => ({ path, reason: 'the decision assistant sees a risk' }))
      : []
  }

  async function firstNotice(mission: Mission, rootID?: string): Promise<string | undefined> {
    if (!mission.base || mission.state !== 'watching' || mission.notices >= MAX_NOTICES) {
      return undefined
    }
    const changed = await changedSince(mission.base)
    let flags = filesDueForReview(changed)
    if (flags.length === 0 && rootID !== undefined) flags = await advised(rootID, mission, changed)
    if (flags.length === 0 || mission.state !== 'watching') return undefined
    mission.flags = flags
    mission.state = 'told'
    mission.notices += 1
    if (reviewer === 'self') {
      // Its own repairs would ask again: one look per request.
      mission.notices = MAX_NOTICES
      mission.state = 'settled'
    }
    return formatReviewDue(flags, false, reviewer)
  }

  return {
    setReviewer(next) {
      reviewer = next
    },
    setAdvisor(next) {
      advisor = next
    },
    newRequest(rootID) {
      missions.delete(rootID)
    },
    async delegated(rootID, agent, rootDir, again = false) {
      const known = missions.get(rootID)
      if (agent === 'themis') {
        if (!known?.base) return undefined
        const changed = await changedSince(known.base, 6)
        // What the reviewer is about to read is settled; count from here on.
        known.state = 'settled'
        const base = await readBaseline(rootDir)
        if (base) known.base = base
        const repair = again && changed.some(({ path }) => known.seen.has(path))
        const shown = repair
          ? await Promise.all(
              changed.map(async (file) => {
                const before = known.seen.get(file.path)
                const since =
                  before === undefined ? undefined : await diffFrom(before, rootDir, file.path)
                return since ? { path: file.path, diff: since } : file
              }),
            )
          : changed
        for (const { path } of changed) {
          const text = readText(rootDir, path)
          if (text === undefined) known.seen.delete(path)
          else known.seen.set(path, text)
        }
        return changed.length > 0 ? formatReviewDiff(shown, repair) : undefined
      }
      await watch(rootID, rootDir)
      return undefined
    },
    async ownChange(rootID, rootDir) {
      await watch(rootID, rootDir)
    },
    async workerDone(rootID) {
      const mission = missions.get(rootID)
      return mission ? firstNotice(mission) : undefined
    },
    async rootDone(rootID) {
      const mission = missions.get(rootID)
      if (mission?.state === 'watching') return firstNotice(mission, rootID)
      if (mission?.state !== 'told') return undefined
      mission.state = 'settled'
      return formatReviewDue(mission.flags, true)
    },
    forget(rootID) {
      missions.delete(rootID)
    },
  }
}
