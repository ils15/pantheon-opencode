# Pre-Dispatch Route Validation (OpenCode V2)

Reference for `src/pantheon/route-validation.ts` and `readModelConfigurationDetailed` in `src/pantheon/model-overrides.ts` (Issue #583).

## Route Precedence

From highest to lowest priority:

1. `explicit-call` — explicit per-call `providerID` / `model` / `variant` passed at dispatch time.
2. `project-config` — project-scoped `.pantheon/active-preset.json` `overrides.agents[agent]` (global overrides are ignored in V2).
3. `plugin-config` — active plugin preset definition (`presets.mjs` / `routing.yml`) or host agent default.
4. `restored-session` — model persisted by a restored OpenCode session.
5. `parent-inherit` — child inheriting the parent's model (preserved **only** when `mandatory` is `false`).
6. `none` — no route supplied anywhere.

## Guarantees When `mandatory: true`

- No silent downgrade/clamping of `variant`.
- No silent provider switch (`provider_mismatch`).
- No silent fallback to the parent model (`parent_fallback_forbidden`).
- Partially accepted project override files cannot drop a mandatory agent's override silently (`override_rejected_partial`).
- A restored session carrying a conflicting model refuses dispatch (`session_model_mismatch`) unless the caller explicitly confirms `sessionOverrideVerified: true`.
- Refusal happens before transport invocation (`dispatchWithRouteValidation` makes zero transport calls).

## Failure Distinction

| Code | Meaning |
| --- | --- |
| `model_unknown_in_plugin` | Model is absent from `CAPABILITY_TABLE` in `src/pantheon/presets.mjs` (or not `provider/model`). |
| `model_unavailable_in_provider` | Model is absent from or disabled (`enabled: false`) in the host model catalog (`NormalizedHostModel[]`). |
| `catalog_unavailable` | Host catalog was not provided when `requireCatalog: true` and `mandatory: true`. |
| `variant_unsupported_for_model` | Requested variant exceeds or conflicts with the plugin capability entry (refuses silent clamping). |
| `override_rejected_partial` | Project override entry for this mandatory agent was rejected while other entries may have succeeded. |
| `session_model_mismatch` | Restored session carries a model that disagrees with the resolved mandatory route. |

## Telemetry Separation

Each `RouteValidationResult` records `requested`, `resolved`, and `observed` separately. Missing fields are marked `'unknown'`. Presence in the host catalog never implies authorization or cost — both remain `'unknown'`.
