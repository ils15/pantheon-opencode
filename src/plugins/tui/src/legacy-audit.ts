/**
 * legacy-audit.ts — Self-contained Legacy & Drift Auditor for the TUI Settings panel.
 *
 * Scans global (~/.config/opencode) and workspace (<project>) scopes for:
 *   - Dead V1 hooks/files (pantheon-hooks.*, tiers.json, fastembed_cache, .migration-checkpoint)
 *   - Unmigrated legacy stores (memory.db, persistence/{global,project}.db, goals.json)
 *   - Redundant copied canonical Pantheon assets shadowed by native plugin transforms
 *   - Drifted copied TUI plugins (plugins/pantheon-tui version != running plugin version)
 *   - Old configuration backup sidecars (opencode.json.bak*, active-preset.json.bak*)
 *
 * Always migrates unmigrated legacy context/memory/goals BEFORE deleting obsolete stores,
 * and NEVER touches user-created custom agents or custom user skills.
 */

import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite'

function createSqliteDb(dbPath: string, options?: { readOnly?: boolean }): DatabaseSyncType {
  const req = typeof require === 'function' ? require : createRequire(import.meta.url)
  const { DatabaseSync } = req('node:sqlite') as typeof import('node:sqlite')
  return options ? new DatabaseSync(dbPath, options) : new DatabaseSync(dbPath)
}

export type LegacyScope = 'global' | 'project'
export type LegacyCategory =
  'legacyStore' | 'hooks' | 'v1Obsolete' | 'backup' | 'redundantAsset' | 'drift'

export interface LegacyAuditItem {
  readonly path: string
  readonly scope: LegacyScope
  readonly category: LegacyCategory
  readonly reason: string
  readonly bytes: number
}

export interface LegacyAuditSummary {
  readonly total: number
  readonly totalBytes: number
  readonly unmigratedStores: number
  readonly byScope: Record<LegacyScope, number>
  readonly byCategory: Record<string, number>
}

export interface LegacyAuditScan {
  readonly items: LegacyAuditItem[]
  readonly summary: LegacyAuditSummary
}

export interface LegacyCleanResult {
  readonly removed: string[]
  readonly reclaimedBytes: number
  readonly migratedRecords: number
  readonly errors: Array<{ readonly path: string; readonly reason: string }>
}

export interface LegacyAuditOptions {
  readonly workspaceDir?: string
  readonly globalConfigDir?: string
  readonly cacheDir?: string
  readonly runningVersion?: string
  readonly activeBundlePath?: string
  readonly includeRedundantCopiedAssets?: boolean
  readonly env?: Record<string, string | undefined>
}

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._:-]{1,128}$/

const CANONICAL_AGENT_MD_FILES: readonly string[] = Object.freeze([
  'aphrodite.md',
  'apollo.md',
  'athena.md',
  'brontes.md',
  'demeter.md',
  'hermes.md', // name of brontes.md before 2.10
  'iris.md',
  'themis.md',
  'zeus.md',
])

const OBSOLETE_AGENT_MD_FILES: readonly string[] = Object.freeze([
  'artemis.md',
  'gaia.md',
  'hephaestus.md',
  'mnemosyne.md',
  'nyx.md',
  'prometheus.md',
  'talos.md',
])

// Mirrors the shipped commands/*.md files (the 9 server commands in
// CANONICAL_SLASH_COMMANDS) — drift-pinned by tests/docs-command-registry.test.mjs.
// `pantheon-consolidate.md` was listed here historically but never shipped.
/** Same list as `legacy-store-migration.mjs`; a test keeps the two equal. */
export const SHIPPED_CODE_MODE_SHA256: ReadonlySet<string> = new Set([
  '083ecc446cfe281be8f4aaca678eb2ae93adcbfef165f1746fb5bd364778f9d1',
  '11088a722642d022e5e2ebad78292db4aa4803087b32e261b6eb069e9b991c48',
  '487b4e3525ba03102fab1cd6283bb95d7489cd1848c72cf875884ac88b448ff7',
  '55d8b580983c2b4b27cad7d1c0ae1ba0c238ae53d2114b14c6b236b421c8ba6d',
  '5b07e7c6c309e1db5c63f1f409eeb300a446bb9598899d94fdb13d94b56eb5f1',
  '5fb410143bf62ed7d7c912805b00ae79171127b1b8ff0825db0eb4bf03b595a8',
  '6ea48a044451e5938e28fcb709368a7249a7d1b42615b190e40682ad26d4d1f9',
  '723b116490044ffb403092c74b6bb94ee37330fecf453241f4cca22977ae8cdf',
  '7fce84c8dc5a9d25d441a4cb59549a2731910e72d6ef82df45ac5ca6ea66c729',
  '8c52919eae450147742553f11faa347644c9e79f7acffa2fcc4452a5ed294a0a',
  '9f4d7868ca9688769aad70dadb2a524dd8bee584c347c898fcc98e8ffe766680',
  'a82bca59d3c7a8b7c2b273622dc89762bd6a02e155629567a6c5b9aab4b92761',
  'b70f6667ba287622d6353ada2612c7f2fb70d4ee170d456ecd7ee2b6ead891aa',
  'b98c6d13e602ec9cbeb2891dd6143d608eb4fed46a73b51c9cf42b4427e14ecf',
  'c8b781f4d96f18e64a40a5599485194c3df33e17fb58b3c3a0b8136fc0859ee8',
  'd3185cef07ff8b57d5a98d6c06a5b71504186ad2112fdb5a1ff48b0214d9cd3c',
  'de2641a4da0f26e9653f320d44763e5b5ed698cf9c701c103c5c82f91175376f',
])

const CANONICAL_COMMAND_MD_FILES: readonly string[] = Object.freeze([
  'pantheon.md',
  'pantheon-audit.md',
  'pantheon-deepwork.md',
  'pantheon-forge.md',
  'pantheon-optimize.md',
  'pantheon-teamwork.md',
  'pantheon-vision.md',
])

// Shipped until 2.12. `pantheon-settings` is a live TUI-registered slash command (src/plugins/tui/src/index.tsx),
// not a retired server command file, so it must not be flagged obsolete here.
const OBSOLETE_COMMAND_MD_FILES: readonly string[] = Object.freeze([
  'pantheon-focus.md',
  'pantheon-model.md',
])

const CANONICAL_SKILL_IDS: readonly string[] = Object.freeze([
  'agent-coordination',
  'agent-forge',
  'artifact-management',
  'auto-continue',
  'clonedeps',
  'code-review-checklist',
  'codemap',
  'context-compression',
  'council-agora',
  'fast-path-execution',
  'git-workflow-and-versioning',
  'incremental-implementation',
  'instruction-forge',
  'loop-engineering',
  'memory-bank',
  'prompt-refinery',
  'reflect',
  'security-hardening',
  'session-goal',
  'simplify',
  'spec-driven-development',
  'tdd-with-agents',
  'test-slicing',
  'verification-planning',
  'visual-review-pipeline',
  'worktrees',
])

const LEGACY_INSTRUCTION_FILES: readonly string[] = Object.freeze([
  'zeus-execution-rules.instructions.md',
  'zeus-orchestration.instructions.md',
  'zeus-workflow.instructions.md',
])

const PANTHEON_LEGACY_MCP_NAMES = new Set([
  'pantheon-resources',
  'pantheon-code-mode',
  'pantheon-memory',
  'pantheon-persistence',
  'pantheon-vision',
])

const LEGACY_PYTHON_MCP_SCRIPTS = new Set([
  'mcp_resources.py',
  'mcp_resources_server.py',
  'code_mode.py',
  'code_mode_server.py',
  'memory_mcp.py',
  'memory_mcp_server.py',
  'mcp_persistence.py',
  'mcp_persistence_server.py',
  'pantheon_vision.py',
  'pantheon_vision_server.py',
])

const LEGACY_PYTHON_RUNTIME_SCRIPTS: readonly string[] = Object.freeze([
  ...LEGACY_PYTHON_MCP_SCRIPTS,
  '_pantheon_paths.py',
  'eval_store.py',
  'mcp_codemap_module.py',
  'themis_heuristic_scan.py',
  'scrub-secrets.py',
])

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function stripJsonCommentsAndTrailingCommas(raw: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      continue
    }
    if (ch === '/' && raw[i + 1] === '/') {
      while (i < raw.length && raw[i] !== '\n') i += 1
      if (i < raw.length) out += '\n'
      continue
    }
    if (ch === '/' && raw[i + 1] === '*') {
      i += 2
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i += 1
      i += 1
      continue
    }
    out += ch
  }
  return out.replace(/,\s*([}\]])/g, '$1')
}

function isPantheonMcpServer(name: string, entry: unknown): boolean {
  if (PANTHEON_LEGACY_MCP_NAMES.has(name)) return true
  if (!isPlainRecord(entry)) return false
  return ['managed-by', 'managedBy', 'owner'].some(
    (k) => typeof entry[k] === 'string' && /^pantheon(?:-|$)/i.test(String(entry[k])),
  )
}

function isLegacyOrBrokenPantheonMcp(
  name: string,
  entry: unknown,
  configDir: string,
): { remove: boolean; isPython: boolean } {
  if (!isPantheonMcpServer(name, entry) || !isPlainRecord(entry)) {
    return { remove: false, isPython: false }
  }
  const cmdList = Array.isArray(entry.command)
    ? entry.command.filter((x): x is string => typeof x === 'string')
    : typeof entry.command === 'string'
      ? [entry.command]
      : []
  const argList = Array.isArray(entry.args)
    ? entry.args.filter((x): x is string => typeof x === 'string')
    : []
  const parts = [...cmdList, ...argList]
  const isPythonScript = parts.some((p) =>
    LEGACY_PYTHON_MCP_SCRIPTS.has(basename(p.replaceAll('\\', '/'))),
  )
  const exe = parts[0]
  const isPythonBin =
    typeof exe === 'string' && /(?:^|[\\/])python(?:\d+(?:\.\d+)*)?(?:\.exe)?$/i.test(exe)
  const isVenvPath = parts.some((p) => /(?:^|[\\/])\.venv(?:[\\/]|$)/.test(p))
  const isPython = isPythonScript || isPythonBin || isVenvPath

  const cwd =
    typeof entry.cwd === 'string' && entry.cwd.trim() !== ''
      ? resolve(configDir, entry.cwd)
      : configDir
  const hasMissingExe =
    typeof exe === 'string' &&
    (exe.includes('/') || exe.includes('\\')) &&
    !existsSync(isAbsolute(exe) ? exe : resolve(cwd, exe))
  const hasMissingScript = parts.slice(1).some((p) => {
    if (!/\.(?:py|mjs|js|ts)$/i.test(p) || p.startsWith('-')) return false
    return !existsSync(isAbsolute(p) ? p : resolve(cwd, p))
  })
  const isLocal = entry.type === 'local' || entry.type === 'stdio' || entry.type === undefined
  const isBrokenLocal = isLocal && (hasMissingExe || hasMissingScript)
  return { remove: isPython || isBrokenLocal, isPython }
}

const MIN_SUPPORTED_AUDIT_VERSION: readonly [number, number, number] = [2, 3, 0]

function isBelowMinAuditVersion(spec: unknown): boolean {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(spec ?? '').trim())
  if (!match) return false
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])] as const
  for (let i = 0; i < 3; i += 1) {
    const a = parts[i] ?? 0
    const b = MIN_SUPPORTED_AUDIT_VERSION[i] ?? 0
    if (a !== b) {
      return a < b
    }
  }
  return false
}

function stripAuditNegation(ref: string): string {
  return ref.startsWith('!') ? ref.slice(1).trim() : ref.trim()
}

function parseAuditPantheonSpec(ref: string): {
  kind: 'package' | 'legacy-tui' | 'npx' | 'copied-tui'
  base: string
  spec: string | null
} | null {
  const norm = stripAuditNegation(ref).replaceAll('\\', '/')
  const pkgMatch = /^(pantheon-opencode(?:\/(plugin|tui))?)(?:@([^\s/]+))?$/i.exec(norm)
  if (pkgMatch) {
    return {
      kind: 'package',
      base: (pkgMatch[1] ?? '').toLowerCase(),
      spec: pkgMatch[3] ?? null,
    }
  }
  const tuiMatch = /^(pantheon-tui)(?:@([^\s/]+))?$/i.exec(norm)
  if (tuiMatch) {
    return { kind: 'legacy-tui', base: 'pantheon-tui', spec: tuiMatch[2] ?? null }
  }
  if (
    /^npx(?:\s+-y)?\s+pantheon-(?:tui|opencode)(?:@\S+)?$/i.test(norm) ||
    /^npx:pantheon-(?:tui|opencode)(?:@\S+)?$/i.test(norm) ||
    /(?:^|\/)\.npm\/_npx\/[^/]+\/node_modules\/pantheon-(?:tui|opencode)(?:\/|$)/i.test(norm)
  ) {
    return { kind: 'npx', base: norm, spec: null }
  }
  if (
    /^plugins\/pantheon-tui(?:\/.*)?$/i.test(norm) ||
    /(?:^|\/)plugins\/pantheon-tui(?:\/dist\/tui\.(?:js|tsx))?$/i.test(norm)
  ) {
    return { kind: 'copied-tui', base: norm, spec: null }
  }
  return null
}

function isStaleAuditSpec(spec: string | null): boolean {
  if (!spec) return false
  const normalized = spec.trim().toLowerCase()
  return normalized === 'next' || isBelowMinAuditVersion(normalized)
}

function getAuditPluginRef(entry: unknown): string | null {
  if (typeof entry === 'string') return entry
  if (isPlainRecord(entry) && typeof entry.package === 'string') return entry.package
  return null
}

function isAuditPantheonPluginRef(ref: string | null): boolean {
  if (!ref) return false
  if (parseAuditPantheonSpec(ref)) return true
  const norm = stripAuditNegation(ref).replaceAll('\\', '/')
  return (
    /pantheon-hooks(?:\.(?:ts|js|mjs))?$/i.test(norm) ||
    /(?:^|\/)src\/plugin\.ts$/i.test(norm) ||
    /(?:^|\/)pantheon-opencode\/src\/plugin$/i.test(norm)
  )
}

interface AuditPluginEntryAction {
  key: 'plugin' | 'plugins'
  index: number
  action: 'remove' | 'replace'
  replacement?: string
}

function classifyAuditPluginEntry(
  entry: unknown,
  configDir: string,
  singularKey: boolean,
  hasNpmNativePlugin: boolean,
  unpinnedBases: ReadonlySet<string>,
  plannedReplacements: Set<string>,
): Omit<AuditPluginEntryAction, 'key' | 'index'> | null {
  const ref = getAuditPluginRef(entry)
  if (!ref || !isAuditPantheonPluginRef(ref)) return null
  if (singularKey) return { action: 'remove' }
  const norm = stripAuditNegation(ref).replaceAll('\\', '/')
  if (/pantheon-hooks(?:\.(?:ts|js|mjs))?$/i.test(norm)) return { action: 'remove' }
  if (/(?:^|\/)src\/plugin\.ts$/i.test(norm)) return { action: 'remove' }

  const parsed = parseAuditPantheonSpec(ref)
  if (parsed?.kind === 'npx' || parsed?.kind === 'legacy-tui' || parsed?.kind === 'copied-tui') {
    return { action: 'remove' }
  }
  if (parsed?.kind === 'package') {
    if (isStaleAuditSpec(parsed.spec)) {
      const targetBase =
        parsed.base === 'pantheon-opencode/tui' ? 'pantheon-opencode/tui' : 'pantheon-opencode'
      if (
        unpinnedBases.has(targetBase) ||
        (targetBase === 'pantheon-opencode' && unpinnedBases.has('pantheon-opencode/plugin')) ||
        plannedReplacements.has(targetBase)
      ) {
        return { action: 'remove' }
      }
      plannedReplacements.add(targetBase)
      return { action: 'replace', replacement: targetBase }
    }
    return null
  }
  if (norm.startsWith('/') || norm.startsWith('.') || norm.includes('/')) {
    const targetPath = isAbsolute(ref) ? ref : resolve(configDir, ref)
    if (!existsSync(targetPath)) return { action: 'remove' }
    if (norm.includes('/_npx/')) {
      if (
        hasNpmNativePlugin ||
        unpinnedBases.has('pantheon-opencode') ||
        unpinnedBases.has('pantheon-opencode/plugin') ||
        plannedReplacements.has('pantheon-opencode')
      ) {
        return { action: 'remove' }
      }
      plannedReplacements.add('pantheon-opencode')
      return { action: 'replace', replacement: 'pantheon-opencode' }
    }
    if (
      (hasNpmNativePlugin || plannedReplacements.has('pantheon-opencode')) &&
      norm.endsWith('/src/plugin')
    ) {
      return { action: 'remove' }
    }
  }
  return null
}

function inspectAuditConfigFile(filePath: string, configDir: string) {
  if (!existsSync(filePath)) return null
  try {
    const st = lstatSync(filePath)
    if (st.isSymbolicLink() || !st.isFile()) return null
    const raw = readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(
      filePath.endsWith('.jsonc') ? stripJsonCommentsAndTrailingCommas(raw) : raw,
    ) as unknown
    if (!isPlainRecord(parsed)) return null

    const legacyMcps: Array<{ layout: 'v1' | 'v2'; name: string }> = []
    if (basename(filePath) !== 'tui.json' && isPlainRecord(parsed.mcp)) {
      const servers = isPlainRecord(parsed.mcp.servers) ? parsed.mcp.servers : null
      if (servers) {
        for (const [name, entry] of Object.entries(servers)) {
          if (isLegacyOrBrokenPantheonMcp(name, entry, configDir).remove) {
            legacyMcps.push({ layout: 'v2', name })
          }
        }
      }
      for (const [name, entry] of Object.entries(parsed.mcp)) {
        if (servers && name === 'servers') continue
        if (isLegacyOrBrokenPantheonMcp(name, entry, configDir).remove) {
          legacyMcps.push({ layout: 'v1', name })
        }
      }
    }

    const plural = Array.isArray(parsed.plugins) ? parsed.plugins : []
    const unpinnedBases = new Set<string>()
    for (const entry of plural) {
      const parsedRef = parseAuditPantheonSpec(getAuditPluginRef(entry) ?? '')
      if (parsedRef?.kind === 'package' && !isStaleAuditSpec(parsedRef.spec)) {
        unpinnedBases.add(parsedRef.base)
      }
    }
    const hasNpmNativePlugin =
      unpinnedBases.has('pantheon-opencode') || unpinnedBases.has('pantheon-opencode/plugin')
    const isTuiCfg = basename(filePath) === 'tui.json' || basename(filePath) === 'cli.json'
    const legacyPlugins: AuditPluginEntryAction[] = []
    const plannedReplacements = new Set<string>()
    const classifyTui = (entry: unknown): Omit<AuditPluginEntryAction, 'key' | 'index'> | null => {
      const ref = getAuditPluginRef(entry)
      if (!ref) return null
      const cleanRef = stripAuditNegation(ref)
      if (!isAuditPantheonPluginRef(cleanRef)) return null
      const parsedRef = parseAuditPantheonSpec(cleanRef)
      if (
        parsedRef?.kind === 'copied-tui' ||
        parsedRef?.kind === 'legacy-tui' ||
        parsedRef?.kind === 'npx'
      ) {
        return { action: 'remove' }
      }
      if (parsedRef?.kind === 'package' && isStaleAuditSpec(parsedRef.spec)) {
        if (hasNpmNativePlugin || unpinnedBases.has('pantheon-opencode/tui')) {
          return { action: 'remove' }
        }
        return { action: 'replace', replacement: 'pantheon-opencode/tui' }
      }
      // A supported npm registration is resolved by the host, not relative to configDir.
      if (parsedRef?.kind === 'package') return null
      if (hasNpmNativePlugin || ref.startsWith('!') || !existsSync(resolve(configDir, cleanRef))) {
        return { action: 'remove' }
      }
      return null
    }

    if (Array.isArray(parsed.plugin)) {
      parsed.plugin.forEach((entry, index) => {
        const verdict = isTuiCfg
          ? classifyTui(entry)
          : classifyAuditPluginEntry(
              entry,
              configDir,
              true,
              hasNpmNativePlugin,
              unpinnedBases,
              plannedReplacements,
            )
        if (verdict) legacyPlugins.push({ key: 'plugin', index, ...verdict })
      })
    }
    if (Array.isArray(parsed.plugins)) {
      parsed.plugins.forEach((entry, index) => {
        const verdict = isTuiCfg
          ? classifyTui(entry)
          : classifyAuditPluginEntry(
              entry,
              configDir,
              false,
              hasNpmNativePlugin,
              unpinnedBases,
              plannedReplacements,
            )
        if (verdict) legacyPlugins.push({ key: 'plugins', index, ...verdict })
      })
    }
    return { filePath, raw, parsed, legacyMcps, legacyPlugins }
  } catch {
    return null
  }
}

function cleanAuditConfigFile(filePath: string, configDir: string, backupScopeRoot: string): void {
  const inspected = inspectAuditConfigFile(filePath, configDir)
  if (!inspected || (inspected.legacyMcps.length === 0 && inspected.legacyPlugins.length === 0)) {
    return
  }
  const cfg = structuredClone(inspected.parsed) as Record<string, unknown>
  if (isPlainRecord(cfg.mcp)) {
    const mcpObj = cfg.mcp as Record<string, unknown>
    for (const item of inspected.legacyMcps) {
      if (item.layout === 'v2' && isPlainRecord(mcpObj.servers)) {
        delete (mcpObj.servers as Record<string, unknown>)[item.name]
      } else if (item.layout === 'v1') {
        delete mcpObj[item.name]
      }
    }
    if (isPlainRecord(mcpObj.servers) && Object.keys(mcpObj.servers).length === 0) {
      delete mcpObj.servers
    }
    if (Object.keys(mcpObj).length === 0) delete cfg.mcp
  }
  for (const key of ['plugin', 'plugins'] as const) {
    if (!Array.isArray(cfg[key])) continue
    const actions = new Map(
      inspected.legacyPlugins.filter((p) => p.key === key).map((p) => [p.index, p]),
    )
    if (actions.size === 0) continue
    const updated: unknown[] = []
    ;(cfg[key] as unknown[]).forEach((entry, i) => {
      const verdict = actions.get(i)
      if (!verdict) {
        updated.push(entry)
        return
      }
      if (verdict.action === 'replace' && verdict.replacement) {
        updated.push(
          isPlainRecord(entry) ? { ...entry, package: verdict.replacement } : verdict.replacement,
        )
      }
    })
    cfg[key] = updated
    if (
      (cfg[key] as unknown[]).length === 0 &&
      (key === 'plugin' || basename(filePath) === 'tui.json' || basename(filePath) === 'cli.json')
    ) {
      delete cfg[key]
    }
  }
  const next = `${JSON.stringify(cfg, null, 2)}\n`
  if (next === inspected.raw) return
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const bdir = join(backupScopeRoot, '.pantheon', 'backups', `legacy-migration-${stamp}`)
    mkdirSync(bdir, { recursive: true, mode: 0o700 })
    chmodSync(bdir, 0o700)
    const bfile = join(bdir, basename(filePath))
    writeFileSync(bfile, inspected.raw, { encoding: 'utf8', mode: 0o600 })
    chmodSync(bfile, 0o600)
  } catch {
    /* best effort */
  }
  if (
    (basename(filePath) === 'tui.json' || basename(filePath) === 'cli.json') &&
    Object.keys(cfg).length === 0
  ) {
    rmSync(filePath, { force: true })
    return
  }
  const st = lstatSync(filePath)
  const tmpPath = `${filePath}.tmp-${process.pid}`
  writeFileSync(tmpPath, next, { encoding: 'utf8', mode: st.mode & 0o777 })
  renameSync(tmpPath, filePath)
}

export function resolveAuditCacheDir(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (env.NODE_TEST_CONTEXT) return undefined
  if (env.XDG_CACHE_HOME?.trim()) return join(resolve(env.XDG_CACHE_HOME.trim()), 'opencode', 'npm')
  const home = env.HOME?.trim()
  return home ? join(resolve(home), '.cache', 'opencode', 'npm') : undefined
}

function readCachedPackageVersion(candidateDir: string): string | null {
  for (const manifest of [
    join(candidateDir, 'node_modules', 'pantheon-opencode', 'package.json'),
    join(candidateDir, 'package.json'),
  ]) {
    try {
      if (!existsSync(manifest)) continue
      const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string' && parsed.version.trim() !== '') {
        return parsed.version.trim()
      }
    } catch {
      /* ignore */
    }
  }
  return null
}

function isUnderPath(parentDir: string, targetPath: string): boolean {
  try {
    const parentReal = realpathSync(parentDir)
    const targetReal = realpathSync(targetPath)
    return targetReal === parentReal || targetReal.startsWith(`${parentReal}/`)
  } catch {
    return false
  }
}

function collectCacheAudit(cacheNpmDir: string, options: LegacyAuditOptions): LegacyAuditItem[] {
  const items: LegacyAuditItem[] = []
  if (!existsSync(cacheNpmDir) || cacheNpmDir === '/') return items

  const activeBundlePath = options.activeBundlePath ?? ''
  const runningVersion = options.runningVersion ? String(options.runningVersion).trim() : ''
  const runningIsStable = runningVersion !== '' && !/-(?:beta|rc)\./i.test(runningVersion)
  const seen = new Set<string>()

  const pushCacheItem = (targetPath: string, reason: string) => {
    const resolved = resolve(targetPath)
    if (seen.has(resolved) || !existsSync(resolved)) return
    if (activeBundlePath && isUnderPath(resolved, activeBundlePath)) return
    seen.add(resolved)
    items.push({
      path: resolved,
      scope: 'global',
      category: 'drift',
      reason,
      bytes: measurePathBytes(resolved),
    })
  }

  let channelEntries: Array<{ name: string; isDirectory: () => boolean }> = []
  try {
    channelEntries = readdirSync(cacheNpmDir, { withFileTypes: true })
  } catch {
    return items
  }

  for (const entry of channelEntries) {
    if (!entry.isDirectory()) continue
    if (entry.name !== 'pantheon-opencode' && !entry.name.startsWith('pantheon-opencode@')) {
      continue
    }
    const channelDir = join(cacheNpmDir, entry.name)

    // Flag coexisting @beta channel cache once user runs a stable install.
    if (runningIsStable && entry.name === 'pantheon-opencode@beta') {
      pushCacheItem(channelDir, 'Stale @beta plugin cache coexisting with stable install')
      continue
    }

    // Flag stale @next or below-minimum pinned channel caches (e.g. @1.5.2) when not active.
    if (entry.name.startsWith('pantheon-opencode@')) {
      const spec = entry.name.slice('pantheon-opencode@'.length).trim().toLowerCase()
      if (spec === 'next' || isBelowMinAuditVersion(spec)) {
        pushCacheItem(channelDir, `Stale legacy plugin cache (${entry.name})`)
        continue
      }
    }

    // Keep only the active (or newest) timestamp/version revision inside a channel directory.
    try {
      const revisions = readdirSync(channelDir, { withFileTypes: true })
        .filter(
          (sub) => sub.isDirectory() && sub.name !== 'node_modules' && !sub.name.startsWith('.'),
        )
        .map((sub) => {
          const full = join(channelDir, sub.name)
          let mtime = 0
          try {
            mtime = statSync(full).mtimeMs
          } catch {}
          return {
            path: full,
            mtime,
            active: Boolean(activeBundlePath && isUnderPath(full, activeBundlePath)),
          }
        })
      if (revisions.length > 1) {
        revisions.sort((a, b) => Number(b.active) - Number(a.active) || b.mtime - a.mtime)
        for (const stale of revisions.slice(1)) {
          const ver = readCachedPackageVersion(stale.path)
          pushCacheItem(
            stale.path,
            ver
              ? `Stale cached Pantheon plugin revision (v${ver})`
              : 'Stale cached Pantheon plugin revision',
          )
        }
      }
    } catch {
      /* ignore unreadable cache dir */
    }
  }

  return items
}

export function resolveAuditGlobalDir(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (env.PANTHEON_HOME?.trim()) return resolve(env.PANTHEON_HOME.trim())
  if (env.XDG_CONFIG_HOME?.trim()) return join(resolve(env.XDG_CONFIG_HOME.trim()), 'opencode')
  if (env.NODE_TEST_CONTEXT) return undefined
  const home = env.HOME?.trim()
  return home ? join(resolve(home), '.config', 'opencode') : undefined
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function toSafeSegment(raw: unknown, fallback = 'default'): string {
  const str = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, '_')
    .slice(0, 128)
  if (!str || str === '.' || str === '..' || !SAFE_SEGMENT_RE.test(str)) return fallback
  return str
}

function measurePathBytes(targetPath: string, depth = 0): number {
  if (depth > 8) return 0
  try {
    const st = statSync(targetPath)
    if (st.isFile()) return st.size
    if (!st.isDirectory()) return 0
    let total = 0
    for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
      total += measurePathBytes(join(targetPath, entry.name), depth + 1)
    }
    return total
  } catch {
    return 0
  }
}

function samePath(a: string, b: string): boolean {
  if (resolve(a) === resolve(b)) return true
  if (!existsSync(a) || !existsSync(b)) return false
  try {
    return realpathSync(a) === realpathSync(b)
  } catch {
    return false
  }
}

function isConfinedWithin(rootDir: string, targetPath: string): boolean {
  try {
    const realRoot = realpathSync(rootDir)
    const parentReal = realpathSync(dirname(targetPath))
    return parentReal === realRoot || parentReal.startsWith(`${realRoot}/`)
  } catch {
    return false
  }
}

function countTableRows(db: DatabaseSyncType, tableName: string): number {
  try {
    const row = db
      .prepare(`SELECT count(*) AS cnt FROM "${tableName.replace(/"/g, '""')}"`)
      .get() as { cnt?: number } | undefined
    return Number(row?.cnt ?? 0)
  } catch {
    return 0
  }
}

function tableExists(db: DatabaseSyncType, name: string): boolean {
  try {
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name = ?")
      .get(name) as { name?: string } | undefined
    return Boolean(row?.name)
  } catch {
    return false
  }
}

function collectScopeAudit(
  scope: LegacyScope,
  baseRoot: string,
  configRoot: string,
  options: LegacyAuditOptions,
): { items: LegacyAuditItem[]; unmigratedStores: number } {
  const items: LegacyAuditItem[] = []
  const seen = new Set<string>()
  let unmigratedStores = 0

  const addItem = (filePath: string, category: LegacyCategory, reason: string) => {
    const resolved = resolve(filePath)
    if (seen.has(resolved) || !existsSync(resolved)) return
    seen.add(resolved)
    items.push({
      path: resolved,
      scope,
      category,
      reason,
      bytes: measurePathBytes(resolved),
    })
  }

  // 1. Dead V1 hooks, obsolete config files, legacy Python MCPs & runtime
  for (const hookName of ['pantheon-hooks.ts', 'pantheon-hooks.js', 'pantheon-hooks.mjs']) {
    addItem(join(configRoot, 'plugins', hookName), 'hooks', 'Obsolete OpenCode V1 hook plugin')
  }
  addItem(join(configRoot, 'tiers.json'), 'v1Obsolete', 'Obsolete V1 model tiers registry')
  addItem(join(baseRoot, 'tiers.json'), 'v1Obsolete', 'Obsolete V1 model tiers registry')

  const configCandidates = new Set<string>()
  for (const dir of [baseRoot, configRoot]) {
    for (const fileName of ['opencode.json', 'opencode.jsonc', 'tui.json']) {
      configCandidates.add(resolve(join(dir, fileName)))
    }
  }
  let removedPythonMcpInConfig = false
  for (const cfgPath of configCandidates) {
    const inspected = inspectAuditConfigFile(cfgPath, dirname(cfgPath))
    if (!inspected) continue
    for (const mcp of inspected.legacyMcps) {
      removedPythonMcpInConfig = true
      items.push({
        path: `${cfgPath}#legacy-mcp:${mcp.name}`,
        scope,
        category: 'v1Obsolete',
        reason: `Legacy or broken MCP entry (${mcp.name}) in ${basename(cfgPath)}`,
        bytes: 0,
      })
    }
    if (inspected.legacyPlugins.length > 0) {
      items.push({
        path: `${cfgPath}#legacy-plugin`,
        scope,
        category: 'hooks',
        reason: `Legacy or broken Pantheon plugin entry in ${basename(cfgPath)}`,
        bytes: 0,
      })
    }
  }

  const isRepoCheckout =
    existsSync(join(configRoot, 'src', 'agents', 'roster.json')) &&
    existsSync(join(configRoot, 'package.json'))
  if (!isRepoCheckout && existsSync(configRoot)) {
    const scriptsDir = join(configRoot, 'scripts')
    const hasPyScripts =
      existsSync(scriptsDir) &&
      LEGACY_PYTHON_RUNTIME_SCRIPTS.some((name) => existsSync(join(scriptsDir, name)))
    if (existsSync(scriptsDir)) {
      for (const name of LEGACY_PYTHON_RUNTIME_SCRIPTS) {
        addItem(
          join(scriptsDir, name),
          'v1Obsolete',
          'Obsolete legacy Python MCP script (replaced by native tools / Node MCP)',
        )
      }
    }
    const reqVision = join(configRoot, 'requirements-vision.txt')
    addItem(reqVision, 'v1Obsolete', 'Obsolete Python vision requirements file')
    const configVenv = join(configRoot, '.venv')
    if (
      existsSync(configVenv) &&
      (hasPyScripts || existsSync(reqVision) || removedPythonMcpInConfig)
    ) {
      addItem(configVenv, 'v1Obsolete', 'Obsolete Python virtual environment for legacy MCPs')
    }
  }

  const pantheonDir = join(baseRoot, '.pantheon')
  addItem(join(pantheonDir, 'fastembed_cache'), 'v1Obsolete', 'Unused legacy fastembed cache')
  addItem(join(pantheonDir, '.fastembed'), 'v1Obsolete', 'Unused legacy fastembed cache')
  addItem(join(baseRoot, 'fastembed_cache'), 'v1Obsolete', 'Unused legacy fastembed cache')
  addItem(
    join(pantheonDir, '.migration-checkpoint'),
    'v1Obsolete',
    'Stale migration checkpoint file',
  )

  for (const bakDir of [configRoot, pantheonDir]) {
    if (!existsSync(bakDir)) continue
    try {
      for (const name of readdirSync(bakDir)) {
        if (name.startsWith('opencode.json.bak') || name.startsWith('active-preset.json.bak')) {
          addItem(join(bakDir, name), 'backup', 'Old configuration backup sidecar')
        }
      }
    } catch {
      /* ignore */
    }
  }

  // 2. Unmigrated legacy stores
  const legacyFlatMemDb = join(pantheonDir, 'memory.db')
  if (existsSync(legacyFlatMemDb)) {
    unmigratedStores += 1
    addItem(legacyFlatMemDb, 'legacyStore', 'Unmigrated flat .pantheon/memory.db')
  }

  const canonicalMemDb = join(pantheonDir, 'memory', 'memory.db')
  if (existsSync(canonicalMemDb)) {
    try {
      const db = createSqliteDb(canonicalMemDb, { readOnly: true })
      const legacyVecTables = [
        'memories_vec',
        'vec_memories',
        'memory_embeddings',
        'memory_vectors',
      ]
      const hasLegacyVec = legacyVecTables.some((t) => tableExists(db, t))
      db.close()
      if (hasLegacyVec) {
        unmigratedStores += 1
        items.push({
          path: `${canonicalMemDb}#legacy-vec`,
          scope,
          category: 'legacyStore',
          reason: 'Legacy vector tables pending cleanup in memory.db',
          bytes: 0,
        })
      }
    } catch {
      /* ignore */
    }
  }

  for (const dbName of ['global.db', 'project.db']) {
    const persDbPath = join(pantheonDir, 'persistence', dbName)
    if (existsSync(persDbPath)) {
      unmigratedStores += 1
      addItem(persDbPath, 'legacyStore', `Unmigrated persistence/${dbName}`)
    }
  }

  const legacyGoalsJson = join(pantheonDir, 'goals.json')
  if (existsSync(legacyGoalsJson)) {
    unmigratedStores += 1
    addItem(legacyGoalsJson, 'legacyStore', 'Unmigrated legacy goals.json')
  }

  // 3. Redundant copied Pantheon assets shadowed by native plugin transforms
  if (options.includeRedundantCopiedAssets !== false) {
    for (const agentFile of CANONICAL_AGENT_MD_FILES) {
      addItem(
        join(configRoot, 'agents', agentFile),
        'redundantAsset',
        'Canonical Pantheon agent copy shadowed by native plugin transform',
      )
      addItem(
        join(configRoot, 'agent', agentFile),
        'redundantAsset',
        'Legacy singular agent copy shadowed by native plugin transform',
      )
      addItem(
        join(configRoot, 'prompts', agentFile),
        'redundantAsset',
        'Legacy prompt template copy provided in package',
      )
    }

    for (const agentFile of OBSOLETE_AGENT_MD_FILES) {
      addItem(
        join(configRoot, 'agents', agentFile),
        'v1Obsolete',
        'V1-only Pantheon agent removed from the roster',
      )
      addItem(
        join(configRoot, 'agent', agentFile),
        'v1Obsolete',
        'V1-only Pantheon agent removed from the roster',
      )
      addItem(
        join(configRoot, 'prompts', agentFile),
        'v1Obsolete',
        'V1-only Pantheon agent prompt removed from the roster',
      )
    }

    for (const cmdFile of CANONICAL_COMMAND_MD_FILES) {
      addItem(
        join(configRoot, 'commands', cmdFile),
        'redundantAsset',
        'Canonical Pantheon command copy shadowed by native plugin transform',
      )
      addItem(
        join(configRoot, 'command', cmdFile),
        'redundantAsset',
        'Legacy singular command directory copy',
      )
    }

    for (const cmdFile of OBSOLETE_COMMAND_MD_FILES) {
      addItem(
        join(configRoot, 'commands', cmdFile),
        'v1Obsolete',
        'Legacy Pantheon command removed from the server transform',
      )
      addItem(
        join(configRoot, 'command', cmdFile),
        'v1Obsolete',
        'Legacy Pantheon command removed from the server transform',
      )
    }

    for (const instr of LEGACY_INSTRUCTION_FILES) {
      addItem(
        join(configRoot, 'instructions', instr),
        'redundantAsset',
        'Legacy instruction file superseded by AGENTS.global.md',
      )
    }

    const isRepoSource =
      existsSync(join(configRoot, 'src', 'agents', 'roster.json')) &&
      existsSync(join(configRoot, 'package.json'))
    if (!isRepoSource) {
      const globalAgentsCopy = join(configRoot, 'AGENTS.global.md')
      if (existsSync(globalAgentsCopy)) {
        try {
          const st = lstatSync(globalAgentsCopy)
          if (
            !st.isSymbolicLink() &&
            st.isFile() &&
            /<!--\s*pantheon:generated:begin|Pantheon Agent System/i.test(
              readFileSync(globalAgentsCopy, 'utf8'),
            )
          ) {
            addItem(
              globalAgentsCopy,
              'redundantAsset',
              'Copied AGENTS.global.md superseded by native reference transform',
            )
          }
        } catch {
          /* ignore */
        }
      }
      const agentsCopy = join(configRoot, 'AGENTS.md')
      if (existsSync(agentsCopy)) {
        try {
          const st = lstatSync(agentsCopy)
          if (!st.isSymbolicLink() && st.isFile()) {
            const content = readFileSync(agentsCopy, 'utf8')
            if (/<!--\s*pantheon:generated:begin/i.test(content)) {
              const stripped = content
                .replace(
                  /<!--\s*pantheon:generated:begin[\s\S]*?<!--\s*pantheon:generated:end[^\n]*-->\r?\n?/gi,
                  '',
                )
                .trim()
              if (stripped === '') {
                addItem(
                  agentsCopy,
                  'redundantAsset',
                  'Copied global AGENTS.md superseded by native reference transform',
                )
              } else if (stripped !== content.trim()) {
                items.push({
                  path: `${agentsCopy}#pantheon-managed`,
                  scope,
                  category: 'redundantAsset',
                  reason: 'Stale Pantheon managed region inside AGENTS.md',
                  bytes: 0,
                })
              }
            }
          }
        } catch {
          /* ignore */
        }
      }
    }

    for (const skillId of CANONICAL_SKILL_IDS) {
      addItem(
        join(configRoot, 'skills', skillId),
        'redundantAsset',
        'Bundled Pantheon skill directory provided natively by plugin',
      )
    }

    const tuiCopyDir = join(configRoot, 'plugins', 'pantheon-tui')
    if (existsSync(tuiCopyDir)) {
      let copiedVersion = ''
      try {
        copiedVersion = String(
          JSON.parse(readFileSync(join(tuiCopyDir, 'package.json'), 'utf8')).version ?? '',
        )
      } catch {
        copiedVersion = ''
      }
      const runningVersion = options.runningVersion ? String(options.runningVersion) : ''
      const drifted = Boolean(runningVersion && copiedVersion && copiedVersion !== runningVersion)
      addItem(
        tuiCopyDir,
        drifted ? 'drift' : 'redundantAsset',
        drifted
          ? `Copied TUI plugin v${copiedVersion} drifts from v${runningVersion}`
          : 'Copied TUI directory superseded by npm package export',
      )
    }

    const routingPath = join(configRoot, 'routing.yml')
    if (existsSync(routingPath)) {
      try {
        if (/pantheon|zeus:|athena:|apollo:/i.test(readFileSync(routingPath, 'utf8'))) {
          addItem(routingPath, 'redundantAsset', 'Copied routing.yml superseded by bundled roster')
        }
      } catch {
        /* ignore */
      }
    }
    const isRepoRoot =
      existsSync(join(baseRoot, 'package.json')) &&
      existsSync(join(baseRoot, 'src', 'plugin.ts')) &&
      existsSync(join(baseRoot, 'src', 'agents', 'roster.json'))
    const statePaths = [join(configRoot, '.pantheon', 'install-state.json')]
    if (!isRepoRoot) statePaths.push(join(pantheonDir, 'install-state.json'))
    for (const statePath of statePaths) {
      addItem(statePath, 'redundantAsset', 'Legacy CLI installer manifest')
    }
    const codeModeDirs = [join(configRoot, '.pantheon', 'code-mode')]
    if (!isRepoRoot && join(pantheonDir, 'code-mode') !== codeModeDirs[0]) {
      codeModeDirs.push(join(pantheonDir, 'code-mode'))
    }
    for (const cmDir of codeModeDirs) {
      if (!existsSync(cmDir)) continue
      try {
        const scripts = readdirSync(cmDir).filter((name) => /\.(?:py|sh)$/.test(name))
        const shipped = scripts.filter((name) =>
          SHIPPED_CODE_MODE_SHA256.has(
            createHash('sha256')
              .update(readFileSync(join(cmDir, name)))
              .digest('hex'),
          ),
        )
        // The manifest also approves the user's scripts: it goes only with the last one.
        const own = readdirSync(cmDir).filter((name) => name !== 'manifest.json').length
        const names = shipped.length === own ? [...shipped, 'manifest.json'] : shipped
        for (const name of names) {
          addItem(join(cmDir, name), 'v1Obsolete', 'Helper script that Pantheon no longer ships')
        }
      } catch {
        /* ignore */
      }
    }
  }

  return { items, unmigratedStores }
}

function ensureCanonicalMemoryDb(dbPath: string): DatabaseSyncType {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = createSqliteDb(dbPath)
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      namespace TEXT NOT NULL DEFAULT 'default',
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      importance REAL NOT NULL DEFAULT 0.5,
      created_at TEXT NOT NULL,
      expires_at TEXT,
      UNIQUE(namespace, key)
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
      key, value, namespace,
      content='memories',
      content_rowid='id'
    );
    CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
      INSERT INTO memories_fts(rowid, key, value, namespace) VALUES (new.id, new.key, new.value, new.namespace);
    END;
    CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, key, value, namespace) VALUES('delete', old.id, old.key, old.value, old.namespace);
    END;
    CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, key, value, namespace) VALUES('delete', old.id, old.key, old.value, old.namespace);
      INSERT INTO memories_fts(rowid, key, value, namespace) VALUES (new.id, new.key, new.value, new.namespace);
    END;
  `)
  return db
}

/** `tableExists` reads a damaged file as an empty one; this throws instead. */
function assertReadable(db: DatabaseSyncType): void {
  db.prepare('SELECT count(*) FROM sqlite_master').get()
}

/** Copies old stores into the current ones; a store it could not copy whole goes in `kept`. */
function migrateScopeBeforeDelete(baseRoot: string, kept: Set<string>): number {
  const pantheonDir = join(baseRoot, '.pantheon')
  if (!existsSync(pantheonDir)) return 0
  let migrated = 0
  const nowIso = new Date().toISOString()

  // 1. Migrate flat .pantheon/memory.db -> .pantheon/memory/memory.db + drop legacy vector tables
  const flatMemDbPath = join(pantheonDir, 'memory.db')
  const canonicalMemPath = join(pantheonDir, 'memory', 'memory.db')
  if (existsSync(flatMemDbPath)) {
    try {
      const src = createSqliteDb(flatMemDbPath, { readOnly: true })
      assertReadable(src)
      const dst = ensureCanonicalMemoryDb(canonicalMemPath)
      if (tableExists(src, 'memories')) {
        const rows = src
          .prepare('SELECT namespace, key, value, created_at FROM memories')
          .all() as Array<{
          namespace?: string
          key?: string
          value?: string
          created_at?: string
        }>
        const insert = dst.prepare(
          'INSERT OR IGNORE INTO memories (namespace, key, value, created_at) VALUES (?, ?, ?, ?)',
        )
        dst.exec('BEGIN IMMEDIATE')
        try {
          for (const r of rows) {
            insert.run(
              String(r.namespace ?? 'default'),
              String(r.key ?? ''),
              String(r.value ?? ''),
              String(r.created_at ?? nowIso),
            )
            migrated += 1
          }
          dst.exec('COMMIT')
        } catch (txErr) {
          try {
            dst.exec('ROLLBACK')
          } catch {
            /* ignore */
          }
          throw txErr
        }
      }
      src.close()
      dst.close()
    } catch {
      kept.add(flatMemDbPath)
    }
  }

  if (existsSync(canonicalMemPath)) {
    try {
      const db = ensureCanonicalMemoryDb(canonicalMemPath)
      for (const trig of ['memories_vec_ai', 'memories_vec_ad', 'memories_vec_au']) {
        db.exec(`DROP TRIGGER IF EXISTS ${trig}`)
      }
      for (const tbl of ['memories_vec', 'vec_memories', 'memory_embeddings', 'memory_vectors']) {
        if (tableExists(db, tbl)) {
          db.exec(`DROP TABLE IF EXISTS ${tbl}`)
          migrated += 1
        }
      }
      db.close()
    } catch {
      /* fail-open */
    }
  }

  // 2. Migrate persistence/{global,project}.db -> persistence/<ns>/<key>.json
  const persDir = join(pantheonDir, 'persistence')
  for (const dbName of ['global.db', 'project.db']) {
    const dbPath = join(persDir, dbName)
    if (!existsSync(dbPath)) continue
    try {
      const db = createSqliteDb(dbPath, { readOnly: true })
      assertReadable(db)
      for (const tbl of ['kv', 'kv_store', 'context', 'checkpoints', 'sessions']) {
        if (!tableExists(db, tbl) || countTableRows(db, tbl) === 0) continue
        const cols = db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>
        const colNames = new Set(cols.map((c) => c.name))
        const keyCol = colNames.has('key')
          ? 'key'
          : colNames.has('id')
            ? 'id'
            : colNames.has('session_id')
              ? 'session_id'
              : null
        const valCol = colNames.has('value')
          ? 'value'
          : colNames.has('data')
            ? 'data'
            : colNames.has('content')
              ? 'content'
              : null
        if (!keyCol || !valCol) continue
        const nsSelect = colNames.has('namespace')
          ? 'namespace'
          : `'${tbl === 'checkpoints' || tbl === 'sessions' ? 'checkpoints' : 'default'}' AS namespace`
        const rows = db
          .prepare(`SELECT ${nsSelect}, ${keyCol} AS k, ${valCol} AS v FROM ${tbl}`)
          .all() as Array<{
          namespace?: string
          k?: string
          v?: unknown
        }>
        for (const r of rows) {
          const ns = toSafeSegment(r.namespace, 'default')
          const key = toSafeSegment(r.k, '')
          if (!key) continue
          const targetDir = join(persDir, ns)
          const targetFile = join(targetDir, `${key}.json`)
          if (!existsSync(targetFile)) {
            mkdirSync(targetDir, { recursive: true })
            writeFileSync(
              targetFile,
              JSON.stringify(
                { key, namespace: ns, value: String(r.v ?? ''), updated_at: nowIso },
                null,
                2,
              ),
              'utf8',
            )
            migrated += 1
          }
        }
      }
      // Only the start-up migration copies goals. If it could not, they are still only here.
      if (tableExists(db, 'pantheon_goals') && countTableRows(db, 'pantheon_goals') > 0) {
        kept.add(dbPath)
      }
      db.close()
    } catch {
      kept.add(dbPath)
    }
  }

  // 3. Migrate legacy goals.json -> .pantheon/goals/<id>.json
  const legacyGoalsPath = join(pantheonDir, 'goals.json')
  if (existsSync(legacyGoalsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(legacyGoalsPath, 'utf8')) as unknown
      const list = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === 'object' &&
            Array.isArray((parsed as { goals?: unknown }).goals)
          ? ((parsed as { goals: unknown[] }).goals ?? [])
          : []
      const goalsDir = join(pantheonDir, 'goals')
      for (const item of list) {
        if (!item || typeof item !== 'object') continue
        const rec = item as Record<string, unknown>
        const safeId = toSafeSegment(rec.id ?? rec.goal_id, '')
        if (!safeId) continue
        const target = join(goalsDir, `${safeId}.json`)
        if (!existsSync(target)) {
          mkdirSync(goalsDir, { recursive: true })
          writeFileSync(
            target,
            JSON.stringify(
              {
                id: safeId,
                title: String(rec.title ?? rec.description ?? ''),
                criteria: Array.isArray(rec.criteria) ? rec.criteria.map(String) : [],
                status: String(rec.status ?? 'active'),
                created_at: typeof rec.created_at === 'string' ? rec.created_at : nowIso,
                updated_at: typeof rec.updated_at === 'string' ? rec.updated_at : nowIso,
              },
              null,
              2,
            ),
            'utf8',
          )
          migrated += 1
        }
      }
    } catch {
      /* fail-open */
    }
  }

  return migrated
}

export function scanLegacyArtifacts(options: LegacyAuditOptions = {}): LegacyAuditScan {
  const workspaceDir = options.workspaceDir ? resolve(options.workspaceDir) : undefined
  const globalConfigDir = options.globalConfigDir
    ? resolve(options.globalConfigDir)
    : resolveAuditGlobalDir(options.env)
  const cacheNpmDir = options.cacheDir
    ? resolve(options.cacheDir)
    : resolveAuditCacheDir(options.env)

  const items: LegacyAuditItem[] = []
  let unmigratedStores = 0

  if (globalConfigDir && existsSync(globalConfigDir) && globalConfigDir !== '/') {
    const res = collectScopeAudit('global', globalConfigDir, globalConfigDir, options)
    items.push(...res.items)
    unmigratedStores += res.unmigratedStores
  }

  if (cacheNpmDir && existsSync(cacheNpmDir) && cacheNpmDir !== '/') {
    items.push(...collectCacheAudit(cacheNpmDir, options))
  }

  if (
    workspaceDir &&
    existsSync(workspaceDir) &&
    workspaceDir !== '/' &&
    (!globalConfigDir || !samePath(workspaceDir, globalConfigDir))
  ) {
    const res = collectScopeAudit('project', workspaceDir, join(workspaceDir, '.opencode'), options)
    items.push(...res.items)
    unmigratedStores += res.unmigratedStores
  }

  const byScope: Record<LegacyScope, number> = { global: 0, project: 0 }
  const byCategory: Record<string, number> = {}
  let totalBytes = 0
  for (const item of items) {
    byScope[item.scope] = (byScope[item.scope] ?? 0) + 1
    byCategory[item.category] = (byCategory[item.category] ?? 0) + 1
    totalBytes += item.bytes
  }

  return {
    items,
    summary: {
      total: items.length,
      totalBytes,
      unmigratedStores,
      byScope,
      byCategory,
    },
  }
}

export function cleanLegacyArtifacts(
  options: LegacyAuditOptions & { readonly scope?: 'all' | LegacyScope } = {},
): LegacyCleanResult {
  const workspaceDir = options.workspaceDir ? resolve(options.workspaceDir) : undefined
  const globalConfigDir = options.globalConfigDir
    ? resolve(options.globalConfigDir)
    : resolveAuditGlobalDir(options.env)
  const cacheNpmDir = options.cacheDir
    ? resolve(options.cacheDir)
    : resolveAuditCacheDir(options.env)
  const scopeFilter = options.scope && options.scope !== 'all' ? options.scope : null

  const scan = scanLegacyArtifacts(options)
  let migratedRecords = 0
  const kept = new Set<string>()

  if (
    scopeFilter !== 'project' &&
    globalConfigDir &&
    existsSync(globalConfigDir) &&
    globalConfigDir !== '/'
  ) {
    migratedRecords += migrateScopeBeforeDelete(globalConfigDir, kept)
  }
  if (
    scopeFilter !== 'global' &&
    workspaceDir &&
    existsSync(workspaceDir) &&
    workspaceDir !== '/' &&
    (!globalConfigDir || !samePath(workspaceDir, globalConfigDir))
  ) {
    migratedRecords += migrateScopeBeforeDelete(workspaceDir, kept)
  }

  const removed: string[] = []
  const errors: Array<{ readonly path: string; readonly reason: string }> = []
  let reclaimedBytes = 0
  const cleanedConfigs = new Set<string>()

  for (const item of scan.items) {
    if (scopeFilter && item.scope !== scopeFilter) continue
    if (kept.has(item.path)) {
      errors.push({ path: item.path, reason: 'Kept: some of its data could not be copied' })
      continue
    }
    if (item.path.endsWith('#legacy-vec')) {
      removed.push(item.path)
      continue
    }
    if (item.path.endsWith('#pantheon-managed')) {
      const agentsPath = item.path.slice(0, -'#pantheon-managed'.length)
      const scopeRoot = item.scope === 'global' ? globalConfigDir : workspaceDir
      if (!agentsPath || !scopeRoot || !isConfinedWithin(scopeRoot, agentsPath)) {
        errors.push({ path: item.path, reason: 'Path escapes target scope root' })
        continue
      }
      try {
        if (existsSync(agentsPath)) {
          const raw = readFileSync(agentsPath, 'utf8')
          const stripped = raw
            .replace(
              /<!--\s*pantheon:generated:begin[\s\S]*?<!--\s*pantheon:generated:end[^\n]*-->\r?\n?/gi,
              '',
            )
            .trim()
          const st = lstatSync(agentsPath)
          const tmp = `${agentsPath}.tmp-${process.pid}`
          writeFileSync(tmp, stripped === '' ? '' : `${stripped}\n`, {
            encoding: 'utf8',
            mode: st.mode & 0o777,
          })
          renameSync(tmp, agentsPath)
        }
        removed.push(item.path)
      } catch (err) {
        errors.push({
          path: item.path,
          reason: err instanceof Error ? err.message : String(err),
        })
      }
      continue
    }
    if (item.path.includes('#legacy-mcp:') || item.path.endsWith('#legacy-plugin')) {
      const cfgPath = item.path.split('#')[0] ?? ''
      const scopeRoot = item.scope === 'global' ? globalConfigDir : workspaceDir
      if (!cfgPath || !scopeRoot || !isConfinedWithin(scopeRoot, cfgPath)) {
        errors.push({ path: item.path, reason: 'Path escapes target scope root' })
        continue
      }
      try {
        if (!cleanedConfigs.has(cfgPath)) {
          cleanedConfigs.add(cfgPath)
          cleanAuditConfigFile(cfgPath, dirname(cfgPath), scopeRoot)
        }
        removed.push(item.path)
      } catch (err) {
        errors.push({
          path: item.path,
          reason: err instanceof Error ? err.message : String(err),
        })
      }
      continue
    }
    const scopeRoot = item.scope === 'global' ? globalConfigDir : workspaceDir
    const confineRoot =
      item.scope === 'global' && cacheNpmDir && isConfinedWithin(cacheNpmDir, item.path)
        ? cacheNpmDir
        : scopeRoot
    if (!confineRoot || !isConfinedWithin(confineRoot, item.path)) {
      errors.push({ path: item.path, reason: 'Path escapes target scope root' })
      continue
    }
    try {
      if (existsSync(item.path)) {
        rmSync(item.path, { recursive: true, force: true })
        removed.push(item.path)
        reclaimedBytes += item.bytes
      }
      if (item.path.endsWith('.db')) {
        for (const suffix of ['-wal', '-shm', '-journal']) {
          const sidecar = `${item.path}${suffix}`
          if (existsSync(sidecar) && isConfinedWithin(confineRoot, sidecar)) {
            const sidecarBytes = measurePathBytes(sidecar)
            rmSync(sidecar, { force: true })
            removed.push(sidecar)
            reclaimedBytes += sidecarBytes
          }
        }
      }
    } catch (err) {
      errors.push({
        path: item.path,
        reason: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return {
    removed,
    reclaimedBytes,
    migratedRecords,
    errors,
  }
}

export function purgeAllPantheonData(
  options: LegacyAuditOptions & {
    readonly scope?: 'all' | LegacyScope
    readonly dryRun?: boolean
  } = {},
): LegacyCleanResult {
  const dryRun = options.dryRun === true
  const workspaceDir = options.workspaceDir ? resolve(options.workspaceDir) : undefined
  const globalConfigDir = options.globalConfigDir
    ? resolve(options.globalConfigDir)
    : resolveAuditGlobalDir(options.env)
  const scopeFilter = options.scope && options.scope !== 'all' ? options.scope : null

  const scan = scanLegacyArtifacts({ ...options, includeRedundantCopiedAssets: true })
  const removed: string[] = []
  const errors: Array<{ readonly path: string; readonly reason: string }> = []
  let reclaimedBytes = 0

  if (!dryRun) {
    const cleanRes = cleanLegacyArtifacts({ ...options, includeRedundantCopiedAssets: true })
    removed.push(...cleanRes.removed)
    reclaimedBytes += cleanRes.reclaimedBytes
    errors.push(...cleanRes.errors)
  }

  const purgeRoot = (rootDir: string, configRoot: string) => {
    if (!rootDir || rootDir === '/' || !existsSync(rootDir)) return
    const isRepo =
      existsSync(join(rootDir, 'src', 'agents', 'roster.json')) &&
      existsSync(join(rootDir, 'package.json'))
    if (isRepo) return
    for (const store of [join(rootDir, '.pantheon'), join(configRoot, '.pantheon')]) {
      if (!existsSync(store) || !isConfinedWithin(rootDir, store)) continue
      const bytes = measurePathBytes(store)
      try {
        if (!dryRun) rmSync(store, { recursive: true, force: true })
        removed.push(store)
        reclaimedBytes += bytes
      } catch (err) {
        errors.push({ path: store, reason: err instanceof Error ? err.message : String(err) })
      }
    }
  }

  if (scopeFilter !== 'project' && globalConfigDir) {
    purgeRoot(globalConfigDir, globalConfigDir)
  }
  if (
    scopeFilter !== 'global' &&
    workspaceDir &&
    (!globalConfigDir || !samePath(workspaceDir, globalConfigDir))
  ) {
    purgeRoot(workspaceDir, join(workspaceDir, '.opencode'))
  }
  if (dryRun) {
    for (const item of scan.items) removed.push(item.path)
    reclaimedBytes += scan.summary.totalBytes
  }

  return {
    removed: [...new Set(removed)],
    reclaimedBytes,
    migratedRecords: 0,
    errors,
  }
}
