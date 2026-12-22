# Pre-Dispatch Route Validation (OpenCode V2)

Reference for `src/pantheon/route-validation.ts` and `readModelConfigurationDetailed` in `src/pantheon/model-overrides.ts` (Issue #583).

## Open catalog, explicit routes

OpenCode owns the model inventory. Pantheon V2 accepts well-formed model IDs without requiring a new `CAPABILITY_TABLE` entry, a release or an agent-specific exception. Open weights, local deployment, hosted APIs and commercial licenses are separate questions. A catalog entry establishes neither licensing nor access, price, privacy, tools or vision support.

| Layer | Responsibility |
| --- | --- |
| Discovery | The V2 `pantheon_model` action `catalog` lists the host snapshot captured at plugin setup, including disabled models. It returns only the model reference, enabled state and enabled variant IDs. Missing fields are `unknown`. Reload OpenCode to refresh. |
| Project choice | `set` persists the explicit ID and optional effort. A new ID can be configured offline. Omitted effort stays omitted. `status` shows project configuration. Reload to apply overrides to agent definitions. |
| Preset metadata | `findCapability` supplies optional hints and existing ceilings for standard efforts. `hasPresetMetadata: false` is diagnostic. Maintained preset definitions still use the strict `capabilityEntry` check. |
| Mandatory dispatch | `dispatchDelegationWithHostValidation` reads the live host catalog again. It requires a single enabled match per route and exact support for any requested variant before invoking the caller's transport. |

Use the same flow for a self-hosted model or a newly released commercial ID. Verify provider permissions, data handling and budget separately. Check image input and tool support before assigning tasks that need them. Promote a model to a curated preset only when its capabilities have been verified. Avoid guessing family-wide capabilities from a new name.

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
| `invalid_model_ref` | Malformed provider or model reference. Missing preset metadata alone never causes refusal. |
| `model_unavailable_in_provider` | No unique provider/model match, model disabled, or mandatory enablement unconfirmed. |
| `catalog_unavailable` | Host catalog was not provided for a `mandatory: true` route (even if `requireCatalog: false`). |
| `invalid_variant` | Malformed variant or custom ID unconfirmed by the host. |
| `variant_unsupported_for_model` | Requested variant exceeds/conflicts with the plugin capability entry, is disabled/missing in the host catalog (`variants: []`, `{ disabled: true }`, or omitted on a mandatory route), or refuses silent clamping. |
| `override_rejected_partial` | Project override entry for this mandatory agent was rejected while other entries may have succeeded. |
| `parent_fallback_forbidden` | A mandatory child tried to inherit its parent's model or declared a `parent.agent`/`parent.mode` that disagrees with the entry agent. |
| `session_model_mismatch` | Restored session carries a model that disagrees with the resolved mandatory route. |

## Telemetry Separation

Each `RouteValidationResult` records `requested`, `resolved`, and `observed` separately. Missing fields are marked `'unknown'`. Presence in the host catalog never implies authorization or cost — both remain `'unknown'`.

## Configuring Agent Models (Using OpenCode as Reference)

### 1. Discover available models and variants

Use [OpenCode providers](https://opencode.ai/docs/providers/) to configure local runtimes and custom gateways. Then call `pantheon_model` with `action: "catalog"` or inspect `ctx.model.list()` inside a host integration. A missing catalog cannot confirm mandatory routes. The Settings cycle remains a shortlist.

The adapter accepts V2 variant objects such as `[{ "id": "customFast" }]`, string arrays and keyed maps. It discards disabled variants, headers, request bodies and settings. An empty list confirms no enabled variants. Omitting the field leaves support unreported.

### 2. Where to configure models per agent

1. **OpenCode native config:** [agents](https://opencode.ai/docs/agents/) accept [model selectors](https://opencode.ai/docs/models/) such as `provider/org/model#variant`. The first slash separates the provider. A subagent without an explicit selection can inherit its parent's model. In Pantheon, pass the variant separately as `effort` to the tool or `variant` in the file. Preserve case.
2. **Pantheon project overrides (`.pantheon/active-preset.json`):** declare project-scoped overrides under `overrides.agents`:

```json
{
  "version": 1,
  "overrides": {
    "agents": {
      "zeus": { "model": "openai/gpt-6.2-sol", "variant": "medium" },
      "brontes": { "model": "opencode-go/deepseek-v4.1-flash", "variant": "high" },
      "aphrodite": { "model": "lab/team/community-v1:Q4_K_M", "variant": "customFast" },
      "iris": { "model": "private/text-only" }
    }
  }
}
```

- Example IDs are illustrative. Substitute the exact IDs returned by your host. The standard levels are `low`, `medium`, `high` and `max`. Custom IDs are case-sensitive. Omit the field for a model without variants.
- Malformed shapes (e.g. `overrides: []` or `overrides.agents: []`) set `readFailure: true` in `readModelConfigurationDetailed` and refuse silent fallback to presets.
- Distinct parent and child models are supported and validated independently when `mandatory: true`.

### 3. When a model is rejected

| Symptom | Cause | Action |
| --- | --- | --- |
| `invalid_model_ref` | Malformed ID or embedded `#variant`. | Copy the full catalog ID, including namespaces. Supply the variant separately. |
| `model_unavailable_in_provider` | Host match absent, ambiguous or disabled, or mandatory enablement unconfirmed. | Check provider setup, refresh OpenCode and inspect the catalog again. |
| `invalid_variant` | Custom variant missing or incorrectly cased. | Use the exact ID from this model's variant list. |
| `variant_unsupported_for_model` | The requested `variant` exceeds the plugin ceiling or is not confirmed/enabled in the host catalog. | Explicitly pick a supported variant or a model that supports the requested effort — never downgrade silently. |
| `session_model_mismatch` | A restored OpenCode session carries a different model than the mandatory route. | Start a fresh session or confirm the host replaces the model (`sessionOverrideVerified: true`). |

### 4. Host interception note (OpenCode V2)

OpenCode V2 does not expose a pre-child-launch model-override hook inside plugins (`agent.transform` runs once at setup, `tool.hook('execute.before')` carries no guaranteed model/variant override fields, and `permission.hook('evaluate')` checks target authorization only). Mandatory pre-dispatch guarantees apply wherever callers invoke `dispatchDelegationWithHostValidation` (`src/pantheon/route-validation.ts`). Always treat a simulated transport test as a local boundary check, not proof of live provider dispatch.
