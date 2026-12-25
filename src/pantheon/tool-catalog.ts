/**
 * Where each Pantheon tool sits in the host's Code Mode catalog.
 *
 * The host lists every top-level tool on its own line of every system prompt,
 * but shows a namespace as one line and leaves its tools to `search`. It
 * registers a namespaced tool under the id `<namespace>_<name>`, so splitting
 * an id at the namespace (`memory_store` -> `memory` + `store`) keeps the id,
 * and with it every permission rule, hook and blocked-tool list, exactly as it
 * was. Only the Code Mode path changes, from `tools.memory_store` to
 * `tools.memory.store`.
 */

export interface CatalogOptions {
  readonly namespace?: string
  readonly codemode?: { readonly pinned: true }
}

export interface CatalogPlacement {
  readonly name: string
  readonly options?: CatalogOptions
}

export const CATALOG_NAMESPACES: ReadonlyArray<{ name: string; description: string }> = [
  {
    name: 'pantheon',
    description:
      'Pantheon orchestration: council board, Deepwork plans, step ledger, worktrees, review verdicts, skill search, agent forge, local and Jev decisions, strategies, cost, models, what blocks a pull request (failing CI, open comments).',
  },
  { name: 'memory', description: 'Durable project memory: search, recall, store, forget, link.' },
  { name: 'goal', description: 'Manual session goals: create, get, update, done.' },
  { name: 'context', description: 'Session checkpoints: save, get.' },
  { name: 'code', description: 'Code map: index symbols, query them, find callers and imports.' },
  { name: 'ast', description: 'Structural code search and rewrite by AST pattern.' },
]

/** Ids the agent prompts name most; pinned so their signature is in the prompt. */
const PINNED = new Set(['todowrite', 'memory_search'])

/** Split a tool id into the host's namespace and name without changing the id. */
export function placeInCatalog(id: string): CatalogPlacement {
  const codemode = PINNED.has(id) ? { codemode: { pinned: true as const } } : {}
  const namespace = CATALOG_NAMESPACES.find((entry) => id.startsWith(`${entry.name}_`))?.name
  if (namespace !== undefined) {
    return { name: id.slice(namespace.length + 1), options: { namespace, ...codemode } }
  }
  return PINNED.has(id) ? { name: id, options: codemode } : { name: id }
}
