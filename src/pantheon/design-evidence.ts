/**
 * Design Evidence Gates v1 — deterministic anti-UI-slop contract.
 *
 * Other PRs consume this module (PR5 lens, PR9 gates); it defines the shared
 * machine-readable vocabulary only. Binding council conditions:
 *
 * - Surface-tiered (`web` | `tui` | `cli`). There is no single checklist:
 *   the Floor is *translated* per surface (see {@link getSurfaceProfile}).
 * - Floor is NON-WAIVABLE. A waiver attached to a Floor check is invalid
 *   and normalizes to FAIL in the gate evaluator.
 * - `WAIVED` requires owner + reason + expiry + recheck. An expired or
 *   otherwise invalid waiver is FAIL and never counts as PASS.
 * - The verdict is computed from machine JSON results only — never from
 *   prose, screenshots-as-opinion, or an LLM summary.
 * - Missing or unavailable required evidence yields `INCOMPLETE`, not PASS.
 * - Deterministic checks BLOCK. Playwright/browser evidence is advisory
 *   (nightly-pinned where used) and never decides the verdict on its own;
 *   its absence surfaces as `UNVERIFIED` for the console-evidence slot.
 * - Autofixes are allowlisted, additive CSS transforms only, and every
 *   fix is re-run through the checks (re-gated) before any verdict.
 * - Receipts (v1) bind commit, url, viewport-or-terminal, tool version,
 *   artifact hashes and session, hashed over canonical JSON. The shape is
 *   shared with the future PR17 receipt schema.
 *
 * Pure TypeScript + `node:crypto` only. No browser, no Playwright install,
 * no new dependencies. CSS/HTML analysis is a deliberately small static
 * scan (documented heuristics), suitable for fixtures and string inputs.
 *
 * @module design-evidence
 */

import { createHash } from 'node:crypto'

// ---------------------------------------------------------------------------
// Core vocabulary
// ---------------------------------------------------------------------------

export type DesignEvidenceStatus = 'PASS' | 'N/A' | 'WAIVED' | 'FAIL' | 'UNVERIFIED'
export type DesignVerdict = 'PASS' | 'PASS_WITH_WAIVERS' | 'FAIL' | 'INCOMPLETE'
export type DesignTier = 'Floor' | 'Reflex' | 'Finish'
export type DesignSurface = 'web' | 'tui' | 'cli'

/** Short aliases for consumers that prefer the bare names. */
export type Status = DesignEvidenceStatus
export type Verdict = DesignVerdict
export type Tier = DesignTier
export type Surface = DesignSurface

export const DESIGN_EVIDENCE_TOOL_VERSION = 'design-evidence/1'
export const DESIGN_EVIDENCE_RECEIPT_SCHEMA = 'design-evidence.receipt/v1'

export const DESIGN_CHECK_IDS = [
  'contrast',
  'focus-visible',
  'prefers-reduced-motion',
  'touch-target',
  'heading-order',
  'placeholder-text',
  'console-errors',
  'tui-keyboard-navigation',
  'tui-focus-indicator',
  'tui-text-overflow',
] as const

export type DesignCheckId = (typeof DESIGN_CHECK_IDS)[number]

/** Canonical tier per check id. Placeholder copy is Reflex advisory — never Floor. */
export const CHECK_TIERS: Readonly<Record<DesignCheckId, DesignTier>> = {
  contrast: 'Floor',
  'focus-visible': 'Floor',
  'prefers-reduced-motion': 'Floor',
  'touch-target': 'Floor',
  'heading-order': 'Floor',
  'placeholder-text': 'Reflex',
  'console-errors': 'Floor',
  'tui-keyboard-navigation': 'Floor',
  'tui-focus-indicator': 'Floor',
  'tui-text-overflow': 'Floor',
}

/** WCAG 2.5.8 (AA) target-size minimum, in CSS pixels. */
export const MIN_TOUCH_TARGET_PX = 24

export interface Waiver {
  readonly owner: string
  readonly reason: string
  /** ISO-8601 expiry. At/after this instant the waiver is expired → FAIL. */
  readonly expiresAt: string
  /** ISO-8601 scheduled recheck instant; must be parseable and <= expiresAt. */
  readonly recheckAt: string
}

export interface CheckResult {
  readonly id: string
  readonly tier: DesignTier
  readonly surface: DesignSurface
  readonly status: DesignEvidenceStatus
  readonly message?: string
  /** Present for `N/A` (and useful context elsewhere): why not applicable/absent. */
  readonly reason?: string
  readonly reasonCode?: 'surface-not-applicable' | 'evidence-absent'
  readonly waiver?: Waiver
  readonly details?: Readonly<Record<string, unknown>>
}

export interface ColorPair {
  readonly fg: string
  readonly bg: string
  readonly label?: string
  readonly largeText?: boolean
  readonly minRatio?: number
}

export interface TouchTargetSize {
  readonly widthPx: number
  readonly heightPx: number
  readonly label?: string
}

export interface BrowserEvidence {
  readonly consoleErrors?: readonly string[]
  readonly pageErrors?: readonly string[]
}

export interface TuiEvidence {
  readonly keyboardNavigable?: boolean
  readonly hasFocusIndicator?: boolean
  readonly overflowHandled?: boolean
}

export interface DesignEvidenceInput {
  readonly surface: DesignSurface
  readonly html?: string
  readonly css?: string
  readonly text?: string
  readonly colorPairs?: readonly ColorPair[]
  readonly touchTargets?: readonly TouchTargetSize[]
  /** Browser console slot. Absent → `console-errors` is UNVERIFIED (web). */
  readonly consoleErrors?: readonly string[]
  readonly browserEvidence?: BrowserEvidence
  readonly tuiEvidence?: TuiEvidence
}

// ---------------------------------------------------------------------------
// Surface profiles (Floor translation + required evidence)
// ---------------------------------------------------------------------------

export interface SurfaceProfile {
  readonly surface: DesignSurface
  /** Evidence that must be present (not UNVERIFIED) to avoid INCOMPLETE. */
  readonly requiredEvidence: readonly string[]
  readonly applicableCheckIds: readonly DesignCheckId[]
  /** How the non-waivable Floor translates on this surface. */
  readonly floorTranslation: string
  readonly notApplicableReason: string
}

const SURFACE_PROFILES: Readonly<Record<DesignSurface, SurfaceProfile>> = {
  web: {
    surface: 'web',
    requiredEvidence: [
      'contrast',
      'focus-visible',
      'prefers-reduced-motion',
      'touch-target',
      'heading-order',
      'console-errors',
    ],
    applicableCheckIds: [
      'contrast',
      'focus-visible',
      'prefers-reduced-motion',
      'touch-target',
      'heading-order',
      'placeholder-text',
      'console-errors',
    ],
    floorTranslation:
      'Floor (web): contrast, visible focus, reduced-motion handling, minimum target size, heading order and a clean console are blocking and non-waivable.',
    notApplicableReason: 'Not applicable to the web surface.',
  },
  tui: {
    surface: 'tui',
    requiredEvidence: [],
    applicableCheckIds: ['tui-keyboard-navigation', 'tui-focus-indicator', 'tui-text-overflow'],
    floorTranslation:
      'Floor (tui): keyboard navigation, a visible focus indicator and handled text overflow are blocking when evidence is supplied; DOM checks are N/A-with-reason, never spurious FAILs.',
    notApplicableReason: 'Not applicable to the tui surface (DOM check).',
  },
  cli: {
    surface: 'cli',
    requiredEvidence: [],
    applicableCheckIds: [],
    floorTranslation:
      'Floor (cli): no DOM/visual floor applies to terminal text output; all design checks are N/A-with-reason.',
    notApplicableReason: 'Not applicable to the cli surface.',
  },
}

export function getSurfaceProfile(surface: DesignSurface): SurfaceProfile {
  return SURFACE_PROFILES[surface]
}

// ---------------------------------------------------------------------------
// Small static-scan helpers (no parser dependency)
// ---------------------------------------------------------------------------

interface CssRule {
  readonly selector: string
  readonly body: string
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Minimal brace-matching CSS rule extractor; recurses into at-rule blocks. */
function parseCssRules(css: string): CssRule[] {
  const rules: CssRule[] = []
  const walk = (text: string): void => {
    let i = 0
    while (i < text.length) {
      const open = text.indexOf('{', i)
      if (open === -1) return
      const selector = text.slice(i, open).trim()
      let depth = 1
      let j = open + 1
      while (j < text.length && depth > 0) {
        if (text[j] === '{') depth++
        else if (text[j] === '}') depth--
        j++
      }
      const body = text.slice(open + 1, depth === 0 ? j - 1 : j)
      if (selector.startsWith('@')) walk(body)
      else if (selector.length > 0) rules.push({ selector, body })
      i = j
    }
  }
  walk(stripCssComments(css))
  return rules
}

function cssDeclarations(body: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const part of body.split(';')) {
    const idx = part.indexOf(':')
    if (idx === -1) continue
    const prop = part.slice(0, idx).trim().toLowerCase()
    const value = part
      .slice(idx + 1)
      .trim()
      .toLowerCase()
    if (prop.length > 0) out.set(prop, value)
  }
  return out
}

function hasCss(css: string | undefined): boolean {
  return typeof css === 'string' && stripCssComments(css).trim().length > 0
}

function notApplicable(id: DesignCheckId, surface: DesignSurface): CheckResult {
  return {
    id,
    tier: CHECK_TIERS[id],
    surface,
    status: 'N/A',
    reason: SURFACE_PROFILES[surface].notApplicableReason,
    reasonCode: 'surface-not-applicable',
  }
}

function unverified(id: DesignCheckId, surface: DesignSurface, reason: string): CheckResult {
  return {
    id,
    tier: CHECK_TIERS[id],
    surface,
    status: 'UNVERIFIED',
    reason,
    reasonCode: 'evidence-absent',
  }
}

// ---------------------------------------------------------------------------
// Colour / contrast (WCAG formula)
// ---------------------------------------------------------------------------

interface Rgba {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly a: number
}

const NAMED_COLORS: Readonly<Record<string, Rgba>> = {
  black: { r: 0, g: 0, b: 0, a: 1 },
  white: { r: 255, g: 255, b: 255, a: 1 },
  red: { r: 255, g: 0, b: 0, a: 1 },
  green: { r: 0, g: 128, b: 0, a: 1 },
  blue: { r: 0, g: 0, b: 255, a: 1 },
  gray: { r: 128, g: 128, b: 128, a: 1 },
  grey: { r: 128, g: 128, b: 128, a: 1 },
  yellow: { r: 255, g: 255, b: 0, a: 1 },
}

export function parseColor(input: string): Rgba | undefined {
  const value = input.trim().toLowerCase()
  const named = NAMED_COLORS[value]
  if (named) return named

  const hex = /^#([0-9a-f]{3,8})$/.exec(value)
  if (hex) {
    const h = hex[1] ?? ''
    if (h.length === 3 || h.length === 4) {
      const [r, g, b, a] = [...h].map((c) => Number.parseInt(c + c, 16))
      return { r: r ?? 0, g: g ?? 0, b: b ?? 0, a: h.length === 4 ? (a ?? 255) / 255 : 1 }
    }
    if (h.length === 6 || h.length === 8) {
      const r = Number.parseInt(h.slice(0, 2), 16)
      const g = Number.parseInt(h.slice(2, 4), 16)
      const b = Number.parseInt(h.slice(4, 6), 16)
      const a = h.length === 8 ? Number.parseInt(h.slice(6, 8), 16) / 255 : 1
      return { r, g, b, a }
    }
    return undefined
  }

  const fn = /^rgba?\(([^)]+)\)$/.exec(value)
  if (fn) {
    const parts = (fn[1] ?? '').split(/[,\s/]+/).filter((p) => p.length > 0)
    if (parts.length < 3) return undefined
    const channel = (p: string): number => {
      if (p.endsWith('%')) return Math.round((Number.parseFloat(p) / 100) * 255)
      return Math.round(Number.parseFloat(p))
    }
    const r = channel(parts[0] ?? '')
    const g = channel(parts[1] ?? '')
    const b = channel(parts[2] ?? '')
    if ([r, g, b].some((n) => !Number.isFinite(n))) return undefined
    let a = 1
    if (parts[3] !== undefined) {
      a = parts[3].endsWith('%') ? Number.parseFloat(parts[3]) / 100 : Number.parseFloat(parts[3])
      if (!Number.isFinite(a)) return undefined
    }
    return { r, g, b, a }
  }

  return undefined
}

function compositeOver(fg: Rgba, bg: Rgba): Rgba {
  const a = fg.a
  return {
    r: Math.round(fg.r * a + bg.r * (1 - a)),
    g: Math.round(fg.g * a + bg.g * (1 - a)),
    b: Math.round(fg.b * a + bg.b * (1 - a)),
    a: 1,
  }
}

function relativeLuminance(c: Rgba): number {
  const linear = (v: number): number => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b)
}

/** WCAG contrast ratio (1..21). Throws TypeError on an unparseable colour. */
export function contrastRatio(fg: string, bg: string): number {
  const fgColor = parseColor(fg)
  const bgColor = parseColor(bg)
  if (!fgColor) throw new TypeError(`Unparseable foreground colour: ${fg}`)
  if (!bgColor) throw new TypeError(`Unparseable background colour: ${bg}`)
  const bgOpaque =
    bgColor.a < 1 ? compositeOver(bgColor, { r: 255, g: 255, b: 255, a: 1 }) : bgColor
  const fgOpaque = fgColor.a < 1 ? compositeOver(fgColor, bgOpaque) : fgColor
  const l1 = relativeLuminance(fgOpaque)
  const l2 = relativeLuminance(bgOpaque)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 10000) / 10000
}

export interface ContrastOptions {
  readonly surface?: DesignSurface
  readonly minRatio?: number
}

export function checkContrast(
  pairs: readonly ColorPair[] | undefined,
  options?: ContrastOptions,
): CheckResult {
  const surface = options?.surface ?? 'web'
  if (surface !== 'web') return notApplicable('contrast', surface)
  if (!pairs || pairs.length === 0) {
    return unverified(
      'contrast',
      surface,
      'No foreground/background colour pairs supplied as evidence.',
    )
  }
  const details: Array<Record<string, unknown>> = []
  const problems: string[] = []
  for (const pair of pairs) {
    const label = pair.label ?? `${pair.fg} on ${pair.bg}`
    const required = pair.minRatio ?? options?.minRatio ?? (pair.largeText ? 3 : 4.5)
    let ratio: number
    try {
      ratio = contrastRatio(pair.fg, pair.bg)
    } catch (error) {
      problems.push(`${label}: ${error instanceof Error ? error.message : 'unparseable colour'}`)
      details.push({ label, fg: pair.fg, bg: pair.bg, minRatio: required, pass: false })
      continue
    }
    const pass = ratio >= required
    if (!pass) problems.push(`${label}: contrast ${ratio.toFixed(2)} below ${required}`)
    details.push({
      label,
      fg: pair.fg,
      bg: pair.bg,
      ratio: Math.round(ratio * 100) / 100,
      minRatio: required,
      pass,
    })
  }
  if (problems.length > 0) {
    return {
      id: 'contrast',
      tier: 'Floor',
      surface,
      status: 'FAIL',
      message: problems.join('; '),
      details: { pairs: details },
    }
  }
  return { id: 'contrast', tier: 'Floor', surface, status: 'PASS', details: { pairs: details } }
}

// ---------------------------------------------------------------------------
// Focus-visible / reduced-motion / touch targets / headings / placeholder
// ---------------------------------------------------------------------------

export function checkFocusVisible(
  css: string | undefined,
  options?: { surface?: DesignSurface },
): CheckResult {
  const surface = options?.surface ?? 'web'
  if (surface !== 'web') return notApplicable('focus-visible', surface)
  if (!hasCss(css)) return unverified('focus-visible', surface, 'No CSS supplied as evidence.')
  const rules = parseCssRules(css ?? '')
  const focusVisibleRules = rules.filter((r) => r.selector.includes(':focus-visible'))
  if (focusVisibleRules.length === 0) {
    return {
      id: 'focus-visible',
      tier: 'Floor',
      surface,
      status: 'FAIL',
      message: 'No :focus-visible indicator in CSS (a plain :focus rule is not sufficient).',
    }
  }
  const indicatorProps = [
    'outline',
    'box-shadow',
    'border',
    'border-width',
    'background',
    'background-color',
  ]
  const hasIndicator = focusVisibleRules.some((rule) => {
    const decls = cssDeclarations(rule.body)
    return indicatorProps.some((prop) => {
      const value = decls.get(prop)
      return value !== undefined && !/^(none|0)\b/.test(value)
    })
  })
  if (!hasIndicator) {
    return {
      id: 'focus-visible',
      tier: 'Floor',
      surface,
      status: 'FAIL',
      message:
        ':focus-visible is present but removes the indicator (outline: none without an alternative).',
    }
  }
  return { id: 'focus-visible', tier: 'Floor', surface, status: 'PASS' }
}

export function checkPrefersReducedMotion(
  css: string | undefined,
  options?: { surface?: DesignSurface },
): CheckResult {
  const surface = options?.surface ?? 'web'
  if (surface !== 'web') return notApplicable('prefers-reduced-motion', surface)
  if (!hasCss(css))
    return unverified('prefers-reduced-motion', surface, 'No CSS supplied as evidence.')
  const text = stripCssComments(css ?? '')
  const hasReducedMotion = /@media[^{]*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/i.test(text)
  if (hasReducedMotion)
    return { id: 'prefers-reduced-motion', tier: 'Floor', surface, status: 'PASS' }
  const hasMotion = /\b(?:animation|transition)(?:-[a-z-]+)?\s*:/i.test(text)
  if (hasMotion) {
    return {
      id: 'prefers-reduced-motion',
      tier: 'Floor',
      surface,
      status: 'FAIL',
      message: 'CSS declares animation/transition without a prefers-reduced-motion: reduce block.',
    }
  }
  return {
    id: 'prefers-reduced-motion',
    tier: 'Floor',
    surface,
    status: 'PASS',
    message: 'No animation/transition declared; nothing to gate behind prefers-reduced-motion.',
  }
}

export interface TouchTargetOptions {
  readonly surface?: DesignSurface
  readonly minPx?: number
  readonly targets?: readonly TouchTargetSize[]
}

const INTERACTIVE_SELECTOR =
  /(?:^|[\s>+~,(])(button|a|input|select|textarea)(?:\b|[\s.:#[])|role\s*=\s*["']?button|\.(?:btn|button|touch-target|target)\b/i

function cssPx(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const m = /^(-?\d+(?:\.\d+)?)(px|rem|em)$/.exec(value.trim().toLowerCase())
  if (!m) return undefined
  const amount = Number.parseFloat(m[1] ?? '')
  if (!Number.isFinite(amount)) return undefined
  return m[2] === 'px' ? amount : amount * 16
}

export function checkTouchTargets(
  css: string | undefined,
  options?: TouchTargetOptions,
): CheckResult {
  const surface = options?.surface ?? 'web'
  if (surface !== 'web') return notApplicable('touch-target', surface)
  const minPx = options?.minPx ?? MIN_TOUCH_TARGET_PX

  const found: Array<{
    label: string
    widthPx?: number | undefined
    heightPx?: number | undefined
  }> = []
  for (const target of options?.targets ?? []) {
    found.push({
      label: target.label ?? 'explicit target',
      widthPx: target.widthPx,
      heightPx: target.heightPx,
    })
  }
  if (found.length === 0 && hasCss(css)) {
    for (const rule of parseCssRules(css ?? '')) {
      if (!INTERACTIVE_SELECTOR.test(rule.selector)) continue
      const decls = cssDeclarations(rule.body)
      const widthPx = cssPx(decls.get('min-width') ?? decls.get('width'))
      const heightPx = cssPx(decls.get('min-height') ?? decls.get('height'))
      if (widthPx !== undefined || heightPx !== undefined) {
        found.push({ label: rule.selector.trim(), widthPx, heightPx })
      }
    }
  }
  if (found.length === 0) {
    return unverified(
      'touch-target',
      surface,
      'No interactive target sizes found in the supplied CSS evidence.',
    )
  }
  const violations = found.filter(
    (t) =>
      (t.widthPx !== undefined && t.widthPx < minPx) ||
      (t.heightPx !== undefined && t.heightPx < minPx),
  )
  const details = { minPx, targets: found, violations }
  if (violations.length > 0) {
    return {
      id: 'touch-target',
      tier: 'Floor',
      surface,
      status: 'FAIL',
      message: `${violations.length} interactive target(s) below ${minPx}px: ${violations.map((v) => v.label).join(', ')}`,
      details,
    }
  }
  return { id: 'touch-target', tier: 'Floor', surface, status: 'PASS', details }
}

export function checkHeadingOrder(
  html: string | undefined,
  options?: { surface?: DesignSurface },
): CheckResult {
  const surface = options?.surface ?? 'web'
  if (surface !== 'web') return notApplicable('heading-order', surface)
  if (typeof html !== 'string')
    return unverified('heading-order', surface, 'No HTML supplied as evidence.')
  const levels = [...html.matchAll(/<h([1-6])\b[^>]*>/gi)].map((m) =>
    Number.parseInt(m[1] ?? '0', 10),
  )
  if (levels.length === 0)
    return unverified('heading-order', surface, 'No headings found in the supplied HTML evidence.')
  const problems: string[] = []
  if (levels[0] !== 1) problems.push(`first heading is h${levels[0]}, expected h1`)
  for (let i = 1; i < levels.length; i++) {
    const prev = levels[i - 1] ?? 1
    const cur = levels[i] ?? prev
    if (cur > prev + 1) problems.push(`heading level jumps h${prev} -> h${cur}`)
  }
  const details = { headings: levels }
  if (problems.length > 0) {
    return {
      id: 'heading-order',
      tier: 'Floor',
      surface,
      status: 'FAIL',
      message: problems.join('; '),
      details,
    }
  }
  return { id: 'heading-order', tier: 'Floor', surface, status: 'PASS', details }
}

const PLACEHOLDER_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'lorem ipsum', pattern: /lorem\s+ipsum/i },
  { label: 'placeholder text', pattern: /placeholder\s+text/i },
  {
    label: 'your text/title/content here',
    pattern: /your\s+(?:text|title|content|heading|name)\s+here/i,
  },
  { label: 'insert ... here', pattern: /insert\s+.+?\s+here/i },
  { label: 'filler text', pattern: /filler\s+text/i },
  { label: 'example title/heading/text', pattern: /example\s+(?:title|heading|text)\b/i },
]

export function checkPlaceholderText(
  text: string | undefined,
  options?: { surface?: DesignSurface },
): CheckResult {
  const surface = options?.surface ?? 'web'
  if (surface !== 'web') return notApplicable('placeholder-text', surface)
  if (typeof text !== 'string') {
    return unverified(
      'placeholder-text',
      surface,
      'No text/HTML supplied for the placeholder scan.',
    )
  }
  const stripped = text
    .replace(/<script[\s\S]*?<\/script[^>]*>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
  if (stripped.trim().length === 0) {
    return unverified(
      'placeholder-text',
      surface,
      'No visible text supplied for the placeholder scan.',
    )
  }
  const matches = PLACEHOLDER_PATTERNS.filter((p) => p.pattern.test(stripped)).map((p) => p.label)
  if (matches.length > 0) {
    return {
      id: 'placeholder-text',
      tier: 'Reflex',
      surface,
      status: 'FAIL',
      message: `Placeholder/invented copy heuristics matched: ${matches.join(', ')}`,
      details: { matches },
    }
  }
  return { id: 'placeholder-text', tier: 'Reflex', surface, status: 'PASS' }
}

// ---------------------------------------------------------------------------
// Console-evidence slot + TUI data checks
// ---------------------------------------------------------------------------

export function checkConsoleErrors(
  evidence: BrowserEvidence | readonly string[] | undefined,
  options?: { surface?: DesignSurface },
): CheckResult {
  const surface = options?.surface ?? 'web'
  if (surface !== 'web') return notApplicable('console-errors', surface)

  let errors: readonly string[] | undefined
  if (Array.isArray(evidence)) {
    errors = evidence
  } else if (evidence !== undefined) {
    const browser = evidence as BrowserEvidence
    if (browser.consoleErrors !== undefined || browser.pageErrors !== undefined) {
      errors = [...(browser.consoleErrors ?? []), ...(browser.pageErrors ?? [])]
    }
  }
  if (errors === undefined) {
    return unverified(
      'console-errors',
      surface,
      'Browser console evidence absent; supply consoleErrors/browserEvidence (Playwright evidence is advisory, deterministic slots still required).',
    )
  }
  if (errors.length > 0) {
    return {
      id: 'console-errors',
      tier: 'Floor',
      surface,
      status: 'FAIL',
      message: `${errors.length} console/page error(s) reported`,
      details: { errorCount: errors.length, errors: [...errors] },
    }
  }
  return {
    id: 'console-errors',
    tier: 'Floor',
    surface,
    status: 'PASS',
    details: { errorCount: 0 },
  }
}

function tuiDataCheck(
  id: DesignCheckId,
  surface: DesignSurface,
  value: boolean | undefined,
  label: string,
): CheckResult {
  if (surface !== 'tui') return notApplicable(id, surface)
  if (value === undefined) {
    return {
      id,
      tier: CHECK_TIERS[id],
      surface,
      status: 'N/A',
      reason: `No TUI ${label} evidence supplied; check is N/A-with-reason rather than a spurious FAIL.`,
      reasonCode: 'evidence-absent',
    }
  }
  return {
    id,
    tier: CHECK_TIERS[id],
    surface,
    status: value ? 'PASS' : 'FAIL',
    ...(value ? {} : { message: `TUI ${label} evidence reports the invariant does not hold.` }),
  }
}

// ---------------------------------------------------------------------------
// Full run per surface
// ---------------------------------------------------------------------------

export function runDesignEvidenceChecks(input: DesignEvidenceInput): CheckResult[] {
  const { surface } = input
  return [
    checkContrast(input.colorPairs, { surface }),
    checkFocusVisible(input.css, { surface }),
    checkPrefersReducedMotion(input.css, { surface }),
    checkTouchTargets(input.css, {
      surface,
      ...(input.touchTargets !== undefined ? { targets: input.touchTargets } : {}),
    }),
    checkHeadingOrder(input.html, { surface }),
    checkPlaceholderText(input.text ?? input.html, { surface }),
    checkConsoleErrors(input.browserEvidence ?? input.consoleErrors, { surface }),
    tuiDataCheck(
      'tui-keyboard-navigation',
      surface,
      input.tuiEvidence?.keyboardNavigable,
      'keyboard-navigation',
    ),
    tuiDataCheck(
      'tui-focus-indicator',
      surface,
      input.tuiEvidence?.hasFocusIndicator,
      'focus-indicator',
    ),
    tuiDataCheck('tui-text-overflow', surface, input.tuiEvidence?.overflowHandled, 'text-overflow'),
  ]
}

// ---------------------------------------------------------------------------
// Waivers + gate evaluator (verdict from machine JSON only)
// ---------------------------------------------------------------------------

export interface WaiverValidation {
  readonly valid: boolean
  readonly expired: boolean
  readonly errors: readonly string[]
}

function parseInstant(value: string | undefined): number {
  if (typeof value !== 'string' || value.trim().length === 0) return Number.NaN
  return Date.parse(value)
}

export function validateWaiver(
  waiver: Waiver | undefined,
  options?: { now?: string | Date },
): WaiverValidation {
  const errors: string[] = []
  if (!waiver) return { valid: false, expired: false, errors: ['waiver is missing'] }
  if (typeof waiver.owner !== 'string' || waiver.owner.trim().length === 0)
    errors.push('waiver owner is required')
  if (typeof waiver.reason !== 'string' || waiver.reason.trim().length === 0)
    errors.push('waiver reason is required')

  const nowMs =
    options?.now instanceof Date
      ? options.now.getTime()
      : parseInstant(options?.now ?? new Date().toISOString())
  const expiresMs = parseInstant(waiver.expiresAt)
  const recheckMs = parseInstant(waiver.recheckAt)
  if (!Number.isFinite(expiresMs)) errors.push('waiver expiry is missing or unparseable')
  if (!Number.isFinite(recheckMs)) errors.push('waiver recheck instant is missing or unparseable')
  if (Number.isFinite(expiresMs) && Number.isFinite(recheckMs) && recheckMs > expiresMs) {
    errors.push('waiver recheck must be at or before expiry')
  }
  const expired = Number.isFinite(expiresMs) && Number.isFinite(nowMs) && expiresMs <= nowMs
  if (expired) errors.push('waiver is expired')
  return { valid: errors.length === 0, expired, errors }
}

export function applyWaiver(result: CheckResult, waiver: Waiver): CheckResult {
  return { ...result, status: 'WAIVED', waiver }
}

export interface GateOptions {
  readonly now?: string | Date
  /** Overrides the surface profile's required-evidence list. */
  readonly requiredEvidence?: readonly string[]
  readonly surface?: DesignSurface
}

export interface GateEvaluation {
  readonly verdict: DesignVerdict
  /** Results after waiver normalization (invalid/expired/Floor waivers → FAIL). */
  readonly results: readonly CheckResult[]
  readonly failures: readonly string[]
  readonly incomplete: readonly string[]
  readonly waived: readonly string[]
  readonly reasons: readonly string[]
}

export function evaluateDesignEvidenceGate(
  results: readonly CheckResult[],
  options?: GateOptions,
): GateEvaluation {
  const now = options?.now ?? new Date().toISOString()
  const requiredEvidence =
    options?.requiredEvidence ??
    (options?.surface ? SURFACE_PROFILES[options.surface].requiredEvidence : [])
  const reasons: string[] = []
  const failures: string[] = []
  const waived: string[] = []

  const normalized = results.map((result) => {
    if (result.status !== 'WAIVED') return result
    if (result.tier === 'Floor') {
      const message = 'Floor tier is NON-WAIVABLE; waiver rejected.'
      reasons.push(`${result.id}: ${message}`)
      failures.push(result.id)
      return { ...result, status: 'FAIL' as const, message }
    }
    const validation = validateWaiver(result.waiver, { now })
    if (!validation.valid) {
      const message = `Invalid waiver for ${result.id}: ${validation.errors.join('; ')}.`
      reasons.push(message)
      failures.push(result.id)
      return { ...result, status: 'FAIL' as const, message }
    }
    waived.push(result.id)
    reasons.push(
      `${result.id}: waived by ${result.waiver?.owner} until ${result.waiver?.expiresAt} (recheck ${result.waiver?.recheckAt}).`,
    )
    return result
  })

  // Blocking: any unwaived FAIL at Floor/Reflex. Finish-tier FAILs are recorded polish, not blockers.
  const blocking = normalized.filter((r) => r.status === 'FAIL' && r.tier !== 'Finish')
  for (const r of normalized) {
    if (r.status === 'FAIL' && !blocking.includes(r))
      reasons.push(`${r.id}: Finish-tier failure recorded, non-blocking.`)
    if (r.status === 'FAIL' && r.tier !== 'Finish' && !failures.includes(r.id)) failures.push(r.id)
  }

  const incomplete: string[] = []
  for (const requiredId of requiredEvidence) {
    const found = normalized.find((r) => r.id === requiredId)
    if (!found) {
      incomplete.push(requiredId)
      reasons.push(`${requiredId}: required evidence missing (no result).`)
    } else if (found.status === 'UNVERIFIED') {
      incomplete.push(requiredId)
      reasons.push(
        `${requiredId}: required evidence UNVERIFIED — ${found.reason ?? 'evidence missing'}`,
      )
    } else if (found.status === 'N/A' && found.reasonCode === 'evidence-absent') {
      incomplete.push(requiredId)
      reasons.push(`${requiredId}: required evidence absent (N/A-with-reason).`)
    }
  }

  let verdict: DesignVerdict
  if (blocking.length > 0) verdict = 'FAIL'
  else if (incomplete.length > 0) verdict = 'INCOMPLETE'
  else if (waived.length > 0) verdict = 'PASS_WITH_WAIVERS'
  else verdict = 'PASS'

  return { verdict, results: normalized, failures, incomplete, waived, reasons }
}

/** Alias. */
export const evaluateGate = evaluateDesignEvidenceGate

// ---------------------------------------------------------------------------
// Safe autofixes (allowlisted + re-gated only)
// ---------------------------------------------------------------------------

export const SAFE_AUTOFIX_ALLOWLIST = [
  'add-focus-visible-outline',
  'add-reduced-motion-media-query',
] as const
export type SafeAutofixId = (typeof SAFE_AUTOFIX_ALLOWLIST)[number]

export interface AutofixResult {
  readonly css: string
  readonly applied: ReadonlyArray<{ readonly id: SafeAutofixId; readonly description: string }>
  readonly rejected: readonly string[]
}

export function applySafeAutofixes(
  input: { readonly css?: string },
  options?: { readonly allow?: readonly string[] },
): AutofixResult {
  const requested = options?.allow ?? [...SAFE_AUTOFIX_ALLOWLIST]
  const rejected = requested.filter(
    (id) => !(SAFE_AUTOFIX_ALLOWLIST as readonly string[]).includes(id),
  )
  const allowed = new Set(
    requested.filter((id) => (SAFE_AUTOFIX_ALLOWLIST as readonly string[]).includes(id)),
  )
  let css = input.css ?? ''
  const applied: Array<{ id: SafeAutofixId; description: string }> = []

  if (
    allowed.has('add-focus-visible-outline') &&
    hasCss(css) &&
    checkFocusVisible(css).status !== 'PASS'
  ) {
    css = `${css.trimEnd()}\n:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }\n`
    applied.push({
      id: 'add-focus-visible-outline',
      description: 'Append a :focus-visible outline rule.',
    })
  }
  if (
    allowed.has('add-reduced-motion-media-query') &&
    hasCss(css) &&
    checkPrefersReducedMotion(css).status === 'FAIL'
  ) {
    css = `${css.trimEnd()}\n@media (prefers-reduced-motion: reduce) {\n  *, *::before, *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }\n}\n`
    applied.push({
      id: 'add-reduced-motion-media-query',
      description:
        'Append a prefers-reduced-motion block neutralizing animation/transition duration.',
    })
  }
  return { css, applied, rejected }
}

export interface AutofixRegateResult extends AutofixResult {
  readonly results: readonly CheckResult[]
  readonly evaluation: GateEvaluation
}

/**
 * Apply allowlisted fixes, then RE-RUN the deterministic checks on the fixed
 * CSS and re-evaluate the gate. The verdict always comes from the re-run.
 */
export function applySafeAutofixesAndRegate(
  input: DesignEvidenceInput,
  options?: { readonly now?: string | Date; readonly allow?: readonly string[] },
): AutofixRegateResult {
  const fixed = applySafeAutofixes(
    input.css !== undefined ? { css: input.css } : {},
    options?.allow !== undefined ? { allow: options.allow } : undefined,
  )
  const results = runDesignEvidenceChecks({ ...input, css: fixed.css })
  const evaluation = evaluateDesignEvidenceGate(results, {
    surface: input.surface,
    ...(options?.now !== undefined ? { now: options.now } : {}),
  })
  return { ...fixed, results, evaluation }
}

/** Alias. */
export const autofixAndRegate = applySafeAutofixesAndRegate

// ---------------------------------------------------------------------------
// Receipt builder v1 (shared schema shape with future PR17)
// ---------------------------------------------------------------------------

export function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

/** Hash a path→content map; keys are sorted for determinism. */
export function hashArtifacts(artifacts: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of Object.keys(artifacts).sort()) {
    out[key] = sha256Hex(artifacts[key] ?? '')
  }
  return out
}

/** Canonical JSON: object keys sorted recursively; arrays keep order. */
export function canonicalJson(value: unknown): string {
  const normalize = (v: unknown): unknown => {
    if (v === null || typeof v === 'number') return Number.isFinite(v) ? v : null
    if (typeof v === 'string' || typeof v === 'boolean') return v
    if (Array.isArray(v)) return v.map((item) => normalize(item) ?? null)
    if (typeof v === 'object') {
      const out: Record<string, unknown> = {}
      for (const key of Object.keys(v).sort()) {
        const item = (v as Record<string, unknown>)[key]
        if (item !== undefined) out[key] = normalize(item)
      }
      return out
    }
    return null
  }
  return JSON.stringify(normalize(value)) ?? 'null'
}

export interface DesignEvidenceReceiptV1 {
  readonly schemaVersion: typeof DESIGN_EVIDENCE_RECEIPT_SCHEMA
  readonly kind: 'design-evidence'
  readonly commit: string
  readonly url?: string
  readonly surface: DesignSurface
  /** `widthxheight` for web, `columnsxrows` for tui/cli. */
  readonly viewportOrTerminal: string
  readonly toolVersion: string
  readonly session: string
  readonly artifactHashes: Readonly<Record<string, string>>
  readonly generatedAt: string
  readonly verdict: DesignVerdict
  readonly requiredEvidence: readonly string[]
  readonly results: readonly CheckResult[]
  readonly summary: {
    readonly pass: number
    readonly notApplicable: number
    readonly waived: number
    readonly fail: number
    readonly unverified: number
  }
  /** Advisory browser evidence (e.g. Playwright). Never decides the verdict. */
  readonly advisoryEvidence?: Readonly<Record<string, unknown>>
  readonly receiptHash: string
}

export interface BuildReceiptInput {
  readonly commit: string
  readonly url?: string
  readonly surface: DesignSurface
  readonly viewportOrTerminal: string
  readonly toolVersion: string
  readonly session: string
  readonly artifactHashes: Readonly<Record<string, string>>
  readonly generatedAt: string
  readonly results: readonly CheckResult[]
  readonly requiredEvidence?: readonly string[]
  readonly advisoryEvidence?: Readonly<Record<string, unknown>>
}

type ReceiptCore = Omit<DesignEvidenceReceiptV1, 'receiptHash'>

function sortedResults(results: readonly CheckResult[]): CheckResult[] {
  return [...results].sort((a, b) =>
    a.id === b.id ? a.tier.localeCompare(b.tier) : a.id.localeCompare(b.id),
  )
}

function requireNonEmpty(field: string, value: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`Design evidence receipt requires a non-empty ${field}`)
  }
}

export function buildDesignEvidenceReceipt(input: BuildReceiptInput): DesignEvidenceReceiptV1 {
  requireNonEmpty('commit', input.commit)
  requireNonEmpty('viewportOrTerminal', input.viewportOrTerminal)
  requireNonEmpty('toolVersion', input.toolVersion)
  requireNonEmpty('session', input.session)
  requireNonEmpty('generatedAt', input.generatedAt)
  if (!Number.isFinite(parseInstant(input.generatedAt))) {
    throw new TypeError('Design evidence receipt generatedAt must be an ISO-8601 instant')
  }
  for (const [path, hash] of Object.entries(input.artifactHashes)) {
    if (!/^[0-9a-f]{64}$/.test(hash)) {
      throw new TypeError(
        `Artifact hash for ${path} must be a SHA-256 hex digest (see hashArtifacts)`,
      )
    }
  }

  const requiredEvidence =
    input.requiredEvidence ?? SURFACE_PROFILES[input.surface].requiredEvidence
  const results = sortedResults(input.results)
  const evaluation = evaluateDesignEvidenceGate(results, {
    surface: input.surface,
    requiredEvidence,
    now: input.generatedAt,
  })
  const finalResults = sortedResults(evaluation.results)
  // Verdict always derives from the normalized machine results — no caller override.
  const verdict = evaluation.verdict

  const summary = { pass: 0, notApplicable: 0, waived: 0, fail: 0, unverified: 0 }
  for (const r of finalResults) {
    if (r.status === 'PASS') summary.pass++
    else if (r.status === 'N/A') summary.notApplicable++
    else if (r.status === 'WAIVED') summary.waived++
    else if (r.status === 'FAIL') summary.fail++
    else summary.unverified++
  }
  const artifactHashes: Record<string, string> = {}
  for (const key of Object.keys(input.artifactHashes).sort()) {
    artifactHashes[key] = input.artifactHashes[key] ?? ''
  }

  const core: ReceiptCore = {
    schemaVersion: DESIGN_EVIDENCE_RECEIPT_SCHEMA,
    kind: 'design-evidence',
    commit: input.commit,
    ...(input.url !== undefined ? { url: input.url } : {}),
    surface: input.surface,
    viewportOrTerminal: input.viewportOrTerminal,
    toolVersion: input.toolVersion,
    session: input.session,
    artifactHashes,
    generatedAt: input.generatedAt,
    verdict,
    requiredEvidence: [...requiredEvidence],
    results: finalResults,
    summary,
    ...(input.advisoryEvidence !== undefined ? { advisoryEvidence: input.advisoryEvidence } : {}),
  }
  const receiptHash = sha256Hex(canonicalJson(core))
  return { ...core, receiptHash }
}

/** Alias. */
export const createDesignEvidenceReceipt = buildDesignEvidenceReceipt

export function verifyDesignEvidenceReceipt(receipt: DesignEvidenceReceiptV1): boolean {
  if (!receipt || typeof receipt.receiptHash !== 'string' || receipt.receiptHash.length === 0)
    return false
  const { receiptHash, ...core } = receipt
  return sha256Hex(canonicalJson(core)) === receiptHash
}
