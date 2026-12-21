#!/usr/bin/env node
/**
 * bench/bin/eval-offline.mjs — Offline validator & report generator for
 * Issue #585. Performs zero network access and zero paid inference.
 *
 * Usage:
 *   node bench/bin/eval-offline.mjs --input bench/fixtures/eval-585-simulated.json
 *     [--out-json <path>] [--out-md <path>]
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { buildEvalReport, renderEvalMarkdown } from '../lib/eval-collector.mjs'
import { validateSuiteSpec } from '../lib/eval-suite.mjs'
import { assertNoSecrets } from '../lib/redact.mjs'

function parseArgs(argv) {
  let input = null
  let outJson = null
  let outMd = null
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--input' && argv[i + 1]) input = argv[++i]
    else if (arg === '--out-json' && argv[i + 1]) outJson = argv[++i]
    else if (arg === '--out-md' && argv[i + 1]) outMd = argv[++i]
    else throw new Error(`unknown or incomplete argument: ${arg}`)
  }
  if (!input) {
    throw new Error('missing required --input <path>')
  }
  return { input, outJson, outMd }
}

function main() {
  let opts
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`eval-offline: ${err.message}`)
    console.error(
      'usage: node bench/bin/eval-offline.mjs --input <json> [--out-json <path>] [--out-md <path>]',
    )
    process.exit(2)
  }

  const suiteCheck = validateSuiteSpec()
  if (!suiteCheck.valid) {
    console.error(`eval-offline: invalid suite spec: ${suiteCheck.errors.join('; ')}`)
    process.exit(2)
  }

  const dataset = JSON.parse(readFileSync(resolve(opts.input), 'utf8'))
  const report = buildEvalReport(dataset)
  assertNoSecrets(report)

  const markdown = renderEvalMarkdown(report)
  assertNoSecrets({ markdown })

  if (opts.outJson) {
    const target = resolve(opts.outJson)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  }
  if (opts.outMd) {
    const target = resolve(opts.outMd)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, markdown, 'utf8')
  }
  if (!opts.outJson && !opts.outMd) {
    process.stdout.write(markdown)
  }
}

main()
