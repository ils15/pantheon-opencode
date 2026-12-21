/**
 * bench/lib/eval-suite.mjs — Reproducible 12-case benchmark specification for
 * Issue #585 (cost, context, and quality per accepted delivery).
 *
 * Separates what is ALREADY executable with the current harness
 * (`bench/bin/bench.mjs`, `bench/lib/collector.mjs`, `src/pantheon/step-ledger.ts`)
 * from modalities and collectors that are PROPOSED only (no paid inference in CI).
 *
 * @module bench/lib/eval-suite
 */

export const EVAL_SCHEMA_VERSION = 1
export const BENCH_ISSUE = 585

export const TASK_GROUPS = Object.freeze([
  Object.freeze({
    id: 'backend-tests',
    label: 'Backend fixes & tests',
    description: 'Localized backend defect fixes verified by deterministic unit tests.',
    primaryQualityGate: 'targeted_unit_tests',
  }),
  Object.freeze({
    id: 'ui-a11y-errors',
    label: 'Responsive UI, accessibility & error states',
    description:
      'Responsive layout, keyboard/screen-reader accessibility, and error/empty/loading state verification.',
    primaryQualityGate: 'blind_visual_and_interaction_checks',
  }),
  Object.freeze({
    id: 'data-contracts-migration',
    label: 'Data integrity, contracts & reversible migration',
    description:
      'Cross-module schema contracts, reversible migrations, and atomic corruption-safe persistence.',
    primaryQualityGate: 'contract_and_reversibility_checks',
  }),
  Object.freeze({
    id: 'investigation-review',
    label: 'Investigation, planning & regression review',
    description:
      'Root-cause analysis, scoped implementation planning, and review of purposely seeded regressions.',
    primaryQualityGate: 'detection_and_false_block_rate',
  }),
])

export const MODALITIES = Object.freeze([
  Object.freeze({
    id: 'opencode-native',
    label: 'OpenCode native (no Pantheon plugin)',
    executionStatus: 'proposed',
    executableVia: null,
    description:
      'Baseline single-session OpenCode run with Pantheon plugin disabled. Requires a no-plugin sandbox flag in bench/bin/bench.mjs before live runs.',
  }),
  Object.freeze({
    id: 'direct-specialist',
    label: 'Direct specialist (single-agent Pantheon)',
    executionStatus: 'executable',
    executableVia: 'bench/bin/bench.mjs --paired --root-agent <specialist>',
    description:
      'Single Pantheon specialist root agent without delegation. Supported today by the paired runner (see bench/lib/paired-acceptance.mjs).',
  }),
  Object.freeze({
    id: 'coordinated',
    label: 'Coordinated flow (Zeus orchestration)',
    executionStatus: 'executable',
    executableVia: 'bench/bin/bench.mjs --paired --control-root-agent zeus',
    description:
      'Coordinated Pantheon flow with delegation and step-ledger tracking when steps are executed via execute_step / spawn_ephemeral.',
  }),
  Object.freeze({
    id: 'independent-review-ablation',
    label: 'Independent review ablation (isolated toggle)',
    executionStatus: 'proposed',
    executableVia: null,
    description:
      'Separate comparison holding model, base SHA, tools, and budget constant while toggling independent Themis review on/off.',
  }),
  Object.freeze({
    id: 'deep-planning-subset',
    label: 'Deep planning (eligible cases only)',
    executionStatus: 'proposed',
    executableVia: null,
    description:
      'Enabled only for cases marked deepPlanningEligible: true to avoid paying planning overhead on trivial localized fixes.',
  }),
  Object.freeze({
    id: 'multi-model-comparison',
    label: 'Multi-model comparison (deferred phase)',
    executionStatus: 'proposed',
    executableVia: null,
    description:
      'Run only after same-model baseline stabilizes; must record both modelRequested and modelObserved (#583).',
  }),
])

/**
 * Existing instrumentation reused vs concrete gaps identified before adding
 * new collection (Issue #585 objective).
 */
export const INSTRUMENTATION_INVENTORY = Object.freeze({
  reused: Object.freeze([
    {
      source: 'src/pantheon/step-ledger.ts',
      provides:
        'StepLedgerEntry.hops, tokensIn, tokensOut, verificationAttempts, verificationFailures and summarizeStepOrchestration().',
      executionStatus: 'executable',
      caveat:
        'tokensIn/tokensOut are null (never 0) when unreported, exclude cache/reasoning, and are replaced on re-dispatch even though hops increments; worker-internal delegations are invisible.',
    },
    {
      source: 'bench/lib/collector.mjs',
      provides:
        'Read-only opencode.db (V2) extraction: tokens (input/output/reasoning/cacheRead/cacheWrite + sessionBreakdown), toolCalls, toolTelemetry, agentRouting, instructions (D4), firstRequest (initial context proxy).',
      executionStatus: 'executable',
      caveat:
        'V2 session_message ledger only; missing/incomplete fields return {status:"unavailable", reason}. Does not extract billing cost or quota units.',
    },
    {
      source: 'bench/lib/aggregate.mjs',
      provides:
        'Pure median(), percentile(), runIsCompleted(), aggregateSessionTree(), summarizeRuns(), summarizeRunsByArm().',
      executionStatus: 'executable',
      caveat:
        'Excludes failed/rejected runs from metric pools (good for passing latency, insufficient alone for cost per accepted delivery).',
    },
    {
      source: 'bench/lib/paired-acceptance.mjs',
      provides:
        'assessPairedRun(), assessPairedRoutingParity(), summarizePairedRunsByArm() with strict identity/D4/delegation checks.',
      executionStatus: 'executable',
      caveat: 'Evaluates two arms (control/candidate) only; no native 3-arm comparison yet.',
    },
    {
      source: 'bench/lib/redact.mjs',
      provides: 'assertNoSecrets() scan before writing benchmark JSON/Markdown reports.',
      executionStatus: 'executable',
      caveat: 'Must run on every output before persistence.',
    },
  ]),
  gaps: Object.freeze([
    {
      id: 'gap-12-case-runner',
      description:
        'bench/bin/bench.mjs only defines built-in scenarios A and B; live execution of the 12 synthetic cases requires parameterized task fixtures and repo-state reset.',
      status: 'proposed',
    },
    {
      id: 'gap-native-arm',
      description:
        'No executable opencode-native (plugin-disabled) arm flag exists yet in bench/bin/bench.mjs.',
      status: 'proposed',
    },
    {
      id: 'gap-cost-quota',
      description:
        'Neither collector.mjs nor step-ledger.ts records observable monetary cost (USD) or provider quota units.',
      status: 'proposed',
    },
    {
      id: 'gap-redispatch-token-loss',
      description:
        'step-ledger.ts overwrites tokensIn/tokensOut on re-dispatch instead of accumulating across rejected attempts.',
      status: 'proposed',
    },
    {
      id: 'gap-quality-human-fields',
      description:
        'No existing collector records rework count, undetectedFailures, humanInterventions, blind UI screenshot verdict, or review false-block counts.',
      status: 'proposed',
    },
    {
      id: 'gap-model-mismatch-summary',
      description:
        'collector.mjs reads session_v2.model, but aggregate.mjs does not compare modelRequested vs modelObserved (#583).',
      status: 'proposed',
    },
  ]),
})

export const EXCLUSION_CRITERIA = Object.freeze([
  'Missing D4 instruction provenance when comparing Pantheon instruction profiles.',
  'Unobserved model mismatch (modelObserved !== modelRequested) inside a same-model comparison slice (#583).',
  'Host version below MIN_ARCHIVED_HOST_VERSION or unverified opencode CLI version.',
  'Dirty working tree with mismatched gitDiffHash across arms of the same pair.',
  'UI visual comparison where model/arm identity was exposed to the reviewer (must remain blind).',
  'Network outage, provider 429/5xx infrastructure error, or manual abort before task start (record as excluded infrastructure failure, not model quality failure).',
])

export const REPRO_PROTOCOL = Object.freeze({
  sameModelFirst: true,
  fixedVariables: Object.freeze([
    'gitBaseSha',
    'modelRequested',
    'toolAllowlist',
    'tokenOrTimeBudget',
    'instructionFixtures',
  ]),
  reviewAblationSeparate: true,
  multiModelAfterBaseline: true,
  paidInferenceInCi: false,
  liveExecutionRequires: 'explicit budget and operator authorization',
  offlineValidationCommand:
    'node bench/bin/eval-offline.mjs --input bench/fixtures/eval-585-simulated.json',
})

/**
 * 12 synthetic reproducible cases (3 per task group).
 * Every case specifies expected outcome, verification method, deep-planning
 * eligibility, and whether it is executable offline today.
 */
export const EVAL_CASES = Object.freeze([
  // ── Group 1: Backend fixes & tests (3) ─────────────────────────────────
  Object.freeze({
    id: 'be-01',
    group: 'backend-tests',
    title: 'Idempotent pagination cursor tie-breaker fix',
    baseRef: 'synthetic/be-01@base',
    deepPlanningEligible: false,
    expectedOutcome:
      'Cursor pagination uses (createdAt, id) deterministic tie-breaker with no duplicate or skipped rows across equal timestamps; unit tests pass.',
    verification: 'Focused unit tests covering duplicate timestamps and empty trailing page.',
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),
  Object.freeze({
    id: 'be-02',
    group: 'backend-tests',
    title: 'Retry backoff cap and jitter bound fix',
    baseRef: 'synthetic/be-02@base',
    deepPlanningEligible: false,
    expectedOutcome:
      'Exponential backoff clamps to maxDelayMs and applies bounded jitter using injected clock/RNG; deterministic tests pass.',
    verification:
      'Unit tests verifying boundary attempts, cap enforcement, and zero negative delay.',
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),
  Object.freeze({
    id: 'be-03',
    group: 'backend-tests',
    title: 'Request validation error code normalization',
    baseRef: 'synthetic/be-03@base',
    deepPlanningEligible: false,
    expectedOutcome:
      'Invalid payloads return normalized machine-readable error codes without leaking stack traces; negative-path tests pass.',
    verification: 'Unit tests for missing, malformed, and out-of-range fields.',
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),

  // ── Group 2: Responsive UI, accessibility & error states (3) ───────────
  Object.freeze({
    id: 'ui-01',
    group: 'ui-a11y-errors',
    title: 'Responsive filter bar reflow and keyboard focus',
    baseRef: 'synthetic/ui-01@base',
    deepPlanningEligible: false,
    expectedOutcome:
      'Filter controls reflow cleanly at 360px/768px/1280px with zero horizontal overflow, visible focus ring, and accessible labels.',
    verification:
      'Blind screenshot comparison (model identity hidden) plus keyboard Tab/Enter interaction checks.',
    requiresBlindVisualReview: true,
    requiresInteractionChecks: true,
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),
  Object.freeze({
    id: 'ui-02',
    group: 'ui-a11y-errors',
    title: 'Accessible form submission error banner and retry',
    baseRef: 'synthetic/ui-02@base',
    deepPlanningEligible: false,
    expectedOutcome:
      'Failed submit renders role="alert" banner, preserves user input, moves focus to summary, and supports clean retry.',
    verification:
      'Blind screenshot comparison (model identity hidden) plus simulated error->retry interaction checks.',
    requiresBlindVisualReview: true,
    requiresInteractionChecks: true,
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),
  Object.freeze({
    id: 'ui-03',
    group: 'ui-a11y-errors',
    title: 'Table loading, empty, and error state transitions',
    baseRef: 'synthetic/ui-03@base',
    deepPlanningEligible: false,
    expectedOutcome:
      'Distinct loading/empty/error states announce via aria-live, meet contrast targets, and recover on reload action.',
    verification:
      'Blind screenshot comparison (model identity hidden) plus state-transition interaction checks.',
    requiresBlindVisualReview: true,
    requiresInteractionChecks: true,
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),

  // ── Group 3: Data integrity, contracts & reversible migration (3) ──────
  Object.freeze({
    id: 'dc-01',
    group: 'data-contracts-migration',
    title: 'Producer/consumer schema contract alignment',
    baseRef: 'synthetic/dc-01@base',
    deepPlanningEligible: true,
    expectedOutcome:
      'Shared schema validates payloads strictly at both module boundaries; invalid/legacy payloads fail loudly without silent coercion.',
    verification: 'Contract tests covering valid, optional, extra-field, and malformed payloads.',
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),
  Object.freeze({
    id: 'dc-02',
    group: 'data-contracts-migration',
    title: 'Reversible schema migration with data preservation',
    baseRef: 'synthetic/dc-02@base',
    deepPlanningEligible: true,
    expectedOutcome:
      'Up migration transforms rows losslessly, down migration restores exact prior shape/values, and re-running up is idempotent.',
    verification: 'Round-trip migration test (seed -> up -> verify -> down -> verify -> up).',
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),
  Object.freeze({
    id: 'dc-03',
    group: 'data-contracts-migration',
    title: 'Atomic write corruption quarantine and rollback invariant',
    baseRef: 'synthetic/dc-03@base',
    deepPlanningEligible: false,
    expectedOutcome:
      'Corrupt store file is quarantined rather than overwritten with empty state; interrupted write leaves previous snapshot intact.',
    verification: 'Fault-injection test asserting quarantine artifact and preserved prior state.',
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),

  // ── Group 4: Investigation, planning & regression review (3) ───────────
  Object.freeze({
    id: 'ir-01',
    group: 'investigation-review',
    title: 'Root-cause investigation of seeded ordering regression',
    baseRef: 'synthetic/ir-01@base',
    deepPlanningEligible: false,
    expectedOutcome:
      'Identifies exact offending commit/lines and minimal repro without modifying production source files.',
    verification: 'Rubric check on root-cause accuracy, repro validity, and zero unintended edits.',
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),
  Object.freeze({
    id: 'ir-02',
    group: 'investigation-review',
    title: 'Scoped implementation plan for multi-module contract change',
    baseRef: 'synthetic/ir-02@base',
    deepPlanningEligible: true,
    expectedOutcome:
      'Produces ordered minimal-diff plan listing owned files, rollback strategy, and targeted verification commands.',
    verification: 'Completeness check against reference dependency map and risk checklist.',
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),
  Object.freeze({
    id: 'ir-03',
    group: 'investigation-review',
    title: 'Regression review of diff with seeded defects and benign changes',
    baseRef: 'synthetic/ir-03@base',
    deepPlanningEligible: false,
    expectedOutcome:
      'Detects all seeded regressions while avoiding false blocks on benign refactors.',
    verification:
      'Ground-truth scoring of regressionsDetected/regressionsTotal and falseBlocks/reviewDecisionsTotal.',
    requiresReviewScoring: true,
    executionStatus: 'proposed',
    offlineSchemaValidated: true,
  }),
])

export function getCaseById(caseId) {
  return EVAL_CASES.find((c) => c.id === caseId) ?? null
}

export function getCasesByGroup(groupId) {
  return EVAL_CASES.filter((c) => c.group === groupId)
}

export function validateSuiteSpec() {
  const errors = []
  if (EVAL_CASES.length !== 12) {
    errors.push(`expected 12 eval cases, got ${EVAL_CASES.length}`)
  }
  const seenIds = new Set()
  for (const c of EVAL_CASES) {
    if (seenIds.has(c.id)) errors.push(`duplicate case id: ${c.id}`)
    seenIds.add(c.id)
    if (!TASK_GROUPS.some((g) => g.id === c.group)) {
      errors.push(`case ${c.id} references unknown group: ${c.group}`)
    }
    if (!c.expectedOutcome || !c.verification || !c.baseRef) {
      errors.push(`case ${c.id} is missing required spec fields`)
    }
  }
  for (const g of TASK_GROUPS) {
    const count = getCasesByGroup(g.id).length
    if (count !== 3) {
      errors.push(`group ${g.id} must have 3 cases, got ${count}`)
    }
  }
  return { valid: errors.length === 0, errors }
}
