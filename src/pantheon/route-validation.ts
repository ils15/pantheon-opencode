/**
 * Pre-dispatch route validation for OpenCode V2 delegation (Issue #583).
 *
 * Validates the effective provider, model, and reasoning variant for an entry
 * agent and each delegated child before any transport call is made.
 *
 * ## Precedence (highest to lowest)
 *
 * 1. `explicit-call`: explicit per-call selection passed at dispatch time.
 * 2. `project-config`: project-scoped `.pantheon/active-preset.json`
 *    `overrides.agents[agent]` (global overrides are ignored in V2).
 * 3. `plugin-config`: active plugin preset definition (`presets.mjs` /
 *    `routing.yml`) or host agent default.
 * 4. `restored-session`: model persisted by a restored OpenCode session.
 * 5. `parent-inherit`: child inheriting the parent's model — preserved ONLY
 *    when no mandatory route is defined.
 * 6. `none`: no route supplied anywhere.
 *
 * ## Strict guarantees for mandatory routes
 *
 * When `mandatory` is true:
 * - Never silently clamp/downgrade `variant`.
 * - Never silently switch `providerID`.
 * - Never silently fall back to the parent's model.
 * - Never allow a partially accepted project override to drop a mandatory
 *   agent's override silently.
 * - Refuse if a restored session carries a conflicting model unless the caller
 *   explicitly confirms the host overrides the session model
 *   (`sessionOverrideVerified: true`).
 * - Distinguish `model_unknown_in_plugin` (absent from `CAPABILITY_TABLE` in
 *   `presets.mjs`) from `model_unavailable_in_provider` (absent or disabled in
 *   the host model catalog).
 *
 * ## Separation of requested, resolved, and observed routes
 *
 * Every validation result records `requested`, `resolved`, and `observed`
 * routes separately. Missing fields are marked `'unknown'`. Presence in the
 * host catalog NEVER implies authorization or cost — both stay `'unknown'`.
 *
 * This module maintains NO second model list and performs NO network I/O.
 */
import { type NormalizedHostModel, readHostModelCatalog } from './host-model-catalog.ts'
import { KNOWN_AGENTS } from './model-agents.ts'
import { type ModelOverrideRejection, readModelConfigurationDetailed } from './model-overrides.ts'
import { capabilityEntry, normalizeCapability } from './presets.mjs'

export const ROUTE_PRECEDENCE_ORDER = [
  'explicit-call',
  'project-config',
  'plugin-config',
  'restored-session',
  'parent-inherit',
  'none',
] as const

export type RouteSource = (typeof ROUTE_PRECEDENCE_ORDER)[number]

export type RouteAgentMode = 'primary' | 'subagent' | 'all'

export type RouteRole = 'entry' | 'child'

export type RouteVariant = 'low' | 'medium' | 'high' | 'max'

const KNOWN_AGENTS_SET = new Set<string>(KNOWN_AGENTS)
const VALID_VARIANTS = new Set<string>(['low', 'medium', 'high', 'max'])
const VALID_MODES = new Set<string>(['primary', 'subagent', 'all'])
const MODEL_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:+-]*$/

export interface RouteSpec {
  readonly providerID?: string | undefined
  /** Full `"provider/model-id"` reference, or bare model id when `providerID` is provided. */
  readonly model?: string | undefined
  /** Reasoning variant/effort. `null` means explicitly stripped/none. */
  readonly variant?: RouteVariant | string | null | undefined
}

export interface RecordedRoute {
  readonly providerID: string | 'unknown'
  readonly model: string | 'unknown'
  readonly variant: string | 'unknown' | null
  readonly source: RouteSource | 'unknown'
  /** Never inferred from catalog presence. */
  readonly authorization: 'unknown'
  /** Never inferred from catalog presence. */
  readonly cost: 'unknown'
}

export type RouteFailureCode =
  | 'invalid_role'
  | 'invalid_mode'
  | 'invalid_parent'
  | 'config_read_error'
  | 'override_rejected_partial'
  | 'missing_mandatory_route'
  | 'parent_fallback_forbidden'
  | 'provider_mismatch'
  | 'model_unknown_in_plugin'
  | 'model_unavailable_in_provider'
  | 'invalid_variant'
  | 'variant_unsupported_for_model'
  | 'session_model_mismatch'
  | 'catalog_unavailable'

export interface RouteValidationIssue {
  readonly code: RouteFailureCode
  readonly agent: string
  readonly role: RouteRole
  readonly reason: string
  readonly actionable: string
}

export interface ProjectRouteConfigInput {
  readonly override?: RouteSpec | undefined
  readonly readFailed?: boolean | undefined
  readonly rejected?: readonly ModelOverrideRejection[] | undefined
}

export interface RouteValidationInput {
  readonly agent: string
  readonly role: RouteRole
  readonly mode: RouteAgentMode
  readonly parent?: {
    readonly agent: string
    readonly mode?: RouteAgentMode | undefined
    readonly route?: RouteSpec | undefined
  }
  readonly mandatory: boolean
  readonly explicitCall?: RouteSpec | undefined
  readonly projectConfig?: ProjectRouteConfigInput | undefined
  readonly pluginConfig?: RouteSpec | undefined
  readonly restoredSession?: RouteSpec | undefined
  /**
   * Set to true only when the caller has verified that the host replaces the
   * restored session's model with the resolved route before dispatch.
   */
  readonly sessionOverrideVerified?: boolean | undefined
  readonly observed?: RouteSpec | undefined
  readonly catalog?: readonly NormalizedHostModel[] | undefined
  /** When true (and `mandatory` is true), refuse if `catalog` is undefined. */
  readonly requireCatalog?: boolean | undefined
  /** When true, accept non-canonical agent IDs (e.g. project-local custom agents). */
  readonly allowNonCanonicalAgent?: boolean | undefined
}

export interface RouteValidationResult {
  readonly allowed: boolean
  readonly agent: string
  readonly role: RouteRole
  readonly mode: RouteAgentMode
  readonly parentAgent: string | 'unknown'
  readonly mandatory: boolean
  readonly inheritedFromParent: boolean
  readonly requested: RecordedRoute
  readonly resolved: RecordedRoute
  readonly observed: RecordedRoute
  readonly issues: readonly RouteValidationIssue[]
}

export interface DelegationPlanInput {
  readonly entry: RouteValidationInput
  readonly children: readonly RouteValidationInput[]
}

export interface DelegationPlanValidationResult {
  readonly allowed: boolean
  readonly entry: RouteValidationResult
  readonly children: readonly RouteValidationResult[]
  readonly issues: readonly RouteValidationIssue[]
}

export interface ObservedDispatchRoutes {
  readonly entry?: RouteSpec | undefined
  readonly children?: Readonly<Record<string, RouteSpec | undefined>> | undefined
}

export interface DispatchWithValidationResult<T> {
  readonly dispatched: boolean
  readonly validation: DelegationPlanValidationResult
  readonly transportResult?: T | undefined
}

function unknownRoute(source: RouteSource | 'unknown' = 'unknown'): RecordedRoute {
  return {
    providerID: 'unknown',
    model: 'unknown',
    variant: 'unknown',
    source,
    authorization: 'unknown',
    cost: 'unknown',
  }
}

interface ParsedRouteRef {
  providerID: string | 'unknown'
  modelID: string | 'unknown'
  fullRef: string | 'unknown'
  providerMismatch: boolean
  declaredProvider?: string
  embeddedProvider?: string
}

function parseRouteRef(spec: RouteSpec | undefined): ParsedRouteRef {
  if (!spec) {
    return {
      providerID: 'unknown',
      modelID: 'unknown',
      fullRef: 'unknown',
      providerMismatch: false,
    }
  }
  const declaredProvider =
    typeof spec.providerID === 'string' && spec.providerID.trim().length > 0
      ? spec.providerID.trim()
      : undefined
  const rawModel =
    typeof spec.model === 'string' && spec.model.trim().length > 0 ? spec.model.trim() : undefined

  if (!rawModel) {
    return {
      providerID: declaredProvider ?? 'unknown',
      modelID: 'unknown',
      fullRef: 'unknown',
      providerMismatch: false,
      ...(declaredProvider === undefined ? {} : { declaredProvider }),
    }
  }

  const slashIdx = rawModel.indexOf('/')
  if (slashIdx > 0) {
    const embeddedProvider = rawModel.slice(0, slashIdx)
    const modelID = rawModel.slice(slashIdx + 1)
    if (declaredProvider !== undefined && declaredProvider !== embeddedProvider) {
      return {
        providerID: declaredProvider,
        modelID,
        fullRef: rawModel,
        providerMismatch: true,
        declaredProvider,
        embeddedProvider,
      }
    }
    return {
      providerID: embeddedProvider,
      modelID,
      fullRef: `${embeddedProvider}/${modelID}`,
      providerMismatch: false,
      embeddedProvider,
      ...(declaredProvider === undefined ? {} : { declaredProvider }),
    }
  }

  if (declaredProvider !== undefined) {
    return {
      providerID: declaredProvider,
      modelID: rawModel,
      fullRef: `${declaredProvider}/${rawModel}`,
      providerMismatch: false,
      declaredProvider,
    }
  }

  return {
    providerID: 'unknown',
    modelID: rawModel,
    fullRef: rawModel,
    providerMismatch: false,
  }
}

function toRecordedRoute(
  spec: RouteSpec | undefined,
  source: RouteSource | 'unknown',
): RecordedRoute {
  if (!spec) return unknownRoute(source)
  const parsed = parseRouteRef(spec)
  const variant =
    spec.variant === null
      ? null
      : typeof spec.variant === 'string' && spec.variant.trim().length > 0
        ? spec.variant.trim()
        : 'unknown'
  return {
    providerID: parsed.providerID,
    model: parsed.fullRef,
    variant,
    source,
    authorization: 'unknown',
    cost: 'unknown',
  }
}

function hasAnyRouteField(spec: RouteSpec | undefined): boolean {
  if (!spec) return false
  const hasModel = typeof spec.model === 'string' && spec.model.trim().length > 0
  const hasProvider = typeof spec.providerID === 'string' && spec.providerID.trim().length > 0
  const hasVariant = spec.variant !== undefined
  return hasModel || hasProvider || hasVariant
}

function hasExplicitModel(spec: RouteSpec | undefined): boolean {
  return typeof spec?.model === 'string' && spec.model.trim().length > 0
}

function routesMatch(a: RecordedRoute, b: RecordedRoute): boolean {
  if (a.providerID !== b.providerID) return false
  if (a.model !== b.model) return false
  if (a.variant !== 'unknown' && b.variant !== 'unknown' && a.variant !== b.variant) {
    return false
  }
  return true
}

function findCatalogEntry(
  catalog: readonly NormalizedHostModel[],
  providerID: string,
  modelID: string,
): NormalizedHostModel | undefined {
  return catalog.find((entry) => entry.providerID === providerID && entry.id === modelID)
}

function validateModeAndParent(input: RouteValidationInput, issues: RouteValidationIssue[]): void {
  if (typeof input.agent !== 'string' || input.agent.trim().length === 0) {
    issues.push({
      code: 'invalid_role',
      agent: String(input.agent ?? ''),
      role: input.role,
      reason: 'Agent ID is missing or empty.',
      actionable: 'Specify a valid canonical Pantheon agent ID.',
    })
  } else if (!input.allowNonCanonicalAgent && !KNOWN_AGENTS_SET.has(input.agent)) {
    issues.push({
      code: 'invalid_role',
      agent: input.agent,
      role: input.role,
      reason: `Agent "${input.agent}" is not a canonical Pantheon agent.`,
      actionable: `Use one of the canonical agents (${KNOWN_AGENTS.join(', ')}) or enable allowNonCanonicalAgent.`,
    })
  }

  if (input.role !== 'entry' && input.role !== 'child') {
    issues.push({
      code: 'invalid_role',
      agent: input.agent,
      role: input.role,
      reason: `Role "${String(input.role)}" is invalid; expected "entry" or "child".`,
      actionable: 'Set role to "entry" for the top-level agent or "child" for delegated subagents.',
    })
  }

  if (!VALID_MODES.has(input.mode)) {
    issues.push({
      code: 'invalid_mode',
      agent: input.agent,
      role: input.role,
      reason: `Mode "${String(input.mode)}" is invalid; expected "primary", "subagent", or "all".`,
      actionable: 'Set mode to "primary", "subagent", or "all".',
    })
  } else if (input.role === 'entry' && input.mode === 'subagent') {
    issues.push({
      code: 'invalid_mode',
      agent: input.agent,
      role: input.role,
      reason: `Entry agent "${input.agent}" cannot run in "subagent" mode.`,
      actionable: 'Use mode "primary" or "all" for entry agents.',
    })
  } else if (input.role === 'child' && input.mode === 'primary') {
    issues.push({
      code: 'invalid_mode',
      agent: input.agent,
      role: input.role,
      reason: `Child agent "${input.agent}" cannot run in "primary" mode.`,
      actionable: 'Use mode "subagent" or "all" for delegated child agents.',
    })
  }

  if (input.role === 'child') {
    if (
      !input.parent ||
      typeof input.parent.agent !== 'string' ||
      input.parent.agent.trim() === ''
    ) {
      issues.push({
        code: 'invalid_parent',
        agent: input.agent,
        role: input.role,
        reason: `Child agent "${input.agent}" is missing its parent agent reference.`,
        actionable: 'Provide parent.agent for every child route validation.',
      })
    } else if (input.parent.mode === 'subagent') {
      issues.push({
        code: 'invalid_parent',
        agent: input.agent,
        role: input.role,
        reason: `Parent agent "${input.parent.agent}" has mode "subagent" and cannot be the entry parent.`,
        actionable: 'Ensure the parent agent runs in "primary" or "all" mode.',
      })
    }
  } else if (input.role === 'entry' && input.parent !== undefined) {
    issues.push({
      code: 'invalid_parent',
      agent: input.agent,
      role: input.role,
      reason: `Entry agent "${input.agent}" must not declare a parent agent.`,
      actionable: 'Remove parent from the entry route or change role to "child".',
    })
  }
}

/**
 * Validate a single agent route (entry or child) before dispatch.
 *
 * Returns separate `requested`, `resolved`, and `observed` route records.
 * Missing data is marked `'unknown'`, and authorization/cost are never inferred
 * from catalog presence.
 */
export function validateRoute(input: RouteValidationInput): RouteValidationResult {
  const issues: RouteValidationIssue[] = []
  const parentAgent = input.parent?.agent?.trim() || 'unknown'
  const observed = toRecordedRoute(input.observed, input.observed ? 'unknown' : 'unknown')

  validateModeAndParent(input, issues)

  // Determine the requested route source using strict precedence.
  let requestedSpec: RouteSpec | undefined
  let requestedSource: RouteSource = 'none'
  if (hasAnyRouteField(input.explicitCall)) {
    requestedSpec = input.explicitCall
    requestedSource = 'explicit-call'
  } else if (hasAnyRouteField(input.projectConfig?.override)) {
    requestedSpec = input.projectConfig?.override
    requestedSource = 'project-config'
  } else if (hasAnyRouteField(input.pluginConfig)) {
    requestedSpec = input.pluginConfig
    requestedSource = 'plugin-config'
  } else if (hasAnyRouteField(input.restoredSession)) {
    requestedSpec = input.restoredSession
    requestedSource = 'restored-session'
  }

  const requested = toRecordedRoute(requestedSpec, requestedSource)

  // Check project config integrity for mandatory routes.
  if (input.mandatory && input.projectConfig?.readFailed) {
    issues.push({
      code: 'config_read_error',
      agent: input.agent,
      role: input.role,
      reason: `Project model configuration could not be read for mandatory route "${input.agent}".`,
      actionable:
        'Fix or remove the unreadable/invalid .pantheon/active-preset.json before dispatching.',
    })
  }

  if (input.mandatory && input.projectConfig?.rejected) {
    const agentRejection = input.projectConfig.rejected.find((item) => item.agent === input.agent)
    if (agentRejection) {
      issues.push({
        code: 'override_rejected_partial',
        agent: input.agent,
        role: input.role,
        reason: `Project override for "${input.agent}" was rejected (${agentRejection.reason}) while other overrides may have been accepted.`,
        actionable: `Fix the overrides.agents.${input.agent} entry in .pantheon/active-preset.json so the mandatory route is applied explicitly.`,
      })
    }
  }

  // Handle child without an explicit route (inheritance vs mandatory refusal).
  let resolvedSpec: RouteSpec | undefined = requestedSpec
  let resolvedSource: RouteSource = requestedSource
  let inheritedFromParent = false

  if (!hasExplicitModel(resolvedSpec)) {
    if (input.role === 'child' && hasExplicitModel(input.parent?.route)) {
      if (input.mandatory) {
        issues.push({
          code: 'parent_fallback_forbidden',
          agent: input.agent,
          role: input.role,
          reason: `Child "${input.agent}" has no explicit model and would silently inherit parent "${parentAgent}"'s model under a mandatory route.`,
          actionable: `Set an explicit model for "${input.agent}" via explicitCall, project config, or plugin config.`,
        })
      } else {
        resolvedSpec = input.parent?.route
        resolvedSource = 'parent-inherit'
        inheritedFromParent = true
      }
    } else if (input.mandatory) {
      issues.push({
        code: 'missing_mandatory_route',
        agent: input.agent,
        role: input.role,
        reason: `No model route is defined for mandatory ${input.role} "${input.agent}".`,
        actionable: `Provide an explicit provider/model for "${input.agent}" via explicitCall, project config, or plugin config.`,
      })
    }
  }

  const resolved = toRecordedRoute(resolvedSpec, resolvedSource)

  // Validate model/provider/variant when a route is resolved.
  if (hasExplicitModel(resolvedSpec)) {
    const parsed = parseRouteRef(resolvedSpec)

    if (parsed.providerMismatch) {
      issues.push({
        code: 'provider_mismatch',
        agent: input.agent,
        role: input.role,
        reason: `Declared provider "${parsed.declaredProvider}" does not match model prefix "${parsed.embeddedProvider}" in "${resolvedSpec?.model}".`,
        actionable: 'Use a single consistent providerID matching the provider/model prefix.',
      })
    } else if (!MODEL_REF_PATTERN.test(parsed.fullRef)) {
      issues.push({
        code: 'model_unknown_in_plugin',
        agent: input.agent,
        role: input.role,
        reason: `Model reference "${parsed.fullRef}" is not in provider/model format.`,
        actionable: 'Specify the model as "provider/model-id" (e.g. "openai/gpt-5.6").',
      })
    } else {
      // 1. Plugin capability table check (distinguished from provider availability).
      let knownInPlugin = true
      try {
        capabilityEntry(parsed.fullRef)
      } catch {
        knownInPlugin = false
        issues.push({
          code: 'model_unknown_in_plugin',
          agent: input.agent,
          role: input.role,
          reason: `Model "${parsed.fullRef}" is unknown in the plugin capability table (presets.mjs).`,
          actionable:
            'Choose a model supported by the plugin capability table or add a capability entry.',
        })
      }

      // 2. Host provider catalog check (distinguished from plugin knowledge).
      //    Mandatory routes ALWAYS require catalog verification; requireCatalog: false
      //    only applies to non-mandatory (interactive/optional) routes.
      const mustVerifyCatalog = input.mandatory || input.requireCatalog === true
      let catalogEntry: NormalizedHostModel | undefined
      if (input.catalog !== undefined) {
        catalogEntry = findCatalogEntry(input.catalog, parsed.providerID, parsed.modelID)
        if (!catalogEntry || catalogEntry.enabled === false) {
          issues.push({
            code: 'model_unavailable_in_provider',
            agent: input.agent,
            role: input.role,
            reason: !catalogEntry
              ? `Model "${parsed.fullRef}" is not available in the host provider catalog for "${parsed.providerID}".`
              : `Model "${parsed.fullRef}" is present in the host catalog but disabled.`,
            actionable: `Enable or authenticate "${parsed.fullRef}" in the host provider, or pick an available model.`,
          })
        }
      } else if (input.mandatory && mustVerifyCatalog) {
        issues.push({
          code: 'catalog_unavailable',
          agent: input.agent,
          role: input.role,
          reason: `Host model catalog is unavailable; cannot verify "${parsed.fullRef}" before mandatory dispatch.`,
          actionable:
            'Ensure the host exposes ctx.model.list() before dispatching mandatory routes.',
        })
      }

      // 3. Variant validation (no silent clamping or downgrade).
      const variant = resolvedSpec?.variant
      if (variant !== undefined && variant !== null) {
        if (typeof variant !== 'string' || !VALID_VARIANTS.has(variant)) {
          issues.push({
            code: 'invalid_variant',
            agent: input.agent,
            role: input.role,
            reason: `Variant "${String(variant)}" is not valid; expected one of low, medium, high, max.`,
            actionable:
              'Set variant to a valid reasoning effort (low, medium, high, or max) or omit it.',
          })
        } else {
          if (knownInPlugin) {
            const normalized = normalizeCapability(parsed.fullRef, variant as RouteVariant)
            if (normalized.clamped || normalized.variant !== variant) {
              issues.push({
                code: 'variant_unsupported_for_model',
                agent: input.agent,
                role: input.role,
                reason: `Variant "${variant}" is not supported for "${parsed.fullRef}" (plugin ceiling: ${normalized.variant ?? 'none'}). Refusing to silently downgrade effort.`,
                actionable:
                  normalized.variant === null
                    ? `Omit variant for "${parsed.fullRef}".`
                    : `Explicitly request variant "${normalized.variant}" or choose a model supporting "${variant}".`,
              })
            }
          }
          // Verify variant against host catalog. For mandatory routes, an omitted
          // variants list cannot confirm effort support and must fail closed.
          if (catalogEntry && catalogEntry.variants === undefined) {
            if (input.mandatory) {
              issues.push({
                code: 'variant_unsupported_for_model',
                agent: input.agent,
                role: input.role,
                reason: `Host provider catalog did not report supported variants for "${parsed.fullRef}"; cannot guarantee mandatory variant "${variant}".`,
                actionable: `Confirm "${variant}" is announced in ctx.model.list() for "${parsed.fullRef}" before mandatory dispatch.`,
              })
            }
          } else if (
            catalogEntry?.variants !== undefined &&
            !catalogEntry.variants.includes(variant.toLowerCase())
          ) {
            issues.push({
              code: 'variant_unsupported_for_model',
              agent: input.agent,
              role: input.role,
              reason: `Variant "${variant}" is not supported for "${parsed.fullRef}" in the host provider catalog (available: ${catalogEntry.variants.join(', ')}). Refusing to silently rewrite effort.`,
              actionable: `Explicitly request one of (${catalogEntry.variants.join(', ')}) or choose a model supporting "${variant}".`,
            })
          }
        }
      }
    }
  }

  // 4. Restored session drift check under mandatory routing.
  if (
    input.mandatory &&
    hasExplicitModel(input.restoredSession) &&
    hasExplicitModel(resolvedSpec) &&
    !input.sessionOverrideVerified
  ) {
    const sessionRoute = toRecordedRoute(input.restoredSession, 'restored-session')
    if (!routesMatch(sessionRoute, resolved)) {
      issues.push({
        code: 'session_model_mismatch',
        agent: input.agent,
        role: input.role,
        reason: `Restored session carries "${sessionRoute.model}" (variant: ${sessionRoute.variant ?? 'none'}), which conflicts with mandatory route "${resolved.model}" (variant: ${resolved.variant ?? 'none'}).`,
        actionable:
          'Start a fresh session or confirm the host replaces the restored session model (sessionOverrideVerified: true) before dispatch.',
      })
    }
  }

  return {
    allowed: issues.length === 0,
    agent: input.agent,
    role: input.role,
    mode: input.mode,
    parentAgent,
    mandatory: input.mandatory,
    inheritedFromParent,
    requested,
    resolved,
    observed,
    issues,
  }
}

/**
 * Validate an entry agent and all of its delegated children together.
 * Any failure in the entry or any child rejects the entire plan.
 */
export function validateDelegationPlan(plan: DelegationPlanInput): DelegationPlanValidationResult {
  const entry = validateRoute(plan.entry)
  const entryResolvedSpec: RouteSpec | undefined =
    entry.resolved.model !== 'unknown'
      ? {
          providerID:
            entry.resolved.providerID === 'unknown' ? undefined : entry.resolved.providerID,
          model: entry.resolved.model,
          variant: entry.resolved.variant === 'unknown' ? undefined : entry.resolved.variant,
        }
      : undefined

  const children = plan.children.map((child) => {
    const validated = validateRoute(
      child.parent
        ? {
            ...child,
            parent: {
              ...child.parent,
              route: child.parent.route ?? entryResolvedSpec,
            },
          }
        : child,
    )
    const parentIssues: RouteValidationIssue[] = []
    if (child.parent) {
      if (child.parent.agent !== plan.entry.agent) {
        parentIssues.push({
          code: 'parent_fallback_forbidden',
          agent: child.agent,
          role: child.role,
          reason: `Child "${child.agent}" declares parent "${child.parent.agent}", which does not match entry agent "${plan.entry.agent}".`,
          actionable: `Align child.parent.agent with entry agent "${plan.entry.agent}" before dispatch.`,
        })
      }
      if (child.parent.mode !== undefined && child.parent.mode !== plan.entry.mode) {
        parentIssues.push({
          code: 'parent_fallback_forbidden',
          agent: child.agent,
          role: child.role,
          reason: `Child "${child.agent}" declares parent mode "${child.parent.mode}", which does not match entry mode "${plan.entry.mode}".`,
          actionable: `Align child.parent.mode with entry mode "${plan.entry.mode}" before dispatch.`,
        })
      }
    }
    if (parentIssues.length === 0) return validated
    return {
      ...validated,
      allowed: false,
      issues: [...validated.issues, ...parentIssues],
    }
  })

  const issues: RouteValidationIssue[] = [
    ...entry.issues,
    ...children.flatMap((child) => child.issues),
  ]

  return {
    allowed: issues.length === 0,
    entry,
    children,
    issues,
  }
}

/**
 * Gate a delegation transport call behind `validateDelegationPlan`.
 *
 * When validation fails, `transport` is NOT called (zero transport calls).
 * When validation passes and `transport` returns observed routes, they are
 * recorded separately in `validation.entry.observed` and
 * `validation.children[i].observed` without inferring auth or cost.
 */
export async function dispatchWithRouteValidation<T>(
  plan: DelegationPlanInput,
  transport: (validated: DelegationPlanValidationResult) => Promise<{
    result: T
    observed?: ObservedDispatchRoutes | undefined
  }>,
): Promise<DispatchWithValidationResult<T>> {
  const validation = validateDelegationPlan(plan)
  if (!validation.allowed) {
    return {
      dispatched: false,
      validation,
    }
  }

  const response = await transport(validation)
  const entryObserved = toRecordedRoute(response.observed?.entry, 'unknown')
  const childrenWithObserved = validation.children.map((child) => ({
    ...child,
    observed: toRecordedRoute(response.observed?.children?.[child.agent], 'unknown'),
  }))

  return {
    dispatched: true,
    validation: {
      ...validation,
      entry: {
        ...validation.entry,
        observed: entryObserved,
      },
      children: childrenWithObserved,
    },
    transportResult: response.result,
  }
}

export interface HostRouteDispatchInput {
  /** OpenCode V2 plugin context (feature-detected via `readHostModelCatalog`). */
  readonly host: unknown
  /** Workspace root containing `.pantheon/active-preset.json`. */
  readonly configCandidates: readonly string[]
  readonly env?: NodeJS.ProcessEnv | undefined
  readonly entry: Omit<RouteValidationInput, 'catalog' | 'projectConfig'> & {
    readonly projectConfig?: Omit<ProjectRouteConfigInput, 'override' | 'readFailed' | 'rejected'>
  }
  readonly children: readonly (Omit<RouteValidationInput, 'catalog' | 'projectConfig'> & {
    readonly projectConfig?: Omit<ProjectRouteConfigInput, 'override' | 'readFailed' | 'rejected'>
  })[]
}

/**
 * Plugin-side pre-dispatch boundary (#583): reads project model overrides via
 * `readModelConfigurationDetailed` and the live host catalog via
 * `readHostModelCatalog`, then gates `transport` behind
 * `dispatchWithRouteValidation`.
 *
 * OpenCode V2 host limitation: the host does not expose a dedicated
 * pre-child-launch interception hook that replaces a restored child session's
 * model or reports the actual dispatched model before transport. This wrapper
 * enforces strict mandatory validation at every Pantheon-controlled dispatch
 * seam so incompatible plans perform zero transport calls.
 */
export async function dispatchDelegationWithHostValidation<T>(
  input: HostRouteDispatchInput,
  transport: (validated: DelegationPlanValidationResult) => Promise<{
    result: T
    observed?: ObservedDispatchRoutes | undefined
  }>,
): Promise<DispatchWithValidationResult<T>> {
  const modelConfig = readModelConfigurationDetailed({
    candidates: [...input.configCandidates],
    ...(input.env !== undefined ? { env: input.env } : {}),
  })
  const catalog = await readHostModelCatalog(input.host)

  const buildProjectConfig = (
    agent: string,
    extra: HostRouteDispatchInput['entry']['projectConfig'],
  ): ProjectRouteConfigInput => ({
    ...extra,
    override: modelConfig.overrides[agent],
    readFailed: modelConfig.readFailure,
    rejected: modelConfig.rejected,
  })

  return dispatchWithRouteValidation(
    {
      entry: {
        ...input.entry,
        projectConfig: buildProjectConfig(input.entry.agent, input.entry.projectConfig),
        catalog,
      },
      children: input.children.map((child) => ({
        ...child,
        projectConfig: buildProjectConfig(child.agent, child.projectConfig),
        catalog,
      })),
    },
    transport,
  )
}
