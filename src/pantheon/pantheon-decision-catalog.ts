/**
 * Allowlisted, short Pantheon catalog used by the per-turn decision router.
 *
 * Only IDs and one-line descriptions live here. Full skill bodies, agent
 * prompts, file paths, memory contents, and transcripts are never included in
 * a provider payload.
 */

export interface DecisionCatalogEntry {
  id: string
  description: string
}

export const PANTHEON_SKILL_CATALOG: readonly DecisionCatalogEntry[] = Object.freeze([
  {
    id: 'agent-coordination',
    description: 'Delegation: fast path, when to continue, gates, workers.',
  },
  {
    id: 'agent-forge',
    description: 'Forge a new OpenCode agent on demand — interview, draft, confirm.',
  },
  { id: 'artifact-management', description: 'Structured artifacts for planned or risky work.' },
  { id: 'clonedeps', description: 'Clone dependency source locally for inspection.' },
  { id: 'code-review-checklist', description: 'Code review, quality gates and security pass.' },
  { id: 'codemap', description: 'Map repository structure before deep reading.' },
  {
    id: 'council-agora',
    description: 'Structured #seq council synthesis, targeted rebuttals, and team board handoffs.',
  },
  {
    id: 'git-workflow-and-versioning',
    description: 'Thin slices, atomic commits, short branches.',
  },
  {
    id: 'instruction-forge',
    description: 'Write and maintain instructions — one home per rule, tested triggers.',
  },
  { id: 'memory-bank', description: 'Memory-bank structure, rules, and maintenance.' },
  { id: 'reflect', description: 'Turn repeated workflow friction into reusable assets.' },
  { id: 'simplify', description: 'Behavior-preserving code simplification.' },
  {
    id: 'spec-driven-development',
    description: 'Requirements, acceptance criteria, verification plan.',
  },
  {
    id: 'tdd-with-agents',
    description: 'RED, GREEN, REFACTOR with only the narrow test slice.',
  },
  {
    id: 'prompt-refinery',
    description: 'Refine a vague multi-concern request — silent adjust, >> full contract.',
  },
  {
    id: 'visual-review-pipeline',
    description: 'Automated visual review with screenshots and fixes.',
  },
  { id: 'worktrees', description: 'Isolated git worktrees for parallel or risky work.' },
])

export const PANTHEON_AGENT_CATALOG: readonly DecisionCatalogEntry[] = Object.freeze([
  { id: 'zeus', description: 'Central orchestrator; never implements.' },
  { id: 'athena', description: 'Plan-only architect and strategic planner.' },
  {
    id: 'apollo',
    description: 'Read-only investigation, geospatial/domain discovery scout.',
  },
  {
    id: 'brontes',
    description:
      'Backend (FastAPI, Python), infrastructure, AI pipeline, observability, and hotfix specialist.',
  },
  { id: 'aphrodite', description: 'Frontend specialist: React, TypeScript, WCAG.' },
  { id: 'demeter', description: 'Database specialist: SQLAlchemy, migrations, queries.' },
  { id: 'themis', description: 'Quality and security review gate.' },
  {
    id: 'iris',
    description: 'GitHub branches, PRs, releases, and memory-bank/ADR consolidation.',
  },
])

const SKILL_IDS = new Set(PANTHEON_SKILL_CATALOG.map((entry) => entry.id))
const AGENT_IDS = new Set(PANTHEON_AGENT_CATALOG.map((entry) => entry.id))

export const PANTHEON_SKILL_IDS: ReadonlySet<string> = SKILL_IDS
export const PANTHEON_AGENT_IDS: ReadonlySet<string> = AGENT_IDS

export function isPantheonSkillId(value: unknown): value is string {
  return typeof value === 'string' && SKILL_IDS.has(value)
}

export function isPantheonAgentId(value: unknown): value is string {
  return typeof value === 'string' && AGENT_IDS.has(value)
}

export function skillCatalogEntry(id: string): DecisionCatalogEntry | undefined {
  return PANTHEON_SKILL_CATALOG.find((entry) => entry.id === id)
}

export function agentCatalogEntry(id: string): DecisionCatalogEntry | undefined {
  return PANTHEON_AGENT_CATALOG.find((entry) => entry.id === id)
}

/** Build the short skill catalog subset for an explicit ID list. */
export function skillCatalogSubset(ids: readonly string[]): DecisionCatalogEntry[] {
  const selected = new Set(ids)
  return PANTHEON_SKILL_CATALOG.filter((entry) => selected.has(entry.id)).map((entry) => ({
    id: entry.id,
    description: entry.description,
  }))
}

/** Build the short agent catalog subset for an explicit ID list. */
export function agentCatalogSubset(ids: readonly string[]): DecisionCatalogEntry[] {
  const selected = new Set(ids)
  return PANTHEON_AGENT_CATALOG.filter((entry) => selected.has(entry.id)).map((entry) => ({
    id: entry.id,
    description: entry.description,
  }))
}

/**
 * Skills that were folded into another one in 2.13. A name an older note, forged
 * agent or project file still uses keeps resolving to the skill that carries it.
 */
export const RENAMED_SKILLS: Readonly<Record<string, string>> = Object.freeze({
  'auto-continue': 'agent-coordination',
  'fast-path-execution': 'agent-coordination',
  'incremental-implementation': 'git-workflow-and-versioning',
  'security-hardening': 'code-review-checklist',
  'test-slicing': 'tdd-with-agents',
  'verification-planning': 'spec-driven-development',
})
