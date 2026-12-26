/**
 * Where the decision model earns its place without anyone remembering to ask it.
 *
 * review-due.ts knows by the path and the text when a change surely needs a
 * review: stored data, an API, access. A change outside those rules can still be
 * risky (a price, a retry, a file that gets deleted), and no rule sees it. When
 * the user turned decisions on, that is the one question asked here, once per
 * request, just before the coordinator answers.
 *
 * What is sent: the names of the changed files and the changed lines, up to
 * {@link MAX_EXCERPT_CHARS} characters. A line that looks like a secret is left
 * out, and files that hold secrets only go by name.
 *
 * It can only add a review. Off, refused, out of money, slow or unsure all mean
 * the same: the change goes on as it would without it.
 *
 * @module jev-review-check
 */

import { type GatedNativeJevRuntime, runGatedNativeJevCall } from './jev-decision-tool.ts'
import { consumeJevDecisionResult, prepareJevDecisionRequest } from './jev-decisions.ts'
import { carriesSecret } from './jev-input.ts'
import type { ChangedFile } from './review-due.ts'

/** About 2,000 tokens: enough to judge a change, cheap enough to ask every time. */
export const MAX_EXCERPT_CHARS = 8_000
/** The user is waiting for the answer of the turn. */
const REVIEW_CHECK_TIMEOUT_MS = 8_000
/** Above the band where the model itself could not tell. */
const RISKY = 0.65

const SECRET_FILE =
  /(^|\/)\.env(\.|$)|\.(pem|key|p12|pfx|kdbx)$|(^|\/)(secrets?|credentials?)\.[^/]+$/i
const LEFT_OUT = '[line left out: it may hold a secret]'
const QUESTION = 'needs_review'

/** The changed lines, as sent: bounded and without what looks like a secret. */
export function excerptForReview(files: readonly ChangedFile[]): string {
  let text = ''
  for (const { path, diff } of files) {
    const lines = SECRET_FILE.test(path)
      ? ['[a file of secrets, not shown]']
      : diff
          .split('\n')
          .filter((line) => /^[+-](?![+-]{2} )/.test(line))
          .map((line) => (carriesSecret(line) ? line.slice(0, 1) + LEFT_OUT : line.slice(0, 300)))
    const part = `### ${path}\n${lines.join('\n')}\n`
    if (text.length + part.length > MAX_EXCERPT_CHARS) {
      text += `${part.slice(0, Math.max(0, MAX_EXCERPT_CHARS - text.length))}\n[cut]`
      break
    }
    text += part
  }
  return text
}

/** Whether the decision model sees a risk in the change. `false` whenever there is no clear yes. */
export type ReviewAdvisor = (sessionID: string, files: readonly ChangedFile[]) => Promise<boolean>

export function createReviewAdvisor(options: {
  readonly runtime: GatedNativeJevRuntime
  /** A message of the session: the host ties the permission question to it. */
  readonly messageOf: (sessionID: string) => string | undefined
}): ReviewAdvisor {
  return async (sessionID, files) => {
    const result = await runGatedNativeJevCall({
      sessionID,
      messageID: options.messageOf(sessionID),
      agent: 'zeus',
      runtime: options.runtime,
      label: 'review check',
      timeoutMs: REVIEW_CHECK_TIMEOUT_MS,
      prepare: (route) =>
        prepareJevDecisionRequest(route, {
          schemaVersion: 1,
          state:
            'A coding agent finished a change and is about to hand it over. Changed files and lines ' +
            `(+ added, - removed):\n\n${excerptForReview(files)}`,
          questions: [
            {
              type: 'predicate',
              name: QUESTION,
              instructions:
                'Should a second engineer read this change before it is used? Answer high only when a ' +
                'mistake in these lines could lose or corrupt data, charge or pay the wrong amount, let ' +
                'someone in, or break other code that depends on them. Answer low for texts, styles, ' +
                'layout, tests, new pages and small self-contained code.',
            },
          ],
        }),
    })
    if (!result.ok) return false
    const [answer] = consumeJevDecisionResult(result.call.response, result.call.request).answers
    return answer?.type === 'predicate' && (answer.probability ?? 0) > RISKY
  }
}
