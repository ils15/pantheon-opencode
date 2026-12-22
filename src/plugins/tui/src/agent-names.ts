/**
 * Mirror of `src/pantheon/agent-names.mjs`: the TUI ships without
 * `src/pantheon`. `tests/pantheon/legacy-agent-name.test.ts` keeps them equal.
 */
export const LEGACY_AGENT_NAMES: Readonly<Record<string, string>> = Object.freeze({
  hermes: 'brontes',
})

export function canonicalAgentName(name: string): string {
  return Object.hasOwn(LEGACY_AGENT_NAMES, name) ? (LEGACY_AGENT_NAMES[name] ?? name) : name
}

/** Copy of a map keyed by agent name with legacy keys converted; the current name wins. */
export function canonicalAgentRecord<T>(record: Readonly<Record<string, T>>): Record<string, T> {
  const out: Record<string, T> = {}
  for (const [name, value] of Object.entries(record)) {
    const current = canonicalAgentName(name)
    if (current !== name && Object.hasOwn(record, current)) continue
    out[current] = value
  }
  return out
}
