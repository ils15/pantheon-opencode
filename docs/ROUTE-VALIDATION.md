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
| `catalog_unavailable` | Host catalog was not provided for a `mandatory: true` route (even if `requireCatalog: false`). |
| `variant_unsupported_for_model` | Requested variant exceeds/conflicts with the plugin capability entry, is disabled/missing in the host catalog (`variants: []`, `{ disabled: true }`, or omitted on a mandatory route), or refuses silent clamping. |
| `override_rejected_partial` | Project override entry for this mandatory agent was rejected while other entries may have succeeded. |
| `parent_fallback_forbidden` | A mandatory child tried to inherit its parent's model or declared a `parent.agent`/`parent.mode` that disagrees with the entry agent. |
| `session_model_mismatch` | Restored session carries a model that disagrees with the resolved mandatory route. |

## Telemetry Separation

Each `RouteValidationResult` records `requested`, `resolved`, and `observed` separately. Missing fields are marked `'unknown'`. Presence in the host catalog never implies authorization or cost — both remain `'unknown'`.

## Configuring Agent Models (Using OpenCode as Reference)

Always treat **OpenCode's live host catalog and documentation** (`https://opencode.ai/docs/agents/`, `https://opencode.ai/docs/models/`) as the source of truth for which models and variants exist and are enabled — never invent model IDs or maintain a second static catalog.

### 1. Discover available models and variants

From the host environment, inspect what the provider actually exposes:

- CLI: run `opencode models` to list currently installed/authenticated `provider/model` IDs.
- Plugin/runtime: read `ctx.model.list()` via `readHostModelCatalog(ctx)` (`src/pantheon/host-model-catalog.ts`).
- Check the `variants` field on each catalog entry:
  - Present and enabled (e.g. `['low', 'medium', 'high']` or `{ medium: {} }`) → confirmed for mandatory dispatch.
  - Explicitly empty (`[]`), `{ medium: false }`, `{ high: { disabled: true } }`, or omitted on a mandatory route → treated as unconfirmed/unsupported and refused before dispatch.

### 2. Where to configure models per agent

1. **OpenCode native config (`opencode.json`):** set `model` (and optional `variant`) per agent following the OpenCode agents reference (`provider/model-id` format). In OpenCode V2, a subagent launched without an explicit `model` inherits the parent session's model.
2. **Pantheon project overrides (`.pantheon/active-preset.json`):** declare project-scoped overrides under `overrides.agents`:

```json
{
  "version": 1,
  "overrides": {
    "agents": {
      "zeus": { "model": "openai/gpt-6.2-sol", "variant": "medium" },
      "hermes": { "model": "opencode-go/deepseek-v4.1-flash", "variant": "high" }
    }
  }
}
```

- Valid `variant` values: `low`, `medium`, `high`, `max`.
- Malformed shapes (e.g. `overrides: []` or `overrides.agents: []`) set `readFailure: true` in `readModelConfigurationDetailed` and refuse silent fallback to presets.
- Distinct parent and child models are supported and validated independently when `mandatory: true`.

### 3. When a model is rejected

| Symptom | Cause | Action |
| --- | --- | --- |
| `model_unknown_in_plugin` | Plugin `CAPABILITY_TABLE` in `src/pantheon/presets.mjs` lacks a prefix for this model family (for example, a newly released `gpt-6.x` model). | Add a capability entry (prefix, `maxEffort`, `stripEffort`, `vision`) to `CAPABILITY_TABLE`, rebuild `src/plugin/index.js`, and add a test in `tests/test_presets.mjs`. |
| `model_unavailable_in_provider` | The plugin knows the model family, but the host catalog does not list it or marks `enabled: false`. | Enable/authenticate the provider in OpenCode (`opencode models`) or choose an enabled model. |
| `variant_unsupported_for_model` | The requested `variant` exceeds the plugin ceiling or is not confirmed/enabled in the host catalog. | Explicitly pick a supported variant or a model that supports the requested effort — never downgrade silently. |
| `session_model_mismatch` | A restored OpenCode session carries a different model than the mandatory route. | Start a fresh session or confirm the host replaces the model (`sessionOverrideVerified: true`). |

### 4. Host interception note (OpenCode V2)

OpenCode V2 does not expose a pre-child-launch model-override hook inside plugins (`agent.transform` runs once at setup, `tool.hook('execute.before')` carries no guaranteed model/variant override fields, and `permission.hook('evaluate')` checks target authorization only). Mandatory pre-dispatch guarantees apply wherever callers invoke `dispatchDelegationWithHostValidation` (`src/pantheon/route-validation.ts`). Always treat a simulated transport test as a local boundary check, not proof of live provider dispatch.
