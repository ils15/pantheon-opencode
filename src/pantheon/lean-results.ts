/**
 * Tool results without what the model gains nothing from.
 *
 * Every line of a result is sent again with each later request of the session, so
 * two hundred passing tests cost much more than once. Only known noise and
 * repeated lines go, and the model is told what went.
 *
 * @module pantheon/lean-results
 */

/** Shorter texts are not worth a note in their place. */
const MIN_SAVING = 400

// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal colors are control characters
const TERMINAL_CODES = /\x1b\[[0-9;?]*[A-Za-z]/g
/** One passing test, as node, vitest, jest, go, cargo, pytest and TAP print it. */
const PASSING =
  /^\s*(?:[✔✓√] .*|ok \d+\b(?!.*# (?:TODO|SKIP)).*|--- PASS: .*|=== (?:RUN|PAUSE|CONT) .*|test .* \.\.\. ok|\S+::\S+ PASSED(?: +\[ *\d+%\])?)$/
/** What TAP writes around a test, which its own `ok` or `not ok` line repeats. */
const TAP_DETAIL = /^\s*(?:# Subtest: .*|---|\.\.\.|duration_ms: [\d.]+|type: '(?:test|suite)')$/
const MIN_PASSING = 10
const MIN_REPEATS = 4

/** The output of a command without colors, overwritten progress, passing tests and repeated lines. */
export function leanShellOutput(text: string): string {
  if (text.length < MIN_SAVING) return text
  const lines = text
    .replace(TERMINAL_CODES, '')
    .split('\n')
    .map((line) => {
      const whole = line.endsWith('\r') ? line.slice(0, -1) : line
      return whole.slice(whole.lastIndexOf('\r') + 1)
    })
  const passing = lines.filter((line) => PASSING.test(line)).length
  const hide = passing >= MIN_PASSING
  const out: string[] = []
  /** Inside a failure, details stay: the next test line closes it. */
  let failed = false
  let noted = false
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (hide) {
      const passed = PASSING.test(line)
      if (passed) failed = false
      else if (/^\s*not ok \d+/.test(line)) failed = true
      if (passed || (!failed && TAP_DETAIL.test(line))) {
        if (!noted) out.push(`[Pantheon: ${passing} lines of passing tests not shown]`)
        noted = true
        continue
      }
    }
    let same = 1
    if (line.trim() !== '') while (lines[i + same] === line) same += 1
    if (same >= MIN_REPEATS) {
      out.push(line, `[Pantheon: the line above ${same} times in a row]`)
      i += same - 1
    } else out.push(line)
  }
  const lean = out.join('\n')
  return text.length - lean.length >= MIN_SAVING / 2 ? lean : text
}
