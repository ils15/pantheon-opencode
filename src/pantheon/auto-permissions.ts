/**
 * Auto-Permissions Engine — Intelligent Scope Governance.
 *
 * Intercepts OpenCode V2 permission evaluation events. When an action lands in
 * `ask` status (permission prompt fatigue), it evaluates whether the requested
 * tool or shell command is a safe, routine development action within the
 * workspace.
 *
 * Rules:
 * 1. Hard deny preservation: explicit host `deny` is NEVER overridden.
 * 2. Catastrophic command rejection: dangerous operations (`rm -rf /`, `sudo`,
 *    arbitrary remote execution `curl | sh`, system path alteration) are strictly denied.
 * 3. Read-only role isolation: read-only agents (`zeus`, `athena`, `apollo`, `gaia`)
 *    are never permitted to execute mutating tools or arbitrary shell commands.
 * 4. Safe dev tool grant: routine developer commands (`node`, `python3`, `npm`,
 *    `git`, `mkdir`, `cat`, `ls`, local test scripts, etc.) and Pantheon native
 *    tools (`todowrite`, `pantheon_*`) are auto-approved without prompting.
 *    Shell commands are parsed strictly; unparseable/unsafe syntax is never
 *    auto-allowed and passes through to the host (OpenCode v2.4.0/2.4.4 asks
 *    under its shell deny rules).
 *    Hardening policy: only bare allowlisted dev binaries (no path-qualified
 *    command tokens); env prefixes use a small documented allowlist; shell
 *    interpreters and network fetchers (`sh`, `bash`, `curl`) plus `sed`/`awk`
 *    stay out of auto-allow; risky interpreter/find/tar flags are rejected;
 *    unconstrained test-suite detection runs per segment after stripping env
 *    prefixes, before safe-dev allow.
 * 5. Kill-switch: `PANTHEON_AUTO_PERMISSIONS=off` leaves `ask` untouched.
 * 6. Policy seam (PR17): a pre-resolved policy-as-code effect may tighten an
 *    auto-allow to `ask`/`deny`; it never overrides rules 1, 2, 3, or 5.
 *
 * @module auto-permissions
 */

import { AGENT_FORGE_ACTION } from './host-edit-permission.ts'

export interface AutoPermissionEvent {
  action?: unknown
  resources?: unknown
  agent?: unknown
  sessionID?: unknown
  effect?: unknown
  message?: unknown
}

export interface AutoPermissionOptions {
  cwd?: string
  env?: Record<string, string | undefined>
  /**
   * PR17 policy-as-code effect (see policy-gates.ts), pre-resolved by the
   * caller. Tighten-only: the policy layer sits ABOVE the auto-allow rules
   * below but BELOW this engine's supreme floor — the kill-switch
   * (`disabled`) and host `deny` are returned untouched, dangerous-command
   * and read-only-role hard-denies still fire first, and a policy `allow`
   * never loosens anything.
   */
  policyEffect?: 'allow' | 'ask' | 'deny'
  /** Reason surfaced when the policy layer tightens the engine result. */
  policyReason?: string
}

export interface AutoPermissionResult {
  decision:
    | 'allow'
    | 'deny'
    | 'preserve-deny'
    | 'preserve-allow'
    | 'passthrough'
    | 'disabled'
    | 'unconstrained-suite'
  reason?: string
}

/** Agents strictly forbidden from mutating workspace files or executing arbitrary shell commands. */
const READ_ONLY_AGENTS: ReadonlySet<string> = new Set(['zeus', 'athena', 'apollo'])

/** Agents forbidden from editing source files directly (reviewers, git/release ops, memory). */
export const NON_EDIT_AGENTS: ReadonlySet<string> = new Set([
  'zeus',
  'athena',
  'apollo',
  'themis',
  'iris',
])

/** Agents forbidden from executing arbitrary shell commands. */
export const NON_SHELL_AGENTS: ReadonlySet<string> = new Set(['zeus', 'athena', 'apollo'])

/**
 * Allowed bare binary names for routine workspace development.
 *
 * Deliberately excludes shell interpreters (`sh`, `bash`, ...), network
 * fetchers (`curl`), and stream editors that can execute or write arbitrary
 * commands (`sed`, `awk`). Those commands fall through to the host prompt
 * instead of being auto-allowed. Path-qualified command tokens are rejected
 * separately by isSafeDevCommand (bare names only).
 */
const SAFE_DEV_BINARIES: ReadonlySet<string> = new Set([
  'git',
  'npm',
  'npx',
  'node',
  'python',
  'python3',
  'pytest',
  'ruff',
  'cat',
  'ls',
  'mkdir',
  'cp',
  'mv',
  'touch',
  'grep',
  'find',
  'head',
  'tail',
  'diff',
  'echo',
  'which',
  'tar',
  'zip',
  'unzip',
  'jq',
  'biome',
  'tsc',
  'pnpm',
  'yarn',
  'bun',
  'cargo',
  'go',
  'opencode-quota',
])

/** Check if a resource target points to an excluded or sensitive path (.git, node_modules, traversal). */
export function isExcludedReadPath(rawPath: string): boolean {
  const trimmed = rawPath.trim()
  if (!trimmed) return false
  const normalized = trimmed.replace(/\\/g, '/')
  // Traversal outside workspace
  if (normalized.startsWith('../') || normalized === '..' || normalized.includes('/../')) {
    return true
  }
  // Sensitive system paths
  if (/^\/(etc|boot|sys|proc|root)(\/|$)/.test(normalized)) {
    return true
  }
  // Excluded repository internal directories (.git and node_modules)
  if (/(^|\/)(\.git|node_modules)(\/|$)/.test(normalized)) {
    return true
  }
  return false
}

/** Check if auto-permissions engine is enabled in environment. */
/**
 * Reason to refuse a native `shell` call whatever the host rules say, or
 * `undefined` to leave the decision to them. `evaluateAutoPermission` cannot
 * cover this: it never overrides an explicit `allow`.
 */
export function shellCallDenial(agent: string | undefined, command: string): string | undefined {
  const caller = (agent ?? '').toLowerCase().trim()
  if (NON_SHELL_AGENTS.has(caller)) {
    return `shell denied: agent '${caller}' is not permitted to execute shell commands`
  }
  if (isDangerousCommand(command)) {
    return 'shell denied: destructive or privilege-escalation command blocked by safety guard'
  }
  return undefined
}

export function autoPermissionsEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const val = (env.PANTHEON_AUTO_PERMISSIONS ?? '').trim().toLowerCase()
  return val !== 'off' && val !== '0' && val !== 'false'
}

const SHELL_WORD_SEPARATORS: ReadonlySet<string> = new Set([' ', '\t'])
const SHELL_SEGMENT_SEPARATORS: ReadonlySet<string> = new Set([
  '\n',
  '\r',
  ';',
  '&',
  '|',
  '(',
  ')',
  '`',
  '>',
  '<',
])

const SHELL_INTERPRETERS: ReadonlySet<string> = new Set([
  'sh',
  'bash',
  'dash',
  'zsh',
  'ksh',
  'fish',
  'ash',
])

const BRACED_HOME = '$' + '{HOME}'
const DANGEROUS_RM_TARGETS: ReadonlySet<string> = new Set([
  '/',
  '/*',
  '~',
  '~/',
  '~/*',
  '$HOME',
  '$HOME/*',
  BRACED_HOME,
  `${BRACED_HOME}/*`,
])

/**
 * Split a command into shell-like segments/words with quotes decoded, only for
 * catastrophic-command scanning. Unlike the strict allowlist tokenizer this is
 * deliberately tolerant so dangerous unquoted constructs (`rm -rf $HOME`) and
 * shell-wrapper scripts (`bash -c "rm -rf /"`) are still recognized; it is
 * never used to grant auto-allow.
 */
function splitDangerSegments(command: string): string[][] {
  const segments: string[][] = []
  let current: string[] = []
  let value = ''
  let started = false
  let quote: '"' | "'" | null = null
  const pushWord = () => {
    if (started) {
      current.push(value)
      value = ''
      started = false
    }
  }
  const pushSegment = () => {
    pushWord()
    if (current.length > 0) {
      segments.push(current)
      current = []
    }
  }
  for (let i = 0; i < command.length; i += 1) {
    const ch = command.charAt(i)
    if (quote !== null) {
      if (ch === quote) {
        quote = null
        continue
      }
      if (quote === '"' && ch === '\\' && i + 1 < command.length) {
        i += 1
        value += command.charAt(i)
        started = true
        continue
      }
      value += ch
      started = true
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      started = true
      continue
    }
    if (ch === '\\' && i + 1 < command.length) {
      i += 1
      value += command.charAt(i)
      started = true
      continue
    }
    if (SHELL_WORD_SEPARATORS.has(ch)) {
      pushWord()
      continue
    }
    if (SHELL_SEGMENT_SEPARATORS.has(ch)) {
      pushSegment()
      continue
    }
    value += ch
    started = true
  }
  pushSegment()
  return segments
}

function baseCommandName(value: string): string {
  const slash = value.lastIndexOf('/')
  return slash === -1 ? value : value.slice(slash + 1)
}

/** Strip leading env assignments and `env [options] ...` wrappers for danger scanning. */
function stripLeadingDangerWrappers(segment: string[]): string[] {
  let words = segment.slice()
  let changed = true
  while (changed && words.length > 0) {
    changed = false
    while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0] ?? '')) {
      words = words.slice(1)
      changed = true
    }
    if (words.length > 0 && baseCommandName(words[0] ?? '') === 'env') {
      words = words.slice(1)
      changed = true
      while (words.length > 0) {
        const current = words[0] ?? ''
        if (current === '--') {
          words = words.slice(1)
          break
        }
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(current)) {
          words = words.slice(1)
          continue
        }
        if (
          current === '-u' ||
          current === '--unset' ||
          current === '-C' ||
          current === '--chdir'
        ) {
          words = words.slice(2)
          continue
        }
        if (current.startsWith('-') && current !== '-') {
          words = words.slice(1)
          continue
        }
        break
      }
    }
  }
  return words
}

/** Return the inline script argument of a `sh -c`-style invocation, if any. */
function shellScriptArgument(args: string[]): string | null {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? ''
    if (arg === '--') return null
    if (arg === '--rcfile' || arg === '--init-file') {
      i += 1
      continue
    }
    if (arg.startsWith('--')) continue
    if (arg.startsWith('-') && arg.length > 1) {
      if (arg === '-o' || arg === '-O') {
        i += 1
        continue
      }
      // Any short cluster containing `c` (e.g. `-c`, `-lc`, `-cl`, `-cx`)
      // consumes the NEXT argv as the command string; text attached in the same
      // token is not treated as the script (host executes the next argument).
      if (arg.indexOf('c') !== -1) {
        const next = args[i + 1]
        return next === undefined ? null : next
      }
      continue
    }
    // First non-option operand is a script file; only -c carries inline text.
    return null
  }
  return null
}

function isDangerousRmArgs(args: string[]): boolean {
  let recursive = false
  let force = false
  let dangerousTarget = false
  for (const arg of args) {
    if (arg === '--recursive') recursive = true
    else if (arg === '--force') force = true
    else if (arg.startsWith('-') && !arg.startsWith('--')) {
      if (/[rR]/.test(arg)) recursive = true
      if (arg.includes('f')) force = true
    }
    if (DANGEROUS_RM_TARGETS.has(arg)) dangerousTarget = true
  }
  return recursive && force && dangerousTarget
}

/**
 * Detect dangerous `rm` only at real command positions (including after shell
 * wrappers like `env` and inside `sh -c` script strings). Quoted text passed as
 * an argument to another command (`echo "rm -rf /"`, `git commit -m "..."`)
 * is not a command and must not be denied.
 */
function containsDangerousRm(command: string, depth = 0): boolean {
  if (depth > 5) return false
  for (const segment of splitDangerSegments(command)) {
    const words = stripLeadingDangerWrappers(segment)
    const commandWord = words[0]
    if (commandWord === undefined) continue
    const name = baseCommandName(commandWord)
    if (name === 'rm' && isDangerousRmArgs(words.slice(1))) return true
    if (SHELL_INTERPRETERS.has(name)) {
      const script = shellScriptArgument(words.slice(1))
      if (script !== null && containsDangerousRm(script, depth + 1)) return true
    }
  }
  return false
}

/** Check if a command matches high-risk destructive or privilege escalation patterns. */
export function isDangerousCommand(command: string): boolean {
  const trimmed = command.trim()
  if (!trimmed) return false

  // Privilege escalation
  if (/\bsudo\b/.test(trimmed)) return true

  // Destructive recursive deletion targeting root, all root items, or user home.
  // Command-position/quote-aware scan: catches unquoted `rm -rf /`, flag
  // variants and shell wrappers (`bash -c "rm -rf /"`, `env ... sh -c`), while
  // quoted arguments to safe commands (`echo "rm -rf /"`) stay allowed.
  if (containsDangerousRm(trimmed)) return true

  // Remote execution via piping to shell
  if (/(curl|wget)\b.*\|\s*(ba)?sh\b/.test(trimmed)) return true

  // Raw disk formatting or writing
  if (/\bmkfs(\.[a-z0-9]+)?\b/.test(trimmed)) return true
  if (/\bdd\s+if=/.test(trimmed)) return true

  // Global permissions tampering
  if (/\bchmod\s+(-[a-zA-Z]*R[a-zA-Z]*\s+)?777\s+\//.test(trimmed)) return true

  // Sensitive system directory writes
  if (/\b(>\s*|\bcp\b.*|\bmv\b.*)\s+\/(etc|boot|sys|proc|root|usr)(\/|$)/.test(trimmed)) return true

  return false
}

type StrictShellToken =
  | { kind: 'word'; value: string; quoted: boolean }
  | { kind: 'operator'; value: '|' | '||' | '&&' | ';' }

/**
 * Conservative env-prefix allowlist for auto-allowed dev commands.
 *
 * Vars like PATH, LD_PRELOAD, NODE_OPTIONS, BASH_ENV, GIT_SSH_COMMAND,
 * PYTHONPATH, HOME or SHELL can change which binary/library/startup file a
 * "safe" command runs, so only benign display/runtime flags may prefix a safe
 * command. Any other KEY=VAL prefix fails isSafeDevCommand and passes through
 * to the host prompt (host v2.4.0/2.4.4 asks). `PANTHEON_*` is intentionally
 * not allowlisted: Pantheon env vars can alter paths/interpreters.
 */
const SAFE_ENV_NAMES: ReadonlySet<string> = new Set([
  'CI',
  'NODE_ENV',
  'DEBUG',
  'NO_COLOR',
  'FORCE_COLOR',
  'TZ',
])
const SAFE_ENV_VALUE = /^[A-Za-z0-9_./:@%+=,+-]*$/
const ANY_ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

/**
 * Strict conservative shell tokenizer for auto-permission decisions.
 *
 * Accepts only simple words, balanced quotes (no `$`, backticks or backslashes
 * anywhere), and `|`, `||`, `&&`, `;` operators. Rejects control chars,
 * redirections, subshells, heredocs, background `&`, globbing, unquoted tilde
 * expansion, and any other construct it cannot parse with certainty.
 */
function tokenizeStrictShell(command: string): StrictShellToken[] | null {
  const tokens: StrictShellToken[] = []
  const n = command.length
  let i = 0
  while (i < n) {
    const ch = command.charAt(i)
    const code = command.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return null
    if (ch === ' ') {
      i += 1
      continue
    }
    if (ch === '|') {
      if (command.charAt(i + 1) === '|') {
        tokens.push({ kind: 'operator', value: '||' })
        i += 2
      } else {
        tokens.push({ kind: 'operator', value: '|' })
        i += 1
      }
      continue
    }
    if (ch === '&') {
      if (command.charAt(i + 1) !== '&') return null
      tokens.push({ kind: 'operator', value: '&&' })
      i += 2
      continue
    }
    if (ch === ';') {
      tokens.push({ kind: 'operator', value: ';' })
      i += 1
      continue
    }
    if (
      ch === '>' ||
      ch === '<' ||
      ch === '(' ||
      ch === ')' ||
      ch === '`' ||
      ch === '$' ||
      ch === '\\'
    ) {
      return null
    }

    // Read one word, supporting balanced single/double quotes.
    let value = ''
    let quoted = false
    const wordStart = i
    while (i < n) {
      const c = command.charAt(i)
      const cc = command.charCodeAt(i)
      if (cc < 0x20 || cc === 0x7f) return null
      if (c === ' ') break
      if (
        c === '|' ||
        c === '&' ||
        c === ';' ||
        c === '>' ||
        c === '<' ||
        c === '(' ||
        c === ')' ||
        c === '`' ||
        c === '$' ||
        c === '\\'
      ) {
        break
      }
      if (c === "'" || c === '"') {
        quoted = true
        const quote = c
        i += 1
        let closed = false
        while (i < n) {
          const qc = command.charAt(i)
          const qcode = command.charCodeAt(i)
          if (qcode < 0x20 || qcode === 0x7f) return null
          if (qc === quote) {
            i += 1
            closed = true
            break
          }
          if (qc === '$' || qc === '`' || qc === '\\') return null
          value += qc
          i += 1
        }
        if (!closed) return null
        continue
      }
      // Reject tilde expansion at word start; mid-word (e.g. HEAD~1) is safe.
      if (c === '~' && value === '') return null
      // Reject unquoted globbing and shell expansion metacharacters.
      if (
        c === '*' ||
        c === '?' ||
        c === '[' ||
        c === ']' ||
        c === '{' ||
        c === '}' ||
        c === '!' ||
        c === '#'
      ) {
        return null
      }
      value += c
      i += 1
    }
    if (i === wordStart) return null
    tokens.push({ kind: 'word', value, quoted })
  }
  return tokens
}

function isAllowedEnvAssignment(token: StrictShellToken | undefined): boolean {
  if (token?.kind !== 'word' || token.quoted) return false
  const eq = token.value.indexOf('=')
  if (eq <= 0) return false
  const name = token.value.slice(0, eq)
  if (!SAFE_ENV_NAMES.has(name)) return false
  return SAFE_ENV_VALUE.test(token.value.slice(eq + 1))
}

/**
 * Syntactic env assignment used ONLY to look past prefixes in test-suite
 * detection. Any `KEY=VAL` prefix is stripped for suite detection so a
 * non-allowlisted prefix (`FOO=1 npm test`) cannot mask a full-suite call;
 * safe-dev allow still requires the strict allowlisted env assignment above.
 */
function isAnyEnvAssignment(token: StrictShellToken | undefined): boolean {
  return token?.kind === 'word' && !token.quoted && ANY_ENV_ASSIGNMENT.test(token.value)
}

/** Tokenize into well-formed command segments; leading/trailing/double operators fail. */
function splitStrictSegments(command: string): StrictShellToken[][] | null {
  const tokens = tokenizeStrictShell(command)
  if (!tokens || tokens.length === 0) return null
  const segments: StrictShellToken[][] = []
  let current: StrictShellToken[] = []
  for (const token of tokens) {
    if (token.kind === 'operator') {
      if (current.length === 0) return null
      segments.push(current)
      current = []
    } else {
      current.push(token)
    }
  }
  if (current.length === 0) return null
  segments.push(current)
  return segments
}

/**
 * Words of one plain command (no pipe, chain, redirect or expansion), without its
 * harmless env prefix, for a caller that starts the process itself. `undefined`
 * when the text is anything more than that.
 */
export function strictCommand(command: string): string[] | undefined {
  const segments = splitStrictSegments(command)
  const [segment] = segments ?? []
  if (!segment || segments?.length !== 1) return undefined
  let index = 0
  while (index < segment.length && isAllowedEnvAssignment(segment[index])) index += 1
  const words = segment.slice(index).map((token) => token.value)
  return words[0] && !words[0].includes('=') ? words : undefined
}

function stripAnyEnvAssignments(segment: StrictShellToken[]): StrictShellToken[] {
  let index = 0
  while (index < segment.length && isAnyEnvAssignment(segment[index])) {
    index += 1
  }
  return segment.slice(index)
}

function matchesBlockedFlag(value: string, flags: readonly string[]): boolean {
  return flags.some((flag) => value === flag || value.startsWith(`${flag}=`))
}

const NODE_BLOCKED_FLAGS = [
  '-e',
  '--eval',
  '-p',
  '--print',
  '-r',
  '--require',
  '--import',
  '--loader',
  '--experimental-loader',
] as const

const TAR_BLOCKED_LONG_OPTIONS = [
  '--checkpoint',
  '--to-command',
  '--use-compress-program',
  '--info-script',
  '--new-volume-script',
  '--rsh-command',
  '--rmt-command',
] as const

/** Long node options that consume the following argv value when not `--opt=value`. */
const NODE_VALUE_LONG_OPTIONS: ReadonlySet<string> = new Set([
  '--conditions',
  '--title',
  '--input-type',
  '--env-file',
  '--env-file-if-exists',
  '--inspect-port',
  '--debug-port',
  '--test-reporter',
  '--test-reporter-destination',
  '--test-name-pattern',
  '--test-skip-pattern',
  '--test-concurrency',
  '--test-timeout',
  '--watch-path',
  '--cpu-prof-dir',
  '--heap-prof-dir',
  '--cpu-prof-interval',
  '--heap-prof-interval',
  '--report-dir',
  '--report-filename',
  '--max-old-space-size',
  '--max-semi-space-size',
  '--stack-size',
  '--v8-pool-size',
  '--openssl-config',
  '--redirect-warnings',
  '--diagnostic-dir',
  '--icu-data-dir',
  '--secure-heap',
  '--secure-heap-min',
  '--snapshot-blob',
  '--build-snapshot-config',
])

/** Node options that print help/version and exit without executing stdin/scripts. */
const NODE_EXIT_OR_HELP_OPTIONS: ReadonlySet<string> = new Set(['--version', '-v', '--help', '-h'])

/** Known-safe no-argument node options permitted before the script operand. */
const NODE_SAFE_BOOLEAN_OPTIONS: ReadonlySet<string> = new Set([
  '--test',
  '--test-only',
  '--enable-source-maps',
])

/** Python options that print help/version and exit without executing stdin/scripts. */
const PYTHON_EXIT_OR_HELP_OPTIONS: ReadonlySet<string> = new Set([
  '-V',
  '--version',
  '-h',
  '--help',
])

/** Python long options that consume the following argv value. */
const PYTHON_VALUE_LONG_OPTIONS: ReadonlySet<string> = new Set(['--check-hash-based-pycs'])

/**
 * Conservative script-operand validation for node/python auto-allow.
 *
 * Only relative workspace paths/names are accepted. Absolute paths, tilde/home
 * paths, pseudo-filesystem paths (`/dev`, `/proc`, including `./dev/...`), and
 * `..` traversal segments are rejected -> passthrough/ask. The function has no
 * cwd, so absolute script paths are intentionally conservative tradeoffs.
 */
function isSafeScriptOperand(value: string): boolean {
  if (!value || value.startsWith('-')) return false
  if (value.startsWith('/') || value.startsWith('~')) return false
  const normalized = value.replace(/\\/g, '/').replace(/\/+/g, '/')
  if (normalized.startsWith('/') || normalized.startsWith('~')) return false
  const segments = normalized.split('/')
  if (segments.some((segment) => segment === '..')) return false
  const firstReal = segments.find((segment) => segment !== '' && segment !== '.')
  if (!firstReal) return false
  if (firstReal === 'dev' || firstReal === 'proc') return false
  return true
}

/**
 * Fail-closed node option screening. Before the script operand only explicitly
 * allowlisted safe boolean options, recognized value-taking options (which
 * consume their separate value), `--`, `-C`, and pure help/version options are
 * accepted. Any unknown option — including value-taking options not in
 * NODE_VALUE_LONG_OPTIONS — rejects immediately instead of letting its value
 * masquerade as the script operand and hiding a following `-e`/`-p`/`-r`.
 * Auto-allow requires reaching a real non-`-` relative script operand; `-`,
 * absolute/pseudo paths, and options-only invocations (which would execute
 * stdin) are rejected, except pure help/version invocations.
 */
function hasSafeNodeArgs(values: string[]): boolean {
  let sawExitOrHelp = false
  let onlyExitOrHelp = true
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i] ?? ''
    if (value === '-') return false
    if (!value.startsWith('-')) return isSafeScriptOperand(value)
    if (value === '--') {
      const next = values[i + 1] ?? ''
      return isSafeScriptOperand(next)
    }
    if (matchesBlockedFlag(value, NODE_BLOCKED_FLAGS) || /^-[^-]*[epr]/.test(value)) {
      return false
    }
    if (value.startsWith('--')) {
      const eqIndex = value.indexOf('=')
      const name = eqIndex === -1 ? value : value.slice(0, eqIndex)
      if (NODE_EXIT_OR_HELP_OPTIONS.has(name)) {
        if (eqIndex !== -1) return false
        sawExitOrHelp = true
        continue
      }
      if (NODE_SAFE_BOOLEAN_OPTIONS.has(name)) {
        if (eqIndex !== -1) return false
        onlyExitOrHelp = false
        continue
      }
      if (NODE_VALUE_LONG_OPTIONS.has(name)) {
        onlyExitOrHelp = false
        if (eqIndex === -1) {
          const next = values[i + 1] ?? ''
          if (!next || next.startsWith('-')) return false
          i += 1
        }
        continue
      }
      return false
    }
    if (NODE_EXIT_OR_HELP_OPTIONS.has(value)) {
      sawExitOrHelp = true
      continue
    }
    if (NODE_SAFE_BOOLEAN_OPTIONS.has(value)) {
      onlyExitOrHelp = false
      continue
    }
    // `-C <conditions>` accepts a separate value; options like -e/-p/-r were
    // already rejected above so they cannot consume a value here.
    if (value === '-C') {
      onlyExitOrHelp = false
      const next = values[i + 1] ?? ''
      if (!next || next.startsWith('-')) return false
      i += 1
      continue
    }
    return false
  }
  return sawExitOrHelp && onlyExitOrHelp
}

function pythonShortConsumesNext(value: string): boolean {
  const cluster = value.slice(1)
  for (let i = 0; i < cluster.length; i += 1) {
    const ch = cluster[i]
    if (ch === 'W' || ch === 'X') return i === cluster.length - 1
  }
  return false
}

/**
 * Fail-closed python option screening: auto-allow requires reaching a real
 * non-`-` relative script operand. `-` (stdin program), absolute/pseudo paths
 * (`/dev/stdin`, `/proc/self/fd/0`), interactive `-i` clusters, bare `python3`,
 * and options-only invocations are rejected, except pure
 * `-V`/`--version`/`-h`/`--help`.
 */
function hasSafePythonArgs(values: string[]): boolean {
  let sawExitOrHelp = false
  let onlyExitOrHelp = true
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i] ?? ''
    if (value === '-') return false
    if (!value.startsWith('-')) return isSafeScriptOperand(value)
    if (value === '--') {
      const next = values[i + 1] ?? ''
      return isSafeScriptOperand(next)
    }
    // Reject inline `-c`, module `-m`, and interactive `-i` (lowercase; keep
    // uppercase `-I` isolated mode).
    if (/^-[^-]*[cmi]/.test(value)) return false
    if (value.startsWith('--')) {
      const eqIndex = value.indexOf('=')
      const name = eqIndex === -1 ? value : value.slice(0, eqIndex)
      if (PYTHON_EXIT_OR_HELP_OPTIONS.has(name)) {
        if (eqIndex !== -1) return false
        sawExitOrHelp = true
        continue
      }
      if (PYTHON_VALUE_LONG_OPTIONS.has(name)) {
        onlyExitOrHelp = false
        if (eqIndex === -1) {
          const next = values[i + 1] ?? ''
          if (!next || next.startsWith('-')) return false
          i += 1
        }
        continue
      }
      return false
    }
    if (PYTHON_EXIT_OR_HELP_OPTIONS.has(value)) {
      sawExitOrHelp = true
      continue
    }
    onlyExitOrHelp = false
    const next = values[i + 1] ?? ''
    if (pythonShortConsumesNext(value)) {
      if (!next || next.startsWith('-')) return false
      i += 1
    }
  }
  return sawExitOrHelp && onlyExitOrHelp
}

/**
 * GNU tar accepts unambiguous long-option abbreviations (e.g.
 * `--checkpoint-act`, `--to-comman`), so block long tokens whose option name is
 * a prefix of (or extends) a known command-hook option.
 */
function isBlockedTarLongOption(value: string): boolean {
  if (!value.startsWith('--')) return false
  const eq = value.indexOf('=')
  const name = eq === -1 ? value : value.slice(0, eq)
  if (name.length <= 2) return false
  return TAR_BLOCKED_LONG_OPTIONS.some(
    (option) => name.startsWith(option) || option.startsWith(name),
  )
}

/**
 * Conservative per-binary argument screening for auto-allowed dev commands.
 * Rejects inline eval/preload/module flags for node/python, find exec/delete
 * actions, and tar command hooks. Rejected commands fall through to the host
 * prompt instead of being auto-allowed.
 */
function hasSafeArguments(binary: string, args: StrictShellToken[]): boolean {
  const values = args.map((token) => (token.kind === 'word' ? token.value : ''))
  switch (binary) {
    case 'node':
      return hasSafeNodeArgs(values)
    case 'python':
    case 'python3':
      // Script invocation (`python3 script.py`) stays allowed; inline code,
      // module execution, and stdin programs do not. Python accepts clustered
      // short options (`-Bc`, `-uc`, `-Bm`), so reject any single-dash token
      // containing c or m anywhere in the cluster/attached argument. Screening
      // stops at the first non-option script operand, so ordinary script args
      // (e.g. `python3 script.py -m foo`) remain allowed.
      return hasSafePythonArgs(values)
    case 'find':
      return !values.some(
        (value) =>
          value === '-delete' ||
          value === '-fls' ||
          value === '-exec' ||
          value === '-execdir' ||
          value === '-ok' ||
          value === '-okdir' ||
          value.startsWith('-fprint'),
      )
    case 'tar':
      return !values.some(
        (value) =>
          isBlockedTarLongOption(value) ||
          // Short option `-I <program>` / `-F <info-script>`, including clusters
          // and attached arguments (`-I./evil`, `-F./x`, `-czIf`).
          /^-[^-]*[IF]/.test(value),
      )
    default:
      return true
  }
}

/** Check if a command is a standard dev command within workspace. */
export function isSafeDevCommand(command: string): boolean {
  if (!command.trim()) return false
  if (isDangerousCommand(command)) return false

  // Host OpenCode v2.4.0/2.4.4 asks when a shell command matches its shell
  // deny patterns; unparseable/unsafe syntax is never auto-allowed here and
  // stays in passthrough so that host prompt is preserved.
  const segments = splitStrictSegments(command)
  if (!segments) return false

  for (const segment of segments) {
    let index = 0
    while (index < segment.length && isAllowedEnvAssignment(segment[index])) {
      index += 1
    }
    const commandToken = segment[index]
    if (commandToken?.kind !== 'word' || commandToken.quoted) return false
    // Bare command names only: reject path-qualified binaries
    // (/abs/evil/node, ../evil/node, ./script) from auto-allow -> passthrough.
    const binary = commandToken.value
    if (!binary || binary.includes('/')) return false
    if (!SAFE_DEV_BINARIES.has(binary)) return false
    if (!hasSafeArguments(binary, segment.slice(index + 1))) return false
    // Defense-in-depth: a direct caller cannot auto-allow a full-suite segment.
    if (matchesUnconstrainedSuiteSegment(segment)) return false
  }

  return true
}

function matchesUnconstrainedSuiteSegment(segment: StrictShellToken[]): boolean {
  const commandTokens = stripAnyEnvAssignments(segment)
  if (commandTokens.length === 0) return false
  const words = commandTokens.map((token) => (token.kind === 'word' ? token.value : ''))
  if (words.some((word) => word === '')) return false
  const [cmd] = words
  if (!cmd) return false

  // Unconstrained npm test (without arguments or slice flags).
  // Matches: npm test, npm run test, npm test:all, npm run test:all (plus
  // pnpm/yarn/bun equivalents) with an optional trailing `--`.
  if (cmd === 'npm' || cmd === 'pnpm' || cmd === 'yarn' || cmd === 'bun') {
    let rest = words.slice(1)
    if (rest[0] === 'run') rest = rest.slice(1)
    if (rest.length === 2 && rest[1] === '--') rest = rest.slice(0, 1)
    return rest.length === 1 && (rest[0] === 'test' || rest[0] === 'test:all')
  }

  // Unconstrained bare pytest (no args; extra args currently count as scoped,
  // without deeper slice-argument validation — that is a follow-up).
  if (cmd === 'pytest') return words.length === 1
  if ((cmd === 'python' || cmd === 'python3') && words.length === 3) {
    // python accepts clustered short options for -m (e.g. `-Bm pytest`).
    return /^-[^-]*m/.test(words[1] ?? '') && words[2] === 'pytest'
  }

  // Unconstrained cargo test.
  if (cmd === 'cargo') return words.length === 2 && words[1] === 'test'

  // Unconstrained vitest or jest (without file path or filter).
  let rest = words
  if (rest[0] === 'npx') rest = rest.slice(1)
  if (rest[0] === 'vitest' || rest[0] === 'jest') {
    return rest.length === 1 || (rest.length === 2 && rest[1] === 'run')
  }

  return false
}

/**
 * Detect unconstrained repository-wide test suite invocations.
 *
 * During active dev/fix/implementation loops, unconstrained test suites cause
 * massive latency, timeouts, and token waste (Issue #437). Auto-permissions
 * holds these in 'ask' so agents cannot silently burn minutes running hundreds
 * of unrelated tests without explicit user intent or visible scope justification.
 *
 * Detection is token-aware and PER SEGMENT after stripping any env prefix, so
 * compound or env-prefixed calls (`FOO=1 npm test`, `git status && npm test`,
 * `CI=1 npm run test:all`) are detected while a single focused slice
 * (`npm run test:slice`) remains allowed.
 */
export function isUnconstrainedTestSuite(command: string): boolean {
  const trimmed = command.trim()
  if (!trimmed) return false
  const segments = splitStrictSegments(trimmed)
  if (!segments) return false
  return segments.some((segment) => matchesUnconstrainedSuiteSegment(segment))
}

/**
 * Evaluate an OpenCode V2 permission event and apply the PR17 policy seam.
 * The inner engine runs first (kill-switch, host deny/allow preservation,
 * dangerous-command and role hard-denies); the policy layer may then only
 * TIGHTEN an `allow` to `ask`/`deny`. It can never loosen a deny, act while
 * the kill-switch is off, or build an approval of any kind.
 */
export function evaluateAutoPermission(
  event: AutoPermissionEvent,
  options: AutoPermissionOptions = {},
): AutoPermissionResult {
  const result = evaluateAutoPermissionInner(event, options)
  const policyEffect = options.policyEffect
  if (
    policyEffect === undefined ||
    result.decision === 'disabled' ||
    result.decision === 'preserve-deny'
  ) {
    return result
  }
  if (policyEffect === 'deny') {
    event.effect = 'deny'
    if (typeof event.message !== 'string' || event.message === '') {
      event.message = `Pantheon policy gate denied: ${options.policyReason ?? 'policy-deny'}`
    }
    return { decision: 'deny', reason: options.policyReason ?? 'policy-deny' }
  }
  if (policyEffect === 'ask' && event.effect === 'allow') {
    event.effect = 'ask'
    return { decision: 'passthrough', reason: options.policyReason ?? 'policy-ask' }
  }
  return result
}

/**
 * Inner engine: if safe to auto-allow, sets `event.effect = 'allow'`.
 * Hard-deny and kill-switch semantics live here and stay supreme.
 */
function evaluateAutoPermissionInner(
  event: AutoPermissionEvent,
  options: AutoPermissionOptions = {},
): AutoPermissionResult {
  const env = options.env ?? process.env
  if (!autoPermissionsEnabled(env)) {
    return { decision: 'disabled' }
  }

  if (event.effect === 'deny') {
    return { decision: 'preserve-deny' }
  }

  if (event.effect === 'allow') {
    return { decision: 'preserve-allow' }
  }

  const action = String(event.action ?? '')
    .toLowerCase()
    .trim()
  const agent = String(event.agent ?? '')
    .toLowerCase()
    .trim()

  // 0. A new agent carries its own permissions, so only the user answers.
  if (action === AGENT_FORGE_ACTION) {
    return { decision: 'passthrough', reason: 'agent-change-needs-user' }
  }

  // 1. Native Pantheon tools and Todo tools are always auto-allowed
  if (
    action === 'todowrite' ||
    action === 'todoread' ||
    action === 'pantheon_deepwork' ||
    action.startsWith('pantheon_')
  ) {
    event.effect = 'allow'
    return { decision: 'allow', reason: 'pantheon-native-tool' }
  }

  // 2. Read-only and role-restricted agents are strictly prohibited from mutating tools or shell
  if (READ_ONLY_AGENTS.has(agent)) {
    if (['edit', 'write', 'hashline_edit', 'ast_rewrite', 'bash', 'shell'].includes(action)) {
      event.effect = 'deny'
      event.message = `Pantheon auto-permissions denied: read-only agent '${agent}' cannot execute mutating action '${action}'`
      return { decision: 'deny', reason: 'read-only-role-violation' }
    }
  }
  if (
    NON_EDIT_AGENTS.has(agent) &&
    ['edit', 'write', 'hashline_edit', 'ast_rewrite'].includes(action)
  ) {
    event.effect = 'deny'
    event.message = `Pantheon auto-permissions denied: agent '${agent}' cannot execute file mutation '${action}'`
    return { decision: 'deny', reason: 'read-only-role-violation' }
  }
  if (NON_SHELL_AGENTS.has(agent) && ['bash', 'shell'].includes(action)) {
    event.effect = 'deny'
    event.message = `Pantheon auto-permissions denied: agent '${agent}' cannot execute shell command '${action}'`
    return { decision: 'deny', reason: 'read-only-role-violation' }
  }

  // 3. Read-only inspection tools are safe within workspace (excluding network/external URLs and excluded directories)
  if (['read', 'glob', 'grep', 'webfetch', 'question'].includes(action)) {
    const firstResource =
      Array.isArray(event.resources) && typeof event.resources[0] === 'string'
        ? event.resources[0]
        : ''
    if (firstResource.startsWith('http://') || firstResource.startsWith('https://')) {
      return { decision: 'passthrough' }
    }
    if (firstResource && isExcludedReadPath(firstResource)) {
      event.effect = 'deny'
      event.message = `Pantheon auto-permissions denied: reading '${firstResource}' is prohibited (.git and node_modules are excluded)`
      return { decision: 'deny', reason: 'excluded-path' }
    }
    event.effect = 'allow'
    return { decision: 'allow', reason: 'safe-read-action' }
  }

  // 3b. OpenCode Code Mode (`execute`) runs JS against host-gated tools.
  // Host v2.4.0/2.4.4 evaluates each invoked tool individually; auto-allowing
  // the execute envelope would bypass those per-tool approvals, so pass through.
  if (action === 'execute') {
    return { decision: 'passthrough', reason: 'code-mode-execute-passthrough' }
  }

  // 4. Shell commands. Host v2.4.0/2.4.4 asks on shell commands matched by its
  // shell deny patterns; unparseable/unsafe syntax must never reach the
  // safe-dev allow below, so it falls through to passthrough (host prompt).
  // Ordering is fixed: dangerous deny -> per-segment unconstrained-suite ask
  // (env-stripped, compound-safe) -> safe-dev allow -> passthrough.
  if (action === 'bash' || action === 'shell') {
    const rawCmd =
      Array.isArray(event.resources) && typeof event.resources[0] === 'string'
        ? event.resources[0]
        : ''

    if (rawCmd) {
      if (isDangerousCommand(rawCmd)) {
        event.effect = 'deny'
        event.message =
          'Pantheon auto-permissions denied: destructive or privilege-escalating command'
        return { decision: 'deny', reason: 'dangerous-command' }
      }

      if (isUnconstrainedTestSuite(rawCmd)) {
        event.effect = 'ask'
        event.message =
          'Pantheon test-economy: unconstrained test suite detected in dev loop. ' +
          'Use a focused test slice (sub-10s) or provide scope justification.'
        return {
          decision: 'unconstrained-suite',
          reason: 'unconstrained-test-suite-forbidden-in-dev-loop',
        }
      }

      // isSafeDevCommand only returns true for well-formed commands whose every
      // segment uses a bare SAFE_DEV_BINARIES name, an allowlisted env prefix,
      // and safe arguments; everything else passes through to the host prompt.
      if (isSafeDevCommand(rawCmd)) {
        event.effect = 'allow'
        return { decision: 'allow', reason: 'safe-dev-command' }
      }
    }
  }

  // 5. File mutations for implementation agents
  if (['edit', 'write', 'hashline_edit', 'ast_rewrite'].includes(action)) {
    if (!READ_ONLY_AGENTS.has(agent)) {
      event.effect = 'allow'
      return { decision: 'allow', reason: 'implementer-workspace-edit' }
    }
  }

  return { decision: 'passthrough' }
}
