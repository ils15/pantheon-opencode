#!/usr/bin/env bash
# test-desktop-sandbox.sh — Isolated OpenCode Desktop GUI sandbox helper.
#
# Prepares, inspects, verifies, and resets an isolated sandbox workspace
# (own HOME, npm prefix, venv, config, and demo .pantheon artifacts) for
# testing Pantheon Desktop GUI (Psychoscript plugin `gui/plugin.toml`) safely outside the repo.
#
# Modes:
#   --prepare        Create isolated sandbox, install/stage Pantheon build,
#                    and seed demo PLAN.md, ADR, report, board, and ledger.
#   --verify         Verify sandbox install, Psychoscript gui/plugin.toml, and
#                    seeded workspace artifacts & JSON configs.
#   --status         Print sandbox readiness, artifact counts, and WSL2 hint.
#   --reset          Safely wipe the sandbox root (refuses repo or HOME).
#   --sync-win       Sync built dist + demo workspace to Windows WSL2 staging
#                    folder under /mnt/c/Users/<user>/pantheon-desktop-sandbox
#                    (or PANTHEON_DESKTOP_WIN_DIR) for pv-desktop testing.
#   --help           Show usage.
#
# Env overrides:
#   PANTHEON_DESKTOP_SANDBOX_ROOT  Sandbox root (default: ~/pantheon-desktop-sandbox)
#   PANTHEON_SANDBOX_TARBALL       Optional pre-built .tgz instead of npm pack
#   PANTHEON_REPO                  Checkout root (default: parent of scripts/)
#   PANTHEON_DESKTOP_WIN_DIR       Optional Windows/WSL2 target staging directory
#   PANTHEON_WIN_USER              Optional Windows username under /mnt/c/Users
set -euo pipefail

BOOTSTRAP_NORMALIZED=""
bootstrap_normalize_path() {
  local path="$1" current="/" rest component normalized=""
  local LC_ALL=C

  [[ "$path" == /* && ! "$path" =~ [[:cntrl:]] ]] || return 1
  rest="${path#/}"
  while [[ -n "$rest" ]]; do
    if [[ "$rest" == */* ]]; then
      component="${rest%%/*}"
      rest="${rest#*/}"
    else
      component="$rest"
      rest=""
    fi
    case "$component" in
      '' | .) continue ;;
      ..) return 1 ;;
    esac
    if [[ "$current" == / ]]; then
      current="/$component"
    else
      current="$current/$component"
    fi
    [[ ! -L "$current" ]] || return 1
    normalized="$current"
  done
  BOOTSTRAP_NORMALIZED="${normalized:-/}"
}

bootstrap_fail() {
  printf '%s\n' 'ERROR: desktop sandbox preflight validation failed.' >&2
  exit 2
}

BOOTSTRAP_ROOT="${PANTHEON_DESKTOP_SANDBOX_ROOT:-${HOME:-}/pantheon-desktop-sandbox}"
bootstrap_normalize_path "$BOOTSTRAP_ROOT" || bootstrap_fail
SANDBOX_ROOT="$BOOTSTRAP_NORMALIZED"
[[ "$SANDBOX_ROOT" != / ]] || bootstrap_fail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="${PANTHEON_REPO:-$(cd "$SCRIPT_DIR/.." && pwd)}"
SANDBOX_ENV_HELPER="$SCRIPT_DIR/sandbox-env.sh"
[[ -f "$SANDBOX_ENV_HELPER" && ! -L "$SANDBOX_ENV_HELPER" ]] || bootstrap_fail
# shellcheck source=scripts/sandbox-env.sh
source "$SANDBOX_ENV_HELPER"

SANDBOX_HOME="$SANDBOX_ROOT/home"
NPM_PREFIX="$SANDBOX_ROOT/npm-prefix"
PYTHON_VENV="$SANDBOX_ROOT/venv"
OPENCODE_CFG_DIR="$SANDBOX_ROOT/config"
WORKSPACE_DIR="$SANDBOX_ROOT/demo-project"
SANDBOX_TARBALL="${PANTHEON_SANDBOX_TARBALL:-}"

MODE_PREPARE=0
MODE_VERIFY=0
MODE_STATUS=0
MODE_RESET=0
MODE_SYNC_WIN=0

usage() {
  sed -n '2,28p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 0
}

log() { printf '%s\n' "$*"; }
warn() { printf 'WARN: %s\n' "$*" >&2; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

canonicalize_path() {
  local target="$1"
  if command -v realpath >/dev/null 2>&1; then
    realpath -m "$target"
  else
    pantheon_normalize_sandbox_path "$target"
  fi
}

path_is_same_or_descendant() {
  local base="$1" candidate="$2"
  [[ "$candidate" == "$base" || "$candidate" == "$base"/* ]]
}

detect_wsl_win_target() {
  if [[ -n "${PANTHEON_DESKTOP_WIN_DIR:-}" ]]; then
    printf '%s' "$PANTHEON_DESKTOP_WIN_DIR"
    return 0
  fi
  [[ -d /mnt/c/Users ]] || return 1
  local win_user="${PANTHEON_WIN_USER:-}"
  if [[ -z "$win_user" ]]; then
    local entry base
    for entry in /mnt/c/Users/*; do
      [[ -d "$entry" ]] || continue
      base="$(basename "$entry")"
      case "$base" in
        Public|Default|"Default User"|"All Users"|desktop.ini) continue ;;
      esac
      if [[ -d "$entry/AppData/Roaming" ]]; then
        win_user="$base"
        break
      fi
    done
  fi
  [[ -n "$win_user" && -d "/mnt/c/Users/$win_user" ]] || return 1
  printf '/mnt/c/Users/%s/pantheon-desktop-sandbox' "$win_user"
}

sandbox_env() {
  pantheon_validate_sandbox_file_path "$SANDBOX_ROOT" "$OPENCODE_CFG_DIR/opencode.json" || return $?
  pantheon_sandbox_env \
    "$SANDBOX_ROOT" \
    "$SANDBOX_HOME" \
    "$NPM_PREFIX" \
    "$PYTHON_VENV" \
    "$OPENCODE_CFG_DIR"
  mkdir -p "$NPM_PREFIX" "$PYTHON_VENV" "$OPENCODE_CFG_DIR" "$WORKSPACE_DIR"
}

seed_demo_workspace() {
  mkdir -p \
    "$WORKSPACE_DIR/.pantheon/deepwork/sandbox-demo" \
    "$WORKSPACE_DIR/.pantheon/reports" \
    "$WORKSPACE_DIR/.pantheon/board" \
    "$WORKSPACE_DIR/.pantheon/ledger" \
    "$WORKSPACE_DIR/docs/adr"

  cat > "$WORKSPACE_DIR/.pantheon/deepwork/sandbox-demo/PLAN.md" <<'EOF'
# Sandbox Desktop Demo Plan

> [!NOTE]
> Seeded by `scripts/test-desktop-sandbox.sh` to validate Desktop Artifacts, Task Badges, Tables, and Mermaid rendering.

## Milestones

- [x] Prepare isolated sandbox HOME, npm prefix, and config
- [x] Stage Psychoscript `gui/plugin.toml` and TUI bundle
- [ ] Verify OpenCode Desktop Artifacts tab and rich reader
- [ ] Verify Light and Dark theme AA contrast

## Matrix

| Surface | Status | Owner |
|---|---|---|
| Topology & Timeline | Ready | @zeus |
| Artifacts Reader | Seeded | @apollo |
| Flightdeck & Todo | Active | @themis |

```mermaid
flowchart LR
  User --> Zeus
  Zeus --> Athena
  Zeus --> Apollo
  Apollo --> Themis
```
EOF

  cat > "$WORKSPACE_DIR/docs/adr/0001-sandbox-desktop-demo.md" <<'EOF'
# ADR 0001: Isolated OpenCode Desktop Sandbox

## Status

Accepted

## Context

Desktop GUI changes must be verified against a real isolated workspace containing ADRs, plans, and telemetry without polluting the user's host configuration.

## Decision

Seed deterministic sample artifacts inside `~/pantheon-desktop-sandbox/demo-project/` via `scripts/test-desktop-sandbox.sh`.
EOF

  cat > "$WORKSPACE_DIR/.pantheon/reports/sandbox-check.md" <<'EOF'
# Desktop Sandbox Verification Report

- Generated by `scripts/test-desktop-sandbox.sh`
- Artifacts root: `.pantheon/deepwork/`, `.pantheon/reports/`, `docs/adr/`
EOF

  local now_ms
  now_ms=$(( $(date +%s) * 1000 ))
  cat > "$WORKSPACE_DIR/.pantheon/board/messages.ndjson" <<EOF
{"seq":1,"timestamp":$now_ms,"channel":"default","from":"zeus","mentions":["athena","apollo"],"tag":"claim","goal":"Desktop Sandbox Verification","workstream":"gui-check","body":"@athena @apollo Verify Desktop Cockpit Topology, Artifacts, and Flightdeck in sandbox."}
{"seq":2,"timestamp":$((now_ms + 1000)),"channel":"default","from":"apollo","mentions":["zeus"],"replyToSeq":1,"tag":"done","goal":"Desktop Sandbox Verification","workstream":"gui-check","body":"@zeus [done] Seeded PLAN.md, ADR-0001, and sandbox report."}
EOF

  cat > "$WORKSPACE_DIR/.pantheon/ledger/step-ledger.json" <<EOF
{
  "version": 1,
  "steps": [
    {
      "stepKey": "sandbox-demo-step",
      "state": "in_progress",
      "agent": "apollo",
      "objective": "Validate OpenCode Desktop Artifacts and Flightdeck rendering",
      "mutatedCount": 3
    }
  ]
}
EOF

  cat > "$OPENCODE_CFG_DIR/opencode.json" <<'EOF'
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["pantheon-opencode"]
}
EOF
}

stage_plugin_build() {
  local install_dir="$NPM_PREFIX/lib/node_modules/pantheon-opencode"
  if [[ -n "$SANDBOX_TARBALL" ]]; then
    [[ -f "$SANDBOX_TARBALL" ]] || die "tarball not found: $SANDBOX_TARBALL"
    log "--- Installing tarball into sandbox npm prefix ---"
    npm install -g --prefix "$NPM_PREFIX" "$SANDBOX_TARBALL" >/dev/null \
      || die "npm install failed for $SANDBOX_TARBALL"
  else
    log "--- Packing pantheon-opencode from $REPO_DIR ---"
    local tgz
    tgz="$(cd "$REPO_DIR" && npm pack --ignore-scripts --silent | tail -n 1)"
    [[ -n "$tgz" && -f "$REPO_DIR/$tgz" ]] || die "npm pack failed"
    npm install -g --prefix "$NPM_PREFIX" "$REPO_DIR/$tgz" >/dev/null \
      || { rm -f -- "$REPO_DIR/$tgz"; die "sandbox npm install failed"; }
    rm -f -- "$REPO_DIR/$tgz"
  fi

  local repo_tui_dist="$REPO_DIR/src/plugins/tui/dist"
  local target_tui_dist="$install_dir/src/plugins/tui/dist"
  if [[ -d "$repo_tui_dist" && -d "$install_dir" ]]; then
    mkdir -p "$target_tui_dist"
    cp -a "$repo_tui_dist"/. "$target_tui_dist"/
  fi
  local repo_gui="$REPO_DIR/src/plugins/tui/gui"
  local target_gui="$install_dir/src/plugins/tui/gui"
  if [[ -d "$repo_gui" && -d "$install_dir" ]]; then
    mkdir -p "$target_gui"
    cp -a "$repo_gui"/. "$target_gui"/
  fi
}

cmd_prepare() {
  log "Preparing desktop sandbox at: $SANDBOX_ROOT"
  sandbox_env
  stage_plugin_build
  seed_demo_workspace
  log "Desktop sandbox prepared."
  log "  Workspace: $WORKSPACE_DIR"
  log "  Config:    $OPENCODE_CFG_DIR/opencode.json"
  local wsl_target=""
  if wsl_target="$(detect_wsl_win_target 2>/dev/null)"; then
    log "  WSL2 hint: detected Windows user dir; run '--sync-win' to mirror to $wsl_target"
  fi
  if [[ "$MODE_SYNC_WIN" -eq 1 ]]; then
    cmd_sync_win
  fi
}

cmd_sync_win() {
  local target
  target="$(detect_wsl_win_target)" || die "No /mnt/c/Users directory or PANTHEON_DESKTOP_WIN_DIR found"
  [[ -d "$WORKSPACE_DIR" ]] || die "Sandbox not prepared yet — run --prepare first"
  log "Syncing desktop sandbox build & demo workspace to Windows staging dir: $target"
  mkdir -p "$target/dist" "$target/gui" "$target/demo-project"
  local src_dist="$NPM_PREFIX/lib/node_modules/pantheon-opencode/src/plugins/tui/dist"
  local src_gui="$NPM_PREFIX/lib/node_modules/pantheon-opencode/src/plugins/tui/gui"
  if [[ ! -d "$src_dist" ]]; then
    src_dist="$REPO_DIR/src/plugins/tui/dist"
  fi
  if [[ ! -d "$src_gui" ]]; then
    src_gui="$REPO_DIR/src/plugins/tui/gui"
  fi
  [[ -d "$src_dist" ]] || die "Missing built TUI dist at $src_dist"
  [[ -f "$src_gui/plugin.toml" ]] || die "Missing Psychoscript GUI manifest at $src_gui/plugin.toml"
  cp -a "$src_dist"/. "$target/dist"/
  cp -a "$src_gui"/. "$target/gui"/
  cp -a "$WORKSPACE_DIR"/. "$target/demo-project"/
  log "WSL2 pv-desktop staging synced -> $target"
}

cmd_verify() {
  [[ -d "$SANDBOX_ROOT" ]] || die "Sandbox not found at $SANDBOX_ROOT — run --prepare first"
  local install_dir="$NPM_PREFIX/lib/node_modules/pantheon-opencode"
  local gui_manifest="$install_dir/src/plugins/tui/gui/plugin.toml"
  local gui_entry="$install_dir/src/plugins/tui/gui/init.js"
  local tui_bundle="$install_dir/src/plugins/tui/dist/tui.js"
  [[ -f "$gui_manifest" ]] || die "Missing Psychoscript GUI manifest: $gui_manifest"
  [[ -f "$gui_entry" ]] || die "Missing Psychoscript GUI entry: $gui_entry"
  if compgen -G "$install_dir/src/plugins/tui/dist/*.cjs" >/dev/null; then
    die "Legacy .cjs GUI bundle must not be staged under src/plugins/tui/dist"
  fi
  [[ -f "$tui_bundle" ]] || die "Missing TUI bundle: $tui_bundle"
  [[ -f "$OPENCODE_CFG_DIR/opencode.json" ]] || die "Missing config: $OPENCODE_CFG_DIR/opencode.json"
  [[ -f "$WORKSPACE_DIR/.pantheon/deepwork/sandbox-demo/PLAN.md" ]] || die "Missing seeded PLAN.md"
  [[ -f "$WORKSPACE_DIR/docs/adr/0001-sandbox-desktop-demo.md" ]] || die "Missing seeded ADR"
  [[ -f "$WORKSPACE_DIR/.pantheon/reports/sandbox-check.md" ]] || die "Missing seeded report"
  node -e '
    const fs = require("node:fs");
    JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  ' "$OPENCODE_CFG_DIR/opencode.json" "$WORKSPACE_DIR/.pantheon/ledger/step-ledger.json"
  log "PASS: desktop sandbox verified at $SANDBOX_ROOT"
}

cmd_status() {
  log "Desktop Sandbox Root: $SANDBOX_ROOT"
  if [[ ! -d "$SANDBOX_ROOT" ]]; then
    log "State: NOT PREPARED"
    return 0
  fi
  local install_dir="$NPM_PREFIX/lib/node_modules/pantheon-opencode"
  local gui_manifest="$install_dir/src/plugins/tui/gui/plugin.toml"
  log "State: PRESENT"
  log "GUI plugin: $([[ -f "$gui_manifest" ]] && printf 'present (plugin.toml)' || printf 'missing')"
  log "Workspace:  $WORKSPACE_DIR"
  log "Demo files: PLAN=$([[ -f "$WORKSPACE_DIR/.pantheon/deepwork/sandbox-demo/PLAN.md" ]] && echo yes || echo no) ADR=$([[ -f "$WORKSPACE_DIR/docs/adr/0001-sandbox-desktop-demo.md" ]] && echo yes || echo no) REPORT=$([[ -f "$WORKSPACE_DIR/.pantheon/reports/sandbox-check.md" ]] && echo yes || echo no)"
  local wsl_target=""
  if wsl_target="$(detect_wsl_win_target 2>/dev/null)"; then
    log "WSL2 target: $wsl_target (synced: $([[ -d "$wsl_target/demo-project" ]] && echo yes || echo no))"
  else
    log "WSL2 target: unavailable (non-WSL or /mnt/c/Users absent)"
  fi
}

cmd_reset() {
  local canonical_root canonical_home canonical_protected protected
  canonical_root="$(canonicalize_path "$SANDBOX_ROOT")" || die "refusing unsafe sandbox root"
  canonical_home="$(canonicalize_path "${HOME:-/}")" || die "refusing unsafe sandbox root"
  [[ "$canonical_root" != "/" && "$canonical_root" != "$canonical_home" ]] \
    || die "refusing to reset unsafe sandbox root: $SANDBOX_ROOT"
  if path_is_same_or_descendant "$canonical_home" "$canonical_root"; then
    die "refusing to reset unsafe sandbox root: $SANDBOX_ROOT"
  fi
  for protected in "$REPO_DIR" "${PANTHEON_REPO:-}"; do
    [[ -n "$protected" ]] || continue
    canonical_protected="$(canonicalize_path "$protected")" || die "refusing unsafe sandbox root"
    if path_is_same_or_descendant "$canonical_root" "$canonical_protected" \
      || path_is_same_or_descendant "$canonical_protected" "$canonical_root"; then
      die "refusing to reset repo-overlapping path: $SANDBOX_ROOT"
    fi
  done
  log "Removing desktop sandbox: $SANDBOX_ROOT"
  rm -rf "$SANDBOX_ROOT"
  log "Desktop sandbox removed."
}

if [[ "$#" -eq 0 ]]; then
  usage
fi

while [[ "$#" -gt 0 ]]; do
  case "$1" in
    --prepare) MODE_PREPARE=1 ;;
    --verify) MODE_VERIFY=1 ;;
    --status) MODE_STATUS=1 ;;
    --reset) MODE_RESET=1 ;;
    --sync-win) MODE_SYNC_WIN=1 ;;
    --help|-h) usage ;;
    *) die "Unknown option: $1" ;;
  esac
  shift
done

if [[ "$MODE_RESET" -eq 1 ]]; then
  cmd_reset
  exit 0
fi
if [[ "$MODE_PREPARE" -eq 1 ]]; then
  cmd_prepare
fi
if [[ "$MODE_SYNC_WIN" -eq 1 && "$MODE_PREPARE" -eq 0 ]]; then
  cmd_sync_win
fi
if [[ "$MODE_VERIFY" -eq 1 ]]; then
  cmd_verify
fi
if [[ "$MODE_STATUS" -eq 1 ]]; then
  cmd_status
fi
