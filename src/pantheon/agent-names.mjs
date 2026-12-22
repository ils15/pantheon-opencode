/**
 * Old agent names that are still accepted. This is the only place that knows a
 * rename happened; every reader of saved state, config or tool input converts
 * through it. `hermes` became `brontes` in 2.10 so it is not mistaken for
 * Hermes Agent. Remove in 3.0.
 */
export const LEGACY_AGENT_NAMES = Object.freeze({ hermes: 'brontes' })

/**
 * Current name for an already trimmed, lowercase agent name.
 * @param {string} name
 * @returns {string}
 */
export function canonicalAgentName(name) {
  return Object.hasOwn(LEGACY_AGENT_NAMES, name) ? LEGACY_AGENT_NAMES[name] : name
}

/**
 * Copy of a map keyed by agent name, with legacy keys converted. When both
 * names are present the current one wins.
 * @template T
 * @param {Readonly<Record<string, T>>} record
 * @returns {Record<string, T>}
 */
export function canonicalAgentRecord(record) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const [name, value] of Object.entries(record)) {
    const current = canonicalAgentName(name)
    if (current !== name && Object.hasOwn(record, current)) continue
    out[current] = value
  }
  return out
}
