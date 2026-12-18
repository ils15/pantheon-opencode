/**
 * Host catalog wiring for native decision routing (deepwork B3).
 *
 * Reads the feature-detected host catalog (`ctx.model.list()` via
 * `readHostModelCatalog`) and delegates to the native decision routing helpers.
 * Absent, malformed, or throwing catalogs fall back to the frozen stock table;
 * a usable catalog remains authoritative.
 *
 * This module deliberately does NOT change the explicit `pantheon_jev_decide`
 * route policy (`jev-decisions.ts`) and is intentionally NOT wired into
 * `src/plugin.ts`: `pantheon_jev_decide` keeps its no-catalog-gate decision
 * because decision models are not chat models in `ctx.model.list()` (see
 * `docs/reference/native-decisions.md`). This module remains the catalog-aware
 * helper for callers of `native-decisions.ts`.
 */
import { readHostModelCatalog } from './host-model-catalog.ts'
import {
  type DiscoveredNativeDecisionRoute,
  discoverNativeDecisionRoutes,
  type NativeDecisionRouteResolution,
  type NativeDecisionSelection,
  resolveNativeDecisionRouteWithFallback,
} from './native-decisions.ts'

/** Resolve one decision route from a context exposing `model.list()`. */
export async function resolveNativeDecisionRouteFromContext(
  ctx: unknown,
  selection: NativeDecisionSelection,
  effectiveSessionModel: unknown,
): Promise<NativeDecisionRouteResolution> {
  const hostCatalog = await readHostModelCatalog(ctx)
  return resolveNativeDecisionRouteWithFallback(selection, effectiveSessionModel, hostCatalog)
}

/** Discover decision-capable routes from a context exposing `model.list()`. */
export async function discoverNativeDecisionRoutesFromContext(
  ctx: unknown,
): Promise<readonly DiscoveredNativeDecisionRoute[]> {
  return discoverNativeDecisionRoutes(await readHostModelCatalog(ctx))
}
