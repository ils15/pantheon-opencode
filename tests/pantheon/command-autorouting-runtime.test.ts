/**
 * Runtime wiring tests for command autorouting (PR15 classifier, wired).
 *
 * The classifier (`suggestCommandForPrompt`) is consumed at the existing
 * prompt seam: `applyDecisionRouterToPrompt` calls
 * `applyCommandSuggestionToPrompt`, which appends ONE advisory line when the
 * classifier suggests and appends NOTHING (byte-identical prompt) on abstain
 * or kill-switch-off. Suggestions never dispatch (`autoDispatch: false`) and
 * council intent keeps suggesting `/pantheon` itself.
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeUserDecisionRouterConfig } from '../../scripts/install/decision-router-config.mjs'
import {
  COMMAND_AUTOSUGGEST_ENV,
  type CommandAutoroutingOptions,
} from '../../src/pantheon/command-autorouting.ts'
import {
  applyCommandSuggestionToPrompt,
  applyDecisionRouterToPrompt,
} from '../../src/pantheon/local-decision-prompt.ts'
import { clearLocalDecisionPolicyCache } from '../../src/pantheon/local-orchestration.ts'

const AUDIT_PROMPT =
  'Please audit the security of this repository and run a security review for OWASP vulnerabilities'
const COUNCIL_PROMPT =
  'Ask zeus and the council: multiple perspectives on this architecture trade-off'
const TEAMWORK_PROMPT =
  'Use teamwork: run parallel specialists on frontend, backend and database together'
const FORGE_PROMPT = 'Forge a custom specialist agent for our GeoServer stack'
const NO_SIGNAL_PROMPT = 'fix the typo in the README'
const PT_AUDIT_PROMPT = 'me ajuda a auditar a segurança desse repo'

function testSuggestAppendsOneAdvisoryLine(): void {
  const prompt = { text: AUDIT_PROMPT }
  const suggestion = applyCommandSuggestionToPrompt(prompt, AUDIT_PROMPT)
  assert.ok(suggestion, 'clear single-domain prompt must suggest')
  assert.equal(suggestion.decision, 'suggest')
  assert.equal(suggestion.command, '/pantheon-audit')
  assert.equal(suggestion.autoDispatch, false, 'appended advice must never dispatch')
  assert.ok(prompt.text.startsWith(AUDIT_PROMPT), 'original prompt text is preserved verbatim')
  const appended = prompt.text.slice(AUDIT_PROMPT.length)
  assert.ok(appended.startsWith('\n'), 'guidance is appended after the user text')
  assert.ok(!appended.trim().includes('\n'), 'guidance must be exactly one line')
  assert.ok(appended.includes('pantheon-command-suggestion:v1'), 'guidance carries the marker')
  assert.ok(appended.includes('/pantheon-audit'))
  assert.ok(/never/i.test(appended) && /dispatch/i.test(appended), 'line states advisory-only')
}

function testAppendIsIdempotent(): void {
  const prompt = { text: AUDIT_PROMPT }
  applyCommandSuggestionToPrompt(prompt, AUDIT_PROMPT)
  const afterFirst = prompt.text
  const second = applyCommandSuggestionToPrompt(prompt, AUDIT_PROMPT)
  assert.equal(prompt.text, afterFirst, 'second application must not duplicate the guidance')
  assert.equal(
    prompt.text.split('pantheon-command-suggestion:v1').length - 1,
    1,
    'marker appears exactly once',
  )
  // The suggestion is still reported even when the line was already present.
  assert.equal(second?.command, '/pantheon-audit')
}

function testAbstainAppendsNothingByteIdentical(): void {
  for (const text of [NO_SIGNAL_PROMPT, '   ', AUDIT_PROMPT]) {
    const prompt = { text }
    const options: CommandAutoroutingOptions = text === AUDIT_PROMPT ? { autoSuggest: false } : {}
    const suggestion = applyCommandSuggestionToPrompt(prompt, text, options)
    assert.equal(
      suggestion,
      null,
      `abstaining prompt must not append or report: ${JSON.stringify(text)}`,
    )
    assert.equal(prompt.text, text, 'abstain leaves the prompt byte-identical')
  }
}

function testKillSwitchAppendsNothingEvenForOverrides(): void {
  for (const value of ['0', 'false', 'off', 'no']) {
    const prompt = { text: 'council mode: should we choose postgres or sqlite?' }
    const suggestion = applyCommandSuggestionToPrompt(prompt, prompt.text, {
      env: { [COMMAND_AUTOSUGGEST_ENV]: value },
    })
    assert.equal(suggestion, null, `kill-switch value ${value} must disable even overrides`)
    assert.equal(prompt.text, 'council mode: should we choose postgres or sqlite?')
  }
}

function testCouncilIntentIsNeverReplaced(): void {
  const prompt = { text: COUNCIL_PROMPT }
  const suggestion = applyCommandSuggestionToPrompt(prompt, COUNCIL_PROMPT)
  assert.equal(suggestion?.command, '/pantheon', 'council intent suggests /pantheon itself')
  assert.ok(prompt.text.includes('/pantheon'))
  assert.ok(
    !prompt.text.slice(COUNCIL_PROMPT.length).includes('/pantheon-audit'),
    'council prompt must not be routed to a competing command',
  )
}

function testTeamworkHintStillAppendsAdvisoryLine(): void {
  const prompt = { text: TEAMWORK_PROMPT }
  const suggestion = applyCommandSuggestionToPrompt(prompt, TEAMWORK_PROMPT)
  assert.equal(suggestion?.decision, 'suggest')
  assert.equal(suggestion?.command, null, 'teamwork stays a tier hint in the classifier')
  assert.equal(suggestion?.councilTierHint, 'teamwork')
  const appended = prompt.text.slice(TEAMWORK_PROMPT.length)
  assert.ok(appended.includes('pantheon-command-suggestion:v1'))
  assert.ok(/teamwork/i.test(appended), 'hint line names the teamwork tier')
}

function testPtBrSuggestAppendsLineAndKillSwitchSuppresses(): void {
  const prompt = { text: PT_AUDIT_PROMPT }
  const suggestion = applyCommandSuggestionToPrompt(prompt, PT_AUDIT_PROMPT)
  assert.ok(suggestion, 'PT audit prompt must suggest after PT-BR signals')
  assert.equal(suggestion.decision, 'suggest')
  assert.equal(suggestion.command, '/pantheon-audit')
  assert.equal(suggestion.autoDispatch, false, 'PT advisory must never dispatch')
  assert.ok(prompt.text.startsWith(PT_AUDIT_PROMPT), 'original PT prompt text is preserved')
  const appended = prompt.text.slice(PT_AUDIT_PROMPT.length)
  assert.ok(appended.startsWith('\n'), 'guidance is appended after the user text')
  assert.ok(!appended.trim().includes('\n'), 'guidance must be exactly one line')
  assert.ok(appended.includes('pantheon-command-suggestion:v1'), 'guidance carries the marker')
  assert.ok(appended.includes('/pantheon-audit'))

  // Differential now visible for PT: kill-switch off suppresses the baseline.
  const suppressed = { text: PT_AUDIT_PROMPT }
  const off = applyCommandSuggestionToPrompt(suppressed, PT_AUDIT_PROMPT, {
    env: { [COMMAND_AUTOSUGGEST_ENV]: '0' },
  })
  assert.equal(off, null, 'kill-switch must suppress the PT suggestion')
  assert.equal(suppressed.text, PT_AUDIT_PROMPT, 'kill-switch leaves the prompt byte-identical')
}

function testForgeLineCarriesConfirmationRequirement(): void {
  const prompt = { text: FORGE_PROMPT }
  const suggestion = applyCommandSuggestionToPrompt(prompt, FORGE_PROMPT)
  assert.equal(suggestion?.requiresConfirm, true)
  const appended = prompt.text.slice(FORGE_PROMPT.length)
  assert.ok(appended.includes('/pantheon-forge'))
  assert.ok(/confirmation/i.test(appended), 'forge line must demand explicit confirmation')
}

function testMalformedPromptsAreIgnored(): void {
  for (const bad of [null, undefined, 'text', 42, {}, { text: 42 }, { text: null }]) {
    assert.equal(
      applyCommandSuggestionToPrompt(bad, AUDIT_PROMPT),
      null,
      `malformed prompt must be ignored: ${JSON.stringify(bad)}`,
    )
  }
  const prompt = { text: AUDIT_PROMPT }
  assert.equal(applyCommandSuggestionToPrompt(prompt, 42 as unknown as string), null)
  assert.equal(prompt.text, AUDIT_PROMPT, 'malformed source text leaves prompt untouched')
}

// --- Integration through the production seam (applyDecisionRouterToPrompt) ---

interface TestEnvironment {
  root: string
  home: string
  config: string
  state: string
}

function sandbox(): TestEnvironment {
  const root = mkdtempSync(join(tmpdir(), 'pantheon-autosuggest-runtime-'))
  return {
    root,
    home: root,
    config: join(root, 'config'),
    state: join(root, 'state'),
  }
}

async function withEnvironment(
  environment: TestEnvironment,
  run: () => Promise<void>,
): Promise<void> {
  const keys = ['HOME', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME', COMMAND_AUTOSUGGEST_ENV]
  const previous = new Map<string, string | undefined>(keys.map((key) => [key, process.env[key]]))
  process.env.HOME = environment.home
  process.env.XDG_CONFIG_HOME = environment.config
  process.env.XDG_STATE_HOME = environment.state
  delete process.env[COMMAND_AUTOSUGGEST_ENV]
  clearLocalDecisionPolicyCache()
  try {
    await run()
  } finally {
    clearLocalDecisionPolicyCache()
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(environment.root, { recursive: true, force: true })
  }
}

function writeRouterConfig(enabled: boolean): void {
  writeUserDecisionRouterConfig({
    schema_version: 2,
    enabled,
    selection: { mode: 'explicit', provider: 'opencode-console-jev', model: 'jev-1.13-free' },
    egress_consent: true,
    enabled_candidates: [{ provider: 'opencode-console-jev', model: 'jev-1.13-free' }],
  })
}

async function testSeamAppendsSuggestionAndExposesField(): Promise<void> {
  const environment = sandbox()
  await withEnvironment(environment, async () => {
    writeRouterConfig(true)
    const admission = {
      sessionID: 'ses-autosuggest',
      messageID: 'msg-autosuggest',
      prompt: { text: AUDIT_PROMPT },
    }
    const applied = await applyDecisionRouterToPrompt(admission)
    assert.equal(applied.commandSuggestion?.decision, 'suggest')
    assert.equal(applied.commandSuggestion?.command, '/pantheon-audit')
    assert.equal(applied.commandSuggestion?.autoDispatch, false)
    assert.ok(admission.prompt.text.startsWith(AUDIT_PROMPT))
    assert.ok(admission.prompt.text.includes('pantheon-command-suggestion:v1'))
  })
}

async function testSeamKillSwitchOffIsByteIdentical(): Promise<void> {
  const environment = sandbox()
  await withEnvironment(environment, async () => {
    writeRouterConfig(true)
    // Production path consults the real env: no options are injected here.
    process.env[COMMAND_AUTOSUGGEST_ENV] = '0'
    const admission = {
      sessionID: 'ses-autosuggest-off',
      messageID: 'msg-autosuggest-off',
      prompt: { text: AUDIT_PROMPT },
    }
    const applied = await applyDecisionRouterToPrompt(admission)
    assert.equal(applied.commandSuggestion, undefined)
    assert.equal(admission.prompt.text, AUDIT_PROMPT, 'kill-switch off appends nothing')
  })
}

async function testSeamAbstainIsByteIdentical(): Promise<void> {
  const environment = sandbox()
  await withEnvironment(environment, async () => {
    writeRouterConfig(true)
    const admission = {
      sessionID: 'ses-autosuggest-abstain',
      messageID: 'msg-autosuggest-abstain',
      prompt: { text: NO_SIGNAL_PROMPT },
    }
    const applied = await applyDecisionRouterToPrompt(admission)
    assert.equal(applied.commandSuggestion, undefined)
    assert.equal(admission.prompt.text, NO_SIGNAL_PROMPT)
  })
}

async function testSeamInactiveDecisionAppendsNothing(): Promise<void> {
  const environment = sandbox()
  await withEnvironment(environment, async () => {
    writeRouterConfig(false)
    const admission = {
      sessionID: 'ses-autosuggest-inactive',
      messageID: 'msg-autosuggest-inactive',
      prompt: { text: AUDIT_PROMPT },
    }
    const applied = await applyDecisionRouterToPrompt(admission)
    assert.equal(applied.commandSuggestion, undefined)
    assert.equal(
      admission.prompt.text,
      AUDIT_PROMPT,
      'an inactive decision router must not mutate the prompt (mirrors interview guidance)',
    )
  })
}

testSuggestAppendsOneAdvisoryLine()
testAppendIsIdempotent()
testAbstainAppendsNothingByteIdentical()
testKillSwitchAppendsNothingEvenForOverrides()
testCouncilIntentIsNeverReplaced()
testTeamworkHintStillAppendsAdvisoryLine()
testForgeLineCarriesConfirmationRequirement()
testPtBrSuggestAppendsLineAndKillSwitchSuppresses()
testMalformedPromptsAreIgnored()
await testSeamAppendsSuggestionAndExposesField()
await testSeamKillSwitchOffIsByteIdentical()
await testSeamAbstainIsByteIdentical()
await testSeamInactiveDecisionAppendsNothing()

console.log('command autorouting runtime tests passed')
