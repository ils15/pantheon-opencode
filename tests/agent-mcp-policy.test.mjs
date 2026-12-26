import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const agent = (name) =>
  readFileSync(fileURLToPath(new URL(`../src/agents/${name}.md`, import.meta.url)), 'utf8')
const AGENT_NAMES = [
  'zeus',
  'apollo',
  'athena',
  'themis',
  'brontes',
  'demeter',
  'iris',
  'aphrodite',
]

test('what costs a call is limited where it is used', () => {
  const flat = (name) => agent(name).replaceAll(/\s+/g, ' ')
  assert.match(flat('zeus'), /`vision_describe\(\{ path, prompt \}\)`, once/)
  assert.match(
    flat('aphrodite'),
    /call `vision_describe\(\{ path, prompt \}\)` once for that image/,
  )
  assert.match(flat('athena'), /`memory_search` once/)
  assert.match(flat('iris'), /Store only when the brief asks/)
})

test('no agent instructs always-on memory or persistence usage', () => {
  for (const name of AGENT_NAMES) {
    const text = agent(name)
    assert.ok(
      !/use\b[^.]{0,60}(memory|persistence|memory_store|context_save)[^.]{0,60}(whenever possible|as much as possible|sempre que possível)/i.test(
        text,
      ),
      `${name} must not instruct always-on MCP usage`,
    )
  }
})

test('the docs baseline section that justifies the policy exists', () => {
  const docs = readFileSync(fileURLToPath(new URL('../docs/mcp-tools.md', import.meta.url)), 'utf8')
  assert.ok(docs.includes('## Measured usage baseline'))
  assert.ok(docs.includes('bench/mcp-usage-audit.mjs'))
})
