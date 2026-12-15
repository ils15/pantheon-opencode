import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applySafeAutofixes,
  applySafeAutofixesAndRegate,
  applyWaiver,
  buildDesignEvidenceReceipt,
  type CheckResult,
  canonicalJson,
  checkConsoleErrors,
  checkContrast,
  checkFocusVisible,
  checkHeadingOrder,
  checkPlaceholderText,
  checkPrefersReducedMotion,
  checkTouchTargets,
  contrastRatio,
  evaluateDesignEvidenceGate,
  getSurfaceProfile,
  hashArtifacts,
  runDesignEvidenceChecks,
  validateWaiver,
  verifyDesignEvidenceReceipt,
  type Waiver,
} from '../../src/pantheon/design-evidence.ts'

const NOW = '2026-12-15T12:00:00.000Z'

const compliantHtml = `<!doctype html><html><body>
<h1>Shipping updates</h1><h2>Release notes</h2><p>Real release copy.</p>
</body></html>`

const compliantCss = `
button { min-width: 44px; min-height: 44px; transition: opacity 120ms ease; }
:focus-visible { outline: 2px solid #005fcc; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { * { transition: none; animation: none; } }
`

const slopHtml = `<!doctype html><html><body>
<h1>Lorem ipsum</h1><h3>Your text here</h3><p>Lorem ipsum dolor sit amet, placeholder text.</p>
</body></html>`

const slopCss = `
*:focus { outline: none; }
button { width: 20px; height: 20px; transition: all 900ms ease; }
`

const goodWaiver: Waiver = {
  owner: 'aphrodite',
  reason: 'Placeholder copy is owned by content ticket ABC-1',
  expiresAt: '2027-01-15T00:00:00.000Z',
  recheckAt: '2027-01-01T00:00:00.000Z',
}

function byId(results: readonly CheckResult[], id: string): CheckResult {
  const found = results.find((r) => r.id === id)
  assert.ok(found, `missing result ${id}`)
  return found
}

// --- contrast (WCAG formula, Floor) ---------------------------------------

test('contrastRatio implements the WCAG luminance formula', () => {
  assert.equal(contrastRatio('#000000', '#ffffff'), 21)
  assert.equal(contrastRatio('#fff', '#ffffff'), 1)
  assert.equal(contrastRatio('rgb(0, 0, 0)', 'rgb(255,255,255)'), 21)
  const grey = contrastRatio('#777777', '#ffffff')
  assert.ok(grey > 4.4 && grey < 4.6, `expected ~4.48, got ${grey}`)
})

test('checkContrast: compliant pair PASSes, low-contrast slop FAILs at Floor', () => {
  const good = checkContrast([{ fg: '#000000', bg: '#ffffff', label: 'body' }])
  assert.equal(good.status, 'PASS')
  assert.equal(good.tier, 'Floor')

  const slop = checkContrast([{ fg: '#aaaaaa', bg: '#ffffff', label: 'body' }])
  assert.equal(slop.status, 'FAIL')

  const large = checkContrast([{ fg: '#777777', bg: '#ffffff', largeText: true }])
  assert.equal(large.status, 'PASS')
})

test('checkContrast: unparseable colour is a deterministic FAIL, not a silent pass', () => {
  const bad = checkContrast([{ fg: 'not-a-colour', bg: '#ffffff' }])
  assert.equal(bad.status, 'FAIL')
})

// --- focus-visible --------------------------------------------------------

test('checkFocusVisible: visible indicator PASSes, outline:none slop FAILs', () => {
  assert.equal(checkFocusVisible(compliantCss).status, 'PASS')
  assert.equal(checkFocusVisible(slopCss).status, 'FAIL')
  assert.equal(checkFocusVisible(':focus-visible { outline: none; }').status, 'FAIL')
  assert.equal(checkFocusVisible(':focus { outline: 2px solid #000; }').status, 'FAIL')
})

test('checkFocusVisible: no CSS evidence is UNVERIFIED, not PASS', () => {
  assert.equal(checkFocusVisible(undefined).status, 'UNVERIFIED')
  assert.equal(checkFocusVisible('').status, 'UNVERIFIED')
})

// --- prefers-reduced-motion ----------------------------------------------

test('checkPrefersReducedMotion: motion needs a reduced-motion block', () => {
  assert.equal(checkPrefersReducedMotion(compliantCss).status, 'PASS')
  assert.equal(checkPrefersReducedMotion(slopCss).status, 'FAIL')
  assert.equal(checkPrefersReducedMotion('p { color: #111; }').status, 'PASS')
  assert.equal(checkPrefersReducedMotion(undefined).status, 'UNVERIFIED')
})

// --- touch targets --------------------------------------------------------

test('checkTouchTargets: px sizes below the minimum FAIL, at/above PASS', () => {
  assert.equal(checkTouchTargets(slopCss).status, 'FAIL')
  assert.equal(checkTouchTargets(compliantCss).status, 'PASS')
  assert.equal(
    checkTouchTargets(undefined, { targets: [{ widthPx: 24, heightPx: 24, label: 'icon' }] })
      .status,
    'PASS',
  )
  assert.equal(
    checkTouchTargets(undefined, { targets: [{ widthPx: 23, heightPx: 44, label: 'icon' }] })
      .status,
    'FAIL',
  )
})

test('checkTouchTargets: no interactive sizes in evidence is UNVERIFIED', () => {
  assert.equal(checkTouchTargets('p { width: 200px; }').status, 'UNVERIFIED')
  assert.equal(checkTouchTargets(undefined).status, 'UNVERIFIED')
})

// --- heading order --------------------------------------------------------

test('checkHeadingOrder: sequential headings PASS, skipped levels FAIL', () => {
  assert.equal(checkHeadingOrder(compliantHtml).status, 'PASS')
  assert.equal(checkHeadingOrder(slopHtml).status, 'FAIL')
  assert.equal(checkHeadingOrder('<h2>Fragment</h2>').status, 'FAIL')
  assert.equal(checkHeadingOrder('<p>No headings</p>').status, 'UNVERIFIED')
  assert.equal(checkHeadingOrder(undefined).status, 'UNVERIFIED')
})

// --- placeholder text (Reflex advisory only, never Floor) -----------------

test('checkPlaceholderText: lorem/invented copy FAILs as Reflex, never Floor', () => {
  const slop = checkPlaceholderText(slopHtml)
  assert.equal(slop.status, 'FAIL')
  assert.equal(slop.tier, 'Reflex')
  assert.equal(checkPlaceholderText('<p>Real copy about shipping.</p>').status, 'PASS')
  assert.equal(checkPlaceholderText(undefined).status, 'UNVERIFIED')
})

// --- console-error evidence slot ------------------------------------------

test('checkConsoleErrors: absent browser evidence is UNVERIFIED; clean is PASS; errors FAIL', () => {
  assert.equal(checkConsoleErrors(undefined).status, 'UNVERIFIED')
  assert.equal(checkConsoleErrors({ consoleErrors: [] }).status, 'PASS')
  assert.equal(checkConsoleErrors({ consoleErrors: ['TypeError: boom'] }).status, 'FAIL')
  assert.equal(checkConsoleErrors([]).status, 'PASS')
  assert.equal(checkConsoleErrors(['ReferenceError: x']).status, 'FAIL')
})

// --- surface profiles -----------------------------------------------------

test('getSurfaceProfile: Floor is translated per surface, required evidence is configurable data', () => {
  const web = getSurfaceProfile('web')
  assert.ok(web.requiredEvidence.includes('console-errors'))
  assert.ok(web.requiredEvidence.includes('contrast'))
  assert.ok(web.floorTranslation.length > 0)

  const tui = getSurfaceProfile('tui')
  assert.deepEqual([...tui.requiredEvidence], [])
  assert.notEqual(tui.floorTranslation, web.floorTranslation)

  const cli = getSurfaceProfile('cli')
  assert.deepEqual([...cli.requiredEvidence], [])
  assert.equal(cli.applicableCheckIds.length, 0)
})

test('runDesignEvidenceChecks (web): DOM checks apply, TUI checks are N/A-with-reason', () => {
  const results = runDesignEvidenceChecks({
    surface: 'web',
    html: compliantHtml,
    css: compliantCss,
    colorPairs: [{ fg: '#000000', bg: '#ffffff' }],
    consoleErrors: [],
  })
  assert.equal(byId(results, 'contrast').status, 'PASS')
  assert.equal(byId(results, 'focus-visible').status, 'PASS')
  assert.equal(byId(results, 'console-errors').status, 'PASS')
  const tuiCheck = byId(results, 'tui-keyboard-navigation')
  assert.equal(tuiCheck.status, 'N/A')
  assert.ok(tuiCheck.reason && tuiCheck.reason.length > 0)
})

test('runDesignEvidenceChecks (web slop fixture): multiple Floor failures, verdict FAIL', () => {
  const results = runDesignEvidenceChecks({
    surface: 'web',
    html: slopHtml,
    css: slopCss,
    colorPairs: [{ fg: '#aaaaaa', bg: '#ffffff' }],
    consoleErrors: ['boom'],
  })
  for (const id of [
    'contrast',
    'focus-visible',
    'prefers-reduced-motion',
    'touch-target',
    'heading-order',
    'console-errors',
  ]) {
    assert.equal(byId(results, id).status, 'FAIL', id)
  }
  assert.equal(byId(results, 'placeholder-text').status, 'FAIL')
  const gate = evaluateDesignEvidenceGate(results, { surface: 'web', now: NOW })
  assert.equal(gate.verdict, 'FAIL')
})

test('runDesignEvidenceChecks (tui): DOM checks N/A-with-reason, data invariants only when feasible', () => {
  const noEvidence = runDesignEvidenceChecks({ surface: 'tui' })
  for (const id of ['contrast', 'focus-visible', 'heading-order', 'console-errors']) {
    assert.equal(byId(noEvidence, id).status, 'N/A', id)
    assert.ok(byId(noEvidence, id).reason)
  }
  // Absent TUI data is N/A-with-reason — never a spurious FAIL.
  for (const id of ['tui-keyboard-navigation', 'tui-focus-indicator', 'tui-text-overflow']) {
    assert.equal(byId(noEvidence, id).status, 'N/A', id)
  }
  const gate = evaluateDesignEvidenceGate(noEvidence, { surface: 'tui', now: NOW })
  assert.equal(gate.verdict, 'PASS')

  const withEvidence = runDesignEvidenceChecks({
    surface: 'tui',
    tuiEvidence: { keyboardNavigable: true, hasFocusIndicator: true, overflowHandled: true },
  })
  assert.equal(byId(withEvidence, 'tui-keyboard-navigation').status, 'PASS')
  assert.equal(byId(withEvidence, 'tui-focus-indicator').status, 'PASS')
  assert.equal(byId(withEvidence, 'tui-text-overflow').status, 'PASS')

  const broken = runDesignEvidenceChecks({
    surface: 'tui',
    tuiEvidence: { keyboardNavigable: false },
  })
  assert.equal(byId(broken, 'tui-keyboard-navigation').status, 'FAIL')
})

test('runDesignEvidenceChecks (cli): every check is N/A-with-reason, even with slop inputs', () => {
  const results = runDesignEvidenceChecks({
    surface: 'cli',
    html: slopHtml,
    css: slopCss,
    consoleErrors: ['boom'],
  })
  assert.ok(
    results.every((r) => r.status === 'N/A' && typeof r.reason === 'string' && r.reason.length > 0),
  )
})

// --- waivers + gate evaluator ---------------------------------------------

test('validateWaiver: owner, reason, expiry and recheck are all required', () => {
  assert.equal(validateWaiver(goodWaiver, { now: NOW }).valid, true)
  assert.equal(validateWaiver(undefined, { now: NOW }).valid, false)
  assert.equal(validateWaiver({ ...goodWaiver, owner: ' ' }, { now: NOW }).valid, false)
  assert.equal(validateWaiver({ ...goodWaiver, reason: '' }, { now: NOW }).valid, false)
  assert.equal(
    validateWaiver({ owner: 'a', reason: 'r', expiresAt: goodWaiver.expiresAt } as Waiver, {
      now: NOW,
    }).valid,
    false,
  )
  const expired = validateWaiver(
    { ...goodWaiver, expiresAt: '2026-01-01T00:00:00.000Z' },
    { now: NOW },
  )
  assert.equal(expired.valid, false)
  assert.equal(expired.expired, true)
})

test('gate: valid Reflex waiver yields PASS_WITH_WAIVERS, never plain PASS', () => {
  const failing = checkPlaceholderText(slopHtml)
  const waived = applyWaiver(failing, goodWaiver)
  const gate = evaluateDesignEvidenceGate([waived], { now: NOW, requiredEvidence: [] })
  assert.equal(gate.verdict, 'PASS_WITH_WAIVERS')
  assert.equal(gate.results[0]?.status, 'WAIVED')
})

test('gate: Floor is NON-WAIVABLE — a Floor waiver is invalid and FAILs', () => {
  const failing: CheckResult = {
    id: 'contrast',
    tier: 'Floor',
    surface: 'web',
    status: 'FAIL',
    message: 'low contrast',
  }
  const waived = applyWaiver(failing, goodWaiver)
  const gate = evaluateDesignEvidenceGate([waived], { now: NOW, requiredEvidence: [] })
  assert.equal(gate.verdict, 'FAIL')
  assert.equal(gate.results[0]?.status, 'FAIL')
})

test('gate: expired waiver is FAIL and never counts as PASS', () => {
  const failing = checkPlaceholderText(slopHtml)
  const waived = applyWaiver(failing, { ...goodWaiver, expiresAt: '2026-01-01T00:00:00.000Z' })
  const gate = evaluateDesignEvidenceGate([waived], { now: NOW, requiredEvidence: [] })
  assert.equal(gate.verdict, 'FAIL')
  assert.equal(gate.results[0]?.status, 'FAIL')
})

test('gate: missing required evidence (incl. absent browser evidence) is INCOMPLETE', () => {
  const results = runDesignEvidenceChecks({
    surface: 'web',
    html: compliantHtml,
    css: compliantCss,
    colorPairs: [{ fg: '#000000', bg: '#ffffff' }],
    // no consoleErrors / browserEvidence supplied
  })
  assert.equal(byId(results, 'console-errors').status, 'UNVERIFIED')
  const gate = evaluateDesignEvidenceGate(results, { surface: 'web', now: NOW })
  assert.equal(gate.verdict, 'INCOMPLETE')

  const missingEntirely = evaluateDesignEvidenceGate([], {
    now: NOW,
    requiredEvidence: ['contrast'],
  })
  assert.equal(missingEntirely.verdict, 'INCOMPLETE')
})

test('gate: FAIL outranks INCOMPLETE; Finish-tier FAIL does not block', () => {
  const results: CheckResult[] = [
    { id: 'contrast', tier: 'Floor', surface: 'web', status: 'FAIL', message: 'low' },
    {
      id: 'console-errors',
      tier: 'Floor',
      surface: 'web',
      status: 'UNVERIFIED',
      message: 'absent',
    },
  ]
  assert.equal(
    evaluateDesignEvidenceGate(results, { now: NOW, requiredEvidence: ['console-errors'] }).verdict,
    'FAIL',
  )

  const finishOnly: CheckResult[] = [
    { id: 'polish', tier: 'Finish', surface: 'web', status: 'FAIL', message: 'polish' },
  ]
  assert.equal(
    evaluateDesignEvidenceGate(finishOnly, { now: NOW, requiredEvidence: [] }).verdict,
    'PASS',
  )
})

test('gate: non-required UNVERIFIED does not block a PASS', () => {
  const results: CheckResult[] = [
    { id: 'contrast', tier: 'Floor', surface: 'web', status: 'PASS' },
    {
      id: 'console-errors',
      tier: 'Floor',
      surface: 'web',
      status: 'UNVERIFIED',
      message: 'absent',
    },
  ]
  const gate = evaluateDesignEvidenceGate(results, { now: NOW, requiredEvidence: ['contrast'] })
  assert.equal(gate.verdict, 'PASS')
})

// --- safe autofixes (allowlisted + re-gated only) -------------------------

test('applySafeAutofixes: only allowlisted CSS transforms are applied', () => {
  const out = applySafeAutofixes({ css: slopCss }, { allow: ['change-contrast-color'] as never })
  assert.deepEqual(out.applied, [])
  assert.equal(out.css, slopCss)
})

test('applySafeAutofixesAndRegate: fixes are re-run through checks, never trusted directly', () => {
  const out = applySafeAutofixesAndRegate(
    {
      surface: 'web',
      html: compliantHtml,
      css: slopCss,
      colorPairs: [{ fg: '#000000', bg: '#ffffff' }],
      consoleErrors: [],
    },
    { now: NOW },
  )
  assert.ok(out.applied.some((a) => a.id === 'add-focus-visible-outline'))
  assert.ok(out.applied.some((a) => a.id === 'add-reduced-motion-media-query'))
  assert.equal(byId(out.results, 'focus-visible').status, 'PASS')
  assert.equal(byId(out.results, 'prefers-reduced-motion').status, 'PASS')
  // Re-gating is honest: verdict comes from the re-run results.
  assert.equal(
    out.evaluation.verdict,
    evaluateDesignEvidenceGate(out.results, { surface: 'web', now: NOW }).verdict,
  )

  const again = applySafeAutofixes({ css: out.css })
  assert.equal(again.applied.length, 0)
})

// --- receipt builder v1 ----------------------------------------------------

test('canonicalJson: object key order does not affect the canonical form', () => {
  assert.equal(
    canonicalJson({ b: 1, a: { d: 4, c: 3 } }),
    canonicalJson({ a: { c: 3, d: 4 }, b: 1 }),
  )
})

test('buildDesignEvidenceReceipt: deterministic SHA-256 over canonical JSON, binds context', () => {
  const base = {
    commit: 'ddddc9743d5a7442f17421cd92b087aa8863c808',
    url: 'http://localhost:5173/',
    surface: 'web' as const,
    viewportOrTerminal: '1280x800',
    toolVersion: 'design-evidence/1',
    session: 'ses_test123',
    generatedAt: NOW,
    artifactHashes: hashArtifacts({ 'index.html': compliantHtml, 'app.css': compliantCss }),
    results: runDesignEvidenceChecks({
      surface: 'web',
      html: compliantHtml,
      css: compliantCss,
      colorPairs: [{ fg: '#000000', bg: '#ffffff' }],
      consoleErrors: [],
    }),
  }
  const first = buildDesignEvidenceReceipt(base)
  const second = buildDesignEvidenceReceipt({
    ...base,
    artifactHashes: {
      'app.css': base.artifactHashes['app.css'] ?? '',
      'index.html': base.artifactHashes['index.html'] ?? '',
    },
    results: [...base.results].reverse(),
  })
  assert.equal(first.receiptHash, second.receiptHash)
  assert.equal(first.schemaVersion, 'design-evidence.receipt/v1')
  assert.equal(first.verdict, 'PASS')
  assert.equal(first.commit, base.commit)
  assert.equal(first.session, base.session)
  assert.equal(verifyDesignEvidenceReceipt(first), true)

  const otherCommit = buildDesignEvidenceReceipt({ ...base, commit: '0'.repeat(40) })
  assert.notEqual(otherCommit.receiptHash, first.receiptHash)

  const tampered = { ...first, verdict: 'FAIL' as const }
  assert.equal(verifyDesignEvidenceReceipt(tampered), false)
})

test('buildDesignEvidenceReceipt: missing binding fields throw instead of minting a weak receipt', () => {
  assert.throws(
    () =>
      buildDesignEvidenceReceipt({
        commit: '',
        surface: 'web',
        viewportOrTerminal: '1280x800',
        toolVersion: 'design-evidence/1',
        session: 'ses_x',
        generatedAt: NOW,
        artifactHashes: {},
        results: [],
      }),
    TypeError,
  )
})

test('hashArtifacts: deterministic regardless of input key order', () => {
  const a = hashArtifacts({ 'a.txt': 'one', 'b.txt': 'two' })
  const b = hashArtifacts({ 'b.txt': 'two', 'a.txt': 'one' })
  assert.deepEqual(a, b)
  assert.equal(a['a.txt']?.length, 64)
})
