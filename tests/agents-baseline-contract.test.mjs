import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  generateAgentPrompt,
  logicalLineCount,
  readInstructions,
} from '../scripts/build-agents-md.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const generated = read('../AGENTS.md')
const globalArtifact = read('../AGENTS.global.md')
const antiStall = read('../src/instructions/zeus-anti-stall.instructions.md')
const timeoutRetry = read('../src/instructions/zeus-timeout-retry.instructions.md')
const returnContract = read('../src/instructions/agent-return-format.instructions.md')
// Council agreement/confidence precision moved out of the always-on Zeus prompt into the
// council-agora skill reference (prompt-budget fix). The assertions below pin the same rules
// in their new single source of truth, so no guarantee is lost by the routing change.
const councilSynthesis = read(
  '../src/skills/council-agora/references/council-synthesis-protocol.md',
)
const councilAlwaysOn = read('../src/instructions/zeus-council-synthesis.instructions.md')
const routing = read('../src/routing.yml')
const subtaskPrompt = read('../prompts/subtask.prompt.md')
const contextCompression = read('../src/skills/context-compression/SKILL.md')
const zeusPrompt = read('../src/agents/zeus.md')
const aphroditePrompt = read('../src/agents/aphrodite.md')

function instructionBody(source) {
  return source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
}

test('language standards remain available only in their matching agent prompts', () => {
  const instructions = readInstructions()
  const brontes = generateAgentPrompt('brontes', read('../src/agents/brontes.md'), instructions)
  const aphrodite = generateAgentPrompt(
    'aphrodite',
    read('../src/agents/aphrodite.md'),
    instructions,
  )
  assert.ok(
    brontes.includes(
      instructionBody(read('../src/instructions/backend-standards.instructions.md')),
    ),
  )
  assert.ok(
    aphrodite.includes(
      instructionBody(read('../src/instructions/frontend-standards.instructions.md')),
    ),
  )
  assert.ok(!generated.includes('Backend Development Standards (Brontes)'))
  assert.ok(!generated.includes('Frontend Development Standards (Aphrodite)'))
  assert.ok(!globalArtifact.includes('Backend Development Standards (Brontes)'))
  assert.ok(!globalArtifact.includes('Frontend Development Standards (Aphrodite)'))
})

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
  assert.match(returnContract, /All agents check each result against the request and evidence/)
  assert.match(globalArtifact, /All agents check each result against the request and evidence/)
  assert.match(returnContract, /remove unrelated work, generic filler, unsupported claims/)
})

test('Zeus can call the least-privilege Pantheon vision tool for diagnostics', () => {
  assert.match(zeusPrompt, /pantheon-vision:\s*\[vision_describe\]/)
  assert.doesNotMatch(zeusPrompt, /pantheon-vision:\s*all/)
  assert.match(zeusPrompt, /vision_describe:\s*allow/)
  assert.match(aphroditePrompt, /vision_describe:\s*allow/)
})

test('Zeus forwards visual context to implementation agents without discarding unrelated work', () => {
  assert.match(zeusPrompt, /image|screenshot/i)
  assert.match(zeusPrompt, /vision_describe/)
  assert.match(zeusPrompt, /For UI work, delegate to @aphrodite and include the image reference/i)
  assert.match(zeusPrompt, /include[\s\S]*image[\s\S]*delegat/i)
  assert.match(zeusPrompt, /preserv[\s\S]*(?:unrelated|existing)[\s\S]*(?:change|work)/i)
  assert.match(zeusPrompt, /not[\s\S]*(?:authorize|permission)[\s\S]*delete/i)
  assert.match(aphroditePrompt, /supplied image\/screenshot/i)
  assert.match(aphroditePrompt, /preserve unrelated existing work/i)
})

test('delegation retry guidance uses one retry before protected fallbacks', () => {
  assert.match(routing, /background_delegation:[\s\S]*?retry_count:\s*1\b/)
  assert.match(antiStall, /at most one corrected retry per\s+agent\/task/i)
  assert.match(antiStall, /transient dispatch failure/i)
  assert.match(timeoutRetry, /one retry after the initial attempt/i)
  assert.doesNotMatch(timeoutRetry, /\b[2-9] retries\b/i)
  assert.match(timeoutRetry, /retry fails[\s\S]*fallback/i)
  assert.match(timeoutRetry, /fallbacks fail[\s\S]*escalat/i)
  assert.match(subtaskPrompt, /one retry after the initial attempt/i)
  assert.match(subtaskPrompt, /fallback[\s\S]*escalat/i)
})

test('subtask prompt preserves the canonical required return contract', () => {
  const requiredFields = [
    'files_changed',
    'summary',
    'tests',
    'coverage',
    'tokens',
    'status',
    'blockers',
  ]

  for (const field of requiredFields) {
    assert.match(returnContract, new RegExp(`\\*\\*${field}:\\*\\*`))
    assert.match(subtaskPrompt, new RegExp(`\\*\\*${field}:\\*\\*`))
  }

  const generatedSubtaskSummary = globalArtifact
    .split('## subtask_summary\n')[1]
    ?.split('\nFor investigation agents')[0]
  assert.ok(generatedSubtaskSummary, 'generated return contract must include its subtask summary')
  const generatedMemoryContextField = generatedSubtaskSummary
    .split('\n')
    .find((line) => line.startsWith('**memory_context:**'))
  assert.ok(generatedMemoryContextField, 'generated subtask summary must include memory_context')
  assert.match(generatedMemoryContextField, /"refs".*"takeaway"/)
  assert.match(generatedMemoryContextField, /optional only if memory affected/i)
  assert.match(generatedMemoryContextField, /non-sensitive.*no secrets.*copied memory/i)
  assert.match(
    generatedMemoryContextField,
    /only in this summary, not Apollo\/Athena or council formats/i,
  )
  assert.equal(
    (globalArtifact.match(/^\*\*memory_context:\*/gm) ?? []).length,
    1,
    'memory_context must be declared only under subtask_summary',
  )
  const subtaskMemoryContextField = subtaskPrompt
    .split('\n')
    .find((line) => line.startsWith('**memory_context:**'))
  assert.ok(subtaskMemoryContextField, 'subtask return contract must include memory_context')
  assert.ok(
    subtaskMemoryContextField.includes('(optional;'),
    'subtask memory_context must be optional',
  )
  assert.doesNotMatch(subtaskPrompt, /\*\*tokens:\*\*[^\n]*optional/i)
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

  // Progressive disclosure: the always-on body keeps the trigger, the fire-without-a-trigger
  // rules, the synthesis keys and the convergence tags, and names the resolvable on-demand file.
  assert.match(councilAlwaysOn, /INLINE COUNCIL SYNTHESIS/)
  assert.match(councilAlwaysOn, /`\[consensus\]`[\s\S]*`\[deadlock\]`/)
  assert.match(councilAlwaysOn, /consensus is a decision mechanism, never evidence/i)
  assert.match(councilAlwaysOn, /same-model agents are one vote/i)
  assert.match(councilAlwaysOn, /agreement without a new fact is not consensus/i)
  assert.match(councilAlwaysOn, /Domain Authority Precedence, then evidence weight/i)
  assert.match(councilAlwaysOn, /did the rebuttal change any position/i)
  assert.match(councilAlwaysOn, /`agreement_rate` descriptive only/i)
  assert.match(
    councilAlwaysOn,
    /src\/skills\/council-agora\/references\/council-synthesis-protocol\.md/,
    'the always-on body must point at a resolvable path, never a bare prose reference',
  )
  assert.doesNotMatch(
    councilAlwaysOn,
    /the source instruction file/i,
    'a pointer that names no file is the silent-degradation bug this routing replaced',
  )
  assert.ok(
    Buffer.byteLength(councilAlwaysOn, 'utf8') < 4_000,
    'the always-on council contract must stay minimal',
  )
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
  assert.match(contextCompression, /native compaction/i)
  assert.match(contextCompression, /only when the user asks/i)
  assert.match(contextCompression, /context_save/)
  assert.match(contextCompression, /context_get/)
  assert.doesNotMatch(
    contextCompression,
    /compress-inline\.py|execute_code_script|priority scoring/i,
  )

  for (const agent of ['aphrodite', 'demeter', 'brontes']) {
    const source = read(`../src/agents/${agent}.md`)
    assert.doesNotMatch(source, /compress-inline\.py|Inline Compression/)
  }
})
