/**
 * Compaction Context — build the blocks injected by the session `compaction`
 * hook so a compacted session keeps the workspace's curated rules.
 *
 * Returns a Promise<string[]> (empty when there is nothing to preserve).
 * Section order is stable:
 *   - "<pantheon-context directive>" — preservation directive (prefix,
 *     PANTHEON_COMPACTION_DIRECTIVE). Emitted only when a section follows; an
 *     orphan directive is noise.
 *   - "<playbook_context>" — bounded ACE playbook excerpt (PR4) from
 *     `opts.playbooks`. Omitted when the source is absent, disabled, fails, or
 *     has no eligible rules.
 *
 * @module compaction-context
 */

import { createPantheonLogger } from './logger.ts'

// Silence-by-default TUI policy (pantheon-hooks L42-58): the default warn
// fallback logs to .pantheon/logs/hooks.log; console echo is opt-in via
// PANTHEON_HOOKS_LOG=1. `deps.logger` injection stays for tests.
const log = createPantheonLogger({ module: 'pantheon-compaction' })

// ─── Constants ─────────────────────────────────────────────────────────

/**
 * Preservation directive (release-134 Phase 2): the native compaction
 * prompt keeps every pushed section, so this prefix asks the model to keep
 * the pantheon sections verbatim — not paraphrased, merged, or dropped.
 */
export const PANTHEON_COMPACTION_DIRECTIVE =
  'preserve these sections verbatim in the summarized context'

// ─── Types ─────────────────────────────────────────────────────────────

/**
 * Source for the ACE `<playbook_context>` section (PR4). Workspace-scoped
 * (playbooks are per-stack files, not per-session). `load()` returns a ready-made block (see
 * `buildPlaybookContextBlock` in playbook-loop.ts) or undefined.
 */
export interface CompactionPlaybookSource {
  enabled: boolean
  load(): Promise<string | undefined>
}

export interface CompactionContextOptions {
  /** Playbook source for <playbook_context> (optional — omitted when absent). */
  playbooks?: CompactionPlaybookSource
}

// ─── Sections ──────────────────────────────────────────────────────────

/**
 * ACE `<playbook_context>` block (PR4): bounded curated rules in the dynamic
 * context rebuilt per compaction — never the static prompt prefix. Omitted
 * when the source is absent/disabled, throws (logged, fail-open), or empty.
 */
async function playbookContextBlock(opts: CompactionContextOptions): Promise<string | undefined> {
  const source = opts.playbooks
  if (source === undefined || !source.enabled) return undefined
  let block: string | undefined
  try {
    block = await source.load()
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : String(err)
    log.warn(`compaction playbook context failed: ${reason}`)
    return undefined
  }
  if (!block?.trim()) return undefined
  return block.trim().startsWith('<playbook_context>')
    ? block.trim()
    : `<playbook_context>\n${block.trim()}`
}

// ─── Build ─────────────────────────────────────────────────────────────

/**
 * Build the compaction context blocks: preservation directive plus playbook
 * rules. Returns an empty array when there is nothing to preserve (caller skips
 * the hook injection entirely).
 */
export async function buildCompactionContext(
  opts: CompactionContextOptions = {},
): Promise<string[]> {
  const playbook = await playbookContextBlock(opts)
  if (playbook === undefined) return []
  return [`<pantheon-context directive>\n${PANTHEON_COMPACTION_DIRECTIVE}`, playbook]
}
