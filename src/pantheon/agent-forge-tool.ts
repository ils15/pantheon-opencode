/**
 * Native On-Demand Specialist Agent Forge (`agent-forge-tool.ts`).
 *
 * Allows users and `@zeus` to keep the core Pantheon roster 100% polyglot and
 * language-agnostic while effortlessly forging custom, project-scoped domain
 * specialists in `<workspace>/.opencode/agents/<name>.md`.
 *
 * Capabilities:
 * - `create`: Generates a complete, schema-valid OpenCode 2.x agent definition
 *   (`.opencode/agents/<name>.md`) from a domain archetype (`backend`, `frontend`,
 *   `data`, `security`, `ml-pipeline`, `geospatial`, `custom`) with tailored
 *   permissions, stack conventions, and sub-10s test-slicing gates.
 * - `list`: Lists all custom project specialists in `.opencode/agents/`.
 * - `inspect`: Reads a custom project specialist definition.
 * - `remove`: Deletes a custom project specialist from `.opencode/agents/`.
 *
 * @module pantheon/agent-forge-tool
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { canonicalAgentName } from './agent-names.mjs'
import { PANTHEON_AGENTS } from './delegation-policy.ts'
import type { AgentForgePermissionGate } from './host-edit-permission.ts'
import { findInstalledSkill, scanInstalledSkills } from './skill-search-tool.ts'
import { detectRepositoryStacks } from './stack-detector.ts'
import { resolveToolCwd } from './tool-context.ts'
import type { PantheonToolDef, PantheonToolResult } from './tools.ts'

export type ForgeArchetype =
  'backend' | 'frontend' | 'data' | 'security' | 'ml-pipeline' | 'geospatial' | 'custom'

export type ForgeScope = 'project' | 'global'
export type ForgeReasoningEffort = 'low' | 'medium' | 'high'
export type ForgeMcpTools = Record<string, 'all' | string[]>

const VALID_ARCHETYPES: readonly ForgeArchetype[] = [
  'backend',
  'frontend',
  'data',
  'security',
  'ml-pipeline',
  'geospatial',
  'custom',
]
const VALID_SCOPES: readonly ForgeScope[] = ['project', 'global']
const VALID_REASONING_EFFORTS: readonly ForgeReasoningEffort[] = ['low', 'medium', 'high']

const SAFE_AGENT_NAME_RE = /^[a-z][a-z0-9-]{1,48}$/

function isValidAgentSlug(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    SAFE_AGENT_NAME_RE.test(value) &&
    !value.includes('..') &&
    !value.includes('/') &&
    !value.includes('\\')
  )
}

function resolveAgentsDir(workspaceDir: string, scope: ForgeScope = 'project'): string {
  const dir =
    scope === 'global'
      ? join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode', 'agents')
      : join(workspaceDir, '.opencode', 'agents')
  mkdirSync(dir, { recursive: true })
  return realpathSync(dir)
}

function formatAgentPath(scope: ForgeScope, agentsDir: string, fileName: string): string {
  return scope === 'global' ? join(agentsDir, fileName) : `.opencode/agents/${fileName}`
}

function resolveConfinedAgentFile(agentsDir: string, name: string): string {
  const filePath = resolve(agentsDir, `${name}.md`)
  const prefix = agentsDir.endsWith(sep) ? agentsDir : `${agentsDir}${sep}`
  if (!filePath.startsWith(prefix)) {
    throw new Error('Path traversal denied: agent file escapes .opencode/agents')
  }
  return filePath
}

function validateAndResolveSkills(
  rawSkills: unknown,
  cwd: string,
):
  | { readonly ok: true; readonly skills: string[] }
  | { readonly ok: false; readonly error: string; readonly unknownSkills?: string[] } {
  if (rawSkills === undefined) return { ok: true, skills: [] }
  if (!Array.isArray(rawSkills) || rawSkills.some((entry) => typeof entry !== 'string')) {
    return { ok: false, error: 'skills must be an array of skill ID strings' }
  }
  const requested = Array.from(new Set(rawSkills.map((s) => s.trim()).filter(Boolean)))
  if (requested.length === 0) return { ok: true, skills: [] }

  const installed = scanInstalledSkills(cwd)
  const resolved: string[] = []
  const unknownSkills: string[] = []
  for (const id of requested) {
    const record = findInstalledSkill(installed, id)
    if (!record) {
      unknownSkills.push(id)
    } else if (!resolved.includes(record.id)) {
      resolved.push(record.id)
    }
  }
  if (unknownSkills.length > 0) {
    return {
      ok: false,
      error: `Unknown skill ID(s): ${unknownSkills.join(', ')}. Use pantheon_skill_search to discover installed skills.`,
      unknownSkills,
    }
  }
  return { ok: true, skills: resolved }
}

function validateMcpTools(
  raw: unknown,
):
  | { readonly ok: true; readonly mcpTools?: ForgeMcpTools }
  | { readonly ok: false; readonly error: string } {
  if (raw === undefined) return { ok: true }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      error: 'mcpTools must be an object mapping server names to "all" or string[]',
    }
  }
  const normalized: ForgeMcpTools = {}
  for (const [rawServer, grant] of Object.entries(raw as Record<string, unknown>)) {
    const server = rawServer.trim()
    if (!server) {
      return { ok: false, error: 'mcpTools server name must be a non-empty string' }
    }
    if (grant === 'all') {
      normalized[server] = 'all'
    } else if (
      Array.isArray(grant) &&
      grant.every((item) => typeof item === 'string' && item.trim().length > 0)
    ) {
      normalized[server] = grant.map((item) => item.trim())
    } else {
      return {
        ok: false,
        error: `mcpTools["${server}"] must be "all" or a non-empty array of tool names`,
      }
    }
  }
  return { ok: true, mcpTools: normalized }
}

function buildAgentMarkdown(params: {
  name: string
  description: string
  archetype: ForgeArchetype
  stack: string[]
  readOnly: boolean
  testCommand: string
  conventions: string[]
  skills?: string[]
  reasoningEffort?: ForgeReasoningEffort
  mcpTools?: ForgeMcpTools
}): string {
  const {
    name,
    description,
    archetype,
    stack,
    readOnly,
    testCommand,
    conventions,
    skills = [],
    reasoningEffort,
    mcpTools,
  } = params
  const stackLine = stack.length > 0 ? stack.join(', ') : 'Polyglot project stack'
  const permEdit = readOnly ? 'deny' : 'allow'
  const permShell = readOnly ? 'deny' : 'allow'
  const roleKind = readOnly
    ? 'READ-ONLY ANALYSIS & AUDIT SPECIALIST'
    : 'DOMAIN IMPLEMENTATION SPECIALIST'

  const conventionBullets =
    conventions.length > 0
      ? conventions.map((c) => `- ${c}`).join('\n')
      : [
          `- Adapt idiomatic patterns to the active stack (${stackLine}).`,
          '- Follow strict TDD (RED -> GREEN -> REFACTOR) for behavioral changes.',
          '- Never introduce mock servers on real service ports; fail fast on missing dependencies.',
        ].join('\n')

  const mcpLines: string[] = []
  if (mcpTools && Object.keys(mcpTools).length > 0) {
    mcpLines.push('mcp_tools:')
    for (const [server, grant] of Object.entries(mcpTools)) {
      if (grant === 'all') {
        mcpLines.push(`  ${server}: all`)
      } else {
        mcpLines.push(`  ${server}: [${grant.map((t) => JSON.stringify(t)).join(', ')}]`)
      }
    }
  }

  const skillLines =
    skills.length === 0 ? ['skills: []'] : ['skills:', ...skills.map((s) => `  - ${s}`)]

  return [
    '---',
    `name: ${name}`,
    `description: ${JSON.stringify(description)}`,
    'mode: subagent',
    ...(reasoningEffort ? [`reasoning_effort: ${reasoningEffort}`] : []),
    `temperature: ${readOnly ? '0.1' : '0.2'}`,
    'permission:',
    '  read: allow',
    '  grep: allow',
    '  glob: allow',
    `  edit: ${permEdit}`,
    `  hashline_edit: ${permEdit}`,
    `  ast_rewrite: ${permEdit}`,
    `  bash: ${permShell}`,
    `  shell: ${permShell}`,
    `  execute: ${permShell}`,
    '  todowrite: allow',
    '  todoread: allow',
    '  subagent:',
    '    "*": deny',
    ...mcpLines,
    ...skillLines,
    '---',
    '',
    `# @${name} — ${description}`,
    '',
    `- **Archetype:** \`${archetype}\` (${roleKind})`,
    `- **Target Stack & Domain:** ${stackLine}`,
    `- **Default Verification Slice:** \`${testCommand}\``,
    '',
    '## Role & Execution Boundaries',
    '',
    readOnly
      ? 'You are a **READ-ONLY** domain specialist. Inspect files, analyze patterns, and return structured findings with file:line references. Never modify files or run mutating commands.'
      : 'You are a **bounded domain implementer**. Inspect relevant files directly, apply surgical edits using `hashline_edit` or `edit`, and verify every change using the narrowest test slice (<10s).',
    '',
    '## Domain Conventions & Quality Gates',
    '',
    conventionBullets,
    '',
    '## Strict Test Slicing & Return Contract',
    '',
    `- Run only the targeted slice (\`${testCommand}\`); never run unconstrained full-repository suites during iterative loops.`,
    '- End with: `Result:` done, partial or blocked; `Changed:` one line per file; `Checked:` each "Done when" with its command and result; `Not checked:`; `decisions_needed:` or none.',
    '',
  ].join('\n')
}

function jsonResult(payload: unknown): PantheonToolResult {
  return { output: JSON.stringify(payload) }
}

export function createAgentForgeTool(
  fallbackDir?: string,
  permission?: AgentForgePermissionGate,
): PantheonToolDef {
  return {
    name: 'pantheon_agent_forge',
    description:
      'Create, list, inspect, or remove custom project-scoped domain specialist agents in .opencode/agents/<name>.md. Always list first; when a project needs deep stack-specific conventions beyond the agnostic canonical roster, proactively use the question tool to ask before creating.',
    input: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['create', 'list', 'inspect', 'remove', 'detect_stack'],
          description: 'Forge operation to execute',
        },
        name: {
          type: 'string',
          description: 'Lowercase kebab-case agent identifier (e.g. rust-embedded, prisma-dba)',
        },
        description: {
          type: 'string',
          description: 'One-line role summary used for routing and @mention discovery',
        },
        archetype: {
          type: 'string',
          enum: ['backend', 'frontend', 'data', 'security', 'ml-pipeline', 'geospatial', 'custom'],
          description: 'Base specialist template',
        },
        stack: {
          type: 'array',
          items: { type: 'string' },
          description: 'Technologies, frameworks, or domain libraries this specialist owns',
        },
        readOnly: {
          type: 'boolean',
          description:
            'When true, denies file edits and shell execution (investigation/audit only)',
        },
        testCommand: {
          type: 'string',
          description: 'Default targeted verification slice command (<10s)',
        },
        conventions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Domain-specific rules and invariants enforced by this agent',
        },
        allowOverrideCanonical: {
          type: 'boolean',
          description: 'Allow creating a project override for a built-in Pantheon agent name',
        },
        skills: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Installed skill IDs to attach (validated via pantheon_skill_search/scanInstalledSkills; unknown IDs are rejected)',
        },
        scope: {
          type: 'string',
          enum: ['project', 'global'],
          description:
            'project (default): <cwd>/.opencode/agents/<name>.md; global: ~/.config/opencode/agents/<name>.md',
        },
        overwrite: {
          type: 'boolean',
          description: 'Allow replacing an existing agent file on create (default false)',
        },
        reasoningEffort: {
          type: 'string',
          enum: ['low', 'medium', 'high'],
          description: 'Optional reasoning_effort frontmatter value',
        },
        mcpTools: {
          type: 'object',
          additionalProperties: {
            anyOf: [
              { type: 'string', enum: ['all'] },
              { type: 'array', items: { type: 'string' } },
            ],
          },
          description: 'Optional MCP grants: server name -> "all" or exact tool name list',
        },
      },
    },
    output: {},
    execute: async (input, context) => {
      let denial: { error: unknown } | undefined
      const authorize = async (path: string): Promise<void> => {
        try {
          await permission?.(context, path)
        } catch (error: unknown) {
          denial = { error }
          throw error
        }
      }
      try {
        const action = typeof input.action === 'string' ? input.action : 'list'
        const cwd = resolveToolCwd(context, fallbackDir)
        if (action === 'detect_stack') {
          const report = detectRepositoryStacks(cwd)
          return jsonResult({ ok: true, workspace: cwd, ...report })
        }

        let scope: ForgeScope = 'project'
        if (input.scope !== undefined) {
          if (
            typeof input.scope !== 'string' ||
            !VALID_SCOPES.includes(input.scope as ForgeScope)
          ) {
            return jsonResult({
              ok: false,
              error: `Invalid scope "${String(input.scope)}". Expected one of: ${VALID_SCOPES.join(', ')}`,
            })
          }
          scope = input.scope as ForgeScope
        }
        const agentsDir = resolveAgentsDir(cwd, scope)

        if (action === 'list') {
          const files = readdirSync(agentsDir)
            .filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
            .sort()
          const agents = files.map((file) => {
            const id = file.replace(/\.md$/, '')
            const raw = readFileSync(join(agentsDir, file), 'utf8')
            const descMatch = raw.match(/^description:\s*(.+)$/m)
            return {
              name: id,
              path: formatAgentPath(scope, agentsDir, file),
              description: descMatch?.[1]?.replace(/^["']|["']$/g, '') ?? '',
            }
          })
          return jsonResult({ ok: true, count: agents.length, agents })
        }

        const name = typeof input.name === 'string' ? input.name.trim().toLowerCase() : ''
        if (!isValidAgentSlug(name)) {
          return jsonResult({
            ok: false,
            error: 'name must be a lowercase kebab-case identifier (2..49 chars, [a-z0-9-])',
          })
        }

        const filePath = resolveConfinedAgentFile(agentsDir, name)

        if (action === 'inspect') {
          if (!existsSync(filePath)) {
            return jsonResult({ ok: false, error: 'agent_not_found', name })
          }
          return jsonResult({
            ok: true,
            name,
            path: formatAgentPath(scope, agentsDir, `${name}.md`),
            content: readFileSync(filePath, 'utf8'),
          })
        }

        if (action === 'remove') {
          if (!existsSync(filePath)) {
            return jsonResult({ ok: false, error: 'agent_not_found', name })
          }
          await authorize(formatAgentPath(scope, agentsDir, `${name}.md`))
          rmSync(filePath, { force: true })
          return jsonResult({ ok: true, removed: true, name })
        }

        if (action === 'create') {
          if (
            PANTHEON_AGENTS.has(canonicalAgentName(name)) &&
            input.allowOverrideCanonical !== true
          ) {
            return jsonResult({
              ok: false,
              error: `"${name}" is a canonical Pantheon agent. Pass allowOverrideCanonical: true only if you intentionally want a project-local override.`,
            })
          }
          const description =
            typeof input.description === 'string' && input.description.trim()
              ? input.description.trim()
              : `Custom ${name} specialist`
          let archetype: ForgeArchetype = 'custom'
          if (input.archetype !== undefined) {
            if (
              typeof input.archetype !== 'string' ||
              !VALID_ARCHETYPES.includes(input.archetype as ForgeArchetype)
            ) {
              return jsonResult({
                ok: false,
                error: `Invalid archetype "${String(input.archetype)}". Expected one of: ${VALID_ARCHETYPES.join(', ')}`,
              })
            }
            archetype = input.archetype as ForgeArchetype
          }
          let reasoningEffort: ForgeReasoningEffort | undefined
          if (input.reasoningEffort !== undefined) {
            if (
              typeof input.reasoningEffort !== 'string' ||
              !VALID_REASONING_EFFORTS.includes(input.reasoningEffort as ForgeReasoningEffort)
            ) {
              return jsonResult({
                ok: false,
                error: `Invalid reasoningEffort "${String(input.reasoningEffort)}". Expected one of: ${VALID_REASONING_EFFORTS.join(', ')}`,
              })
            }
            reasoningEffort = input.reasoningEffort as ForgeReasoningEffort
          }
          const skillsCheck = validateAndResolveSkills(input.skills, cwd)
          if (!skillsCheck.ok) {
            return jsonResult({
              ok: false,
              error: skillsCheck.error,
              ...(skillsCheck.unknownSkills ? { unknownSkills: skillsCheck.unknownSkills } : {}),
            })
          }
          const mcpCheck = validateMcpTools(input.mcpTools)
          if (!mcpCheck.ok) return jsonResult({ ok: false, error: mcpCheck.error })
          if (existsSync(filePath) && input.overwrite !== true) {
            return jsonResult({
              ok: false,
              error: `Agent "${name}" already exists at ${formatAgentPath(scope, agentsDir, `${name}.md`)}. Pass overwrite: true to replace it.`,
              exists: true,
            })
          }
          const readOnly =
            typeof input.readOnly === 'boolean'
              ? input.readOnly
              : archetype === 'security' || archetype === 'geospatial'
          const stack = Array.isArray(input.stack) ? input.stack.map(String) : []
          const testCommand =
            typeof input.testCommand === 'string' && input.testCommand.trim()
              ? input.testCommand.trim()
              : 'npm run test:slice'
          const conventions = Array.isArray(input.conventions) ? input.conventions.map(String) : []

          const markdown = buildAgentMarkdown({
            name,
            description,
            archetype,
            stack,
            readOnly,
            testCommand,
            conventions,
            skills: skillsCheck.skills,
            ...(reasoningEffort ? { reasoningEffort } : {}),
            ...(mcpCheck.mcpTools ? { mcpTools: mcpCheck.mcpTools } : {}),
          })
          await authorize(formatAgentPath(scope, agentsDir, `${name}.md`))
          // `wx` without overwrite: the file may have appeared while the user
          // was deciding.
          writeFileSync(filePath, markdown, {
            encoding: 'utf8',
            flag: input.overwrite === true ? 'w' : 'wx',
          })
          return jsonResult({
            ok: true,
            created: true,
            name,
            path: formatAgentPath(scope, agentsDir, `${name}.md`),
            scope,
            readOnly,
            archetype,
            skills: skillsCheck.skills,
          })
        }

        return jsonResult({ ok: false, error: `Unsupported action: ${action}` })
      } catch (err) {
        // The host needs its own error back to handle a rejection.
        if (denial !== undefined) throw denial.error
        return jsonResult({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    },
  }
}
