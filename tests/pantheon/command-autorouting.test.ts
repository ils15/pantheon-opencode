import { strict as assert } from 'node:assert'
import {
  COMMAND_AUTOSUGGEST_ENV,
  COMMAND_USAGE_MAX_DISTINCT_KEYS,
  type CommandAutoroutingSuggestion,
  getCommandUsageCounts,
  isCommandAutosuggestEnabled,
  recordCommandInvocation,
  resetCommandUsageCounts,
  suggestCommandForPrompt,
} from '../../src/pantheon/command-autorouting.ts'

const AUDIT_PROMPT =
  'Please audit the security of this repository and run a security review for OWASP vulnerabilities'
const DEEPWORK_PROMPT =
  'This is a multi-phase migration spanning multiple sessions; run it as deepwork with checkpoints'
const FOCUS_PROMPT =
  'Pin this goal for this conversation only: stay focused on the JWT auth slice for this session'
const FORGE_PROMPT = 'Forge a custom specialist agent for our GeoServer stack'
const COUNCIL_PROMPT =
  'Ask zeus and the council: multiple perspectives on this architecture trade-off'
const TEAMWORK_PROMPT =
  'Use teamwork: run parallel specialists on frontend, backend and database together'
const PT_AUDIT_PROMPT = 'me ajuda a auditar a segurança desse repo'
const PT_AMBIGUOUS_PROMPT =
  'auditar a segurança desse repo e rodar como refatoração completa em várias etapas'
const PT_NO_SIGNAL_PROMPT = 'corrige o typo no README'

function assertNeverDispatches(suggestion: CommandAutoroutingSuggestion): void {
  assert.equal(suggestion.autoDispatch, false, 'suggestion must never auto-dispatch')
  assert.equal(suggestion.schemaVersion, 1)
  assert.ok(suggestion.policyVersion.length > 0)
  assert.ok(suggestion.reasons.length > 0, 'every suggestion carries reasons')
}

function testGoldenClearSingleDomainSuggestions(): void {
  const audit = suggestCommandForPrompt(AUDIT_PROMPT)
  assertNeverDispatches(audit)
  assert.equal(audit.decision, 'suggest')
  assert.equal(audit.command, '/pantheon-audit')
  assert.ok(audit.confidence >= 0.7, `audit confidence ${audit.confidence}`)

  const deepwork = suggestCommandForPrompt(DEEPWORK_PROMPT)
  assertNeverDispatches(deepwork)
  assert.equal(deepwork.decision, 'suggest')
  assert.equal(deepwork.command, '/pantheon-deepwork')

  const council = suggestCommandForPrompt(COUNCIL_PROMPT)
  assertNeverDispatches(council)
  assert.equal(council.decision, 'suggest')
  // Council/Zeus intent suggests /pantheon itself — never a replacement.
  assert.equal(council.command, '/pantheon')
  assert.equal(council.councilTierHint, 'council')

  const teamwork = suggestCommandForPrompt(TEAMWORK_PROMPT)
  assertNeverDispatches(teamwork)
  assert.equal(teamwork.decision, 'suggest')
  // No /pantheon-teamwork command exists yet: teamwork is a tier hint only.
  assert.equal(teamwork.command, null)
  assert.equal(teamwork.councilTierHint, 'teamwork')
}

function testFocusProactiveHintAnnouncesNonDurablePin(): void {
  const focus = suggestCommandForPrompt(FOCUS_PROMPT)
  assertNeverDispatches(focus)
  assert.equal(focus.decision, 'suggest')
  assert.equal(focus.command, '/pantheon-focus')
  assert.equal(focus.pinScope, 'conversation-only-non-durable')
  assert.match(focus.notice ?? '', /conversation-only/i)
  assert.match(focus.notice ?? '', /non-durable/i)
  assert.equal(focus.requiresConfirm, false)
}

function testForgeProactiveHintRequiresConfirm(): void {
  const forge = suggestCommandForPrompt(FORGE_PROMPT)
  assertNeverDispatches(forge)
  assert.equal(forge.decision, 'suggest')
  assert.equal(forge.command, '/pantheon-forge')
  assert.equal(forge.requiresConfirm, true)
  assert.ok(
    forge.reasons.some((reason) => /explicit confirmation/i.test(reason)),
    'forge suggestion must tell the consumer to ask first',
  )
}

function testAmbiguousMultiSignalAbstainsWithTierUpData(): void {
  const ambiguous = suggestCommandForPrompt(
    'audit this security code and run it as a multi-phase deepwork plan with checkpoints',
  )
  assertNeverDispatches(ambiguous)
  assert.equal(ambiguous.decision, 'abstain')
  assert.equal(ambiguous.command, null)
  assert.equal(ambiguous.suggestTierUp, true)
}

function testLowConfidenceAndEmptyPromptsAbstain(): void {
  const noSignal = suggestCommandForPrompt('fix the typo in the README')
  assertNeverDispatches(noSignal)
  assert.equal(noSignal.decision, 'abstain')
  assert.equal(noSignal.command, null)
  assert.equal(noSignal.confidence, 0)
  assert.equal(noSignal.suggestTierUp, false)

  const empty = suggestCommandForPrompt('   ')
  assert.equal(empty.decision, 'abstain')
  assert.equal(empty.confidence, 0)
}

function testZeusAndCouncilIntentIsNeverReplaced(): void {
  for (const prompt of [
    COUNCIL_PROMPT,
    'zeus, gather the council to decide this architecture trade-off',
    'council mode: should we choose postgres or sqlite?',
  ]) {
    const suggestion = suggestCommandForPrompt(prompt)
    assertNeverDispatches(suggestion)
    assert.notEqual(
      suggestion.command,
      '/pantheon-audit',
      `council intent must not be replaced by audit: ${prompt}`,
    )
    if (suggestion.decision === 'suggest') {
      assert.equal(suggestion.command, '/pantheon', `council intent suggests /pantheon: ${prompt}`)
    }
  }

  // Council intent tangled with audit signals abstains instead of replacing.
  const tangled = suggestCommandForPrompt('zeus council security audit: audit this security code')
  assertNeverDispatches(tangled)
  assert.equal(tangled.decision, 'abstain')
  assert.equal(tangled.command, null)
}

function testKeywordOverridesBoostAndAreRecorded(): void {
  const plain = suggestCommandForPrompt(
    'should we choose postgres or sqlite for this architecture trade-off',
  )
  assertNeverDispatches(plain)

  const overridden = suggestCommandForPrompt(
    'council mode: should we choose postgres or sqlite for this architecture trade-off',
  )
  assertNeverDispatches(overridden)
  assert.equal(overridden.decision, 'suggest')
  assert.equal(overridden.command, '/pantheon')
  assert.deepEqual(overridden.overrideSignal, { kind: 'keyword-override', phrase: 'council mode' })
  assert.ok(
    overridden.confidence > plain.confidence,
    `override must boost confidence (${overridden.confidence} > ${plain.confidence})`,
  )

  const teamwork = suggestCommandForPrompt('teamwork on the frontend and backend slices')
  assert.deepEqual(teamwork.overrideSignal, { kind: 'keyword-override', phrase: 'teamwork' })
  assert.equal(teamwork.councilTierHint, 'teamwork')
  assert.equal(teamwork.autoDispatch, false, 'override still never dispatches')

  const massUlw = suggestCommandForPrompt('mass ulw on this refactor across all specialists')
  assert.deepEqual(massUlw.overrideSignal, { kind: 'keyword-override', phrase: 'mass ulw' })
  assert.equal(massUlw.councilTierHint, 'teamwork')
  assert.equal(massUlw.autoDispatch, false)
}

function testKillSwitchDisablesAllSuggestions(): void {
  // Default ON (unset), explicit spellings.
  assert.equal(isCommandAutosuggestEnabled({}), true)
  assert.equal(isCommandAutosuggestEnabled({ [COMMAND_AUTOSUGGEST_ENV]: '1' }), true)
  assert.equal(isCommandAutosuggestEnabled({ [COMMAND_AUTOSUGGEST_ENV]: 'true' }), true)
  assert.equal(isCommandAutosuggestEnabled({ [COMMAND_AUTOSUGGEST_ENV]: '0' }), false)
  assert.equal(isCommandAutosuggestEnabled({ [COMMAND_AUTOSUGGEST_ENV]: 'false' }), false)
  assert.equal(isCommandAutosuggestEnabled({ [COMMAND_AUTOSUGGEST_ENV]: 'off' }), false)

  const byEnv = suggestCommandForPrompt(AUDIT_PROMPT, {
    env: { [COMMAND_AUTOSUGGEST_ENV]: '0' },
  })
  assertNeverDispatches(byEnv)
  assert.equal(byEnv.decision, 'abstain')
  assert.equal(byEnv.command, null)
  assert.equal(byEnv.confidence, 0)
  assert.equal(byEnv.overrideSignal, null)

  // Even an explicit override phrase cannot suggest while switched off.
  const overriddenButOff = suggestCommandForPrompt('council mode', {
    env: { [COMMAND_AUTOSUGGEST_ENV]: 'off' },
  })
  assert.equal(overriddenButOff.decision, 'abstain')
  assert.equal(overriddenButOff.command, null)

  // Explicit option wins over env, both ways.
  const optionOff = suggestCommandForPrompt(AUDIT_PROMPT, {
    autoSuggest: false,
    env: { [COMMAND_AUTOSUGGEST_ENV]: '1' },
  })
  assert.equal(optionOff.decision, 'abstain')
  const optionOn = suggestCommandForPrompt(AUDIT_PROMPT, {
    autoSuggest: true,
    env: { [COMMAND_AUTOSUGGEST_ENV]: '0' },
  })
  assert.equal(optionOn.decision, 'suggest')
}

function testGateOpenAbstainsLikeLocalDecisionRouter(): void {
  const gated = suggestCommandForPrompt({
    prompt: AUDIT_PROMPT,
    gateStatus: 'human_approval_required',
  })
  assertNeverDispatches(gated)
  assert.equal(gated.decision, 'abstain')
  assert.equal(gated.command, null)
  assert.ok(gated.reasons.some((reason) => /gate/i.test(reason)))
}

function testFileAndRiskHintSignals(): void {
  const byFile = suggestCommandForPrompt({ prompt: 'check this', files: ['docs/SECURITY.md'] })
  assertNeverDispatches(byFile)
  assert.equal(byFile.decision, 'suggest')
  assert.equal(byFile.command, '/pantheon-audit')

  const byRiskHint = suggestCommandForPrompt({
    prompt: 'look over this change',
    riskHints: ['security-review'],
  })
  assert.equal(byRiskHint.decision, 'suggest')
  assert.equal(byRiskHint.command, '/pantheon-audit')
}

function testDeterministicAndPure(): void {
  const input = { prompt: AUDIT_PROMPT, files: ['src/index.ts'], riskHints: ['owasp'] }
  const snapshot = JSON.parse(JSON.stringify(input)) as typeof input
  const first = suggestCommandForPrompt(input)
  const second = suggestCommandForPrompt(input)
  assert.deepEqual(first, second)
  assert.deepEqual(input, snapshot, 'input must not be mutated')
}

function testInvalidInputAbstains(): void {
  const invalid = suggestCommandForPrompt(null as unknown as string)
  assertNeverDispatches(invalid)
  assert.equal(invalid.decision, 'abstain')
  assert.equal(invalid.command, null)
  assert.equal(invalid.confidence, 0)
  assert.equal(invalid.autoDispatch, false)
}

function testUsageCounterCountsCanonicalNamesOnlyAndStaysBounded(): void {
  resetCommandUsageCounts()
  recordCommandInvocation('pantheon-audit')
  recordCommandInvocation('/pantheon-audit')
  // Alias invocations resolve to the canonical name, never a separate series.
  recordCommandInvocation('teamwork')
  recordCommandInvocation('pantheon-teamwork')
  const counts = getCommandUsageCounts()
  assert.equal(counts['pantheon-audit'], 2)
  assert.equal(counts['pantheon-teamwork'], 2, 'alias /teamwork counts as pantheon-teamwork')
  assert.equal(counts.teamwork, undefined, 'alias name must not become its own key')

  // Args / prompt text are never stored: anything that is not a bare command
  // token is ignored outright, so secrets in arguments cannot enter the counter.
  recordCommandInvocation('audit the security of this repo with secret prompt text')
  recordCommandInvocation('pantheon-audit --some-secret-arg')
  recordCommandInvocation('')
  recordCommandInvocation(42)
  recordCommandInvocation(null)
  const serialized = JSON.stringify(getCommandUsageCounts())
  assert.ok(!serialized.includes('secret'), 'counter must never serialize prompt/argument text')
  assert.equal(getCommandUsageCounts()['pantheon-audit'], 2)

  // The getter returns a snapshot: mutating it must not poison the counter.
  const snapshot = getCommandUsageCounts()
  try {
    ;(snapshot as Record<string, number>)['pantheon-audit'] = 999
  } catch {
    // Frozen snapshot throws in strict mode; either way the counter is intact.
  }
  assert.equal(getCommandUsageCounts()['pantheon-audit'], 2)

  // Bounded distinct keys: new keys past the cap are dropped, existing keys
  // keep counting.
  resetCommandUsageCounts()
  for (let i = 0; i < COMMAND_USAGE_MAX_DISTINCT_KEYS + 10; i += 1) {
    recordCommandInvocation(`cmd-${i}`)
  }
  assert.ok(
    Object.keys(getCommandUsageCounts()).length <= COMMAND_USAGE_MAX_DISTINCT_KEYS,
    'distinct keys must stay bounded',
  )
  recordCommandInvocation('cmd-0')
  assert.equal(getCommandUsageCounts()['cmd-0'], 2, 'existing keys still count at the cap')
  resetCommandUsageCounts()
  assert.deepEqual(getCommandUsageCounts(), {})
}

testGoldenClearSingleDomainSuggestions()
testFocusProactiveHintAnnouncesNonDurablePin()
testForgeProactiveHintRequiresConfirm()
testAmbiguousMultiSignalAbstainsWithTierUpData()
testLowConfidenceAndEmptyPromptsAbstain()
testZeusAndCouncilIntentIsNeverReplaced()
testKeywordOverridesBoostAndAreRecorded()
testKillSwitchDisablesAllSuggestions()
testGateOpenAbstainsLikeLocalDecisionRouter()
testFileAndRiskHintSignals()
testDeterministicAndPure()
testInvalidInputAbstains()
testUsageCounterCountsCanonicalNamesOnlyAndStaysBounded()

function testPtBrAuditPromptSuggestsAudit(): void {
  // Exact manual-validation prompt: accent-folded PT signals must suggest the
  // same command as the EN equivalent (auditar + seguranca = 2 hits).
  const audit = suggestCommandForPrompt(PT_AUDIT_PROMPT)
  assertNeverDispatches(audit)
  assert.equal(audit.decision, 'suggest')
  assert.equal(audit.command, '/pantheon-audit')
  assert.ok(audit.confidence >= 0.7, `PT audit confidence ${audit.confidence}`)

  const full = suggestCommandForPrompt(
    'auditar a segurança do repositório e revisar vulnerabilidades',
  )
  assert.equal(full.decision, 'suggest')
  assert.equal(full.command, '/pantheon-audit')
}

function testPtBrAmbiguousAbstainsWithTierUpData(): void {
  const ambiguous = suggestCommandForPrompt(PT_AMBIGUOUS_PROMPT)
  assertNeverDispatches(ambiguous)
  assert.equal(ambiguous.decision, 'abstain')
  assert.equal(ambiguous.command, null)
  assert.equal(ambiguous.suggestTierUp, true)
}

function testPtBrNoSignalAbstains(): void {
  const noSignal = suggestCommandForPrompt(PT_NO_SIGNAL_PROMPT)
  assertNeverDispatches(noSignal)
  assert.equal(noSignal.decision, 'abstain')
  assert.equal(noSignal.command, null)
  assert.equal(noSignal.confidence, 0)
  assert.equal(noSignal.suggestTierUp, false)
}

function testPtBrDomainSignals(): void {
  const focus = suggestCommandForPrompt('manter foco na sessão: focar só no slice de auth')
  assert.equal(focus.decision, 'suggest')
  assert.equal(focus.command, '/pantheon-focus')
  assert.equal(focus.pinScope, 'conversation-only-non-durable')

  const forge = suggestCommandForPrompt(
    'quero criar um novo agente especialista para o nosso stack GeoServer',
  )
  assert.equal(forge.decision, 'suggest')
  assert.equal(forge.command, '/pantheon-forge')
  assert.equal(forge.requiresConfirm, true)

  const deepwork = suggestCommandForPrompt('projeto grande de migração completa em várias etapas')
  assert.equal(deepwork.decision, 'suggest')
  assert.equal(deepwork.command, '/pantheon-deepwork')

  const council = suggestCommandForPrompt(
    'quero debater com o conselho uma decisão colegiada sobre a arquitetura',
  )
  assert.equal(council.decision, 'suggest')
  assert.equal(council.command, '/pantheon')
  assert.equal(council.councilTierHint, 'council')

  const teamwork = suggestCommandForPrompt(
    'vamos trabalhar em equipe com um time de agentes em paralelo',
  )
  assert.equal(teamwork.decision, 'suggest')
  assert.equal(teamwork.command, null)
  assert.equal(teamwork.councilTierHint, 'teamwork')

  // Kill-switch now produces a visible differential for PT prompts too.
  const off = suggestCommandForPrompt(PT_AUDIT_PROMPT, {
    env: { [COMMAND_AUTOSUGGEST_ENV]: '0' },
  })
  assert.equal(off.decision, 'abstain')
  assert.equal(off.command, null)
}

testPtBrAuditPromptSuggestsAudit()
testPtBrAmbiguousAbstainsWithTierUpData()
testPtBrNoSignalAbstains()
testPtBrDomainSignals()

console.log('command autorouting tests passed')
