/** Types and limits for the host's native Decisions API (`pantheon_jev_decide`). */
import type { Context } from '@opencode/plugin/promise/plugin'

export const NATIVE_DECISION_MAX_PROMPT_LENGTH = 12_000

type NativeDecisionGenerator = Context['experimental']['generate']['decisions']
export type NativeDecisionRequest = Parameters<NativeDecisionGenerator>[0]

export interface ResolvedNativeDecisionRoute {
  readonly model: NativeDecisionRequest['model']
  /** Who bills the call, shown with the answer. */
  readonly billing: string
}

const BILLING: Readonly<Record<string, string>> = Object.freeze({
  openrouter: 'OpenRouter',
  opencode: 'OpenCode Console',
  'opencode-go': 'OpenCode Go',
})

export function routeBilling(providerID: string): string {
  return BILLING[providerID] ?? 'Provider configured in OpenCode'
}
