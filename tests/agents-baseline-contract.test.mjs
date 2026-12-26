import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { logicalLineCount } from '../scripts/build-agents-md.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const generated = read('../AGENTS.md')
const globalArtifact = read('../AGENTS.global.md')
const returnContract = read('../src/instructions/agent-return-format.instructions.md')
// Council agreement/confidence precision moved out of the always-on Zeus prompt into the
// council-agora skill reference (prompt-budget fix). The assertions below pin the same rules
// in their new single source of truth, so no guarantee is lost by the routing change.
const councilSynthesis = read(
  '../src/skills/council-agora/references/council-synthesis-protocol.md',
)
const longRuns = read('../src/skills/agent-coordination/references/auto-continue.md')
const zeusPrompt = read('../src/agents/zeus.md')
const aphroditePrompt = read('../src/agents/aphrodite.md')

test('generated artifacts stay inside the beta-10 carved byte budget', () => {
  const bytes = Buffer.byteLength(generated, 'utf8')
  assert.ok(bytes < 4_000, `project AGENTS.md is ${bytes} bytes (carved, want < 4KB)`)
  const globalBytes = Buffer.byteLength(globalArtifact, 'utf8')
  assert.ok(globalBytes < 14_000, `AGENTS.global.md is ${globalBytes} bytes (want < 14KB)`)
  // The stale double-copy baseline was ~23.4KB across both artifacts.
  assert.ok(
    bytes + globalBytes < 16_000,
    `combined artifact payload is ${bytes + globalBytes} bytes (was ~23.4KB duplicated)`,
  )
})

test('generated line counts use LF boundaries without assuming a final newline', () => {
  assert.equal(logicalLineCount('one\ntwo\n'), 2)
  assert.equal(logicalLineCount('one\ntwo'), 2)
  assert.equal(logicalLineCount('one'), 1)
  assert.equal(logicalLineCount(''), 0)
  assert.equal(logicalLineCount(generated), 36)
  assert.equal(logicalLineCount(globalArtifact), 125)
  assert.ok(globalArtifact.includes('## Accessible Communication Policy'))
})

test('the shared agent return contract renders the universal evidence quality gate', () => {
  assert.match(returnContract, /Check each result against the request before you hand it back/)
  assert.match(globalArtifact, /Check each result against the request before you hand it back/)
  assert.match(returnContract, /remove unrelated work, unsupported claims and filler/)
})

test('Zeus can call the least-privilege Pantheon vision tool for diagnostics', () => {
  assert.match(zeusPrompt, /pantheon-vision:\s*\[vision_describe\]/)
  assert.doesNotMatch(zeusPrompt, /pantheon-vision:\s*all/)
  assert.match(zeusPrompt, /vision_describe:\s*allow/)
  assert.match(aphroditePrompt, /vision_describe:\s*allow/)
})

test('council agreement is derived from visible responses, not first-round guesses', () => {
  assert.match(
    councilSynthesis,
    /dispatch in parallel when the observed tool\/runtime supports it/i,
  )
  assert.match(councilSynthesis, /synchronous or sequential dispatch is also valid/i)
  assert.match(
    councilSynthesis,
    /first-round prompts independent[\s\S]*do not include other specialists' responses/i,
  )
  assert.match(councilSynthesis, /Zeus groups their actual substantive positions by issue/i)
  assert.match(
    councilSynthesis,
    /agreement from those positions, not from speculative or self-reported `agreement_signals`/i,
  )
  assert.match(councilSynthesis, /agreement_rate = agreeing_pairs \/ total_comparable_pairs/i)
  assert.match(councilSynthesis, /n\*\(n-1\)\/2/i)
  assert.match(councilSynthesis, /every unordered pair of specialists/i)
  assert.match(
    councilSynthesis,
    /a pair agrees only when its substantive positions[\s\S]*compatible/i,
  )
  assert.match(councilSynthesis, /unanimity is 100%, all pairs in divergence is 0%/i)
  assert.match(councilSynthesis, /exclude issues with fewer than two comparable positions/i)
  assert.match(
    councilSynthesis,
    /denominator is zero[\s\S]*indeterminate[\s\S]*(?:never|do not)[\s\S]*trigger rebuttal/i,
  )
  // Contract change (council protocol v2): `agreement_rate` is descriptive only. The old
  // "below 50%" gate measured harmony, so a unanimous panel of unverified assertions could
  // never be challenged. The gate is now a factual conflict, which escalates regardless of
  // how many positions agree.
  assert.match(
    councilSynthesis,
    /`agreement_rate` is a descriptive statistic in the synthesis, never the decision gate/i,
  )
  assert.match(
    councilSynthesis,
    /factual conflict between two positions MUST escalate to a rebuttal round \*\*regardless of how many positions agree\*\*/i,
  )
  assert.doesNotMatch(councilSynthesis, /below 50%/i)
  // One vote per underlying model, not per agent.
  assert.match(councilSynthesis, /count votes per underlying model, not per agent/i)
  assert.match(councilSynthesis, /prefer positions whose model differs from the judge's/i)
  assert.match(councilSynthesis, /suggested_model/i)
  // A rebuttal must carry new evidence; restatement and agreement contribute nothing.
  assert.match(councilSynthesis, /every rebuttal must carry \*\*new evidence\*\*/i)
  assert.match(councilSynthesis, /what evidence would change my position/i)
  assert.match(councilSynthesis, /agreement without a new fact is explicitly not consensus/i)
  // The judge does not participate; evidence weight outranks assertion, then the user.
  assert.match(councilSynthesis, /Zeus is the judge and not a participant/i)
  assert.match(councilSynthesis, /evidence weight[^.]*beat assertions/i)
  assert.match(councilSynthesis, /when still tied, escalate to the user/i)
  assert.match(councilSynthesis, /recorded dissent[^.]*contradicting `#seq`/i)
  // The council's own success metric.
  assert.match(councilSynthesis, /whether the rebuttal changed any position/i)
  assert.match(councilSynthesis, /verification rather than deliberation/i)
  assert.match(councilSynthesis, /1 specialist \+ 1 verifier/i)
  assert.match(councilSynthesis, /divergences[\s\S]*attribute each side to its agent/i)
  assert.match(
    councilSynthesis,
    /consensus and agreements are derived by Zeus from compared substantive positions/i,
  )
  assert.doesNotMatch(councilSynthesis, /first-round specialists are dispatched in parallel/i)

  assert.match(returnContract, /Omit `agreement_signals` or write `none` in the first round/i)
  assert.match(returnContract, /whether dispatch is parallel or synchronous\/sequential/i)
  assert.match(returnContract, /without peer responses/i)
  assert.doesNotMatch(returnContract, /First-round dispatches run in parallel/i)
  assert.match(returnContract, /never speculate or self-reference/i)
  assert.match(returnContract, /count alone as evidence or proof of confidence/i)
  assert.match(
    returnContract,
    /Equal self-reported counts[\s\S]*do not by themselves prove fabrication/i,
  )
})

test('context compression relies on native compaction and explicit checkpoints', () => {
  assert.match(longRuns, /native compaction/i)
  assert.match(longRuns, /only when the user asks/i)
  assert.match(longRuns, /context_save/)
  assert.match(longRuns, /context_get/)
  assert.doesNotMatch(longRuns, /compress-inline\.py|execute_code_script|priority scoring/i)

  for (const agent of ['aphrodite', 'demeter', 'brontes']) {
    const source = read(`../src/agents/${agent}.md`)
    assert.doesNotMatch(source, /compress-inline\.py|Inline Compression/)
  }
})
