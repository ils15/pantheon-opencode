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
    re: /\b(?:o|um)\s+instalador(?:\s+(?:do|da|de)\s+\S+)?\s+(?:já\s+)?(?:grava|escreve|gera|semeia|registra|traduz|emite|confirma|copia|instala|remove|apaga|lê|sobrescreve|injeta|normaliza|mescla|funde)(?![\p{L}\p{M}])/iu,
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
 * name followed by a verb (or `npx pantheon-opencode`), and in the scanned
 * modules that shape occurs only inside user-facing strings — their comments
 * say `init` or "the installer" without the package prefix. No quote/comment
 * heuristic is needed, so this cannot rot.
 *
 * Scope (extended 2.7.1): top-level `scripts/*.mjs`, plus shipped modules
 * under `src/pantheon/**` and `src/plugins/**` (built `dist/` bundles
 * excluded — they are generated). `scripts/install/*.mjs` stays out of
 * scope: its header comments record the retired setup phases as history,
 * which the rule allows. Two shipped modules are excluded for the same
 * reason, pinned by name so the exclusion cannot silently grow:
 * `SCRIPT_SCAN_COMMENT_ONLY` — their only retired-shape mentions sit in
 * header comments documenting the historical context, never in output.
 */
const SCRIPT_SCAN_COMMENT_ONLY = [
  'src/pantheon/legacy-store-migration.mjs',
  'src/pantheon/update-notifier.ts',
]

function walkCode(dir, extensions, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'dist' || entry.name === 'node_modules') continue
      walkCode(full, extensions, out)
      continue
    }
    if (entry.isFile() && extensions.some((ext) => entry.name.endsWith(ext))) out.push(full)
  }
  return out
}

/** Every shipped code file this gate owns, as repo-relative POSIX paths. */
function shippedScriptFiles() {
  const topLevel = readdirSync(join(REPO_ROOT, 'scripts'), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
    .map((entry) => join(REPO_ROOT, 'scripts', entry.name))
  const pantheon = walkCode(join(REPO_ROOT, 'src', 'pantheon'), ['.mjs', '.ts', '.js'])
  const plugins = walkCode(join(REPO_ROOT, 'src', 'plugins'), ['.ts', '.tsx', '.mjs', '.js'])
  return [...topLevel, ...pantheon, ...plugins]
    .map((full) => relative(REPO_ROOT, full).split(sep).join('/'))
    .filter((rel) => !SCRIPT_SCAN_COMMENT_ONLY.includes(rel))
    .filter((rel) => !rel.includes('/dist/'))
    .sort()
}

test('the shipped script output never names a retired CLI verb', () => {
  const files = shippedScriptFiles()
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

test('script scan covers shipped modules, not only top-level scripts', () => {
  const files = shippedScriptFiles()
  for (const expected of [
    'scripts/doctor.mjs',
    'scripts/postinstall.mjs',
    'scripts/optimize.mjs',
    'src/pantheon/install-guard.mjs',
    'src/pantheon/unsupported.mjs',
    'src/plugins/hook-runner.ts',
  ]) {
    assert.ok(files.includes(expected), `the script scan must include ${expected}`)
  }
  assert.ok(
    !files.some((rel) => rel.includes('/dist/')),
    'built bundles (dist/) must stay out of the script scan',
  )
  for (const excluded of SCRIPT_SCAN_COMMENT_ONLY) {
    assert.ok(!files.includes(excluded), `${excluded} is comment-only historical and excluded`)
  }
})

test('docs/design/ is exempt, matching the native-tool-counts guard', () => {
  const files = scannedDocs()
  assert.ok(
    !files.some((rel) => rel.startsWith('docs/design/')),
    'docs/design/ design records must stay out of scope in both doc guards',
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
    // pt-BR present-tense installer verbs added in the 2.7.1 guards slice:
    // same teeth as EN — each of these claims a live installer rewrite.
    'O instalador instala a configuração em `opencode.json`.',
    'O instalador remove entradas do arquivo de configuração.',
    'O instalador apaga o arquivo de configuração existente.',
    'O instalador lê a configuração atual antes de prosseguir.',
    'O instalador sobrescreve o arquivo de configuração.',
    'O instalador injeta as permissões no arquivo.',
    'O instalador normaliza as chaves do arquivo.',
    'O instalador mescla os fragmentos de configuração.',
    'O instalador funde as configurações existentes.',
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
    // pt-BR past tense is a historical record, allowed by design (as EN).
    'O instalador instalou a configuração em 2024.',
    'O instalador removeu entradas do arquivo na migração.',
    'O instalador apagou o arquivo durante a migração.',
    'O instalador sobrescreveu o arquivo na versão antiga.',
    'O instalador injetou as permissões naquele ciclo.',
    'O instalador normalizou as chaves na configuração antiga.',
    'O instalador mesclou os fragmentos na migração.',
    'O instalador fundiu as configurações na versão antiga.',
    'scripts/          build, doctor, test-slice, release tooling',
  ]) {
    assert.ok(!matches(text), `pattern class must not flag current prose: ${text}`)
  }
})
