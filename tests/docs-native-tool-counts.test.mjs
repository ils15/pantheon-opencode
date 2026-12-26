/**
 * docs-native-tool-counts.test.mjs — shipped prose must not assert a
 * native-tool count.
 *
 * Incident class this pins: the registered native toolset grew from 16 to 32
 * while four different documents kept claiming 26, 29, 30 and 31. Nobody was
 * lying — each number was true when it was written, and nothing compared it
 * with the registry, so every claim rotted independently. A count in prose is
 * an inventory claim with no reader; the inventory itself is already rendered
 * at runtime (`/pantheon-settings` → **About**, computed in
 * `src/plugins/tui/src/pantheon-settings-state.ts`).
 *
 * The rule is therefore: documentation names the surface, never the total.
 * "the native TypeScript toolset, listed in `/pantheon-settings`" is correct;
 * "31 native TypeScript tools" is a future lie.
 *
 * Scope — shipped prose only. Historical material is exempt by design, because
 * rewriting a release note to match today's registry would falsify the record:
 * `CHANGELOG.md`, `docs/releases/**`, `docs/archive/**`, `docs/internal/**`
 * ("internal engineering record — not user guidance"), `docs/design/**`
 * (design records, corrected inline rather than rewritten — same exemption
 * as the retired-CLI guard), `bench/**`,
 * `benchmarks/**`, session artifacts under `.pantheon/**`, and the `.zcode/`
 * plan archive.
 *
 * Run: node --test tests/docs-native-tool-counts.test.mjs
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Directories that never hold shipped prose (deps, caches, history, archives). */
const SKIP_DIRS = new Set([
  '.git',
  '.husky',
  '.opencode',
  '.pantheon',
  '.pytest_cache',
  '.venv',
  '.zcode',
  '__pycache__',
  'bench',
  'benchmarks',
  'dist',
  'node_modules',
])

/** Historical record paths — exempt, relative to the repo root. */
const SKIP_PATHS = new Set(['CHANGELOG.md'])
const SKIP_PREFIXES = ['docs/archive/', 'docs/design/', 'docs/internal/', 'docs/releases/']

/**
 * The pattern class actually used when a doc claimed a native-tool total:
 *
 * - `31 native TypeScript tools`, `31 native in-process tools`, `26 native tools`
 * - `Native Tools (30)` / `Ferramentas Nativas (30)` — the TUI header echo
 * - `31 tools nativas` / `26 ferramentas nativas` — pt-BR prose
 *
 * Deliberately NOT `\d+ tools`: legitimate prose counts MCP servers, agent
 * tools per role, and generated files. Narrowing to the native-inventory
 * phrasings is what keeps this gate trustworthy.
 */
const NATIVE_TOOL_COUNT_PATTERNS = [
  {
    name: 'prose "<N> ... native tools"',
    // "<N> native tools", "<N> native TypeScript tools", "<N> native in-process
    // tools", and the heading form "<N> In-Process Native TypeScript Tools".
    re: /\b\d+\s+(?:[A-Za-z-]+\s+){0,2}native(?:\s+[A-Za-z-]+){0,3}\s+tools\b/i,
  },
  {
    name: 'TUI header "Native Tools (<N>)" / "Ferramentas Nativas (<N>)"',
    re: /(?:native\s+tools|ferramentas\s+nativas)\s*\(\s*\d+\s*\)/i,
  },
  {
    name: 'pt-BR "<N> tools/ferramentas nativas"',
    re: /\b\d+\s+(?:tools|ferramentas)\s+nativas\b/i,
  },
]

function isMarkdown(name) {
  return name.endsWith('.md') || name.endsWith('.mdx')
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(full, out)
      continue
    }
    if (entry.isFile() && isMarkdown(entry.name)) out.push(full)
  }
  return out
}

/** Every prose file this gate owns, as repo-relative POSIX paths. */
function scannedDocs() {
  return walk(REPO_ROOT)
    .map((full) => relative(REPO_ROOT, full).split(sep).join('/'))
    .filter((rel) => !SKIP_PATHS.has(rel))
    .filter((rel) => !SKIP_PREFIXES.some((prefix) => rel.startsWith(prefix)))
    .sort()
}

/** Violations as `path:line: text`, so a failure names the exact sentence. */
function findCountClaims(files) {
  const violations = []
  for (const rel of files) {
    const lines = readFileSync(join(REPO_ROOT, rel), 'utf8').split('\n')
    lines.forEach((line, index) => {
      for (const { name, re } of NATIVE_TOOL_COUNT_PATTERNS) {
        if (re.test(line)) {
          violations.push(`${rel}:${index + 1}: [${name}] ${line.trim()}`)
          return
        }
      }
    })
  }
  return violations
}

test('no shipped prose doc asserts a native-tool count', () => {
  const violations = findCountClaims(scannedDocs())
  assert.deepEqual(
    violations,
    [],
    'Documentation must not assert a native-tool total — the number rots as the ' +
      'registry grows (it drifted through 26/29/30/31). Delete the number and point ' +
      'at the runtime surface instead, e.g. "the native TypeScript toolset, listed in ' +
      '`/pantheon-settings` → About". Historical material (CHANGELOG, docs/releases, ' +
      `docs/archive, bench, .pantheon, .zcode) is exempt. Offenders:\n${violations.join('\n')}`,
  )
})

test('the scan covers the shipped documentation surface', () => {
  const files = scannedDocs()
  assert.ok(
    files.length > 60,
    `expected the walk to cover the docs surface, got ${files.length} files`,
  )
  for (const expected of [
    'README.md',
    'README.pt-BR.md',
    'ROADMAP.md',
    'docs/opencode.md',
    'docs/INSTALLATION.md',
    'docs/reference/commands.md',
    'docs/pt-BR/reference/commands.md',
    'prompts/README.md',
  ]) {
    assert.ok(files.includes(expected), `the scan must include ${expected}`)
  }
  assert.ok(
    !files.some(
      (rel) =>
        rel === 'CHANGELOG.md' ||
        rel.startsWith('docs/releases/') ||
        rel.startsWith('docs/design/'),
    ),
    'historical material and docs/design/ records must stay out of scope',
  )
})

test('docs/design/ is exempt, matching the retired-CLI guard', () => {
  const files = scannedDocs()
  assert.ok(
    !files.some((rel) => rel.startsWith('docs/design/')),
    'docs/design/ design records must stay out of scope in both doc guards',
  )
})

test('the pattern class catches every historical phrasing and spares legitimate prose', () => {
  const matches = (text) => NATIVE_TOOL_COUNT_PATTERNS.some(({ re }) => re.test(text))

  // Every total the repository has claimed at some point (the drift record).
  for (const text of [
    '- **26 native TypeScript tools** (`memory_*`, ...)',
    'it registers **26 native tools** in total',
    '- **29 In-Process Native TypeScript Tools & SQLite FTS5**',
    '- **30 Native TypeScript Tools & Pillars 1–5**',
    '**31 native in-process tools**',
    '- **31 native tools**',
    "title: 'Native Tools (30)'",
    '`Ferramentas Nativas (32)`',
    '8 agentes canônicos, 26 skills, 31 tools nativas em TypeScript',
    'os 8 agentes, 25 skills e as 26 ferramentas nativas',
  ]) {
    assert.ok(matches(text), `pattern class must catch the legacy claim: ${text}`)
  }

  // Not native-inventory claims — these must keep passing.
  for (const text of [
    'The plugin registers its **native TypeScript toolset** through `ctx.tool.transform()`',
    'Lists every tool across the 5 native MCP servers',
    'the grouped inventory of the **native TypeScript tools**',
    'all core Pantheon tools run natively in TypeScript/Node',
    'consult the **toolset nativo** in the live inventory',
    '`/pantheon-settings` (the native toolset, listed under **About**)',
  ]) {
    assert.ok(!matches(text), `pattern class must not flag legitimate prose: ${text}`)
  }
})
