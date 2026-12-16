/**
 * workflows-state.ts — Pure read-only manifest discovery for the TUI
 * (`pantheon-settings-state` About tab, Commands & automation section).
 *
 * Self-contained by bundle rule: this module must NOT import from
 * `src/pantheon/**`. It replicates the read contract of the server-side
 * `declarative-workflows.ts` (`discoverWorkflowManifests`, ~:954:
 * builtin `src/workflows/*.json`, then project `.opencode/workflows/*.json`
 * wins on manifest `id`; the `pantheon-*` id pattern) and is drift-pinned
 * by `tests/tui-workflows-status.test.mjs`.
 *
 * STRUCTURAL ONLY — honesty boundary: the checks here are a deliberate
 * structural replica (id shape, version/entryAgent strings, stages array).
 * The server validator (`scripts/validate-workflows.mjs`, the
 * `check:workflows` CI gate) remains the authority for full schema, roster,
 * DAG and gate-kind validation. The UI copy says so; this reader must never
 * present `structural-ok` as server-valid.
 *
 * Candidate roots (honest, missing dirs are simply not scanned):
 * - builtin: `<workspaceDir>/src/workflows`, plus package-relative dirs
 *   resolved from `import.meta.url` (repo `src/workflows` layout and the
 *   installed-package `src/workflows` layout — the same multi-candidate
 *   precedent as `index.tsx`'s package.json probes);
 * - project: `<workspaceDir>/.opencode/workflows` (wins on duplicate id).
 *
 * A corrupt/unparseable file becomes a counted `invalid-structure` entry
 * (reason `invalid JSON`), never a throw — discovery is safe to run while
 * the settings window renders. Caps: at most
 * {@link WORKFLOWS_MAX_MANIFESTS} entries returned; overflow and duplicates
 * are counted, never dropped silently.
 *
 * Read-only: this module writes nothing — no writes, no directory creation.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const WORKFLOWS_MAX_MANIFESTS = 50

/** Replica of the server `ID_PATTERN` (declarative-workflows.ts). */
const WORKFLOW_ID_PATTERN = /^pantheon-[a-z0-9]+(-[a-z0-9]+)*$/

export type WorkflowManifestSource = 'builtin' | 'project'

export type WorkflowStructuralStatus = 'structural-ok' | 'invalid-structure'

export interface WorkflowManifestEntry {
  readonly id: string
  /** Manifest version string as persisted (`''` when absent/not a string). */
  readonly version: string
  readonly entryAgent: string
  readonly stageCount: number
  /** Distinct gate kinds in first-seen order (structural read only). */
  readonly gateKinds: readonly string[]
  readonly source: WorkflowManifestSource
  readonly structuralStatus: WorkflowStructuralStatus
  /** First structural failure reason; present only when invalid. */
  readonly structuralReason?: string
  readonly fileName: string
}

export interface WorkflowDiscovery {
  /** Unique manifests, sorted by id, capped at {@link WORKFLOWS_MAX_MANIFESTS}. */
  readonly manifests: readonly WorkflowManifestEntry[]
  /** Unique manifests before the cap (listed + overflow). */
  readonly totalManifests: number
  /** Files that failed JSON parsing (each still counted as an entry). */
  readonly corruptCount: number
  /** Id replacements (project file overriding builtin/an earlier file). */
  readonly duplicateCount: number
  /** Unique manifests beyond the return cap. */
  readonly overflowCount: number
  /** Unique manifests passing the structural replica (before the cap). */
  readonly structuralOkCount: number
  /** Builtin directories actually scanned (existing dirs only). */
  readonly builtinDirsScanned: readonly string[]
  readonly projectDirScanned?: string
}

export interface WorkflowDiscoveryOptions {
  /**
   * Explicit builtin dirs. When provided (even empty), replaces BOTH the
   * workspace and package-relative defaults — tests inject temp dirs here.
   */
  readonly builtinDirs?: readonly string[]
  /** Explicit project dir; `''` scans no project dir. */
  readonly projectDir?: string
  /** Return cap, clamped to `[0, {@link WORKFLOWS_MAX_MANIFESTS}]`. */
  readonly limit?: number
  /** Module URL for package-relative candidates (tests inject a fake). */
  readonly moduleUrl?: string
}

export function emptyWorkflowDiscovery(): WorkflowDiscovery {
  return {
    manifests: [],
    totalManifests: 0,
    corruptCount: 0,
    duplicateCount: 0,
    overflowCount: 0,
    structuralOkCount: 0,
    builtinDirsScanned: [],
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * Structural replica of the server manifest shape — deliberately weaker
 * than `parseWorkflowManifest`: id `pantheon-*`, version string,
 * entryAgent string, stages array. First failure wins (deterministic).
 * Full validation (semver, roster membership, DAG, gate kinds) stays with
 * the server CI gate (`check:workflows`).
 */
export function evaluateWorkflowStructure(data: unknown): {
  readonly status: WorkflowStructuralStatus
  readonly reason?: string
} {
  if (!isRecord(data)) return { status: 'invalid-structure', reason: 'manifest must be an object' }
  if (typeof data.id !== 'string' || !WORKFLOW_ID_PATTERN.test(data.id)) {
    return { status: 'invalid-structure', reason: 'id: must match pantheon-*' }
  }
  if (!isNonEmptyString(data.version)) {
    return { status: 'invalid-structure', reason: 'version: must be a string' }
  }
  if (!isNonEmptyString(data.entryAgent)) {
    return { status: 'invalid-structure', reason: 'entryAgent: must be a string' }
  }
  if (!Array.isArray(data.stages)) {
    return { status: 'invalid-structure', reason: 'stages: must be an array' }
  }
  return { status: 'structural-ok' }
}

function fileStem(fileName: string): string {
  return fileName.endsWith('.json') ? fileName.slice(0, -'.json'.length) : fileName
}

function gateKindsOf(data: Record<string, unknown>): readonly string[] {
  if (!Array.isArray(data.gates)) return []
  const seen = new Set<string>()
  const kinds: string[] = []
  for (const gate of data.gates) {
    if (!isRecord(gate) || !isNonEmptyString(gate.kind) || seen.has(gate.kind)) continue
    seen.add(gate.kind)
    kinds.push(gate.kind)
  }
  return kinds
}

function entryFromUnknown(
  data: unknown,
  source: WorkflowManifestSource,
  fileName: string,
): WorkflowManifestEntry {
  const structure = evaluateWorkflowStructure(data)
  const record = isRecord(data) ? data : {}
  const id = isNonEmptyString(record.id) ? record.id : fileStem(fileName)
  return {
    id,
    version: typeof record.version === 'string' ? record.version : '',
    entryAgent: typeof record.entryAgent === 'string' ? record.entryAgent : '',
    stageCount: Array.isArray(record.stages) ? record.stages.length : 0,
    gateKinds: gateKindsOf(record),
    source,
    structuralStatus: structure.status,
    ...(structure.reason !== undefined ? { structuralReason: structure.reason } : {}),
    fileName,
  }
}

/**
 * Package-relative builtin candidates resolved from the module URL
 * (multi-candidate precedent: `index.tsx` package.json probes). From the
 * repo source layout `../../../workflows` is `src/workflows`; from the
 * bundled `dist/tui.js` the same relative resolves to the installed
 * package's `src/workflows`. Missing candidates are filtered by the
 * scanner — never invented.
 */
function packageBuiltinDirs(moduleUrl: string): string[] {
  const dirs: string[] = []
  for (const rel of ['../../../workflows', '../../../../workflows']) {
    try {
      dirs.push(fileURLToPath(new URL(rel, moduleUrl)))
    } catch {
      /* unresolvable candidate — skip honestly */
    }
  }
  return dirs
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

interface ScanState {
  readonly byKey: Map<string, WorkflowManifestEntry>
  scannedDirs: string[]
  corruptCount: number
  duplicateCount: number
}

function scanDir(dir: string, source: WorkflowManifestSource, state: ScanState): void {
  if (!existsSync(dir) || !isDirectory(dir)) return
  let files: string[]
  try {
    files = readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .sort()
  } catch {
    return
  }
  state.scannedDirs.push(resolve(dir))
  for (const fileName of files) {
    const filePath = join(dir, fileName)
    let entry: WorkflowManifestEntry
    let key: string
    try {
      const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
      entry = entryFromUnknown(parsed, source, fileName)
      key = isRecord(parsed) && isNonEmptyString(parsed.id) ? `id:${parsed.id}` : `file:${filePath}`
    } catch (error) {
      state.corruptCount += 1
      const detail = error instanceof Error ? error.message : String(error)
      entry = {
        id: fileStem(fileName),
        version: '',
        entryAgent: '',
        stageCount: 0,
        gateKinds: [],
        source,
        structuralStatus: 'invalid-structure',
        structuralReason: `invalid JSON: ${detail}`,
        fileName,
      }
      key = `file:${filePath}`
    }
    // Later directories win on id (project overrides builtin) — server parity.
    if (state.byKey.has(key)) state.duplicateCount += 1
    state.byKey.set(key, entry)
  }
}

/**
 * Discover workflow manifests for `workspaceDir`: builtin dirs first
 * (workspace `src/workflows` + package-relative), then the project dir
 * `.opencode/workflows` (wins on duplicate id). Never throws; corrupt
 * files are counted entries; missing dirs scan nothing.
 */
export function discoverWorkflowManifests(
  workspaceDir: string,
  opts: WorkflowDiscoveryOptions = {},
): WorkflowDiscovery {
  const limitRaw = opts.limit ?? WORKFLOWS_MAX_MANIFESTS
  const limit = Math.max(
    0,
    Math.min(
      WORKFLOWS_MAX_MANIFESTS,
      Number.isFinite(limitRaw) ? Math.trunc(limitRaw) : WORKFLOWS_MAX_MANIFESTS,
    ),
  )
  const ws = typeof workspaceDir === 'string' ? workspaceDir.trim() : ''

  const builtinDirs: string[] =
    opts.builtinDirs !== undefined
      ? [...opts.builtinDirs]
      : [
          ...(ws !== '' ? [join(ws, 'src', 'workflows')] : []),
          ...packageBuiltinDirs(opts.moduleUrl ?? import.meta.url),
        ]
  const projectDir =
    opts.projectDir !== undefined
      ? opts.projectDir
      : ws !== ''
        ? join(ws, '.opencode', 'workflows')
        : ''

  const state: ScanState = {
    byKey: new Map(),
    scannedDirs: [],
    corruptCount: 0,
    duplicateCount: 0,
  }
  const seenDirs = new Set<string>()
  for (const dir of builtinDirs) {
    const resolved = resolve(dir)
    if (seenDirs.has(resolved)) continue
    seenDirs.add(resolved)
    scanDir(dir, 'builtin', state)
  }
  const builtinScanned = [...state.scannedDirs]
  state.scannedDirs = []
  let projectScanned: string | undefined
  if (projectDir !== '') {
    scanDir(projectDir, 'project', state)
    projectScanned = state.scannedDirs[0]
  }

  const all = [...state.byKey.values()].sort((a, b) => {
    const byId = a.id.localeCompare(b.id)
    return byId !== 0 ? byId : a.fileName.localeCompare(b.fileName)
  })
  const manifests = all.slice(0, limit)
  return {
    manifests,
    totalManifests: all.length,
    corruptCount: state.corruptCount,
    duplicateCount: state.duplicateCount,
    overflowCount: Math.max(0, all.length - manifests.length),
    structuralOkCount: all.filter((m) => m.structuralStatus === 'structural-ok').length,
    builtinDirsScanned: builtinScanned,
    ...(projectScanned !== undefined ? { projectDirScanned: projectScanned } : {}),
  }
}
