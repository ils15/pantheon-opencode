export type UserDecisionRouterProvider =
  'openrouter-jev' | 'opencode-go-jev' | 'opencode-console-jev'

export type UserDecisionRouterCandidate = {
  provider: UserDecisionRouterProvider
  model: string
}

export type UserDecisionRouterSelection =
  | { mode: 'local' }
  | { mode: 'auto' }
  | { mode: 'explicit'; provider: UserDecisionRouterProvider; model: string }

export type UserDecisionRouterConfig = {
  schema_version: 3
  enabled: boolean
  selection: UserDecisionRouterSelection
  egress_consent: boolean
  enabled_candidates: UserDecisionRouterCandidate[]
  /** Always empty: per-type models were removed; the key stays for schema v3. */
  routes: Record<string, never>
}

export const DECISION_ROUTER_MODELS: Readonly<Record<UserDecisionRouterProvider, readonly string[]>>
export const DECISION_PROVIDER_BUDGET_MAPPING: Readonly<Record<string, string>>
export const REMOTELY_ELIGIBLE_DECISION_PROVIDERS: readonly string[]
export const DEFAULT_USER_DECISION_ROUTER_CONFIG: UserDecisionRouterConfig
export type AutoSelectionExplanation =
  | { outcome: 'ineligible'; reason: 'DISABLED' | 'CONSENT_MISSING' | 'NOT_AUTO' }
  | { outcome: 'none'; reason: 'NO_ELIGIBLE_CANDIDATE'; count: 0 }
  | {
      outcome: 'single'
      reason: 'SINGLE_ELIGIBLE_CANDIDATE'
      count: 1
      candidate: UserDecisionRouterCandidate
    }
  | {
      outcome: 'ambiguous'
      reason: 'MULTIPLE_ELIGIBLE_CANDIDATES'
      count: number
    }

export function explainUserDecisionRouterAutoSelection(
  config: unknown,
  capValidCandidates?: readonly UserDecisionRouterCandidate[],
): AutoSelectionExplanation

export type InstallStateDecisionRouterRecord = {
  schema_version: 1
  provider: string
  egress_consent: boolean
}

export function projectDecisionRouterInstallState(
  userConfig: unknown,
): InstallStateDecisionRouterRecord

export function diffDecisionRouterSurfaces(
  userConfig: unknown,
  installStateRecord: unknown,
): {
  expected: InstallStateDecisionRouterRecord
  actual: InstallStateDecisionRouterRecord
  differences: Array<{ field: string; installState: unknown; userConfig: unknown }>
}

export function serializeUserDecisionRouterConfig(config: unknown): string
export function migrateUserDecisionRouterConfig(value: unknown): UserDecisionRouterConfig
export function updateUserDecisionRouterConfig(
  config: unknown,
  update: unknown,
): UserDecisionRouterConfig
export function isUserDecisionRouterEnabled(config: unknown): boolean
export function isValidDecisionRouterModelId(model: unknown): boolean
export function isKnownDecisionRouterCandidate(value: unknown): boolean
export function normalizeDecisionProviderId(provider: string): string
export function resolveUserDecisionRouterCandidate(
  config: unknown,
  capValidCandidates?: readonly UserDecisionRouterCandidate[],
): UserDecisionRouterCandidate | null
export type DecisionEgressState =
  | {
      mode: 'off'
      reason:
        | 'DISABLED'
        | 'LOCAL_SELECTION'
        | 'CONSENT_MISSING'
        | 'NO_ELIGIBLE_CANDIDATE'
        | 'AMBIGUOUS_CANDIDATES'
      candidates: number
    }
  | {
      mode: 'opt-in'
      reason: 'EXPLICIT_OPT_IN'
      provider: string
      candidate: UserDecisionRouterCandidate
    }
export function resolveDecisionEgress(
  config: unknown,
  capEligibleCandidates?: readonly UserDecisionRouterCandidate[],
): DecisionEgressState
export function readUserDecisionRouterConfig(options?: {
  env?: Readonly<Record<string, string | undefined>>
}): UserDecisionRouterConfig
export function writeUserDecisionRouterConfig(
  config: unknown,
  options?: { env?: Readonly<Record<string, string | undefined>> },
): string
