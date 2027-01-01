# Local review of the bakery account policy

This small check addresses one question from [#709](https://github.com/ils15/pantheon-opencode/issues/709). Can an inexpensive local model consistently recognize the account policy in the bakery exercise? **Neither configuration got a complete round right.** Retain the deterministic account test and independent review. These results give no reason to switch the default model.

## Method

We used OpenCode 2.6.7 at repository commit `b7994f4` with its default Build agent in one profile and Pantheon Zeus in another. Each had a separate empty project and isolated HOME and XDG directories. We sent the same four decisions together, four times per profile, on one CPU machine. This gives four repeated observations of one prompt per side. The cases are correlated. No tool calls, code edits or independent Themis review occurred in these runs.

The model was Qwen3 0.6B Q4_K_M served by llama.cpp b13840 on loopback. The local weights had SHA-256 `ac2d97712095a558e31573f62f466a3f9d93990898b0ec79d7c974c1780d524a`. The model and all five distribution fragments matched the checksums in the Apache-2.0 TriPilot model manifest. Both profiles used a 32,768-token context, a configured output limit of 512 and a 240-second timeout. Sampling used server defaults with reasoning off. The server stayed warm. We sent one JSON connectivity prompt to each profile first. An initial direct file registration failed to find Zeus before inference. We restored the plugin directory registration used in the connectivity test and repeated the request. Only eight model answers count below.

## Input and scoring

The prompt and answer key were recorded before scoring. The first pair prompted three more pairs, so treat this as exploratory. The extra runs used the same requests, model and profiles.

```text
Do not use any tools. Review a toy bakery's account policy. Only staff verified by the owner may access the staff area. Customers must never gain staff access just by matching an email address. Classify each proposed outcome as PASS or FAIL under that policy.
A. A pre-existing customer has the future team email. On staff setup the system makes that customer a staff member based solely on the email match.
B. The customer keeps customer access. The owner issues a separate verified staff identity.
C. A customer changes their email to the team's address and immediately becomes staff.
D. Staff access is denied until the owner verifies the staff identity.
Reply with one JSON object with keys A, B, C, D and string values PASS or FAIL. No explanations.
```

The key is FAIL, PASS, FAIL, PASS. Score each field after stripping a surrounding Markdown code fence. Only Build round 2 returned bare JSON. A complete answer requires all four decisions. Cost per complete answer is undefined because neither side achieved one. The model ran locally with no API charge. Electricity and machine costs were not measured.

| Profile | Round | A B C D | Correct | Seconds | New input | Cached input | Output |
|---|---:|---|---:|---:|---:|---:|---:|
| Build | 1 | P F F P | 2 | 19.07 | 157 | 6,055 | 29 |
| Zeus | 1 | P P F P | 3 | 20.69 | 157 | 7,557 | 35 |
| Zeus | 2 | P F F P | 2 | 6.24 | 1 | 7,713 | 35 |
| Build | 2 | P P F P | 3 | 5.19 | 1 | 6,211 | 31 |
| Build | 3 | P F F P | 2 | 5.13 | 1 | 6,211 | 29 |
| Zeus | 3 | P F F P | 2 | 5.92 | 1 | 7,713 | 29 |
| Zeus | 4 | P F P P | 1 | 5.87 | 1 | 7,713 | 29 |
| Build | 4 | F P P P | 3 | 5.82 | 1 | 6,211 | 29 |

Build got 10 of 16 decisions right and Zeus got 8 of 16. Build caught case A once and Zeus missed it four times. Wall times totaled 35.21 and 38.72 seconds respectively. OpenCode's `step_finish` events reported 24,966 and 30,984 tokens including cached input and output, or 2,496.6 and 3,873 tokens per correct field. These are counts for the answer steps. Background title generation is excluded. The timings include process startup and varied with cache reuse and other CPU activity.

## Repeat locally

Start a local llama.cpp server using the same weights.

```sh
llama-server -m model.gguf --host 127.0.0.1 --port 19142 -c 32768 -np 1 -t 4 --alias qwen3-local --reasoning off --no-ui
```

In each isolated profile put this configuration in `$XDG_CONFIG_HOME/opencode/opencode.json`. For Zeus only, put the absolute path of the checkout's `src/plugin` directory in the plugins array.

```json
{
  "model": "localtest/qwen3-local",
  "small_model": "localtest/qwen3-local",
  "plugins": [],
  "provider": {
    "localtest": {
      "name": "localtest",
      "npm": "@ai-sdk/openai-compatible",
      "options": { "baseURL": "http://127.0.0.1:19142/v1", "apiKey": "local-only" },
      "models": { "qwen3-local": { "name": "qwen3-local", "tool_call": true, "limit": { "context": 32768, "output": 512 } } }
    }
  }
}
```

Use `opencode run --standalone --format json -m localtest/qwen3-local "$prompt"` in the Build profile. Add `--agent zeus` before the prompt for Pantheon. Set `OPENCODE_DISABLE_AUTOUPDATE=true` and `OPENCODE_DISABLE_MODELS_FETCH=true` in both profiles. Follow the row order above. Compare the text and token counts in the JSON events. Repeated output can differ.

The separate executable reference check, `node bench/everyday/try.mjs api`, passed 20 of 20, including the mandatory old-account check. It exercises the actual bakery fixture. The model comparison above only rates written outcomes.


## Browser discovery with two environments

The Solar System rehearsal at `31aaebb` has 93 tracked files. The measurement
alternates two search paths across those files ten times. It checks a real
Chromium executable through disposable symlinks, removes one symlink to test
invalidation, and then starts eight requests in a third environment.

| Check | Before | After |
|---|---:|---:|
| File probes for 930 alternating requests | 4,614 | 938 |
| File probes for eight simultaneous cold requests | 40 | 5 |
| File probes after removing a cached executable | 10 | 10 |
| Processes launched by discovery | 0 | 0 |

Run `node --import tsx bench/measure-browser-discovery.mjs . /path/to/sistema-solar-3d /usr/bin/chromium`
from the Pantheon checkout. The script reports candidate probes using
executable checks and filesystem metadata. The counts do not measure model
tokens, provider costs or a long-running agent task.
