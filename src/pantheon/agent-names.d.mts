/** Type declarations for agent-names.mjs (shared by the plugin and plain-`.mjs` modules). */

/** Old agent name → current name. */
export declare const LEGACY_AGENT_NAMES: Readonly<Record<string, string>>

/** Current name for an already trimmed, lowercase agent name. */
export declare function canonicalAgentName(name: string): string

/** Copy of a map keyed by agent name with legacy keys converted; the current name wins. */
export declare function canonicalAgentRecord<T>(
  record: Readonly<Record<string, T>>,
): Record<string, T>
