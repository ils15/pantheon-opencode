/**
 * docs-retired-cli.test.mjs — shipped prose must not reference the retired
 * `pantheon-opencode` CLI surface.
 *
 * Incident class this pins: Pantheon shipped a standalone installer CLI
 * (`init`, `restore`, `uninstall`, `doctor`, `reconcile`, `optimize`, `update`,
 * `vision`, `decision-router`, …) that `package.json` no longer exposes — the
 * package declares no `bin`, its `main` is the prebuilt plugin bundle, and
 * `scripts/install-mcp.mjs` is gone. The retirements happened in stages, so
 * prose written against any earlier line kept printing commands a user cannot
 * run. A dead command in a setup guide is worse than no command: it fails at the
 * exact moment the reader is least able to diagnose it.
 *
 * The rule is therefore: documentation names the **surviving** surface
 * (`opencode plugin add|list|check|update|remove`, the slash commands, the
 * config files), never a retired CLI verb.
 *
 * A second rule covers the same retirement from the other side: the package ships
 * no installer, so no sentence may say one writes, seeds, generates, translates or
 * strips anything. Present tense only — "the retired installer wrote …" is a
 * historical record and stays allowed, which is why the past tense is absent from
 * the verb list.
 *
 * Scope — shipped prose only. Historical material is exempt by design, because
 * rewriting a release note to match today's package would falsify the record:
 * `CHANGELOG.md`, `docs/releases/**`, `docs/archive/**`, `docs/internal/**`
 * ("internal engineering record — not user guidance"), `docs/design/**` (design
 * records, corrected inline rather than rewritten), `bench/**`,
 * `benchmarks/**`, session artifacts under `.pantheon/**`, and the `.zcode/`
 * plan archive.
 *
 * Run: node --test tests/docs-retired-cli.test.mjs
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
 * Retired CLI surface.
 *
 * 1. Any `npx pantheon-opencode …` invocation: the package has no `bin`, so the
 *    npx form resolves to nothing (or to an unrelated package name).
 * 2. `pantheon-opencode <verb>` for every verb the retired CLI shipped. The
 *    verb list is deliberate, not `\w+`: `pantheon-opencode@2.5.2`,
 *    `pantheon-opencode/plugin` and `opencode plugin add pantheon-opencode` are
 *    all current and must keep passing.
 * 3. `npm run setup`: the wrapper script the installer shipped is gone.
 */
const RETIRED_CLI_PATTERNS = [
  {
    name: 'npx pantheon-opencode',
    re: /\bnpx\s+pantheon-opencode\b/i,
  },
  {
    name: 'pantheon-opencode <retired verb>',
    re: /\bpantheon-opencode\s+(?:init|restore|uninstall|doctor|update|vision|reconcile|optimize|prune|decision-router)\b/i,
  },
  {
    name: 'npm run setup',
    re: /\bnpm\s+run\s+setup\b/i,
  },
]

/**
 * Installer claims.
 *
 * `package.json` declares no `bin`, `scripts/install/opencode.mjs` is gone, and
 * the previous slice rewrote the install/upgrade/platform guides around the one
 * surviving path (`opencode plugin add`). Prose written against the installer
 * line still tells a reader that something seeds their config — which is worse
 * than silence, because it implies a guarantee nothing enforces.
 *
 * Present tense only. A historical sentence in a design record or a now-retired
 * section ("the installer wrote …") is a record of what was removed, so the past
 * tense is deliberately missing from the verb list.
 */
const INSTALLER_CLAIM_PATTERNS = [
  {
    name: 'installer performs a write or derivation',
    re: /\b(?:the|an|this)\s+installer\s+(?:already\s+|still\s+|also\s+)?(?:writes|creates|registers|seeds|generates|translates|emits|heals|strips|reads|extracts|copies|confirms|must\s+confirm|cannot\s+confirm|guarantees|owns|injects|patches|normalizes|merges)\b/i,
  },
  {
    name: 'instalador performs a write or derivation (pt-BR)',
    re: /\b(?:o|um)\s+instalador(?:\s+(?:do|da|de)\s+\S+)?\s+(?:já\s+)?(?:grava|escreve|gera|semeia|registra|traduz|emite|confirma|copia)\b/i,
  },
]

const PROSE_PATTERNS = [...RETIRED_CLI_PATTERNS, ...INSTALLER_CLAIM_PATTERNS]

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
function findRetiredSurfaceMentions(files) {
  const violations = []
  for (const rel of files) {
    const lines = readFileSync(join(REPO_ROOT, rel), 'utf8').split('\n')
    lines.forEach((line, index) => {
      for (const { name, re } of PROSE_PATTERNS) {
        if (re.test(line)) {
          violations.push(`${rel}:${index + 1}: [${name}] ${line.trim()}`)
          return
        }
      }
    })
  }
  return violations
}

test('no shipped prose doc references the retired CLI or claims an installer', () => {
  const violations = findRetiredSurfaceMentions(scannedDocs())
  assert.deepEqual(
    violations,
    [],
    'Documentation must not reference the retired pantheon-opencode CLI, and must ' +
      'not claim an installer writes/seeds/generates config — the package declares ' +
      'no `bin`, its `main` is the prebuilt plugin bundle, and no install step edits ' +
      'a config file. Use the host commands (`opencode plugin add|list|check|update|remove`), a ' +
      'slash command, or a config file instead. Historical material (CHANGELOG, ' +
      `docs/releases, docs/archive, docs/internal, docs/design, bench, .pantheon, .zcode) is exempt. Offenders:\n${violations.join('\n')}`,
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
    'docs/UPGRADING.md',
    'docs/PLATFORMS.md',
    'docs/MCP.md',
    'docs/mcp-tools.md',
    'docs/reference/local-decision-router.md',
    'docs/guides/cookbook.md',
    'docs/pt-BR/guides/cookbook.md',
    'docs/pt-BR/INSTALLATION.md',
    'commands/pantheon-optimize.md',
    'prompts/README.md',
  ]) {
    assert.ok(files.includes(expected), `the scan must include ${expected}`)
  }
  assert.ok(
    !files.some((rel) => rel === 'CHANGELOG.md' || rel.startsWith('docs/releases/')),
    'historical material must stay out of scope',
  )
})

/**
 * The same rule, applied to the script that PRINTS remediation to users.
 *
 * This gate originally walked Markdown only, so `scripts/doctor.mjs` — shipped
 * via `package.json` `files` (`scripts/*.mjs`) — kept emitting
 * "Run `pantheon-opencode init`" from template literals for seven releases.
 *
 * The scan is whole-file on purpose: the retired patterns require the package
 * name followed by a verb (or `npx pantheon-opencode`), and in these two
 * modules that shape occurs only inside user-facing strings — their comments
 * say `init` or "the installer" without the package prefix. No quote/comment
 * heuristic is needed, so this cannot rot.
 *
 * `scripts/install/*.mjs` is deliberately out of scope: its header comments
 * record the retired setup phases as history, which the rule allows.
 */
test('the shipped script output never names a retired CLI verb', () => {
  const files = ['scripts/doctor.mjs', 'scripts/postinstall.mjs']
  const violations = []
  for (const rel of files) {
    const lines = readFileSync(join(REPO_ROOT, rel), 'utf8').split('\n')
    lines.forEach((line, index) => {
      for (const { name, re } of RETIRED_CLI_PATTERNS) {
        if (re.test(line)) {
          violations.push(`${rel}:${index + 1}: [${name}] ${line.trim()}`)
          return
        }
      }
    })
  }
  assert.deepEqual(
    violations,
    [],
    'A shipped script must not print a command the package cannot run — the package ' +
      'declares no `bin`. Use `opencode plugin add|check|update|remove pantheon-opencode` ' +
      `or the /pantheon-settings tabs instead. Offenders:\n${violations.join('\n')}`,
  )
})

/**
 * The optimizer module kept a usage header listing `pantheon-opencode optimize`
 * verbs after the standalone CLI was retired. Its runtime strings are handled
 * separately; the header is the part a reader trusts as the entrypoint contract.
 */
test('scripts/optimize.mjs header names the slash command, not the retired CLI', () => {
  const header = readFileSync(join(REPO_ROOT, 'scripts', 'optimize.mjs'), 'utf8')
    .split('\n')
    .slice(0, 20)
    .join('\n')
  assert.doesNotMatch(
    header,
    /\bpantheon-opencode\s+optimize\b/,
    'the header must not advertise a `pantheon-opencode optimize` invocation',
  )
  assert.match(
    header,
    /\/pantheon-optimize/,
    'the header must name the user-facing /pantheon-optimize surface',
  )
})

test('the pattern class catches the retired phrasings and spares current ones', () => {
  const matches = (text) => PROSE_PATTERNS.some(({ re }) => re.test(text))

  // Real sentences this gate had to delete from shipped docs.
  for (const text of [
    'npx pantheon-opencode init --project --no-mcp',
    '`npx pantheon-opencode restore [--project] [--yes]`',
    'npx pantheon-opencode doctor',
    'pantheon-opencode update            # npm beta channel + config refresh',
    'pantheon-opencode doctor',
    'npx pantheon-opencode uninstall --global',
    'npx pantheon-opencode vision --set opencode-go/gemini-2.5-flash',
    'npx pantheon-opencode decision-router setup-model opencode-console-jev/jev-1.13',
    'npx pantheon-opencode reconcile --project --dry-run',
    'pantheon-opencode optimize --apply',
    'pantheon-opencode prune --apply',
    'MCP servers not starting | Check Python 3.11+, run `npm run setup`',
    'The TUI is an optional component installed by `npm run setup`',
    '| **Pantheon Installer** | New / existing projects | `npx pantheon-opencode init` |',
    // Installer claims, verbatim from the pre-fix tree.
    'There is exactly one contract to write, and the installer must CONFIRM the',
    'Within `opencode.json` the installer strips Pantheon references from both the',
    'the `plugins` registry this installer writes would be silently ignored there.',
    'The installer seeds the manifest with the SHA-256 of every bundled script, so',
    "The installer reads each agent's `mcp_tools` allowlist and generates native",
    'the installer translates `allow`/`deny` into the former.',
    'The installer registers a different plugin set per contract',
    'The installer writes the V1 spelling `permission`',
    'On top of the per-agent blocks, the installer seeds a small set of **top-level**',
    'O instalador do Pantheon grava exclusivamente em `opencode.json`.',
  ]) {
    assert.ok(matches(text), `pattern class must catch the legacy reference: ${text}`)
  }

  // Current surfaces and ordinary prose — these must keep passing.
  for (const text of [
    'opencode plugin add pantheon-opencode',
    'opencode plugin update pantheon-opencode',
    'opencode plugin remove pantheon-opencode',
    '`opencode plugin check` reports whether a newer version exists',
    'opencode plugin add pantheon-opencode@2.5.2',
    'the `pantheon-opencode/plugin` subpath exports the TypeScript source',
    '`pantheon-opencode/local-decision-router` resolves to TypeScript source',
    '`main` is the prebuilt `src/plugin/index.js` bundle',
    '`npm install pantheon-opencode` (stable) or `npm view pantheon-opencode dist-tags`',
    '`npm run doctor` validates the tree it is pointed at',
    '`npm run build:decision-router` regenerates the committed bundle',
    'the package declares no `bin` and no standalone CLI',
    // Historical record, allowed by design: past tense, and a retirement statement.
    'The installer wrote the V1 spelling `permission` while 2.x reads `permissions`.',
    'A fourth layer existed until the installer was retired',
    'The retired installer did more than that, and none of it has a replacement.',
    '**Retired — no reader in the codebase.** `OPENCODE_VERSION` was read by',
    'O instalador aposentado fazia mais, e **nada disso tem substituto**',
    'scripts/          build, doctor, test-slice, release tooling',
  ]) {
    assert.ok(!matches(text), `pattern class must not flag current prose: ${text}`)
  }
})
