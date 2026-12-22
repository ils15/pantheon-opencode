#!/usr/bin/env bash
# test-opencode-sandbox.sh — Pantheon global-install sandbox validator for
# OpenCode V2.
#
# Validates the installed pantheon-opencode package AS A REAL USER inside an
# isolated sandbox (own HOME, npm prefix and venv), never the dev environment.
#
# WHAT "V2" MEANS HERE
# --------------------
# It does not mean a different binary. On hosts where both `opencode` and
# `opencode2` exist, `opencode2` is typically a two-line shim that execs the very
# same `opencode` binary, so a "V1 vs V2 side-by-side" comparison proved nothing
# about the binary. "V2" here means this script observes a specific hook canary
# against an OpenCode v2.0.18 host. It does not establish a stable
# `@opencode/plugin@2.0.18` SDK contract or compatibility across the full 2.x
# line. This project is V2-exclusive, so there is a single host leg to validate.
#
# Modes (run sequentially; a failure stops later checks):
#   --prepare        Build tarball, install pantheon-opencode + the OpenCode V2
#                    binary in the sandbox prefix, headless init with the
#                    default components plus opt-in runtime, and generate the
#                    project config and sandbox run-test.sh.
#   --run v2         Base validation: opencode mcp list + doctor (config is
#                    regenerated first).
#   --prompts        Prompt battery via `opencode run --format json`.
#   --cost           Offline pantheon_cost probe.
#   --hooks          V2 hook canary: proves hook callbacks FIRE through the
#                    sandbox's V2 binary (not merely that a plugin loaded).
#                    This does not test transform callback effects or Pantheon
#                    execute.before security enforcement (deferred to S6).
#   --reset          Wipe the sandbox root.
#   --help           Usage.
#
# Env overrides:
#   PANTHEON_SANDBOX_ROOT    Sandbox root (default: ~/pantheon-sandbox)
#   PANTHEON_SANDBOX_TARBALL Optional pre-built package tarball to install
#                            instead of running `npm pack` in the checkout. The
#                            release gate points this at its one immutable
#                            artifact so the sandbox validates the exact bytes
#                            that will be published.
#   OPENCODE_V2_SPEC         npm spec providing the V2 binary
#                            (default: @opencode/cli@latest). NOTE: this is an
#                            install spec only — it is not a dependency of this
#                            package, and no code imports it.
#   PANTHEON_REPO            Repository the sandbox is built from (default: the
#                            checkout this script lives in). Only read by the
#                            GENERATED run-test.sh, which cannot derive it from
#                            its own location and reads the .repo-dir file this
#                            script generates beside it. --reset refuses a
#                            sandbox root that overlaps either protected repo.
#   PANTHEON_SANDBOX_MODEL   Model used by init/prompts
#                            (default: opencode-go/mimo-v2.5)
#   PANTHEON_V2_CONFIG       Config file path (must be inside the sandbox root)
#   PANTHEON_V2_DB           Database path (must be inside the sandbox root)
#   PANTHEON_PROMPT_TIMEOUT  Per-prompt timeout in seconds (default: 300)
# Exit codes: 0 = every required check returned explicit PASS,
#             1 = any failure or untested check (see reports in the sandbox root),
#             2 = usage error, 3 = sandbox not prepared.
set -euo pipefail

# Keep this bootstrap self-contained: do not source, execute, create, chmod, or
# clean up anything until both the configured root and adjacent helper pass the
# same basic path checks. The sourced helper repeats these checks for callers.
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
  printf '%s\n' 'ERROR: sandbox preflight validation failed.' >&2
  exit 2
}

BOOTSTRAP_ROOT="${PANTHEON_SANDBOX_ROOT:-${HOME:-}/pantheon-sandbox}"
bootstrap_normalize_path "$BOOTSTRAP_ROOT" || bootstrap_fail
SANDBOX_ROOT="$BOOTSTRAP_NORMALIZED"
[[ "$SANDBOX_ROOT" != / ]] || bootstrap_fail

BOOTSTRAP_ENTRY="${BASH_SOURCE[0]}"
if [[ "$BOOTSTRAP_ENTRY" != /* ]]; then
  BOOTSTRAP_ENTRY="$PWD/$BOOTSTRAP_ENTRY"
fi
bootstrap_normalize_path "$BOOTSTRAP_ENTRY" || bootstrap_fail
BOOTSTRAP_ENTRY="$BOOTSTRAP_NORMALIZED"
[[ -f "$BOOTSTRAP_ENTRY" && ! -L "$BOOTSTRAP_ENTRY" ]] || bootstrap_fail
SCRIPT_DIR="${BOOTSTRAP_ENTRY%/*}"
[[ "${SCRIPT_DIR##*/}" == scripts \
  && "${BOOTSTRAP_ENTRY##*/}" == test-opencode-sandbox.sh ]] || bootstrap_fail

SANDBOX_ENV_HELPER="$SCRIPT_DIR/sandbox-env.sh"
bootstrap_normalize_path "$SANDBOX_ENV_HELPER" || bootstrap_fail
[[ "$BOOTSTRAP_NORMALIZED" == "$SANDBOX_ENV_HELPER" \
  && -f "$SANDBOX_ENV_HELPER" && ! -L "$SANDBOX_ENV_HELPER" ]] || bootstrap_fail

source "$SANDBOX_ENV_HELPER"
pantheon_validate_sandbox_root "$SANDBOX_ROOT" || exit 2
# Derived from this script's own location so the sandbox is always built from
# the checkout that CONTAINS this harness. It must never be inferred from a
# sibling directory: a sibling may be a different checkout (or a different
# branch) with unrelated uncommitted work, and --prepare runs `npm pack` inside
# it, writing a tarball into that tree.
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SANDBOX_HOME="$SANDBOX_ROOT/home"
NPM_PREFIX="$SANDBOX_HOME/.npm-global"

OPENCODE_V2_SPEC="${OPENCODE_V2_SPEC:-@opencode/cli@latest}"
PANTHEON_SANDBOX_MODEL="${PANTHEON_SANDBOX_MODEL:-opencode-go/mimo-v2.5}"
PANTHEON_PROMPT_TIMEOUT="${PANTHEON_PROMPT_TIMEOUT:-300}"

# Optional pre-built package tarball. The release gate sets this to the ONE
# immutable artifact it already packed and hashed, so the sandbox installs the
# exact bytes that will be published instead of packing a second tarball. When
# unset (developer use) --prepare keeps packing from the checkout.
SANDBOX_TARBALL="${PANTHEON_SANDBOX_TARBALL:-}"

V2_BIN="${OPENCODE_V2_BIN:-opencode2}"

# OpenCode V2's CLI talks to its background service for `mcp list`. Keep the
# probe hermetic: an inherited config, database, or PORT can otherwise make
# the command query a different service and report a false result.
V2_CONFIG="${PANTHEON_V2_CONFIG:-$SANDBOX_ROOT/project-v2/opencode.json}"
V2_DB="${PANTHEON_V2_DB:-$SANDBOX_ROOT/opencode.db}"
V2_PORT="${PANTHEON_V2_PORT:-49376}"
V2_LOOPBACK_HOST="${PANTHEON_V2_HOST:-127.0.0.1}"
V2_HANDSHAKE_TIMEOUT="${PANTHEON_V2_HANDSHAKE_TIMEOUT:-60}"
V2_MCP_LIST_TIMEOUT="${PANTHEON_V2_MCP_LIST_TIMEOUT:-15}"
V2_SERVER_PID=""
V2_SERVER_LOG="$SANDBOX_ROOT/v2-server.log"
V2_SERVICE_STATE="$SANDBOX_HOME/.local/state/opencode/service.json"

# The single target version. Kept as a name so reports and prompts keep their
# per-version labels without reintroducing a second leg.
TARGET_VERSION="v2"

REPORT_FILE="$SANDBOX_ROOT/prompts-report.md"
COST_REPORT_FILE="$SANDBOX_ROOT/pantheon-cost-report.md"
EXTRACT_PY="$SANDBOX_ROOT/.prompt-extract-json.py"

MODE_PREPARE=0
MODE_RESET=0
MODE_PROMPTS=0
MODE_COST=0
MODE_HOOKS=0
RUN_VERSION=""

usage() {
  sed -n '2,45p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 2
}

log() { printf '%s\n' "$*"; }
warn() { printf 'WARN: %s\n' "$*" >&2; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

project_dir() { printf '%s/project-%s' "$SANDBOX_ROOT" "$TARGET_VERSION"; }

# Resolve a binary STRICTLY inside the sandbox npm prefix — never fall back to
# the dev PATH, otherwise a non-prepared sandbox would silently test the host
# installation.
sandbox_bin_for() { # name → prints path; rc 1 if not inside sandbox prefix
  local p
  p="$(command -v "$1" 2>/dev/null || true)"
  case "$p" in
    "$NPM_PREFIX"/*) printf '%s' "$p" ;;
    *) return 1 ;;
  esac
}

sandbox_bin() { # echoes the V2 binary path; rc 1 if missing
  sandbox_bin_for "$V2_BIN"
}

# ── Sandbox environment isolation ─────────────────────────────────────────────

sandbox_env() {
  pantheon_validate_sandbox_config_path "$SANDBOX_ROOT" "$V2_CONFIG" || return $?
  pantheon_validate_sandbox_file_path "$SANDBOX_ROOT" "$V2_DB" || return $?
  pantheon_sandbox_env \
    "$SANDBOX_ROOT" \
    "$SANDBOX_HOME" \
    "$NPM_PREFIX" \
    "$SANDBOX_HOME/.config/opencode/.venv" \
    "$(dirname "$V2_CONFIG")"
  export OPENCODE_DB="$V2_DB"
  pantheon_validate_sandbox_file_path "$SANDBOX_ROOT" "$OPENCODE_DB" || return $?
  export PANTHEON_V2_PORT="$V2_PORT"
  export PORT="$V2_PORT"
  pantheon_validate_sandbox_path "$SANDBOX_ROOT" || return $?
  pantheon_validate_sandbox_config_path "$SANDBOX_ROOT" "$V2_CONFIG" || return $?
  pantheon_validate_sandbox_file_path "$SANDBOX_ROOT" "$V2_DB" || return $?
  pantheon_validate_sandbox_file_path "$SANDBOX_ROOT" "$OPENCODE_DB" || return $?
  pantheon_validate_sandbox_path "$(dirname "$V2_DB")" || return $?
  pantheon_validate_sandbox_path "$(dirname "$V2_SERVICE_STATE")" || return $?
  mkdir -p "$SANDBOX_ROOT" "$(dirname "$V2_DB")" "$(dirname "$V2_SERVICE_STATE")"
  pantheon_validate_sandbox_path "$SANDBOX_ROOT" || return $?
  pantheon_validate_sandbox_config_path "$SANDBOX_ROOT" "$V2_CONFIG" || return $?
  pantheon_validate_sandbox_file_path "$SANDBOX_ROOT" "$V2_DB" || return $?
  pantheon_validate_sandbox_file_path "$SANDBOX_ROOT" "$OPENCODE_DB" || return $?
  pantheon_validate_sandbox_path "$(dirname "$V2_DB")" || return $?
  pantheon_validate_sandbox_path "$(dirname "$V2_SERVICE_STATE")" || return $?
}

stop_v2_service() {
  if [ -n "$V2_SERVER_PID" ] && kill -0 "$V2_SERVER_PID" 2>/dev/null; then
    kill "$V2_SERVER_PID" 2>/dev/null || true
    wait "$V2_SERVER_PID" 2>/dev/null || true
  fi
  pantheon_validate_sandbox_path "$V2_SERVICE_STATE" || return $?
  rm -f "$V2_SERVICE_STATE"
  V2_SERVER_PID=""
}

print_v2_diagnostics() {
  printf '%s\n' '--- V2 service registration ---' >&2
  if [ -f "$V2_SERVICE_STATE" ]; then
    printf '%s\n' 'service registration exists (contents omitted)' >&2
  else
    printf '%s\n' 'service registration is missing' >&2
  fi
  printf '%s\n' '--- V2 service log ---' >&2
  if [ -f "$V2_SERVER_LOG" ]; then
    printf '%s\n' 'service log exists (contents omitted)' >&2
  else
    printf '%s\n' 'service log is missing' >&2
  fi
  local runtime_log="$LOG_PATH"
  printf '%s\n' '--- OpenCode runtime log ---' >&2
  if [ -f "$runtime_log" ]; then
    printf '%s\n' 'runtime log exists (contents omitted)' >&2
  else
    printf '%s\n' 'runtime log is missing' >&2
  fi
}

wait_for_v2_service_registration() {
  local registration_url="http://$V2_LOOPBACK_HOST:$V2_PORT"
  local registration_pid="$V2_SERVER_PID"
  local attempt

  for attempt in $(seq 1 "$V2_HANDSHAKE_TIMEOUT"); do
    if ! kill -0 "$V2_SERVER_PID" 2>/dev/null; then
      printf 'V2 service exited before registration was written.\n' >&2
      print_v2_diagnostics
      return 1
    fi
    if [ -f "$V2_SERVICE_STATE" ] \
      && SERVICE_STATE="$V2_SERVICE_STATE" \
        REGISTRATION_URL="$registration_url" \
        REGISTRATION_PID="$registration_pid" \
        python3 - <<'PY'
import json
import os
from pathlib import Path

path = Path(os.environ["SERVICE_STATE"])
try:
    state = json.loads(path.read_text(encoding="utf-8"))
except (OSError, json.JSONDecodeError):
    raise SystemExit(1)

expected_url = os.environ["REGISTRATION_URL"]
expected_pid = int(os.environ["REGISTRATION_PID"])
if not isinstance(state, dict):
    raise SystemExit(1)
if state.get("url") != expected_url or state.get("pid") != expected_pid:
    raise SystemExit(1)
if not all(isinstance(state.get(key), str) and state[key] for key in ("id", "version", "password")):
    raise SystemExit(1)
PY
    then
      return 0
    fi
    sleep 1
  done
  printf '%s\n' 'ERROR: timed out waiting for V2 service registration.' >&2
  print_v2_diagnostics
  return 1
}

wait_for_v2_mcp_registrations() {
  local runtime_dir="$1" python_bin="$2" attempt
  for attempt in $(seq 1 "$V2_HANDSHAKE_TIMEOUT"); do
    if ! kill -0 "$V2_SERVER_PID" 2>/dev/null; then
      echo 'ERROR: V2 service exited before all five MCP registrations completed' >&2
      print_v2_diagnostics
      return 1
    fi
    if SERVICE_LOG="$V2_SERVER_LOG" RUNTIME_DIR="$runtime_dir" MCP_PYTHON="$python_bin" RUNTIME_LOG="$LOG_PATH" \
      python3 - <<'PY'
import os
import re
from pathlib import Path

try:
    log = Path(os.environ["SERVICE_LOG"]).read_text(encoding="utf-8")
except OSError:
    log = ""
expected = {
    "code_mode.py",
    "memory_mcp.py",
    "mcp_persistence.py",
    "mcp_resources.py",
    "pantheon_vision.py",
}
pattern = re.compile(
    r"spawning process \{\s*"
    r"command:\s*\"(?P<command>[^\"]+)\".*?"
    r"args:\s*\[\s*\"(?P<script>[^\"]+)\"\s*\].*?"
    r"cwd:\s*\"(?P<cwd>[^\"]+)\"",
    re.DOTALL,
)
records = list(pattern.finditer(log))
runtime_dir = os.environ.get("RUNTIME_DIR", "")
python_bin = os.environ.get("MCP_PYTHON", "")
registered = set()
for record in records:
    command = record.group("command")
    script = Path(record.group("script")).name
    cwd = record.group("cwd")
    if command != python_bin or cwd != runtime_dir or script not in expected:
        raise SystemExit(1)
    registered.add(script)
if registered == expected:
    raise SystemExit(0)
runtime_log_path = os.environ.get("RUNTIME_LOG")
if runtime_log_path and Path(runtime_log_path).is_file():
    try:
        rlog = Path(runtime_log_path).read_text(encoding="utf-8")
        expected_servers = {
            "pantheon-code-mode",
            "pantheon-memory",
            "pantheon-persistence",
            "pantheon-resources",
            "pantheon-vision",
        }
        if all(f'message="mcp connected" server={s}' in rlog for s in expected_servers):
            raise SystemExit(0)
    except OSError:
        pass
raise SystemExit(1)
PY
    then
      return 0
    fi
    sleep 1
  done
  printf 'ERROR: timed out after %ss waiting for exactly five MCP registrations in the active sandbox\n' \
    "$V2_HANDSHAKE_TIMEOUT" >&2
  print_v2_diagnostics
  return 1
}

wait_for_v2_handshakes() {
  local runtime_log="$LOG_PATH"
  local names=(
    pantheon-code-mode
    pantheon-memory
    pantheon-persistence
    pantheon-resources
    pantheon-vision
  )
  local attempt name ready connected_names connected_count
  for attempt in $(seq 1 "$V2_HANDSHAKE_TIMEOUT"); do
    if ! kill -0 "$V2_SERVER_PID" 2>/dev/null; then
      printf 'V2 service exited before all MCP handshakes completed.\n' >&2
      print_v2_diagnostics
      return 1
    fi
    ready=1
    for name in "${names[@]}"; do
      if [ ! -f "$runtime_log" ] || ! grep -Fq "message=\"mcp connected\" server=$name" "$runtime_log"; then
        ready=0
        break
      fi
    done
    if [ "$ready" -eq 1 ]; then
      # A stale or inherited MCP must not turn five expected handshakes into a
      # false PASS. The service log is dedicated to this run and must contain
      # exactly the five managed server names.
      connected_names="$({ grep -oE 'message="mcp connected" server=[^ ]+' "$runtime_log" || true; } \
        | sed 's/.*server=//' | sort -u)"
      connected_count="$(printf '%s\n' "$connected_names" | sed '/^$/d' | wc -l)"
      if [ "$connected_count" -eq 5 ] \
        && ! printf '%s\n' "$connected_names" | grep -Evx \
          'pantheon-code-mode|pantheon-memory|pantheon-persistence|pantheon-resources|pantheon-vision' \
          >/dev/null; then
        return 0
      fi
      ready=0
    fi
    sleep 1
  done
  printf 'Timed out after %ss waiting for exactly five MCP handshakes.\n' \
    "$V2_HANDSHAKE_TIMEOUT" >&2
  print_v2_diagnostics
  return 1
}

start_v2_service() { # binary project
  local bin="$1" project="$2" ready=0 attempt runtime_log
  # Re-apply the shared environment at the actual direct-CI launch boundary;
  # do not rely on whichever XDG variables the parent shell inherited.
  sandbox_env || return $?
  runtime_log="$LOG_PATH"
  pantheon_validate_sandbox_config_path "$SANDBOX_ROOT" "$V2_CONFIG" || return $?
  pantheon_validate_sandbox_file_path "$SANDBOX_ROOT" "$V2_DB" || return $?
  pantheon_validate_sandbox_file_path "$SANDBOX_ROOT" "$OPENCODE_DB" || return $?
  if [ -n "$V2_SERVER_PID" ] && kill -0 "$V2_SERVER_PID" 2>/dev/null; then
    return 0
  fi

  # Never attach to an unrelated service on the dedicated port. A successful
  # health probe before our process starts is an environmental collision, not
  # a reason to silently reuse that service.
  if curl --fail --silent --show-error --max-time 1 \
    "http://$V2_LOOPBACK_HOST:${V2_PORT}/global/health" >/dev/null 2>&1; then
    die "dedicated V2 port ${V2_PORT} is already in use; refusing to reuse an unrelated service"
  fi

  pantheon_validate_sandbox_path "$project" || return $?
  pantheon_validate_sandbox_path "$V2_SERVER_LOG" || return $?
  pantheon_validate_sandbox_path "$V2_SERVICE_STATE" || return $?
  pantheon_validate_sandbox_path "$runtime_log" || return $?
  rm -f "$V2_SERVER_LOG" "$V2_SERVICE_STATE" "$runtime_log"
  (
    sandbox_env || exit $?
    cd "$project"
    exec "$bin" serve --hostname "$V2_LOOPBACK_HOST" --port "$V2_PORT" --service
  ) \
    >"$V2_SERVER_LOG" 2>&1 &
  V2_SERVER_PID=$!

  for attempt in $(seq 1 "$V2_HANDSHAKE_TIMEOUT"); do
    if ! kill -0 "$V2_SERVER_PID" 2>/dev/null; then
      printf 'V2 service exited before becoming healthy.\n' >&2
      print_v2_diagnostics
      return 1
    fi
    if curl --fail --silent --show-error --max-time 2 \
      "http://$V2_LOOPBACK_HOST:${V2_PORT}/global/health" >/dev/null 2>&1; then
      ready=1
      break
    fi
    sleep 1
  done
  if [ "$ready" -ne 1 ]; then
    printf 'Timed out after %ss waiting for V2 service health on port %s.\n' \
      "$V2_HANDSHAKE_TIMEOUT" "$V2_PORT" >&2
    print_v2_diagnostics
    return 1
  fi
  if ! wait_for_v2_service_registration; then
    return 1
  fi
}

trap stop_v2_service EXIT

# ── Gate (b): sandbox run-test.sh with pantheon://agents content validation ──

write_run_test_sh() {
  local path expected_repo_q
  pantheon_validate_sandbox_root "$SANDBOX_ROOT" || return $?
  for path in \
    "$SANDBOX_ROOT/.repo-dir" \
    "$SANDBOX_ROOT/sandbox-env.sh" \
    "$SANDBOX_ROOT/run-test.sh" \
    "$SANDBOX_ROOT/start-pantheon.sh"; do
    pantheon_validate_sandbox_path "$path" || return $?
  done

  # Quoted heredoc: the body is emitted verbatim, so nothing inside is expanded
  # at generation time. Keep the metadata file for format/integrity checking,
  # but do not trust it as the source selector: the runner below also embeds a
  # safely quoted expected value and requires the file to match it exactly.
  printf '%s\n' "$REPO_DIR" > "$SANDBOX_ROOT/.repo-dir"
  cp "$SANDBOX_ENV_HELPER" "$SANDBOX_ROOT/sandbox-env.sh"
  # Keep a trusted copy of the generated source path in the runner. Bash's %q
  # emits a shell word (including ANSI-C quoting when needed), so adversarial
  # path characters cannot become code when this assignment is evaluated.
  printf -v expected_repo_q '%q' "$REPO_DIR"
  {
    printf '%s\n' '#!/usr/bin/env bash'
    printf 'EXPECTED_REPO_DIR=%s\n' "$expected_repo_q"
    cat <<'RUNTEST'
# Generated by pantheon-opencode scripts/test-opencode-sandbox.sh --prepare
# Validates the global install: the V2 binary, exactly 5 connected MCPs, doctor
# 0 errors, AND the CONTENT of pantheon://agents (zeus/brontes present).
set -euo pipefail

pantheon_launcher_preflight() {
  local entrypoint="$1" current="/" component helper
  local -a components
  local LC_ALL=C

  [[ ! "$entrypoint" =~ [[:cntrl:]] ]] || {
    printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
    return 2
  }
  if [[ "$entrypoint" != /* ]]; then entrypoint="$PWD/$entrypoint"; fi
  IFS='/' read -r -a components <<< "$entrypoint"
  for component in "${components[@]}"; do
    case "$component" in
      '' | .) continue ;;
      ..)
        printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
        return 2
        ;;
    esac
    if [[ "$current" == / ]]; then
      current="/$component"
    else
      current="$current/$component"
    fi
    if [[ -L "$current" ]]; then
      printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
      return 2
    fi
  done

  if [[ ! -f "$current" || -L "$current" ]]; then
    printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
    return 2
  fi
  SANDBOX_DIR="${current%/*}"
  [[ -n "$SANDBOX_DIR" ]] || SANDBOX_DIR=/
  if [[ "$SANDBOX_DIR" == / ]]; then
    printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
    return 2
  fi
  helper="$SANDBOX_DIR/sandbox-env.sh"
  if [[ ! -f "$helper" || -L "$helper" ]]; then
    printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
    return 2
  fi
  SANDBOX_ENV_HELPER="$helper"
}

pantheon_launcher_preflight "$0" || exit $?
source "$SANDBOX_ENV_HELPER"
pantheon_validate_sandbox_root "$SANDBOX_DIR" || exit $?
SANDBOX_HOME="$SANDBOX_DIR/home"
NPM_PREFIX="$SANDBOX_HOME/.npm-global"
PANTHEON_GLOBAL="$SANDBOX_HOME/.config/opencode"
SANDBOX_VENV="$PANTHEON_GLOBAL/.venv"
V2_CONFIG="${PANTHEON_V2_CONFIG:-$SANDBOX_DIR/project-v2/opencode.json}"
V2_DB="${PANTHEON_V2_DB:-$SANDBOX_DIR/opencode.db}"
pantheon_validate_sandbox_config_path "$SANDBOX_DIR" "$V2_CONFIG" || exit $?
pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$V2_DB" || exit $?
# Validate the generated metadata against the trusted path embedded above before
# using it. Python opens with O_NOFOLLOW and verifies the complete byte stream,
# avoiding both symlink traversal and shell-read quirks such as ignored NULs.
# Keep diagnostics value-free: failed opens and validation details are hidden.
if ! python3 - "$SANDBOX_DIR/.repo-dir" "$EXPECTED_REPO_DIR" 2>/dev/null <<'CHECK_REPO_METADATA'
import os
import stat
import sys

metadata_path, expected_text = sys.argv[1:]
expected = os.fsencode(expected_text)
if not os.path.isabs(expected) or any(byte < 0x20 or byte == 0x7f for byte in expected):
    raise SystemExit(1)
no_follow = getattr(os, "O_NOFOLLOW", None)
if no_follow is None:
    raise SystemExit(1)
try:
    if not stat.S_ISREG(os.stat(metadata_path, follow_symlinks=False).st_mode):
        raise SystemExit(1)
    descriptor = os.open(metadata_path, os.O_RDONLY | no_follow | os.O_NONBLOCK)
    try:
        if not stat.S_ISREG(os.fstat(descriptor).st_mode):
            raise SystemExit(1)
        content = os.read(descriptor, len(expected) + 2)
        if content != expected + b"\n" or os.read(descriptor, 1):
            raise SystemExit(1)
    finally:
        os.close(descriptor)
    if not os.path.isdir(os.fsdecode(expected)):
        raise SystemExit(1)
except OSError:
    raise SystemExit(1)
CHECK_REPO_METADATA
then
  printf '%s\n' 'ERROR: sandbox repository metadata validation failed.' >&2
  exit 2
fi
REPO_DIR="${PANTHEON_REPO:-$EXPECTED_REPO_DIR}"

echo "=== Pantheon Sandbox Test (OpenCode V2) ==="

# The V2 CLI resolves `mcp list` through its service. Keep generated sandbox
# runs isolated from any config/database/port inherited from the host.
V2_PORT="${PANTHEON_V2_PORT:-49376}"
V2_LOOPBACK_HOST="${PANTHEON_V2_HOST:-127.0.0.1}"
V2_HANDSHAKE_TIMEOUT="${PANTHEON_V2_HANDSHAKE_TIMEOUT:-60}"
V2_MCP_LIST_TIMEOUT="${PANTHEON_V2_MCP_LIST_TIMEOUT:-15}"
pantheon_validate_sandbox_config_path "$SANDBOX_DIR" "$V2_CONFIG" || exit $?
pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$V2_DB" || exit $?
pantheon_sandbox_env \
  "$SANDBOX_DIR" \
  "$SANDBOX_HOME" \
  "$NPM_PREFIX" \
  "$SANDBOX_VENV" \
  "$(dirname "$V2_CONFIG")"
pantheon_validate_sandbox_config_path "$SANDBOX_DIR" "$V2_CONFIG" || exit $?
pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$V2_DB" || exit $?
V2_SERVER_LOG="$SANDBOX_DIR/v2-server.log"
V2_SERVICE_STATE="$SANDBOX_HOME/.local/state/opencode/service.json"
V2_SERVER_PID=""
export OPENCODE_DB="$V2_DB"
pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$OPENCODE_DB" || exit $?
export PANTHEON_V2_PORT="$V2_PORT"
export PORT="$V2_PORT"
unset OPENCODE_CONFIG OPENCODE_CONFIG_CONTENT OPENCODE_CONFIG_PROJECT_DISABLE
pantheon_validate_sandbox_path "$V2_SERVICE_STATE" || exit $?
pantheon_validate_sandbox_path "$(dirname "$V2_SERVICE_STATE")" || exit $?
mkdir -p "$(dirname "$V2_SERVICE_STATE")"
pantheon_validate_sandbox_config_path "$SANDBOX_DIR" "$V2_CONFIG" || exit $?
pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$V2_DB" || exit $?
pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$OPENCODE_DB" || exit $?
pantheon_validate_sandbox_path "$V2_SERVICE_STATE" || exit $?
pantheon_validate_sandbox_path "$(dirname "$V2_SERVICE_STATE")" || exit $?

stop_v2_service() {
  if [ -n "$V2_SERVER_PID" ] && kill -0 "$V2_SERVER_PID" 2>/dev/null; then
    kill "$V2_SERVER_PID" 2>/dev/null || true
    wait "$V2_SERVER_PID" 2>/dev/null || true
  fi
  pantheon_validate_sandbox_path "$V2_SERVICE_STATE" || return $?
  rm -f "$V2_SERVICE_STATE"
  V2_SERVER_PID=""
}

print_v2_diagnostics() {
  printf '%s\n' '--- V2 service registration ---' >&2
  if [ -f "$V2_SERVICE_STATE" ]; then
    printf '%s\n' 'service registration exists (contents omitted)' >&2
  else
    printf '%s\n' 'service registration is missing' >&2
  fi
  printf '%s\n' '--- V2 service log ---' >&2
  if [ -f "$V2_SERVER_LOG" ]; then
    printf '%s\n' 'service log exists (contents omitted)' >&2
  else
    printf '%s\n' 'service log is missing' >&2
  fi
  local runtime_log
  runtime_log="$LOG_PATH"
  printf '%s\n' '--- OpenCode runtime log ---' >&2
  if [ -f "$runtime_log" ]; then
    printf '%s\n' 'runtime log exists (contents omitted)' >&2
  else
    printf '%s\n' 'runtime log is missing' >&2
  fi
}

wait_for_v2_service_registration() {
  local registration_url="http://$V2_LOOPBACK_HOST:$V2_PORT"
  local registration_pid="$V2_SERVER_PID"
  local attempt
  for attempt in $(seq 1 "$V2_HANDSHAKE_TIMEOUT"); do
    if ! kill -0 "$V2_SERVER_PID" 2>/dev/null; then
      echo 'ERROR: V2 service exited before registration was written' >&2
      print_v2_diagnostics
      return 1
    fi
    if [ -f "$V2_SERVICE_STATE" ] \
      && SERVICE_STATE="$V2_SERVICE_STATE" \
        REGISTRATION_URL="$registration_url" \
        REGISTRATION_PID="$registration_pid" \
        python3 - <<'PY'
import json
import os
from pathlib import Path

path = Path(os.environ["SERVICE_STATE"])
try:
    state = json.loads(path.read_text(encoding="utf-8"))
except (OSError, json.JSONDecodeError):
    raise SystemExit(1)
expected_url = os.environ["REGISTRATION_URL"]
expected_pid = int(os.environ["REGISTRATION_PID"])
if not isinstance(state, dict):
    raise SystemExit(1)
if state.get("url") != expected_url or state.get("pid") != expected_pid:
    raise SystemExit(1)
if not all(isinstance(state.get(key), str) and state[key] for key in ("id", "version", "password")):
    raise SystemExit(1)
PY
    then
      return 0
    fi
    sleep 1
  done
  printf '%s\n' 'ERROR: timed out waiting for V2 service registration.' >&2
  print_v2_diagnostics
  return 1
}

wait_for_v2_mcp_registrations() {
  local runtime_dir="$1" python_bin="$2" attempt
  for attempt in $(seq 1 "$V2_HANDSHAKE_TIMEOUT"); do
    if ! kill -0 "$V2_SERVER_PID" 2>/dev/null; then
      echo 'ERROR: V2 service exited before all five MCP registrations completed' >&2
      print_v2_diagnostics
      return 1
    fi
    if SERVICE_LOG="$V2_SERVER_LOG" RUNTIME_DIR="$runtime_dir" MCP_PYTHON="$python_bin" RUNTIME_LOG="$LOG_PATH" \
      python3 - <<'PY'
import os
import re
from pathlib import Path

try:
    log = Path(os.environ["SERVICE_LOG"]).read_text(encoding="utf-8")
except OSError:
    log = ""
expected = {
    "code_mode.py",
    "memory_mcp.py",
    "mcp_persistence.py",
    "mcp_resources.py",
    "pantheon_vision.py",
}
pattern = re.compile(
    r"spawning process \{\s*"
    r"command:\s*\"(?P<command>[^\"]+)\".*?"
    r"args:\s*\[\s*\"(?P<script>[^\"]+)\"\s*\].*?"
    r"cwd:\s*\"(?P<cwd>[^\"]+)\"",
    re.DOTALL,
)
records = list(pattern.finditer(log))
runtime_dir = os.environ.get("RUNTIME_DIR", "")
python_bin = os.environ.get("MCP_PYTHON", "")
registered = set()
for record in records:
    command = record.group("command")
    script = Path(record.group("script")).name
    cwd = record.group("cwd")
    if command != python_bin or cwd != runtime_dir or script not in expected:
        raise SystemExit(1)
    registered.add(script)
if registered == expected:
    raise SystemExit(0)
runtime_log_path = os.environ.get("RUNTIME_LOG")
if runtime_log_path and Path(runtime_log_path).is_file():
    try:
        rlog = Path(runtime_log_path).read_text(encoding="utf-8")
        expected_servers = {
            "pantheon-code-mode",
            "pantheon-memory",
            "pantheon-persistence",
            "pantheon-resources",
            "pantheon-vision",
        }
        if all(f'message="mcp connected" server={s}' in rlog for s in expected_servers):
            raise SystemExit(0)
    except OSError:
        pass
raise SystemExit(1)
PY
    then
      return 0
    fi
    sleep 1
  done
  printf 'ERROR: timed out after %ss waiting for exactly five MCP registrations in the active sandbox\n' \
    "$V2_HANDSHAKE_TIMEOUT" >&2
  print_v2_diagnostics
  return 1
}

start_v2_service() {
  local bin="$1" project="$2" attempt ready=0 runtime_log
  pantheon_validate_sandbox_config_path "$SANDBOX_DIR" "$V2_CONFIG" || return $?
  pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$V2_DB" || return $?
  pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$OPENCODE_DB" || return $?
  if [ -n "$V2_SERVER_PID" ] && kill -0 "$V2_SERVER_PID" 2>/dev/null; then
    return 0
  fi
  if curl --fail --silent --show-error --max-time 1 \
    "http://$V2_LOOPBACK_HOST:${V2_PORT}/global/health" >/dev/null 2>&1; then
    echo "ERROR: dedicated V2 port $V2_PORT is already in use" >&2
    return 1
  fi
  runtime_log="$LOG_PATH"
  pantheon_validate_sandbox_path "$project" || return $?
  pantheon_validate_sandbox_path "$V2_SERVER_LOG" || return $?
  pantheon_validate_sandbox_path "$V2_SERVICE_STATE" || return $?
  pantheon_validate_sandbox_path "$runtime_log" || return $?
  rm -f "$V2_SERVER_LOG" "$V2_SERVICE_STATE" "$runtime_log"
  (cd "$project" && "$bin" serve --hostname "$V2_LOOPBACK_HOST" --port "$V2_PORT" --service) \
    >"$V2_SERVER_LOG" 2>&1 &
  V2_SERVER_PID=$!
  for attempt in $(seq 1 "$V2_HANDSHAKE_TIMEOUT"); do
    if ! kill -0 "$V2_SERVER_PID" 2>/dev/null; then
      echo 'ERROR: V2 service exited before becoming healthy' >&2
      print_v2_diagnostics
      return 1
    fi
    if curl --fail --silent --show-error --max-time 2 \
      "http://$V2_LOOPBACK_HOST:${V2_PORT}/global/health" >/dev/null 2>&1; then
      ready=1
      break
    fi
    sleep 1
  done
  if [ "$ready" -ne 1 ]; then
    echo "ERROR: timed out waiting for V2 service on port $V2_PORT" >&2
    print_v2_diagnostics
    return 1
  fi
  if ! wait_for_v2_service_registration; then
    return 1
  fi
}

wait_for_v2_handshakes() {
  local runtime_log
  runtime_log="$LOG_PATH"
  local names=(pantheon-code-mode pantheon-memory pantheon-persistence pantheon-resources pantheon-vision)
  local attempt name ready connected_names connected_count
  for attempt in $(seq 1 "$V2_HANDSHAKE_TIMEOUT"); do
    if ! kill -0 "$V2_SERVER_PID" 2>/dev/null; then
      echo 'ERROR: V2 service exited before all MCP handshakes completed' >&2
      print_v2_diagnostics
      return 1
    fi
    ready=1
    for name in "${names[@]}"; do
      if [ ! -f "$runtime_log" ] || ! grep -Fq "message=\"mcp connected\" server=$name" "$runtime_log"; then
        ready=0
        break
      fi
    done
    if [ "$ready" -eq 1 ]; then
      connected_names="$({ grep -oE 'message=\"mcp connected\" server=[^ ]+' "$runtime_log" || true; } \
        | sed 's/.*server=//' | sort -u)"
      connected_count="$(printf '%s\n' "$connected_names" | sed '/^$/d' | wc -l)"
      if [ "$connected_count" -eq 5 ] \
        && ! printf '%s\n' "$connected_names" | grep -Evx \
          'pantheon-code-mode|pantheon-memory|pantheon-persistence|pantheon-resources|pantheon-vision' \
          >/dev/null; then
        return 0
      fi
      ready=0
    fi
    sleep 1
  done
  echo "ERROR: timed out waiting for exactly five MCP handshakes" >&2
  print_v2_diagnostics
  return 1
}

rewrite_v2_mcp_config() {
  local config_path="$V2_CONFIG"
  local runtime_dir="$SANDBOX_DIR/project-v2/.opencode"
  local python_bin="$SANDBOX_DIR/project-v2/.venv/bin/python3"
  pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$config_path" || return $?
  [ -f "$config_path" ] || { echo 'ERROR: sandbox config is unavailable.' >&2; return 1; }
  [ -x "$python_bin" ] || { echo 'ERROR: sandbox MCP runtime is unavailable.' >&2; return 1; }
  CONFIG_PATH="$config_path" RUNTIME_DIR="$runtime_dir" MCP_PYTHON="$python_bin" \
    python3 - <<'PY'
import json
import os
from pathlib import Path

config_path = Path(os.environ["CONFIG_PATH"])
runtime_dir = os.environ["RUNTIME_DIR"]
python_bin = os.environ["MCP_PYTHON"]
managed = {
    "pantheon-code-mode": "code_mode.py",
    "pantheon-memory": "memory_mcp.py",
    "pantheon-persistence": "mcp_persistence.py",
    "pantheon-resources": "mcp_resources.py",
    "pantheon-vision": "pantheon_vision.py",
}
try:
    config = json.loads(config_path.read_text(encoding="utf-8"))
except (OSError, json.JSONDecodeError):
    raise SystemExit("ERROR: sandbox config validation failed.") from None
if not isinstance(config, dict):
    raise SystemExit("ERROR: sandbox config validation failed.")
mcp = config.setdefault("mcp", {})
if not isinstance(mcp, dict):
    raise SystemExit("ERROR: sandbox config validation failed.")
servers = mcp.setdefault("servers", {})
if not isinstance(servers, dict):
    raise SystemExit("ERROR: sandbox config validation failed.")
for name, script in managed.items():
    entry = servers.get(name) if isinstance(servers.get(name), dict) else {}
    entry.pop("disabled", None)
    entry.update(type="local", cwd=runtime_dir, command=[python_bin, f"scripts/{script}"], enabled=True)
    servers[name] = entry
tmp_path = config_path.with_name(config_path.name + ".sandbox-tmp")
try:
    tmp_path.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_path, config_path)
except OSError:
    try:
        tmp_path.unlink()
    except OSError:
        pass
    raise SystemExit("ERROR: sandbox config validation failed.") from None
try:
    validated = json.loads(config_path.read_text(encoding="utf-8"))
except (OSError, json.JSONDecodeError):
    raise SystemExit("ERROR: sandbox config validation failed.") from None
if not isinstance(validated, dict):
    raise SystemExit("ERROR: sandbox config validation failed.")
for name, script in managed.items():
    entry = validated.get("mcp", {}).get("servers", {}).get(name)
    expected = {"type": "local", "cwd": runtime_dir, "command": [python_bin, f"scripts/{script}"], "enabled": True}
    if not isinstance(entry, dict) or any(entry.get(key) != value for key, value in expected.items()):
        raise SystemExit("ERROR: sandbox MCP validation failed.")
    if not Path(entry["cwd"]).is_dir() or not Path(entry["command"][0]).is_file() or not (Path(entry["cwd"]) / entry["command"][1]).is_file():
        raise SystemExit("ERROR: sandbox MCP validation failed.")
PY
}

trap stop_v2_service EXIT

STATUS_FAIL=0
STATUS_PASS=0

record_status() { # label status detail
  local label="$1" status="$2" detail="$3"
  case "$status" in
    PASS) STATUS_PASS=$((STATUS_PASS + 1)) ;;
    FAIL) STATUS_FAIL=$((STATUS_FAIL + 1)) ;;
    *) STATUS_FAIL=$((STATUS_FAIL + 1)); status="FAIL" ;;
  esac
  printf '%s: %s — %s\n' "$status" "$label" "$detail"
}

check_binary() { # label binary
  local label="$1" bin="$2" out rc=0
  if ! command -v "$bin" >/dev/null 2>&1; then
    record_status "$label" "FAIL" "binary '$bin' is not installed in the sandbox prefix"
    return 0
  fi
  set +e
  out="$("$bin" --version 2>&1)"
  rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then
    record_status "$label" "PASS" "${out:-version command exited 0}"
  else
    record_status "$label" "FAIL" "version check exited $rc"
  fi
}

check_mcp() { # label binary project
  local label="$1" bin="$2" project="$3" out connected_count rc=0 list_file list_pid
  local final_file final_pid final_rc final_count has_mcp_servers
  if ! command -v "$bin" >/dev/null 2>&1; then
    record_status "$label MCP" "FAIL" "MCP connectivity check failed"
    return 0
  fi
  if [ ! -d "$project" ]; then
    record_status "$label MCP" "FAIL" "MCP connectivity check failed"
    return 0
  fi
  if ! start_v2_service "$bin" "$project"; then
    record_status "$label MCP" "FAIL" "V2 service did not become healthy"
    return 0
  fi

  has_mcp_servers="$(CONFIG_PATH="${V2_CONFIG:-$project/opencode.json}" python3 - <<'PY' 2>/dev/null || printf '0'
import json, os
from pathlib import Path
try:
    doc = json.loads(Path(os.environ["CONFIG_PATH"]).read_text(encoding="utf-8"))
    srv = (doc.get("mcp") or {}).get("servers") or {}
    print("1" if len(srv) > 0 else "0")
except Exception:
    print("0")
PY
)"
  list_file="$(mktemp "$SANDBOX_DIR/v2-mcp-list.XXXXXX")"
  (cd "$project" && timeout --foreground "$V2_MCP_LIST_TIMEOUT" "$bin" mcp list) \
    >"$list_file" 2>&1 &
  list_pid=$!
  if [ "$has_mcp_servers" = "1" ]; then
    if ! wait_for_v2_mcp_registrations "$project/.opencode" "$project/.venv/bin/python3"; then
      kill "$list_pid" 2>/dev/null || true
      wait "$list_pid" 2>/dev/null || true
      rm -f "$list_file"
      record_status "$label MCP" "FAIL" "MCP registration check failed"
      return 0
    fi
    if ! wait_for_v2_handshakes; then
      kill "$list_pid" 2>/dev/null || true
      wait "$list_pid" 2>/dev/null || true
      rm -f "$list_file"
      record_status "$label MCP" "FAIL" "MCP connectivity check failed"
      return 0
    fi
  fi
  if wait "$list_pid"; then
    rc=0
  else
    rc=$?
  fi
  out="$(cat "$list_file" 2>/dev/null || true)"
  rm -f "$list_file"
  connected_count="$(printf '%s' "$out" | grep -Eic '(^|[^[:alnum:]_])connected([^[:alnum:]_]|$)' || true)"
  if [ "$rc" -eq 0 ] && [ "$connected_count" -ne 5 ]; then
    # The first V2 beta `mcp list` call is the loader trigger and may return
    # before the service has populated its MCP catalog. Re-query only after
    # the registration and handshake gates above have proved the active five.
    final_file="$(mktemp "$SANDBOX_DIR/v2-mcp-list.XXXXXX")"
    (cd "$project" && timeout --foreground "$V2_MCP_LIST_TIMEOUT" "$bin" mcp list) \
      >"$final_file" 2>&1 &
    final_pid=$!
    if wait "$final_pid"; then
      final_rc=0
    else
      final_rc=$?
    fi
    out="$(cat "$final_file" 2>/dev/null || true)"
    rm -f "$final_file"
    if [ "$final_rc" -ne 0 ]; then
      rc="$final_rc"
    fi
  fi
  out="$(printf '%s' "$out" | sed -E $'s/\x1B\\[[0-?]*[ -/]*[@-~]//g')"
  if [ "$rc" -ne 0 ]; then
    record_status "$label MCP" "FAIL" "MCP connectivity check failed"
    return 0
  fi
  if printf '%s' "$out" | grep -Eiq 'failed|✘|NotFound|ChildProcess\.spawn'; then
    record_status "$label MCP" "FAIL" "MCP output reported errors"
    return 0
  fi
  connected_count="$(printf '%s' "$out" | grep -Eic '(^|[^[:alnum:]_])connected([^[:alnum:]_]|$)')" || connected_count=0
  if [ "$has_mcp_servers" != "1" ] && [ "$connected_count" -eq 0 ]; then
    record_status "$label MCP" "PASS" "native plugin mode (0 external MCP spawns required)"
  elif [ "$connected_count" -eq 5 ] \
    && printf '%s' "$out" | grep -Fq 'pantheon-code-mode' \
    && printf '%s' "$out" | grep -Fq 'pantheon-memory' \
    && printf '%s' "$out" | grep -Fq 'pantheon-persistence' \
    && printf '%s' "$out" | grep -Fq 'pantheon-resources' \
    && printf '%s' "$out" | grep -Fq 'pantheon-vision'; then
    record_status "$label MCP" "PASS" "exactly 5 connected MCPs"
  else
    record_status "$label MCP" "FAIL" "MCP connectivity check failed"
  fi
}

echo "--- Binaries ---"
check_binary "V2 binary" opencode2

echo "--- Building tarball ---"
cd "$REPO_DIR"
npm pack --ignore-scripts 2>/dev/null || { echo "ERROR: npm pack failed"; exit 1; }
TGZ=$(ls -t pantheon-opencode-*.tgz | head -1)
npm rm -g pantheon-opencode 2>/dev/null || true
npm install -g "$TGZ"
if ! git -C "$REPO_DIR" ls-files --error-unmatch -- "$TGZ" >/dev/null 2>&1; then rm -f -- "$TGZ"; fi

INSTALL_DIR="$NPM_PREFIX/lib/node_modules/pantheon-opencode"
PLUGIN_DIR="$INSTALL_DIR"

echo "--- Native Plugin Config (Zero CLI Init / Zero Python .venv) ---"
mkdir -p "$PANTHEON_GLOBAL" "$(dirname "$V2_CONFIG")"
PLUGIN_DIR="$PLUGIN_DIR" GLOBAL_CFG="$PANTHEON_GLOBAL/opencode.json" PROJECT_CFG="$V2_CONFIG" \
  python3 - <<'PY'
import json, os
from pathlib import Path
doc = {"$schema": "https://opencode.ai/config.json", "plugins": [os.environ["PLUGIN_DIR"]]}
for p in (Path(os.environ["GLOBAL_CFG"]), Path(os.environ["PROJECT_CFG"])):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
PY

if ! node "$REPO_DIR/scripts/validate-sandbox-install.mjs" \
  --repo "$REPO_DIR" \
  --install "$INSTALL_DIR" \
  --project-config "$V2_CONFIG" \
  --config "$PANTHEON_GLOBAL/opencode.json" \
  >/dev/null 2>&1; then
  echo 'ERROR: sandbox package/config validation failed.' >&2
  exit 1
fi

echo "--- MCP Validation ---"
check_mcp "V2" opencode2 "$SANDBOX_DIR/project-v2"

echo "--- Legacy Upgrade Auto-Cleanup Verification ---"
LEGACY_SANDBOX="$SANDBOX_DIR/legacy-upgrade-check"
rm -rf "$LEGACY_SANDBOX"
LEGACY_CFG="$LEGACY_SANDBOX/.config/opencode"
mkdir -p "$LEGACY_CFG/plugins/pantheon-tui" "$LEGACY_CFG/agents" "$LEGACY_CFG/commands" "$LEGACY_CFG/skills/memory-bank" "$LEGACY_CFG/.venv/bin" "$LEGACY_CFG/scripts" "$LEGACY_CFG/.pantheon"
printf '%s\n' '#!/bin/sh' > "$LEGACY_CFG/.venv/bin/python3"
printf '%s\n' '# old script' > "$LEGACY_CFG/scripts/code_mode.py"
printf '%s\n' '// v1 hook' > "$LEGACY_CFG/plugins/pantheon-hooks.ts"
printf '%s\n' 'export default {}' > "$LEGACY_CFG/plugins/pantheon-tui/tui.js"
printf '%s\n' '---\ntier: T1\n---\n# zeus pantheon' > "$LEGACY_CFG/agents/zeus.md"
printf '%s\n' '---\ndescription: pantheon\n---' > "$LEGACY_CFG/commands/pantheon.md"
printf '%s\n' '# memory-bank' > "$LEGACY_CFG/skills/memory-bank/SKILL.md"
printf '%s\n' '{"schema_version":2}' > "$LEGACY_CFG/.pantheon/install-state.json"
printf '%s\n' '{"plugin":["plugins/pantheon-tui"]}' > "$LEGACY_CFG/tui.json"
LEGACY_CFG="$LEGACY_CFG" python3 - <<'PY'
import json, os, sqlite3
from pathlib import Path
cfg = Path(os.environ["LEGACY_CFG"])
(cfg / "opencode.json").write_text(json.dumps({
    "plugin": ["pantheon-hooks.ts"],
    "plugins": ["pantheon-opencode", {"package": "$SANDBOX_DIR/_npx/123/node_modules/pantheon-opencode/src/plugin.ts"}],
    "mcp": {"servers": {
        "pantheon-code-mode": {"type": "local", "command": ["$SANDBOX_DIR/.venv/bin/python3", "scripts/code_mode.py"]},
        "context7": {"type": "local", "command": ["npx", "-y", "@upstash/context7-mcp"]}
    }}
}, indent=2), encoding="utf-8")
(cfg / "opencode.jsonc").write_text('{\n  // user comment preserved\n  "mcp": {\n    "servers": {\n      "pantheon-code-mode": { "type": "local", "command": [".venv/bin/python3", "scripts/code_mode.py"] },\n      "context7": { "type": "local", "command": ["npx", "-y", "@upstash/context7-mcp"] }\n    }\n  }\n}\n', encoding="utf-8")
conn = sqlite3.connect(str(cfg / ".pantheon" / "memory.db"))
conn.execute("CREATE TABLE memories (id INTEGER PRIMARY KEY AUTOINCREMENT, namespace TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, created_at TEXT NOT NULL)")
conn.execute("INSERT INTO memories (namespace, key, value, created_at) VALUES ('global', 'legacy-key', 'legacy-val', '2026-01-01T00:00:00Z')")
conn.commit()
conn.close()
PY
if [ "$(node -p "'ok'" 2>/dev/null || true)" = "ok" ] && [ -f "$INSTALL_DIR/scripts/postinstall.mjs" ]; then
  # PANTHEON_HOME outranks XDG_CONFIG_HOME in legacy-store-migration.mjs, so pin
  # it to the fixture for this one command; a command-prefix assignment keeps
  # the exported sandbox value intact and cannot leak the fixture path onward.
  if HOME="$LEGACY_SANDBOX" XDG_CONFIG_HOME="$LEGACY_SANDBOX/.config" PANTHEON_HOME="$LEGACY_CFG" node "$INSTALL_DIR/scripts/postinstall.mjs" >/dev/null 2>&1 \
    && LEGACY_CFG="$LEGACY_CFG" python3 - <<'PY'
import json, os
from pathlib import Path
cfg = Path(os.environ["LEGACY_CFG"])
doc = json.loads((cfg / "opencode.json").read_text(encoding="utf-8"))
assert "pantheon-code-mode" not in doc.get("mcp", {}).get("servers", {}), "pantheon-code-mode survived"
assert "context7" in doc.get("mcp", {}).get("servers", {}), "context7 removed"
assert doc.get("plugins") == ["pantheon-opencode"], f"unexpected plugins: {doc.get('plugins')}"
assert "plugin" not in doc, "singular plugin survived"
jsonc = (cfg / "opencode.jsonc").read_text(encoding="utf-8")
assert "// user comment preserved" in jsonc and "pantheon-code-mode" not in jsonc and "context7" in jsonc
assert not (cfg / "plugins" / "pantheon-tui").exists(), "old TUI copy survived"
assert not (cfg / "plugins" / "pantheon-hooks.ts").exists(), "old hook survived"
assert not (cfg / "tui.json").exists(), "empty tui.json survived"
assert not (cfg / ".venv").exists(), "old config .venv survived"
assert not (cfg / "scripts" / "code_mode.py").exists(), "old python script survived"
assert not (cfg / "agents" / "zeus.md").exists(), "copied agent survived"
assert not (cfg / "commands" / "pantheon.md").exists(), "copied command survived"
assert not (cfg / "skills" / "memory-bank").exists(), "copied skill survived"
assert not (cfg / ".pantheon" / "install-state.json").exists(), "install-state.json survived"
assert (cfg / ".pantheon" / "memory" / "memory.db").is_file(), "migrated memory.db missing"
PY
  then
    record_status "legacy-upgrade-cleanup" "PASS" "removed Python MCPs, old TUI, and copied assets cleanly"
  else
    record_status "legacy-upgrade-cleanup" "FAIL" "legacy upgrade cleanup verification failed"
  fi
fi
# Guard: the fixture PANTHEON_HOME scope above must not survive into later gates.
if [ "${PANTHEON_HOME:-}" = "$LEGACY_CFG" ]; then
  printf '%s\n' 'ERROR: PANTHEON_HOME leaked into the legacy upgrade fixture.' >&2
  exit 1
fi

echo "--- Host Check & Doctor ---"
if [ -f "$INSTALL_DIR/scripts/doctor.mjs" ]; then
  set +e
  DOCTOR_OUTPUT="$(node "$INSTALL_DIR/scripts/doctor.mjs" --target "$SANDBOX_DIR/project-v2" 2>&1)"
  DOCTOR_RC=$?
  set -e
  if [ "$DOCTOR_RC" -eq 0 ]; then
    record_status "doctor" "PASS" "exit 0"
  else
    record_status "doctor" "FAIL" "doctor exited $DOCTOR_RC"
  fi
else
  record_status "doctor" "FAIL" "doctor.mjs missing in installed package"
fi

echo "--- Gate (b): pantheon roster CONTENT check ---"
ROSTER_PATH="$INSTALL_DIR/src/agents/roster.json"
if [ ! -f "$ROSTER_PATH" ]; then
  record_status "pantheon://agents resource" "FAIL" "bundled roster.json missing"
elif ROSTER_PATH="$ROSTER_PATH" node -e "const r = JSON.parse(require('fs').readFileSync(process.env.ROSTER_PATH,'utf8')); if (!r?.agents?.zeus || !r?.agents?.brontes) process.exit(1)" 2>/dev/null; then
  record_status "pantheon://agents resource" "PASS" "bundled roster includes zeus and brontes"
else
  record_status "pantheon://agents resource" "FAIL" "bundled roster missing zeus/brontes"
fi
echo ""
echo "=== VALIDATION COMPLETE ==="
if [ "$STATUS_FAIL" -gt 0 ] || [ "$STATUS_PASS" -eq 0 ]; then
  FINAL_VERDICT="FAIL"
else
  FINAL_VERDICT="PASS"
fi
printf 'Final verdict: %s\n' "$FINAL_VERDICT"
if [ "$FINAL_VERDICT" != "PASS" ]; then
  exit 1
fi
echo "Next: open the isolated TUI with: $SANDBOX_DIR/start-pantheon.sh"
RUNTEST
  } > "$SANDBOX_ROOT/run-test.sh"
  pantheon_validate_sandbox_path "$SANDBOX_ROOT/run-test.sh" || return $?
  chmod +x "$SANDBOX_ROOT/run-test.sh"

  cat > "$SANDBOX_ROOT/start-pantheon.sh" <<'STARTPANTHEON'
#!/usr/bin/env bash
# Generated by pantheon-opencode scripts/test-opencode-sandbox.sh --prepare
# Launches the installed OpenCode beta with only this sandbox's HOME/config/db.
set -euo pipefail

pantheon_launcher_preflight() {
  local entrypoint="$1" current="/" component helper
  local -a components
  local LC_ALL=C

  [[ ! "$entrypoint" =~ [[:cntrl:]] ]] || {
    printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
    return 2
  }
  if [[ "$entrypoint" != /* ]]; then entrypoint="$PWD/$entrypoint"; fi
  IFS='/' read -r -a components <<< "$entrypoint"
  for component in "${components[@]}"; do
    case "$component" in
      '' | .) continue ;;
      ..)
        printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
        return 2
        ;;
    esac
    if [[ "$current" == / ]]; then
      current="/$component"
    else
      current="$current/$component"
    fi
    if [[ -L "$current" ]]; then
      printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
      return 2
    fi
  done

  if [[ ! -f "$current" || -L "$current" ]]; then
    printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
    return 2
  fi
  SANDBOX_DIR="${current%/*}"
  [[ -n "$SANDBOX_DIR" ]] || SANDBOX_DIR=/
  if [[ "$SANDBOX_DIR" == / ]]; then
    printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
    return 2
  fi
  helper="$SANDBOX_DIR/sandbox-env.sh"
  if [[ ! -f "$helper" || -L "$helper" ]]; then
    printf '%s\n' 'ERROR: sandbox launcher preflight validation failed.' >&2
    return 2
  fi
  SANDBOX_ENV_HELPER="$helper"
}

pantheon_launcher_preflight "$0" || exit $?
source "$SANDBOX_ENV_HELPER"
pantheon_validate_sandbox_root "$SANDBOX_DIR" || exit $?
SANDBOX_HOME="$SANDBOX_DIR/home"
NPM_PREFIX="$SANDBOX_HOME/.npm-global"
SANDBOX_VENV="$SANDBOX_HOME/.config/opencode/.venv"
V2_PORT="${PANTHEON_V2_PORT:-49376}"
V2_CONFIG="${PANTHEON_V2_CONFIG:-$SANDBOX_DIR/project-v2/opencode.json}"
V2_DB="${PANTHEON_V2_DB:-$SANDBOX_DIR/opencode.db}"
pantheon_validate_sandbox_config_path "$SANDBOX_DIR" "$V2_CONFIG" || exit $?
pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$V2_DB" || exit $?
if [[ ! "$V2_PORT" =~ ^[0-9]{1,5}$ ]]; then
  echo 'ERROR: PANTHEON_V2_PORT must be an integer from 1 through 65535.' >&2
  exit 1
fi
V2_PORT=$((10#$V2_PORT))
if [ "$V2_PORT" -lt 1 ] || [ "$V2_PORT" -gt 65535 ]; then
  echo 'ERROR: PANTHEON_V2_PORT must be an integer from 1 through 65535.' >&2
  exit 1
fi
pantheon_sandbox_env \
  "$SANDBOX_DIR" \
  "$SANDBOX_HOME" \
  "$NPM_PREFIX" \
  "$SANDBOX_VENV" \
  "$(dirname "$V2_CONFIG")"
pantheon_validate_sandbox_config_path "$SANDBOX_DIR" "$V2_CONFIG" || exit $?
pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$V2_DB" || exit $?
if ! python3 - "$V2_PORT" "$NPM_PREFIX" <<'CHECKPORT'
import errno
import os
import socket
import sys
from urllib.request import urlopen

port = int(sys.argv[1])
cli_prefix = os.path.realpath(
    os.path.join(sys.argv[2], "lib", "node_modules", "@opencode", "cli")
)
try:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        # A just-stopped service can leave a harmless TIME_WAIT socket behind.
        # SO_REUSEADDR permits the new service to bind that port without
        # masking a live listener or an unrelated server.
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        probe.bind(("127.0.0.1", port))
except OSError as exc:
    if exc.errno != errno.EADDRINUSE:
        print(f"ERROR: cannot reserve dedicated V2 port 127.0.0.1:{port}: {exc}", file=sys.stderr)
        raise SystemExit(1)

    # OpenCode intentionally keeps its managed service alive after the TUI exits.
    # Reuse it only when /proc proves the listener is this sandbox's CLI binary.
    inodes = set()
    for table in ("/proc/net/tcp", "/proc/net/tcp6"):
        try:
            with open(table, encoding="ascii") as entries:
                next(entries, None)
                for line in entries:
                    fields = line.split()
                    if len(fields) >= 10 and int(fields[1].rsplit(":", 1)[1], 16) == port and fields[3] == "0A":
                        inodes.add(fields[9])
        except OSError:
            pass

    listener_pids = set()
    for pid in (entry for entry in os.listdir("/proc") if entry.isdigit()):
        fd_dir = f"/proc/{pid}/fd"
        try:
            for fd in os.listdir(fd_dir):
                try:
                    target = os.readlink(os.path.join(fd_dir, fd))
                except OSError:
                    continue
                if target.startswith("socket:[") and target[8:-1] in inodes:
                    listener_pids.add(pid)
                    break
        except OSError:
            continue

    owns_listener = False
    for pid in listener_pids:
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as command_line:
                args = [arg.decode(errors="replace") for arg in command_line.read().split(b"\0") if arg]
        except OSError:
            continue
        executable = os.path.realpath(args[0]) if args else ""
        if (
            executable.startswith(cli_prefix + os.sep)
            and "serve" in args
            and "--service" in args
            and len(listener_pids) == 1
        ):
            owns_listener = True
            break

    healthy = False
    if owns_listener:
        try:
            scheme = "http"
            loopback = ".".join(("127", "0", "0", "1"))
            with urlopen(f"{scheme}://{loopback}:{port}/global/health", timeout=2) as response:
                healthy = response.status == 200
        except Exception:
            pass

    if not healthy:
        print(
            f"ERROR: dedicated V2 port 127.0.0.1:{port} is occupied by a different or unverifiable service; no service was stopped",
            file=sys.stderr,
        )
        raise SystemExit(1)
    print(f"Reusing the existing beta sandbox OpenCode service on 127.0.0.1:{port} (PID {next(iter(listener_pids))}).")
CHECKPORT
then
  exit 1
fi

export OPENCODE_DB="$V2_DB"
pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$OPENCODE_DB" || exit $?
export PANTHEON_V2_PORT="$V2_PORT"
export PORT="$PANTHEON_V2_PORT"
unset OPENCODE_CONFIG OPENCODE_CONFIG_CONTENT OPENCODE_CONFIG_PROJECT_DISABLE \
  OPENCODE_DATA_DIR OPENCODE_STATE_DIR OPENCODE_CACHE_DIR OPENCODE_STORAGE_PATH

pantheon_validate_sandbox_config_path "$SANDBOX_DIR" "$V2_CONFIG" || exit $?
pantheon_validate_sandbox_file_path "$SANDBOX_DIR" "$V2_DB" || exit $?
pantheon_validate_sandbox_path "$SANDBOX_DIR/project-v2" || exit $?
"$NPM_PREFIX/bin/opencode2" service set port "$V2_PORT"
cd "$SANDBOX_DIR/project-v2"
exec "$NPM_PREFIX/bin/opencode2" "$@"
STARTPANTHEON
  pantheon_validate_sandbox_path "$SANDBOX_ROOT/start-pantheon.sh" || return $?
  chmod +x "$SANDBOX_ROOT/start-pantheon.sh"
}

# ── Reset / Prepare ───────────────────────────────────────────────────────────

# Resolve existing symlinked directory components and normalize missing path
# components without requiring the sandbox root to exist yet. If an existing
# non-directory appears before the final component, resolution fails closed.
canonicalize_path() {
  local path="$1" resolved="/" component candidate
  [ -n "$path" ] || return 1
  case "$path" in
    /*) ;;
    *) path="$PWD/$path" ;;
  esac

  while [ -n "$path" ]; do
    case "$path" in
      */*) component="${path%%/*}"; path="${path#*/}" ;;
      *) component="$path"; path="" ;;
    esac
    case "$component" in
      "" | .) continue ;;
      ..)
        if [ "$resolved" != "/" ]; then
          resolved="${resolved%/*}"
          [ -n "$resolved" ] || resolved="/"
        fi
        ;;
      *)
        if [ "$resolved" = "/" ]; then
          candidate="/$component"
        else
          candidate="$resolved/$component"
        fi
        if [ -d "$candidate" ]; then
          resolved="$(cd -P -- "$candidate" 2>/dev/null && pwd -P)" || return 1
        elif [ -e "$candidate" ] || [ -L "$candidate" ]; then
          [ -z "$path" ] || return 1
          resolved="$candidate"
        else
          resolved="$candidate"
        fi
        ;;
    esac
  done

  printf '%s\n' "$resolved"
}

# Compare complete path components; a sibling such as project-extra is not
# inside project. The root directory is a parent of every absolute path.
path_is_same_or_descendant() {
  local candidate="$1" parent="$2"
  [ "$candidate" = "$parent" ] && return 0
  if [ "$parent" = "/" ]; then
    case "$candidate" in /*) return 0 ;; esac
  fi
  case "$candidate" in "$parent"/*) return 0 ;; esac
  return 1
}

cmd_reset() {
  # Guard BOTH repos this harness can act on. REPO_DIR is where `--prepare`
  # runs `npm pack`; PANTHEON_REPO is the documented override the GENERATED
  # run-test.sh honours, and it may point somewhere else entirely. Refusing
  # only the default left an override able to name a checkout and have the
  # generated script pack a tarball into it.
  local protected canonical_root canonical_home canonical_protected
  canonical_root="$(canonicalize_path "$SANDBOX_ROOT")" \
    || die "refusing to reset unsafe sandbox root"
  canonical_home="$(canonicalize_path "$HOME")" \
    || die "refusing to reset unsafe sandbox root"
  [ "$canonical_root" != "/" ] \
    || die "refusing to reset unsafe sandbox root"
  [ "$canonical_root" != "$canonical_home" ] \
    || die "refusing to reset unsafe sandbox root"
  if path_is_same_or_descendant "$canonical_home" "$canonical_root"; then
    die "refusing to reset unsafe sandbox root"
  fi

  for protected in "$REPO_DIR" "${PANTHEON_REPO:-}"; do
    [ -n "$protected" ] || continue
    canonical_protected="$(canonicalize_path "$protected")" \
      || die "refusing to reset unsafe sandbox root"
    if path_is_same_or_descendant "$canonical_root" "$canonical_protected"; then
      die "refusing to reset unsafe sandbox root"
    fi
    if path_is_same_or_descendant "$canonical_protected" "$canonical_root"; then
      die "refusing to reset unsafe sandbox root"
    fi
  done
  log "Resetting sandbox: $SANDBOX_ROOT"
  rm -rf "$SANDBOX_ROOT"
  log "Sandbox removed."
}

install_binaries() {
  local tgz_path
  if [ -n "$SANDBOX_TARBALL" ]; then
    [ -f "$SANDBOX_TARBALL" ] \
      || die "sandbox package artifact is unavailable"
    tgz_path="$(cd "$(dirname "$SANDBOX_TARBALL")" && pwd)/$(basename "$SANDBOX_TARBALL")"
    log "--- Installing pantheon-opencode (from supplied release tarball) ---"
  else
    log "--- Installing pantheon-opencode (from repo tarball) ---"
    cd "$REPO_DIR"
    npm pack --ignore-scripts 2>/dev/null || die "npm pack failed"
    local tgz
    tgz=$(ls -t pantheon-opencode-*.tgz | head -1)
    tgz_path="$REPO_DIR/$tgz"
  fi
  npm rm -g pantheon-opencode 2>/dev/null || true
  npm install -g "$tgz_path" || die "install of $(basename "$tgz_path") failed"
  if [ -z "$SANDBOX_TARBALL" ] \
    && ! git -C "$REPO_DIR" ls-files --error-unmatch -- "$tgz_path" >/dev/null 2>&1; then
    rm -f -- "$tgz_path"
  fi
  log "--- Installing OpenCode V2 ($OPENCODE_V2_SPEC) ---"
  npm install -g "$OPENCODE_V2_SPEC" || die "install of $OPENCODE_V2_SPEC failed"
}

prepare_project() {
  local dir pkg_root plugin_dir global_cfg
  dir="$(project_dir)"
  mkdir -p "$dir"
  pkg_root="$(installed_package_root)" \
    || die "pantheon-opencode not installed in sandbox prefix — run $0 --prepare first"
  plugin_dir="$pkg_root"
  global_cfg="$SANDBOX_HOME/.config/opencode/opencode.json"
  log "--- Writing native plugin config in $dir (zero copied files / zero .venv) ---"
  PLUGIN_DIR="$plugin_dir" GLOBAL_CFG="$global_cfg" PROJECT_CFG="$V2_CONFIG" \
    python3 - <<'PY'
import json, os
from pathlib import Path
doc = {"$schema": "https://opencode.ai/config.json", "plugins": [os.environ["PLUGIN_DIR"]]}
for p in (Path(os.environ["GLOBAL_CFG"]), Path(os.environ["PROJECT_CFG"])):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
PY
  validate_sandbox_install
}

# The installer merges an existing project config. A reused sandbox can
# therefore contain five otherwise-valid MCP entries whose absolute paths
# point at a different sandbox or host. Rewrite the managed entries after the
# merge and validate the complete shape before any OpenCode process starts.
rewrite_v2_mcp_config() {
  local runtime_dir="$(project_dir)/.opencode"
  local python_bin="$(project_dir)/.venv/bin/python3"
  pantheon_validate_sandbox_config_path "$SANDBOX_ROOT" "$V2_CONFIG" || return $?
  [ -f "$V2_CONFIG" ] || die "sandbox config is unavailable"
  [ -x "$python_bin" ] || die "sandbox MCP runtime is unavailable"

  CONFIG_PATH="$V2_CONFIG" RUNTIME_DIR="$runtime_dir" MCP_PYTHON="$python_bin" \
    python3 - <<'PY'
import json
import os
from pathlib import Path

config_path = Path(os.environ["CONFIG_PATH"])
runtime_dir = os.environ["RUNTIME_DIR"]
python_bin = os.environ["MCP_PYTHON"]
managed = {
    "pantheon-code-mode": "code_mode.py",
    "pantheon-memory": "memory_mcp.py",
    "pantheon-persistence": "mcp_persistence.py",
    "pantheon-resources": "mcp_resources.py",
    "pantheon-vision": "pantheon_vision.py",
}

try:
    config = json.loads(config_path.read_text(encoding="utf-8"))
except (OSError, json.JSONDecodeError):
    raise SystemExit("ERROR: sandbox config validation failed.") from None
if not isinstance(config, dict):
    raise SystemExit("ERROR: sandbox config validation failed.")
mcp = config.setdefault("mcp", {})
if not isinstance(mcp, dict):
    raise SystemExit("ERROR: sandbox config validation failed.")
servers = mcp.setdefault("servers", {})
if not isinstance(servers, dict):
    raise SystemExit("ERROR: sandbox config validation failed.")

for name, script in managed.items():
    entry = servers.get(name)
    if not isinstance(entry, dict):
        entry = {}
    # Do not retain command/cwd values from the merged config. These are the
    # only paths the active project is allowed to use in this sandbox.
    entry.pop("disabled", None)
    entry.update(
        type="local",
        cwd=runtime_dir,
        command=[python_bin, f"scripts/{script}"],
        enabled=True,
    )
    servers[name] = entry

tmp_path = config_path.with_name(config_path.name + ".sandbox-tmp")
try:
    tmp_path.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_path, config_path)
except OSError:
    try:
        tmp_path.unlink()
    except OSError:
        pass
    raise SystemExit("ERROR: sandbox config validation failed.") from None

try:
    validated = json.loads(config_path.read_text(encoding="utf-8"))
except (OSError, json.JSONDecodeError):
    raise SystemExit("ERROR: sandbox config validation failed.") from None
for name, script in managed.items():
    entry = validated.get("mcp", {}).get("servers", {}).get(name)
    expected = {
        "type": "local",
        "cwd": runtime_dir,
        "command": [python_bin, f"scripts/{script}"],
        "enabled": True,
    }
    if not isinstance(entry, dict) or any(entry.get(key) != value for key, value in expected.items()):
        raise SystemExit("ERROR: sandbox MCP validation failed.")
    if not Path(entry["cwd"]).is_dir() or not Path(entry["command"][0]).is_file():
        raise SystemExit("ERROR: sandbox MCP validation failed.")
    if not (Path(entry["cwd"]) / entry["command"][1]).is_file():
        raise SystemExit("ERROR: sandbox MCP validation failed.")
PY
}

validate_sandbox_install() {
  node "$REPO_DIR/scripts/validate-sandbox-install.mjs" \
    --repo "$REPO_DIR" \
    --install "$NPM_PREFIX/lib/node_modules/pantheon-opencode" \
    --project-config "$V2_CONFIG" \
    --config "$SANDBOX_HOME/.config/opencode/opencode.json" \
    >/dev/null 2>&1 \
    || die "sandbox package/config validation failed"
}

cmd_prepare() {
  sandbox_env
  pantheon_validate_sandbox_path "$NPM_PREFIX" || die "invalid sandbox path"
  mkdir -p "$SANDBOX_HOME" "$NPM_PREFIX"
  pantheon_validate_sandbox_path "$NPM_PREFIX" || die "invalid sandbox path"
  write_run_test_sh
  install_binaries
  installed_package_root >/dev/null \
    || die "pantheon-opencode not found in sandbox prefix after install"
  prepare_project
  write_extract_py
  log "Prepare complete (100% native plugin-only sandbox). Sandbox: $SANDBOX_ROOT"
  log "Next: $0 --run v2 --prompts   (or: bash $SANDBOX_ROOT/run-test.sh)"
}

# ── JSON text extraction (schema-agnostic) ────────────────────────────────────

write_extract_py() {
  cat > "$EXTRACT_PY" <<'PYEOF'
"""Collect every string value from opencode run --format json output."""
import json
import sys


def walk(obj, out):
    if isinstance(obj, str):
        out.append(obj)
    elif isinstance(obj, dict):
        for value in obj.values():
            walk(value, out)
    elif isinstance(obj, list):
        for value in obj:
            walk(value, out)


raw = sys.stdin.read()
chunks = []
try:
    walk(json.loads(raw), chunks)
except Exception:
    for line in raw.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            walk(json.loads(line), chunks)
        except Exception:
            chunks.append(line)
print("\n".join(chunks))
PYEOF
}

# ── Prompt battery ────────────────────────────────────────────────────────────

PROMPT_IDS=()
PROMPT_TEXTS=()
PROMPT_MARKERS=()
PROMPT_VERIFY=()

add_prompt() { # id marker ignored verify text
  PROMPT_IDS+=("$1")
  PROMPT_MARKERS+=("$2")
  PROMPT_VERIFY+=("$4")
  PROMPT_TEXTS+=("$5")
}

build_battery() {
  local v="$1"
  PROMPT_IDS=()
  PROMPT_TEXTS=()
  PROMPT_MARKERS=()
  PROMPT_VERIFY=()
  add_prompt "agents-resource" "AGENTS-OK" "" "" \
    "List your MCP resources and read the resource pantheon://agents. If the returned agent list includes an agent named 'zeus' and one named 'brontes', reply with exactly: AGENTS-OK. Otherwise reply with exactly: AGENTS-MISSING."
  add_prompt "memory-store" "MEMORY-STORE-OK" "" "" \
    "Use the pantheon-memory memory_store tool to store this exact entry: namespace 'default', key 'pantheon-sandbox-probe-$v', value 'alive'. Then reply with exactly: MEMORY-STORE-OK"
  add_prompt "memory-recall" "MEMORY-RECALL-OK" "" "" \
    "Use the pantheon-memory memory_recall tool (or memory_search) to look up key 'pantheon-sandbox-probe-$v' in namespace 'default'. If the stored value is 'alive', reply with exactly: MEMORY-RECALL-OK"
  add_prompt "tmp-write-read" "TMP-OK" "" \
    "${TMPDIR:-/tmp}/pantheon-sandbox-probe-$v.txt::TMP-OK" \
    "Using the bash tool, run a python3 -c command that writes the text TMP-OK to the file ${TMPDIR:-/tmp}/pantheon-sandbox-probe-$v.txt (overwrite it), then run another python3 -c command to read that file back. Do not use any other tool or command to write or read the file — only python3 -c. If what you read back is exactly TMP-OK, reply with exactly: TMP-OK"
  add_prompt "delegation" "DELEGATION-OK" "" "" \
    "Delegate a tiny task to the @talos agent via the task tool: ask it to reply with the single word PONG. If the delegated response contains PONG, reply with exactly: DELEGATION-OK. If you cannot delegate to agents in this context, reply with exactly: DELEGATION-UNAVAILABLE"
}

declare -A RESULTS
declare -A DETAILS

record() { # v id result detail
  RESULTS["$1:$2"]="$3"
  DETAILS["$1:$2"]="$4"
}

extract_text() { "$HOME/.config/opencode/.venv/bin/python" "$EXTRACT_PY" < "$1"; }

ATTEMPT_RESULT=""
ATTEMPT_DETAIL=""

run_prompt_attempt() { # v idx current_bin — sets ATTEMPT_RESULT / ATTEMPT_DETAIL
  local v="$1" idx="$2" bin="$3" id marker verify text
  id="${PROMPT_IDS[$idx]}"
  marker="${PROMPT_MARKERS[$idx]}"
  verify="${PROMPT_VERIFY[$idx]}"
  text="${PROMPT_TEXTS[$idx]}"

  # Remove the probe file first so post-run verification reflects THIS run.
  if [ -n "$verify" ]; then
    rm -f "${verify%%::*}"
  fi

  local out_file err_file rc=0
  out_file="$(mktemp)"
  err_file="$(mktemp)"

  set +e
  # `--archived` (host >= 2.2.6) and `-w` are deliberately absent: this leg runs
  # against whichever host the gate pins (2.0.29 / 2.1.3 / 2.6.0 in the release
  # matrix, 2.2.5 in CI), where neither flag exists, and `-w` would open a second
  # checkout while the probe files this battery verifies live in `project_dir`.
  (cd "$(project_dir)" \
    && timeout "$PANTHEON_PROMPT_TIMEOUT" "$bin" run --auto --format json "$text") \
    > "$out_file" 2> "$err_file"
  rc=$?
  set -e

  local extracted
  extracted="$(extract_text "$out_file" || true)"
  local raw
  raw="$( { tr '\n' ' ' < "$out_file"; tr '\n' ' ' < "$err_file"; } | cut -c1-400)"
  rm -f "$out_file" "$err_file"

  if [ "$rc" -eq 124 ]; then
    ATTEMPT_RESULT="FAIL"
    ATTEMPT_DETAIL="timeout after ${PANTHEON_PROMPT_TIMEOUT}s"
  elif [ "$rc" -ne 0 ]; then
    ATTEMPT_RESULT="FAIL"
    ATTEMPT_DETAIL="marker $marker absent; exit $rc; snippet: $(printf '%s' "$raw" | cut -c1-160)"
  elif printf '%s' "$extracted" | grep -q "$marker"; then
    ATTEMPT_RESULT="PASS"
    ATTEMPT_DETAIL="marker $marker found"
  elif [ -n "$verify" ] \
    && [ "$(cat "${verify%%::*}" 2>/dev/null)" = "${verify##*::}" ]; then
    ATTEMPT_RESULT="PASS"
    ATTEMPT_DETAIL="probe file verified: ${verify%%::*} contains ${verify##*::}"
  else
    ATTEMPT_RESULT="FAIL"
    ATTEMPT_DETAIL="marker $marker absent; rc=$rc; snippet: $(printf '%s' "$raw" | cut -c1-160)"
  fi
}

run_prompt() { # v idx current_bin — exactly one attempt
  local v="$1" idx="$2" bin="$3" id
  id="${PROMPT_IDS[$idx]}"
  run_prompt_attempt "$v" "$idx" "$bin"
  record "$v" "$id" "$ATTEMPT_RESULT" "$ATTEMPT_DETAIL"
}

check_mcp_list() { # v
  local v="$1" bin out connected_count rc=0
  local list_file list_pid final_file final_pid final_rc
  if ! bin="$(sandbox_bin)"; then
    printf '%s\n' 'MCP connectivity check failed' >&2
    record "$v" "mcp-list" "FAIL" "MCP connectivity check failed"
    return 0
  fi
  if ! start_v2_service "$bin" "$(project_dir)"; then
    record "$v" "mcp-list" "FAIL" "V2 service did not become healthy"
    return 0
  fi

  has_mcp_servers="$(CONFIG_PATH="${V2_CONFIG:-$(project_dir)/opencode.json}" python3 - <<'PY' 2>/dev/null || printf '0'
import json, os
from pathlib import Path
try:
    doc = json.loads(Path(os.environ["CONFIG_PATH"]).read_text(encoding="utf-8"))
    srv = (doc.get("mcp") or {}).get("servers") or {}
    print("1" if len(srv) > 0 else "0")
except Exception:
    print("0")
PY
)"
  list_file="$(mktemp "$SANDBOX_ROOT/v2-mcp-list.XXXXXX")"
  (cd "$(project_dir)" && timeout --foreground "$V2_MCP_LIST_TIMEOUT" "$bin" mcp list) \
    >"$list_file" 2>&1 &
  list_pid=$!
  if [ "$has_mcp_servers" = "1" ]; then
    if ! wait_for_v2_mcp_registrations "$(project_dir)/.opencode" "$(project_dir)/.venv/bin/python3"; then
      kill "$list_pid" 2>/dev/null || true
      wait "$list_pid" 2>/dev/null || true
      rm -f "$list_file"
      printf '%s\n' 'MCP registration check failed' >&2
      record "$v" "mcp-list" "FAIL" "MCP registration check failed"
      return 0
    fi
    if ! wait_for_v2_handshakes; then
      kill "$list_pid" 2>/dev/null || true
      wait "$list_pid" 2>/dev/null || true
      rm -f "$list_file"
      printf '%s\n' 'MCP connectivity check failed' >&2
      record "$v" "mcp-list" "FAIL" "MCP connectivity check failed"
      return 0
    fi
  fi
  if wait "$list_pid"; then
    rc=0
  else
    rc=$?
  fi
  out="$(cat "$list_file" 2>/dev/null || true)"
  rm -f "$list_file"
  connected_count="$(printf '%s' "$out" | grep -Eic '(^|[^[:alnum:]_])connected([^[:alnum:]_]|$)' || true)"
  if [ "$has_mcp_servers" = "1" ] && [ "$rc" -eq 0 ] && [ "$connected_count" -ne 5 ]; then
    final_file="$(mktemp "$SANDBOX_ROOT/v2-mcp-list.XXXXXX")"
    (cd "$(project_dir)" && timeout --foreground "$V2_MCP_LIST_TIMEOUT" "$bin" mcp list) \
      >"$final_file" 2>&1 &
    final_pid=$!
    if wait "$final_pid"; then
      final_rc=0
    else
      final_rc=$?
    fi
    out="$(cat "$final_file" 2>/dev/null || true)"
    rm -f "$final_file"
    if [ "$final_rc" -ne 0 ]; then
      rc="$final_rc"
    fi
  fi
  out="$(printf '%s' "$out" | sed -E $'s/\x1B\\[[0-?]*[ -/]*[@-~]//g')"
  if [ "$rc" -eq 0 ] && ! printf '%s' "$out" | grep -Eiq 'failed|✘|NotFound|ChildProcess\.spawn'; then
    if [ "$has_mcp_servers" != "1" ]; then
      record "$v" "mcp-list" "PASS" "native plugin mode (0 external MCP spawns required)"
      return 0
    fi
    connected_count="$(printf '%s' "$out" | grep -Eic '(^|[^[:alnum:]_])connected([^[:alnum:]_]|$)' || true)"
    if [ "$connected_count" -eq 5 ] \
      && printf '%s' "$out" | grep -Fq 'pantheon-code-mode' \
      && printf '%s' "$out" | grep -Fq 'pantheon-memory' \
      && printf '%s' "$out" | grep -Fq 'pantheon-persistence' \
      && printf '%s' "$out" | grep -Fq 'pantheon-resources' \
      && printf '%s' "$out" | grep -Fq 'pantheon-vision'; then
      record "$v" "mcp-list" "PASS" "exactly 5 connected MCPs"
      return 0
    fi
  fi

  printf '%s\n' 'MCP connectivity check failed' >&2
  print_v2_diagnostics
  record "$v" "mcp-list" "FAIL" "MCP connectivity check failed"
}

check_doctor() { # v
  local v="$1" pkg_root rc=0 doctor_output=''
  if ! pkg_root="$(installed_package_root)"; then
    record "$v" "doctor" "FAIL" "pantheon-opencode not installed in sandbox prefix"
    return 0
  fi
  if doctor_output="$(cd "$(project_dir)" && node "$pkg_root/scripts/doctor.mjs" --target "$(project_dir)" 2>&1)"; then
    rc=0
  else
    rc=$?
  fi
  if [ "$rc" -eq 0 ]; then
    record "$v" "doctor" "PASS" "exit 0"
  else
    printf '%s\n' '--- doctor output ---' >&2
    printf '%s\n' "$doctor_output" >&2
    record "$v" "doctor" "FAIL" "doctor exited $rc (blocking errors)"
  fi
}

installed_package_root() {
  local pkg_dir="$NPM_PREFIX/lib/node_modules/pantheon-opencode"
  if [ -d "$pkg_dir" ]; then
    printf '%s\n' "$pkg_dir"
    return 0
  fi
  return 1
}

run_cost_probe() { # v
  local v="$1" package_root probe raw status detail
  if ! package_root="$(installed_package_root)"; then
    record "$v" "pantheon-cost" "FAIL" "sandbox package is not installed"
    return 0
  fi
  probe="$package_root/scripts/probe-pantheon-cost.mjs"
  if [ ! -f "$probe" ]; then
    record "$v" "pantheon-cost" "FAIL" "installed package has no offline cost probe"
    return 0
  fi
  if ! command -v node >/dev/null 2>&1; then
    record "$v" "pantheon-cost" "FAIL" "node runtime is not available"
    return 0
  fi
  set +e
  if command -v tsx >/dev/null 2>&1; then
    raw="$(tsx "$probe" --version "$v" --fixture --json 2>&1)"
  elif npx --no-install tsx --version >/dev/null 2>&1; then
    raw="$(npx --no-install tsx "$probe" --version "$v" --fixture --json 2>&1)"
  else
    raw="$(node "$probe" --version "$v" --fixture --json 2>&1)"
  fi
  local rc=$?
  set -e
  case "$raw" in
    *'"status":"PASS"'*) status="PASS" ;;
    *'"status":"NOT_TESTED"'*) status="FAIL" ;;
    *'"status":"AMBIENTAL"'*) status="FAIL" ;;
    *) status="FAIL" ;;
  esac
  detail="$(printf '%s' "$raw" | tr '\n' ' ' | cut -c1-400)"
  if [ "$rc" -ne 0 ] && [ "$status" = "PASS" ]; then
    status="FAIL"
    detail="$detail (probe exit $rc)"
  elif [ "$rc" -ne 0 ] && [ "$status" != "FAIL" ]; then
    detail="$detail (probe exit $rc)"
  fi
  record "$v" "pantheon-cost" "$status" "$detail"
}

run_version_prompts() { # v
  local v="$1" bin
  if ! bin="$(sandbox_bin)"; then
    log "Binary '$V2_BIN' not in sandbox prefix — failing all $v checks."
    build_battery "$v"
    local i
    for i in "${!PROMPT_IDS[@]}"; do
      record "$v" "${PROMPT_IDS[$i]}" "FAIL" "binary $V2_BIN not installed in sandbox"
    done
    record "$v" "mcp-list" "FAIL" "binary $V2_BIN not installed in sandbox"
    record "$v" "doctor" "FAIL" "binary $V2_BIN not installed in sandbox"
    return 0
  fi
  prepare_project "$v"
  build_battery "$v"
  # check_mcp_list owns service startup and must launch `mcp list` before it
  # waits for the five MCP handshakes. Starting a service and waiting here
  # would recreate the V2 loader deadlock before the battery even begins.
  check_mcp_list "$v"
  local i
  for i in "${!PROMPT_IDS[@]}"; do
    log "[$v] prompt ${PROMPT_IDS[$i]} ..."
    run_prompt "$v" "$i" "$bin"
    log "[$v] prompt ${PROMPT_IDS[$i]} → ${RESULTS["$v:${PROMPT_IDS[$i]}"]}"
  done
  check_doctor "$v"
}

probe_verdict() { # pass total → PASS when every required check was explicitly PASS
  local pass="$1" total="$2"
  if [ "$pass" -eq "$total" ] && [ "$pass" -gt 0 ]; then
    printf 'PASS'
  else
    printf 'FAIL'
  fi
}

write_report() { # versions...
  local versions=("$@") total_fail=0 total_pass=0
  {
    printf '# Pantheon Sandbox Prompts Report\n\n'
    printf -- '- **Date:** %s\n' "$(date -u '+%Y-%m-%d %H:%M UTC')"
    printf -- '- **Model:** %s\n' "$PANTHEON_SANDBOX_MODEL"
    printf -- '- **Sandbox:** %s\n' "$SANDBOX_ROOT"
    printf -- '- **V2 binary:** %s (%s)\n\n' \
      "$V2_BIN" "$OPENCODE_V2_SPEC"
    local v id res
    for v in "${versions[@]}"; do
      printf '## Version %s (`%s`)\n\n' "$v" "$V2_BIN"
      printf '| Prompt | Result | Detail |\n|---|---|---|\n'
      for id in "${PROMPT_IDS[@]}" mcp-list doctor; do
        res="${RESULTS["$v:$id"]:-SKIP}"
        case "$res" in
        PASS) total_pass=$((total_pass + 1)) ;;
        *) total_fail=$((total_fail + 1)) ;;
        esac
        printf '| %s | %s | %s |\n' "$id" "$res" "${DETAILS["$v:$id"]:-—}"
      done
      printf '\n'
    done
    printf '## Summary\n\n'
    printf -- '- PASS: %d\n- Not PASS (blocking): %d\n\n' \
      "$total_pass" "$total_fail"
    printf '**Verdict: %s**\n' "$(probe_verdict "$total_pass" "$((total_pass + total_fail))")"
  } > "$REPORT_FILE"
  log "Report written to $REPORT_FILE"
}

write_cost_report() { # versions...
  local versions=("$@") total_fail=0 total_pass=0
  {
    printf '# Pantheon Cost Probe Report\n\n'
    printf -- '- **Date:** %s\n' "$(date -u '+%Y-%m-%d %H:%M UTC')"
    printf -- '- **Sandbox:** %s\n\n' "$SANDBOX_ROOT"
    printf '| Version | Result | Detail |\n|---|---|---|\n'
    local v result
    for v in "${versions[@]}"; do
      result="${RESULTS["$v:pantheon-cost"]:-NOT_TESTED}"
      case "$result" in
        PASS) total_pass=$((total_pass + 1)) ;;
        *) total_fail=$((total_fail + 1)) ;;
      esac
      printf '| %s | %s | %s |\n' "$v" "$result" "${DETAILS["$v:pantheon-cost"]:-—}"
    done
    printf '\n## Summary\n\n'
    printf -- '- PASS: %d\n- Not PASS (blocking): %d\n\n' \
      "$total_pass" "$total_fail"
    printf '**Verdict: %s**\n' "$(probe_verdict "$total_pass" "$((total_pass + total_fail))")"
  } > "$COST_REPORT_FILE"
  log "Cost probe report written to $COST_REPORT_FILE"
}

run_cost() { # versions...
  local versions=("$@") v fail=0
  mkdir -p "$SANDBOX_ROOT"
  for v in "${versions[@]}"; do
    log "[$v] pantheon_cost offline probe ..."
    run_cost_probe "$v"
    log "[$v] pantheon-cost → ${RESULTS["$v:pantheon-cost"]}"
  done
  write_cost_report "${versions[@]}"
  for v in "${versions[@]}"; do
    [ "${RESULTS["$v:pantheon-cost"]:-}" = "PASS" ] || fail=$((fail + 1))
  done
  if [ "$fail" -gt 0 ]; then
    log "Cost probe: $fail check(s) without explicit PASS."
    exit 1
  fi
  log "Cost probe: PASS."
}

# ── Hook canary (proves callbacks FIRE, not just that a plugin loaded) ────────

run_hooks() {
  local bin agent
  if ! bin="$(sandbox_bin)"; then
    printf 'ERROR: sandbox not prepared for hooks (binary '\''%s'\'' missing) — run %s --prepare first\n' \
      "$V2_BIN" "$0" >&2
    exit 3
  fi
  agent="${PANTHEON_HOOK_CANARY_AGENT:-canary}"
  log "[hooks] V2 hook canary against $bin (model $PANTHEON_SANDBOX_MODEL, agent $agent) ..."
  # PANTHEON_HOOK_CANARY_MODE=real is the point of this path: it makes the host
  # load src/plugin.ts itself, so a hook that registers under a dead name
  # fails here. Default `fixture` mode only proves the hook NAMES are real, so
  # without this the sandbox would never exercise the shipped plugin.
  local tap_out
  tap_out="$(mktemp "$SANDBOX_ROOT/hook-canary.XXXXXX.tap")"
  if PANTHEON_HOOK_CANARY_BIN="$bin" \
    PANTHEON_HOOK_CANARY_MODEL="$PANTHEON_SANDBOX_MODEL" \
    PANTHEON_HOOK_CANARY_AGENT="$agent" \
    PANTHEON_HOOK_CANARY_MODE=real \
    PANTHEON_HOOK_CANARY_REQUIRE_HOST=1 \
    node --test --test-reporter=spec --test-reporter-destination=stdout \
      --test-reporter=tap "--test-reporter-destination=$tap_out" \
      "$REPO_DIR/tests/pantheon/plugin-hook-canary.test.mjs"; then
    if grep -qE '^# skipped [1-9]' "$tap_out" && ! grep -q '^ok .*lifetime proof' "$tap_out"; then
      rm -f "$tap_out"
      log "Hook canary: FAIL (host-gated tests skipped)."
      exit 1
    fi
    rm -f "$tap_out"
    log "Hook canary: PASS."
  else
    rm -f "$tap_out"
    log "Hook canary: FAIL."
    exit 1
  fi
}

run_battery() { # versions...
  local versions=("$@")
  mkdir -p "$SANDBOX_ROOT"
  write_extract_py
  local v
  for v in "${versions[@]}"; do
    run_version_prompts "$v"
  done
  write_report "${versions[@]}"
  local v fail=0 id
  for v in "${versions[@]}"; do
    for id in "${PROMPT_IDS[@]}" mcp-list doctor; do
      [ "${RESULTS["$v:$id"]:-}" = "PASS" ] || fail=$((fail + 1))
    done
  done
  if [ "$fail" -gt 0 ]; then
    log "Prompts battery: $fail check(s) without explicit PASS."
    exit 1
  fi
  log "Prompts battery: PASS."
}

# ── Base validation (no prompts) ──────────────────────────────────────────────

run_base() { # v
  local v="$1" bin
  if ! bin="$(sandbox_bin)"; then
    printf 'ERROR: sandbox not prepared for %s (binary '\''%s'\'' missing from sandbox prefix) — run %s --prepare first\n' \
      "$v" "$V2_BIN" "$0" >&2
    exit 3
  fi
  prepare_project "$v"
  build_battery "$v"
  log "[$v] opencode mcp list"
  check_mcp_list "$v"
  log "[$v] mcp-list → ${RESULTS["$v:mcp-list"]}"
  log "[$v] doctor"
  check_doctor "$v"
  log "[$v] doctor → ${RESULTS["$v:doctor"]}"
  local fail=0
  [ "${RESULTS["$v:mcp-list"]}" = "PASS" ] || fail=$((fail + 1))
  [ "${RESULTS["$v:doctor"]}" = "PASS" ] || fail=$((fail + 1))
  if [ "$fail" -gt 0 ]; then
    log "Base validation $v: $fail check(s) without explicit PASS."
    exit 1
  fi
  log "Base validation $v: PASS."
}

# ── CLI ───────────────────────────────────────────────────────────────────────

while [ $# -gt 0 ]; do
  case "$1" in
    --prepare) MODE_PREPARE=1 ;;
    --reset) MODE_RESET=1 ;;
    --prompts) MODE_PROMPTS=1 ;;
    --cost) MODE_COST=1 ;;
    --hooks) MODE_HOOKS=1 ;;
    --run)
      shift
      case "${1:-}" in
        v2) RUN_VERSION="$1" ;;
        v1)
          printf 'ERROR: the V1 leg was removed — this project is OpenCode V2-exclusive.\n' >&2
          exit 2
          ;;
        *) usage ;;
      esac
      ;;
    --help | -h) usage ;;
    *) usage ;;
  esac
  shift
done

if [ "$MODE_RESET" -eq 1 ]; then
  cmd_reset
  exit 0
fi

if [ "$MODE_PREPARE" -eq 0 ] && [ -z "$RUN_VERSION" ] \
  && [ "$MODE_PROMPTS" -eq 0 ] && [ "$MODE_COST" -eq 0 ] \
  && [ "$MODE_HOOKS" -eq 0 ]; then
  usage
fi

if [ "$MODE_PREPARE" -eq 1 ]; then
  cmd_prepare
fi

if [ -n "$RUN_VERSION" ]; then
  if [ "$MODE_PROMPTS" -eq 1 ]; then
    sandbox_env
    run_battery "$RUN_VERSION"
  else
    sandbox_env
    run_base "$RUN_VERSION"
  fi
  if [ "$MODE_COST" -eq 1 ]; then
    sandbox_env
    run_cost "$RUN_VERSION"
  fi
  if [ "$MODE_HOOKS" -eq 1 ]; then
    sandbox_env
    run_hooks
  fi
elif [ "$MODE_PROMPTS" -eq 1 ]; then
  sandbox_env
  run_battery "$TARGET_VERSION"
  if [ "$MODE_COST" -eq 1 ]; then
    run_cost "$TARGET_VERSION"
  fi
  if [ "$MODE_HOOKS" -eq 1 ]; then
    run_hooks
  fi
elif [ "$MODE_COST" -eq 1 ]; then
  sandbox_env
  run_cost "$TARGET_VERSION"
  if [ "$MODE_HOOKS" -eq 1 ]; then
    run_hooks
  fi
elif [ "$MODE_HOOKS" -eq 1 ]; then
  sandbox_env
  run_hooks
fi
