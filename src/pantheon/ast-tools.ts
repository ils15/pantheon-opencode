/**
 * Structural AST Search & Rewrite Tools (`ast_search`, `ast_rewrite`).
 *
 * Zero external runtime dependencies: tokenizes TS/JS/Python/Go/Rust files
 * ignoring comments so metavariable patterns (`$NAME`, `$$$ARGS`) match
 * real syntax structures rather than raw regex text.
 *
 * Security & guardrails:
 *   - Confined to the active workspace root (`resolveSafeToolPath`).
 *   - `ast_rewrite` validates replacements with `evaluateEditGuardrail` so
 *     suppression shortcuts (`ts-ignore`, `eslint-disable`, etc.) are blocked.
 */

import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { evaluateEditGuardrail } from './edit-guardrails.ts'
import type { EditPermissionGate } from './host-edit-permission.ts'
import { createHostBreaks, listSourceFiles, MAX_SOURCE_BYTES, plainFile } from './source-files.ts'
import { resolveSafeToolPath, resolveToolCwd } from './tool-context.ts'
import type { PantheonToolDef, PantheonToolResult } from './tools.ts'
import { decodeUtf8 } from './utf8-file.ts'

interface Token {
  readonly kind: 'ident' | 'number' | 'string' | 'punct' | 'meta'
  readonly text: string
  readonly start: number
  readonly end: number
}

const SUPPORTED_EXTS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.java',
])

const OPEN_DELIMS: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
const CLOSE_DELIMS = new Set([')', ']', '}'])

/** Line and column of `offset`, both from 1. */
function placeOf(source: string, offset: number): { line: number; column: number } {
  let line = 1
  let start = 0
  for (let at = source.indexOf('\n'); at !== -1 && at < offset; at = source.indexOf('\n', start)) {
    line += 1
    start = at + 1
  }
  return { line, column: offset - start + 1 }
}

function tokenizeCode(source: string, ext: string, isPattern = false): Token[] {
  const tokens: Token[] = []
  const python = ext === '.py'
  const n = source.length
  let i = 0

  const push = (kind: Token['kind'], start: number, end: number) => {
    tokens.push({ kind, text: source.slice(start, end), start, end })
  }

  while (i < n) {
    const ch = source[i] ?? ''
    const next = source[i + 1] ?? ''

    if (/\s/.test(ch)) {
      i += 1
      continue
    }

    // Comments (always skipped so patterns never hit comments)
    if (!python && ch === '/' && next === '/') {
      const nl = source.indexOf('\n', i + 2)
      i = nl < 0 ? n : nl + 1
      continue
    }
    if (!python && ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      i = end < 0 ? n : end + 2
      continue
    }
    if (python && ch === '#') {
      const nl = source.indexOf('\n', i + 1)
      i = nl < 0 ? n : nl + 1
      continue
    }

    // Quoted strings & backticks
    if (python && (source.startsWith('"""', i) || source.startsWith("'''", i))) {
      const start = i
      const end = source.indexOf(source.slice(i, i + 3), i + 3)
      i = end < 0 ? n : end + 3
      push('string', start, i)
      continue
    }
    const lifetime =
      ext === '.rs' && ch === "'" && /^'[A-Za-z_]\w*(?!')/.test(source.slice(i, i + 40))
    if (!lifetime && (ch === '"' || ch === "'" || ch === '`')) {
      const quote = ch
      const start = i
      // A quote inside a regular expression opens no string: the end of the line closes it.
      const oneLine = ch !== '`' && ext !== '.rs'
      i += 1
      while (i < n) {
        if (source[i] === '\\') {
          i += 2
          continue
        }
        if (oneLine && source[i] === '\n') break
        if (source[i] === quote) {
          i += 1
          break
        }
        i += 1
      }
      push('string', start, i)
      continue
    }

    // Metavariables in patterns ($VAR or $$$ARGS)
    if (isPattern && ch === '$') {
      const start = i
      const metaMatch = /^(\${1,3}[A-Za-z_][A-Za-z0-9_]*)/.exec(source.slice(i))
      if (metaMatch?.[1]) {
        i += metaMatch[1].length
        push('meta', start, i)
        continue
      }
    }

    // Identifiers
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i
      i += 1
      while (i < n && /[A-Za-z0-9_$]/.test(source[i] ?? '')) i += 1
      push('ident', start, i)
      continue
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      const start = i
      i += 1
      while (i < n && /[0-9A-Za-z_.]/.test(source[i] ?? '')) i += 1
      push('number', start, i)
      continue
    }

    // Multi-char operators or single punctuation
    const two = source.slice(i, i + 2)
    const three = source.slice(i, i + 3)
    if (three === '===' || three === '!==' || three === '...') {
      push('punct', i, i + 3)
      i += 3
      continue
    }
    if (['==', '!=', '<=', '>=', '=>', '&&', '||', '::', '->'].includes(two)) {
      push('punct', i, i + 2)
      i += 2
      continue
    }
    push('punct', i, i + 1)
    i += 1
  }

  return tokens
}

function matchTokensAt(
  code: string,
  codeTokens: readonly Token[],
  startIdx: number,
  patTokens: readonly Token[],
): { endIdx: number; captures: Record<string, string> } | null {
  const captures: Record<string, string> = {}

  const step = (ci: number, pi: number): number | null => {
    if (pi >= patTokens.length) return ci
    const pat = patTokens[pi]
    if (!pat) return null

    if (pat.kind === 'meta') {
      const isMulti = pat.text.startsWith('$$$')
      const varName = pat.text

      if (isMulti) {
        const stopTok = patTokens[pi + 1]
        let depth = 0
        let scan = ci
        const startOffset = codeTokens[ci]?.start
        while (scan <= codeTokens.length) {
          if (depth === 0) {
            const matchedAfter = step(scan, pi + 1)
            if (matchedAfter !== null) {
              const endOffset = scan > ci ? codeTokens[scan - 1]?.end : startOffset
              const raw =
                startOffset !== undefined && endOffset !== undefined
                  ? code.slice(startOffset, endOffset)
                  : ''
              if (!(varName in captures) || captures[varName] === raw) {
                captures[varName] = raw
                return matchedAfter
              }
            }
          }
          const cur = codeTokens[scan]
          if (!cur) break
          if (cur.text in OPEN_DELIMS) depth += 1
          else if (CLOSE_DELIMS.has(cur.text)) {
            if (depth === 0) break
            depth -= 1
          } else if (stopTok && depth === 0 && cur.text === stopTok.text && scan > ci) {
            // Let next iteration try closing before stopTok
          }
          scan += 1
        }
        return null
      }

      // Single metavariable $X: match single token or balanced call/member chain
      const cur = codeTokens[ci]
      if (!cur || CLOSE_DELIMS.has(cur.text)) return null
      let endTokenIdx = ci + 1
      if (cur.text in OPEN_DELIMS) {
        let depth = 1
        while (endTokenIdx < codeTokens.length && depth > 0) {
          const t = codeTokens[endTokenIdx]
          if (!t) break
          if (t.text in OPEN_DELIMS) depth += 1
          else if (CLOSE_DELIMS.has(t.text)) depth -= 1
          endTokenIdx += 1
        }
        if (depth !== 0) return null
      } else {
        while (
          endTokenIdx < codeTokens.length &&
          (codeTokens[endTokenIdx]?.text === '.' || codeTokens[endTokenIdx]?.text === '(')
        ) {
          if (codeTokens[endTokenIdx]?.text === '.') {
            if (endTokenIdx + 1 >= codeTokens.length) break
            endTokenIdx += 2
          } else {
            let depth = 1
            endTokenIdx += 1
            while (endTokenIdx < codeTokens.length && depth > 0) {
              const t = codeTokens[endTokenIdx]
              if (!t) break
              if (t.text in OPEN_DELIMS) depth += 1
              else if (CLOSE_DELIMS.has(t.text)) depth -= 1
              endTokenIdx += 1
            }
          }
        }
      }

      const raw = code.slice(cur.start, codeTokens[endTokenIdx - 1]?.end ?? cur.end)
      const prev = captures[varName]
      if (prev !== undefined && prev !== raw) return null
      captures[varName] = raw
      const res = step(endTokenIdx, pi + 1)
      if (res === null && prev === undefined) delete captures[varName]
      return res
    }

    const cur = codeTokens[ci]
    if (!cur || cur.text !== pat.text) return null
    return step(ci + 1, pi + 1)
  }

  const endIdx = step(startIdx, 0)
  return endIdx !== null ? { endIdx, captures } : null
}

/** A pattern read once per language, with the words a file must hold to be worth reading. */
type PatternReader = (ext: string) => { tokens: readonly Token[]; words: readonly string[] }

function readPattern(pattern: string): PatternReader {
  const read = new Map<string, ReturnType<PatternReader>>()
  return (ext) => {
    let found = read.get(ext)
    if (!found) {
      const tokens = tokenizeCode(pattern, ext, true)
      const words = tokens.filter((token) => token.kind !== 'meta').map((token) => token.text)
      found = { tokens, words: [...new Set(words)].sort((a, b) => b.length - a.length) }
      read.set(ext, found)
    }
    return found
  }
}

interface SearchScope {
  readonly root: string
  /** Relative to the root. */
  readonly files: readonly string[]
  readonly truncated: boolean
}

async function filesToSearch(
  context: unknown,
  fallbackDir: string | undefined,
  path: unknown,
): Promise<SearchScope> {
  const root = realpathSync(resolveToolCwd(context, fallbackDir))
  const asked = typeof path === 'string' && path.trim() ? path.trim() : '.'
  const scope = relative(root, resolveSafeToolPath(root, asked)).replace(/\\/g, '/') || '.'
  return { root, ...(await listSourceFiles(root, scope, SUPPORTED_EXTS)) }
}

interface AstMatchSpan {
  readonly file: string
  readonly line: number
  readonly column: number
  readonly startOffset: number
  readonly endOffset: number
  readonly match: string
  readonly captures: Record<string, string>
}

function findAstMatchesInFile(
  root: string,
  relFile: string,
  pattern: PatternReader,
): AstMatchSpan[] {
  const absFile = join(root, relFile)
  const found = plainFile(absFile)
  if (!found || found.size > MAX_SOURCE_BYTES) return []
  const ext = extname(relFile).toLowerCase()
  const { tokens: patTokens, words } = pattern(ext)
  if (patTokens.length === 0) return []
  const source = readFileSync(absFile, 'utf8')
  if (!words.every((word) => source.includes(word))) return []
  const codeTokens = tokenizeCode(source, ext)
  const matches: AstMatchSpan[] = []

  let idx = 0
  while (idx < codeTokens.length) {
    const firstPat = patTokens[0]
    const cur = codeTokens[idx]
    if (!firstPat || !cur) break
    if (firstPat.kind !== 'meta' && cur.text !== firstPat.text) {
      idx += 1
      continue
    }
    const found = matchTokensAt(source, codeTokens, idx, patTokens)
    if (!found) {
      idx += 1
      continue
    }
    const firstTok = codeTokens[idx]
    const lastTok = codeTokens[found.endIdx - 1] ?? firstTok
    if (firstTok && lastTok && found.endIdx > idx) {
      matches.push({
        file: relFile,
        ...placeOf(source, firstTok.start),
        startOffset: firstTok.start,
        endOffset: lastTok.end,
        match: source.slice(firstTok.start, lastTok.end),
        captures: found.captures,
      })
      idx = found.endIdx
    } else {
      idx += 1
    }
  }
  return matches
}

function substituteCaptures(template: string, captures: Record<string, string>): string {
  return template.replace(/\${1,3}[A-Za-z_][A-Za-z0-9_]*/g, (token) => captures[token] ?? token)
}

function jsonResult(payload: unknown): PantheonToolResult {
  return { output: JSON.stringify(payload) }
}

export function createAstTools(
  fallbackDir?: string,
  editPermission?: EditPermissionGate,
): PantheonToolDef[] {
  const astSearch: PantheonToolDef = {
    name: 'ast_search',
    description:
      'Search code using structural AST token patterns with metavariables ($VAR, $$$ARGS). ' +
      'Ignores comments and whitespace/formatting differences while staying confined to the workspace.',
    input: {
      type: 'object',
      additionalProperties: false,
      required: ['pattern'],
      properties: {
        pattern: {
          type: 'string',
          description: 'Structural code pattern, e.g. "console.log($$$ARGS)" or "if ($COND)"',
        },
        path: {
          type: 'string',
          description: 'Relative file or directory inside the workspace (default: ".")',
        },
        limit: {
          type: 'number',
          description: 'Maximum matches to return (default: 50, max: 200)',
        },
      },
    },
    output: {},
    execute: async (input, context) => {
      try {
        const pattern = typeof input.pattern === 'string' ? input.pattern.trim() : ''
        if (!pattern) return jsonResult({ ok: false, error: 'pattern is required' })
        const limit =
          typeof input.limit === 'number' && input.limit > 0
            ? Math.min(200, Math.floor(input.limit))
            : 50

        const { root, files, truncated } = await filesToSearch(context, fallbackDir, input.path)
        const read = readPattern(pattern)
        const pause = createHostBreaks()
        const matches: Array<Omit<AstMatchSpan, 'startOffset' | 'endOffset'>> = []
        let scannedFiles = 0
        for (const file of files) {
          await pause()
          scannedFiles += 1
          for (const { startOffset, endOffset, ...match } of findAstMatchesInFile(
            root,
            file,
            read,
          )) {
            matches.push(match)
          }
          if (matches.length >= limit) break
        }
        const more = truncated || scannedFiles < files.length || matches.length > limit
        const shown = matches.slice(0, limit)

        return jsonResult({
          ok: true,
          pattern,
          scannedFiles,
          total: shown.length,
          ...(more ? { more: true } : {}),
          matches: shown,
        })
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err)
        return jsonResult({ ok: false, error: message })
      }
    },
  }

  const astRewrite: PantheonToolDef = {
    name: 'ast_rewrite',
    description:
      'Structurally rewrite code matching an AST pattern ($VAR, $$$ARGS) to a replacement template. ' +
      'Supports dryRun preview, preserves surrounding code, and enforces Pantheon edit guardrails.',
    input: {
      type: 'object',
      additionalProperties: false,
      required: ['pattern', 'replacement'],
      properties: {
        pattern: { type: 'string', description: 'Structural AST pattern to match' },
        replacement: {
          type: 'string',
          description: 'Replacement template substituting captured metavariables',
        },
        path: {
          type: 'string',
          description: 'Relative file or directory inside the workspace (default: ".")',
        },
        dryRun: {
          type: 'boolean',
          description: 'Preview changes without writing files (default: false)',
        },
      },
    },
    output: {},
    execute: async (input, context) => {
      let denial: { error: unknown } | undefined
      try {
        const pattern = typeof input.pattern === 'string' ? input.pattern.trim() : ''
        const replacement = typeof input.replacement === 'string' ? input.replacement : ''
        if (!pattern) return jsonResult({ ok: false, error: 'pattern is required' })
        if (!replacement) return jsonResult({ ok: false, error: 'replacement is required' })

        const { root, files, truncated } = await filesToSearch(context, fallbackDir, input.path)
        const read = readPattern(pattern)
        const pause = createHostBreaks()
        const dryRun = input.dryRun === true

        const filesModified: string[] = []
        const skippedNotUtf8: string[] = []
        const previews: Array<{ file: string; line: number; before: string; after: string }> = []
        let totalReplacements = 0

        const targets: string[] = []
        for (const file of files) {
          await pause()
          if (findAstMatchesInFile(root, file, read).length > 0) targets.push(file)
        }
        const checked = targets.length > 0 ? targets : ['.']
        for (const file of checked) {
          const guardrail = evaluateEditGuardrail('ast_rewrite', {
            filePath: join(root, file),
            newString: replacement,
          })
          if (guardrail.allowed) continue
          return jsonResult({
            ok: false,
            error: guardrail.message ?? 'Edit blocked by Pantheon guardrail',
          })
        }
        // One request covers every file, before the first write, so a denial
        // never leaves a half-applied rewrite.
        if (!dryRun && editPermission !== undefined) {
          try {
            await editPermission(
              context,
              root,
              targets.map((file) => join(root, file)),
            )
          } catch (error: unknown) {
            denial = { error }
            throw error
          }
        }

        for (const rel of targets) {
          // Matched again after the approval: the file may have changed while
          // the host was waiting for an answer.
          const spans = findAstMatchesInFile(root, rel, read)
          if (spans.length === 0) continue

          const f = join(root, rel)
          const original = decodeUtf8(readFileSync(f))
          if (original === undefined) {
            skippedNotUtf8.push(rel)
            continue
          }
          let updated = ''
          let cursor = 0
          for (const span of spans) {
            const after = substituteCaptures(replacement, span.captures)
            updated += original.slice(cursor, span.startOffset) + after
            cursor = span.endOffset
            totalReplacements += 1
            if (previews.length < 30) {
              previews.push({ file: rel, line: span.line, before: span.match, after })
            }
          }
          updated += original.slice(cursor)

          if (!dryRun && updated !== original) {
            writeFileSync(f, updated, 'utf8')
          }
          if (updated !== original) filesModified.push(rel)
        }

        if (skippedNotUtf8.length > 0 && filesModified.length === 0) {
          return jsonResult({
            ok: false,
            error: `Nothing was modified: not valid UTF-8, and saving would corrupt: ${skippedNotUtf8.join(', ')}`,
            skippedNotUtf8,
          })
        }

        return jsonResult({
          ok: true,
          dryRun,
          pattern,
          replacements: totalReplacements,
          filesModified,
          ...(truncated ? { more: true } : {}),
          ...(skippedNotUtf8.length > 0 ? { skippedNotUtf8 } : {}),
          previews,
        })
      } catch (err: unknown) {
        if (denial !== undefined) throw denial.error
        const message = err instanceof Error ? err.message : String(err)
        return jsonResult({ ok: false, error: message })
      }
    },
  }

  return [astSearch, astRewrite]
}
