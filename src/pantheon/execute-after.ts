/**
 * V2 `execute.after` parity adapter — reproduces the V1 post-tool chain on the
 * V2 tool-event surface.
 *
 * V1 (`src/plugin.ts`) wires a single `tool.execute.after` handler that runs,
 * in order:
 *   1. task-result-guard — an empty child-dispatch result becomes an explicit
 *      error so the parent LLM cannot read silence as success;
 *   2. context-sandbox   — oversized read/grep/glob/webfetch output is truncated
 *      with a marker + metadata;
 *   3. read-enhancer     — a `read` result gains per-line hashline tags
 *      (`N#TAG|content`) so `hashline_edit` refs resolve. By default only in
 *      sessions that use `hashline_edit`; see {@link ReadTagsMode}.
 *
 * On a V2-only install (`opencode.json` `plugins` declares only `plugin`),
 * `src/plugin.ts` is NOT loaded, so that chain does not exist. `plugin.ts`
 * registered an `execute.after` hook but with an empty body, so the chain was
 * dead on V2. This module rebuilds it against the REAL V2 event shape.
 *
 * The V2 event (opencode 2.0.x `ToolHooks["execute.after"]`) is ONE object:
 *
 *   { tool, sessionID, agent, messageID, id, input } & (
 *       { status: 'completed'; result: Tool.Result } |
 *       { status: 'error'; error: Tool.Error } )
 *
 * where `Tool.Result = { output?, content?, metadata? }`. This adapter only
 * acts on `status === 'completed'`; an ERROR event is left untouched — V1's own
 * behaviour on a tool error was never verified, so this module does not claim
 * after-on-error semantics.
 *
 * Fail-safe: every path is wrapped so an unexpected shape can never break the
 * tool result the host is about to surface.
 *
 * @module pantheon/execute-after
 */

import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  type ContextSandboxConfig,
  createContextSandbox,
  resolveSandboxConfig,
  DEFAULT_CONFIG as SANDBOX_DEFAULT_CONFIG,
} from './context-sandbox.ts'
import { type PostEditLintOptions, runPostEditLint } from './edit-guardrails.ts'
import { createReadEnhancer } from './hashline/read-enhancer.ts'
import { createUnchangedRead, leanShellOutput } from './lean-results.ts'
import { type PostEditDiagnosticsOptions, runPostEditDiagnostics } from './lsp-diagnostics.ts'
import {
  createTaskResultGuard,
  HOST_EMPTY_RESULT_TEXT,
  isChildDispatchTool,
} from './task-result-guard.ts'

/** The `Tool.Result` fields this adapter reads and writes back. */
export interface V2ToolResult {
  output?: unknown
  content?: unknown
  metadata?: unknown
}

/** The completed, non-error `execute.after` event as the 2.0.x host dispatches it. */
export interface V2ExecuteAfterEvent {
  tool?: unknown
  sessionID?: unknown
  id?: unknown
  input?: unknown
  status?: unknown
  result?: unknown
}

/**
 * When `read` results carry hashline tags. Nothing but `hashline_edit` reads
 * them, and they make every file about 16% longer for the model, so `auto` adds
 * them to a session from its first `hashline_edit` call on.
 */
export type ReadTagsMode = 'auto' | 'always' | 'off'

/** Read `ctx.options.read_tags`; anything unknown means `auto`. */
export function resolveReadTagsMode(options: unknown): ReadTagsMode {
  const raw = (options as { read_tags?: unknown } | null | undefined)?.read_tags
  return raw === 'always' || raw === 'off' ? raw : 'auto'
}

/** Sessions remembered as `hashline_edit` users; the oldest is dropped first. */
const MAX_TAGGED_SESSIONS = 256

/** Options for {@link createV2ExecuteAfter}. */
export interface V2ExecuteAfterOptions {
  /**
   * Sandbox config, normally derived from `ctx.options.context_sandbox` via
   * {@link resolveSandboxConfig}. Defaults to the shared defaults.
   */
  sandbox?: ContextSandboxConfig
  /** When `read` results carry hashline tags. Defaults to `auto`. */
  readTags?: ReadTagsMode
  /** Repeated reads and command noise stay out of results. On unless `false`. */
  lean?: boolean
  /** What a session already read; shared with whoever knows its history was cut. */
  unchangedRead?: ReturnType<typeof createUnchangedRead>
  /** Active workspace root used to resolve relative edited paths. */
  cwd?: string | (() => string | undefined)
  /** Configure or disable per-edit diff-scoped lint diagnostics. */
  editLint?: boolean | PostEditLintOptions
  /** Configure or disable post-edit LSP / compiler diagnostics bridge. */
  editLsp?: boolean | PostEditDiagnosticsOptions
}

/** Which `Tool.Result` field carries the (mutable) text this adapter enhances. */
type TextField = 'output' | 'content' | 'content-array' | 'child-output-envelope'

/**
 * Extract the mutable text from a `Tool.Result`.
 *
 * Prefer non-empty `output`, then `content`, and use an empty `output` only as
 * a fallback. A content array containing non-text (file) parts is deliberately
 * not enhanced because replacing it would corrupt the structured payload.
 *
 * @returns `{ text, field }` or `null` when there is nothing to enhance.
 */
function extractText(
  result: V2ToolResult,
  tool: string,
): { text: string; field: TextField } | null {
  // OpenCode 2.0.30's native `subagent` result wraps the effective output in
  // result.output.output, while result.content also carries a display wrapper.
  // Prefer that child-only envelope over the non-empty wrapper text, otherwise
  // the exact host empty-result sentinel is hidden from the task guard.
  const childOutput =
    isChildDispatchTool(tool) &&
    result.output !== null &&
    typeof result.output === 'object' &&
    !Array.isArray(result.output)
      ? (result.output as { output?: unknown }).output
      : undefined
  if (typeof childOutput === 'string' && childOutput.trim() !== '') {
    return { text: childOutput, field: 'child-output-envelope' }
  }
  if (typeof result.output === 'string' && result.output.trim() !== '') {
    return { text: result.output, field: 'output' }
  }
  if (typeof result.content === 'string' && result.content.trim() !== '') {
    return { text: result.content, field: 'content' }
  }
  if (Array.isArray(result.content)) {
    const parts = result.content
    const allText = parts.every(
      (part) => typeof part === 'string' || (part as { type?: unknown })?.type === 'text',
    )
    if (!allText || parts.length === 0) return null
    const text = parts
      .map((part) => (typeof part === 'string' ? part : ((part as { text?: string }).text ?? '')))
      .join('\n')
    if (text.trim() !== '') return { text, field: 'content-array' }
  }
  if (typeof result.output === 'string') return { text: result.output, field: 'output' }
  if (typeof childOutput === 'string') {
    return { text: childOutput, field: 'child-output-envelope' }
  }
  return null
}

/** Whether content includes an attachment or meaningful object-form text. */
function hasMeaningfulStructuredContent(content: unknown): boolean {
  if (Array.isArray(content)) {
    return content.some((part) => {
      if (typeof part === 'string') return false
      return (
        part === null || typeof part !== 'object' || (part as { type?: unknown }).type !== 'text'
      )
    })
  }

  if (content !== null && typeof content === 'object') {
    const part = content as { type?: unknown; text?: unknown }
    return part.type === 'text'
      ? typeof part.text === 'string' && part.text.trim() !== ''
      : Object.keys(content).length > 0
  }

  return false
}

/** Keep the duplicate child content view synchronized without changing attachments. */
function rewriteChildContentMirror(
  content: unknown,
  originalText: string,
  replacement: string,
): unknown {
  const isHostPlaceholder = originalText.trim() === HOST_EMPTY_RESULT_TEXT
  const matches = (value: unknown): value is string =>
    typeof value === 'string' &&
    (isHostPlaceholder
      ? value.includes(HOST_EMPTY_RESULT_TEXT)
      : originalText.trim() === '' && value.trim() === '')

  if (typeof content === 'string') return matches(content) ? replacement : content
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return matches(part) ? replacement : part
      if (
        part !== null &&
        typeof part === 'object' &&
        (part as { type?: unknown }).type === 'text' &&
        matches((part as { text?: unknown }).text)
      ) {
        return { ...part, text: replacement }
      }
      return part
    })
  }
  if (
    content !== null &&
    typeof content === 'object' &&
    (content as { type?: unknown }).type === 'text' &&
    matches((content as { text?: unknown }).text)
  ) {
    return { ...content, text: replacement }
  }
  return content
}

/** Write enhanced text back into its original result field. */
function writeText(
  result: V2ToolResult,
  field: TextField,
  text: string,
  originalText: string,
  tool: string,
): void {
  if (field === 'output') {
    result.output = text
  } else if (field === 'content') {
    result.content = text
  } else if (field === 'content-array') {
    result.content = [{ type: 'text', text }]
  } else {
    const envelope = result.output as { output?: unknown }
    envelope.output = text
  }
  // Native subagent results expose both an output envelope and display content.
  // Keep the parent-visible text aligned, replacing only blank text or text
  // containing the exact known host sentinel; all non-text parts are preserved.
  if (isChildDispatchTool(tool) && field !== 'content' && field !== 'content-array') {
    result.content = rewriteChildContentMirror(result.content, originalText, text)
  }
}

/** Identical calls in a row before the model is told. */
const REPEAT_NOTICE_AT = 3
const MAX_REPEAT_SESSIONS = 512

/**
 * Notice when a session makes the same call and gets the same result again and
 * again: each round resends the whole context for nothing new. It only tells the
 * model; nothing is blocked, because waiting on a slow job can look the same.
 */
export function createRepeatNotice(): (
  sessionID: string,
  tool: string,
  input: unknown,
  result: string,
) => string | undefined {
  const last = new Map<string, { call: string; count: number }>()
  return (sessionID, tool, input, result) => {
    if (sessionID === '') return undefined
    const call = createHash('sha256')
      .update(JSON.stringify([tool, input ?? null, result]))
      .digest('base64')
    const previous = last.get(sessionID)
    const count = previous?.call === call ? previous.count + 1 : 1
    last.delete(sessionID)
    last.set(sessionID, { call, count })
    if (last.size > MAX_REPEAT_SESSIONS) {
      for (const oldest of last.keys()) {
        last.delete(oldest)
        break
      }
    }
    if (count < REPEAT_NOTICE_AT) return undefined
    return `[Pantheon: identical call ${count} times in a row, same result. Use what you have or change the approach.]`
  }
}

/**
 * Build the V2 `execute.after` handler that runs the V1 parity chain.
 *
 * @param options - see {@link V2ExecuteAfterOptions}
 * @returns a handler suitable for `ctx.tool.hook('execute.after', …)`
 */
export function createV2ExecuteAfter(
  options: V2ExecuteAfterOptions = {},
): (event: unknown) => Promise<void> {
  const taskResultGuard = createTaskResultGuard()
  const sandbox = createContextSandbox(options.sandbox ?? SANDBOX_DEFAULT_CONFIG)
  const readEnhancer = createReadEnhancer()
  const readTags = options.readTags ?? 'auto'
  const taggedSessions = new Set<string>()
  const repeatNotice = createRepeatNotice()
  const unchangedRead = options.unchangedRead ?? createUnchangedRead()

  return async function v2ExecuteAfter(event: unknown): Promise<void> {
    try {
      if (event === null || typeof event !== 'object' || Array.isArray(event)) return
      const payload = event as V2ExecuteAfterEvent
      // Before the status check: a first call without tags fails, and the read
      // that follows it is the one that needs them.
      if (payload.tool === 'hashline_edit' && typeof payload.sessionID === 'string') {
        taggedSessions.delete(payload.sessionID)
        taggedSessions.add(payload.sessionID)
        if (taggedSessions.size > MAX_TAGGED_SESSIONS) {
          for (const oldest of taggedSessions) {
            taggedSessions.delete(oldest)
            break
          }
        }
      }
      // Only a completed result has a result to augment; an error event is left
      // untouched (no after-on-error semantics are claimed).
      if (payload.status !== 'completed') return

      const result = payload.result
      if (result === null || typeof result !== 'object' || Array.isArray(result)) return

      const tool = typeof payload.tool === 'string' ? payload.tool : ''
      const sessionID = typeof payload.sessionID === 'string' ? payload.sessionID : ''
      const callID = typeof payload.id === 'string' ? payload.id : ''

      const extracted = extractText(result as V2ToolResult, tool)
      // Preserve meaningful non-text structured payloads (file/image/etc.) and
      // non-empty object-form text parts. Empty text-only content, whether an
      // array of text parts or a single object-form text part, must reach the
      // child-dispatch guard below instead of bypassing it.
      const resultContent = (result as V2ToolResult).content
      if (
        hasMeaningfulStructuredContent(resultContent) &&
        (extracted === null || extracted.text.trim() === '')
      ) {
        return
      }
      // Child-dispatch results with no text or structured payload are empty;
      // other tools with no text remain a no-op. The label set is the guard's
      // own set, so a label the guard handles cannot be dropped before the
      // guard sees it.
      if (extracted === null && !isChildDispatchTool(tool)) return
      const original = extracted === null ? { text: '', field: 'output' as TextField } : extracted

      const input = { tool, sessionID, callID, args: payload.input }
      const output: {
        output: string
        metadata?: Record<string, unknown>
      } = { output: original.text }

      await taskResultGuard(input, output)
      await sandbox(input, output)
      if (options.lean !== false) {
        if (tool === 'shell' || tool === 'bash') output.output = leanShellOutput(output.output)
        // A session that uses hashline tags reads again to get them.
        else if (tool === 'read' && readTags !== 'always' && !taggedSessions.has(sessionID)) {
          const note = unchangedRead.check(sessionID, payload.input, output.output)
          if (note !== undefined) output.output = note
        }
      }
      if (readTags === 'always' || (readTags === 'auto' && taggedSessions.has(sessionID))) {
        await readEnhancer(input, output)
      }

      // Per-edit deterministic lint check (biome/eslint/ruff/gofmt + JSON syntax):
      // runs single-file, scoped to lines modified vs HEAD, and surfaces new
      // violations inline so the specialist fixes them immediately.
      const lowerTool = tool.trim().toLowerCase()
      if (
        lowerTool === 'edit' ||
        lowerTool === 'write' ||
        lowerTool === 'hashline_edit' ||
        lowerTool === 'ast_rewrite'
      ) {
        const explicitCwd = typeof options.cwd === 'function' ? options.cwd() : options.cwd
        const baseCwd = explicitCwd ?? process.cwd()
        const rawArgs = (payload.input ?? {}) as Record<string, unknown>
        const rawPath =
          rawArgs.filePath ??
          rawArgs.file_path ??
          rawArgs.file ??
          (lowerTool === 'ast_rewrite' ? rawArgs.path : undefined)

        const candidateFiles: string[] = []
        if (lowerTool === 'ast_rewrite') {
          try {
            const parsedOut = JSON.parse(original.text) as { filesModified?: unknown }
            if (Array.isArray(parsedOut.filesModified)) {
              for (const f of parsedOut.filesModified) {
                if (typeof f === 'string' && f.trim()) candidateFiles.push(resolve(baseCwd, f))
              }
            }
          } catch {
            /* fallback to rawPath below */
          }
        }
        if (candidateFiles.length === 0 && typeof rawPath === 'string' && rawPath.trim()) {
          const absCandidate = resolve(baseCwd, rawPath)
          if (existsSync(absCandidate) && statSync(absCandidate).isFile()) {
            candidateFiles.push(absCandidate)
          }
        }

        for (const editedFile of candidateFiles.slice(0, 4)) {
          if (!existsSync(editedFile)) continue
          if (options.editLint !== false) {
            const rawLint = typeof options.editLint === 'object' ? options.editLint : {}
            const lintDiagnostic = await runPostEditLint(editedFile, {
              ...(explicitCwd !== undefined ? { cwd: explicitCwd } : {}),
              ...rawLint,
            })
            if (lintDiagnostic) {
              output.output = `${output.output}\n${lintDiagnostic}`
            }
          }
          if (options.editLsp !== false) {
            const rawLsp = typeof options.editLsp === 'object' ? options.editLsp : {}
            const lspDiagnostic = await runPostEditDiagnostics(editedFile, {
              ...(explicitCwd !== undefined ? { cwd: explicitCwd } : {}),
              ...rawLsp,
            })
            if (lspDiagnostic) {
              output.output = `${output.output}\n${lspDiagnostic}`
            }
          }
        }
      }

      const notice = repeatNotice(sessionID, tool, payload.input, original.text)
      if (notice !== undefined) output.output = `${output.output}\n\n${notice}`

      if (output.output !== original.text) {
        writeText(result as V2ToolResult, original.field, output.output, original.text, tool)
      }
      // Surface sandbox metadata onto the result (merge, never replace). It is
      // only present when the sandbox actually truncated something.
      if (output.metadata && Object.keys(output.metadata).length > 0) {
        ;(result as V2ToolResult).metadata = {
          ...((result as V2ToolResult).metadata as Record<string, unknown> | undefined),
          ...output.metadata,
        }
      }
    } catch {
      // Fail-safe: an unexpected shape must never break the tool result.
    }
  }
}

/**
 * Resolve a sandbox config from a V2 plugin's `ctx.options.context_sandbox`.
 * Exposed so `plugin.ts` resolves it the SAME way V1's config hook does,
 * rather than silently constructing defaults.
 */
export function resolveV2SandboxConfig(options: unknown): ContextSandboxConfig {
  const raw = (options as { context_sandbox?: unknown } | null | undefined)?.context_sandbox
  return resolveSandboxConfig(raw)
}
