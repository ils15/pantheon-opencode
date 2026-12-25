/**
 * autonomy-state.ts — the Autonomy tab of the settings window.
 *
 * DECISION BUDGETS — monthly/per-decision USD caps persisted in the canonical
 * SQLite budget ledger (`~/.local/state/pantheon/decision-budget.sqlite`,
 * `user_caps` table, stored as integer USD micros). Never reads or mutates
 * `decision-router.json` (which enforces an exact 6-key fail-closed schema).
 *
 * The decision-gradiente (decide-solo → Jev → human) is DOCUMENTED here, not
 * enforced: J1 owns the risk axis, budgets own the money axis — this tab
 * shows where the thresholds sit today.
 *
 * Read-only live surface (F4): when the caller supplies a `schedules` load
 * (from `schedules-state.ts`), this builder appends the schedule group.
 */
import { lstatSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite'
import type { SettingsTab } from './pantheon-settings-state.ts'
import type { SchedulesLoad } from './schedules-state.ts'
import { I18N, t } from './settings-i18n.ts'

/** Max schedule rows rendered per live group (overflow reported in-row). */
export const AUTONOMY_LIVE_MAX_ROWS = 10

export interface DecisionBudgets {
  monthlyUsd: number
  perDecisionUsd: number
}

export const DEFAULT_DECISION_BUDGETS: DecisionBudgets = {
  monthlyUsd: 5,
  perDecisionUsd: 0.1,
}

/** Format USD compactly for a cycler cell ("$5", "$0.10"). */
export function formatUsd(value: number): string {
  return `$${value < 1 ? value.toFixed(2) : String(Math.round(value))}`
}

/** Build the USD step ladder used by the budget cyclers. */
export const MONTHLY_USD_CYCLE: readonly string[] = Object.freeze(
  [1, 2, 5, 10, 20, 50, 100].map((value) => formatUsd(value)),
)
export const PER_DECISION_USD_CYCLE: readonly string[] = Object.freeze(
  [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1].map((value) => formatUsd(value)),
)

/** Parse a staged USD cell back to a number; junk keeps the input. */
export function parseUsd(cell: string): number | null {
  const value = Number(cell.replace('$', ''))
  return Number.isFinite(value) && value > 0 ? value : null
}

const BUDGET_DB_FILENAME = 'decision-budget.sqlite'
const BUDGET_APPLICATION_ID = 0x50424c31
const BUDGET_SUPPORTED_VERSIONS = new Set([3, 4])
const MICROS_PER_USD = 1_000_000

export type BudgetWriteResult = { ok: true } | { ok: false; reason: string }

/** Resolve the canonical SQLite budget ledger path (`~/.local/state/pantheon/decision-budget.sqlite`). */
export function decisionBudgetDbPath(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const xdgStateHome = env.XDG_STATE_HOME
  const home = env.HOME && isAbsolute(env.HOME) ? env.HOME : homedir()
  const base =
    xdgStateHome && isAbsolute(xdgStateHome) ? xdgStateHome : join(home, '.local', 'state')
  return resolve(base, 'pantheon', BUDGET_DB_FILENAME)
}

function loadDatabaseSync(): typeof DatabaseSyncType {
  const req = typeof require === 'function' ? require : createRequire(import.meta.url)
  const { DatabaseSync } = req('node:sqlite') as typeof import('node:sqlite')
  return DatabaseSync
}

function hasSupportedBudgetSchema(db: DatabaseSyncType): boolean {
  const applicationId = (
    db.prepare('PRAGMA application_id').get() as { application_id?: number } | undefined
  )?.application_id
  const userVersion = (
    db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
  )?.user_version
  return (
    applicationId === BUDGET_APPLICATION_ID &&
    typeof userVersion === 'number' &&
    BUDGET_SUPPORTED_VERSIONS.has(userVersion)
  )
}

function usdToMicros(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null
  const micros = Math.round(value * MICROS_PER_USD)
  return Number.isSafeInteger(micros) && micros > 0 ? micros : null
}

/**
 * Read monthly/per-decision USD caps from the canonical SQLite budget ledger
 * (`decision-budget.sqlite`, `user_caps` table). Strictly read-only: never
 * creates or migrates the database, and never touches `decision-router.json`.
 */
export function readDecisionBudgets(
  env: Readonly<Record<string, string | undefined>> = process.env,
): DecisionBudgets {
  const fallback = { ...DEFAULT_DECISION_BUDGETS }
  const dbPath = decisionBudgetDbPath(env)
  try {
    const stat = lstatSync(dbPath)
    if (!stat.isFile() || stat.isSymbolicLink()) return fallback
  } catch {
    return fallback
  }
  let db: DatabaseSyncType | undefined
  try {
    const DatabaseSync = loadDatabaseSync()
    db = new DatabaseSync(dbPath, { readOnly: true })
    if (!hasSupportedBudgetSchema(db)) return fallback
    const row = db
      .prepare('SELECT monthly_cap_micros, per_decision_cap_micros FROM user_caps WHERE id = 1')
      .get() as
      | { monthly_cap_micros?: number | bigint; per_decision_cap_micros?: number | bigint }
      | undefined
    if (!row) return fallback
    const monthlyMicros = Number(row.monthly_cap_micros)
    const perDecisionMicros = Number(row.per_decision_cap_micros)
    return {
      monthlyUsd:
        Number.isFinite(monthlyMicros) && monthlyMicros > 0
          ? monthlyMicros / MICROS_PER_USD
          : fallback.monthlyUsd,
      perDecisionUsd:
        Number.isFinite(perDecisionMicros) && perDecisionMicros > 0
          ? perDecisionMicros / MICROS_PER_USD
          : fallback.perDecisionUsd,
    }
  } catch {
    return fallback
  } finally {
    try {
      db?.close()
    } catch {
      /* ignore close errors */
    }
  }
}

/**
 * Persist monthly/per-decision USD caps to the canonical SQLite budget ledger
 * (`decision-budget.sqlite`, `user_caps` table). Fails safely with a clear
 * reason if the ledger DB does not exist yet or cannot be written, and NEVER
 * touches `decision-router.json`.
 */
export function writeDecisionBudgets(
  budgets: DecisionBudgets,
  env: Readonly<Record<string, string | undefined>> = process.env,
): BudgetWriteResult {
  const monthlyCapMicros = usdToMicros(budgets.monthlyUsd)
  const perDecisionCapMicros = usdToMicros(budgets.perDecisionUsd)
  if (monthlyCapMicros === null || perDecisionCapMicros === null) {
    return { ok: false, reason: 'invalid USD budget cap' }
  }
  const dbPath = decisionBudgetDbPath(env)
  let stat: ReturnType<typeof lstatSync>
  try {
    stat = lstatSync(dbPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return {
        ok: false,
        reason: 'budget ledger not initialized — configure via `decision-router setup-model` first',
      }
    }
    return { ok: false, reason: 'budget ledger path is inaccessible' }
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) {
    return { ok: false, reason: 'budget ledger path is not a private regular file' }
  }
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
    return { ok: false, reason: 'budget ledger must be owned by the current user' }
  }
  let db: DatabaseSyncType | undefined
  try {
    const DatabaseSync = loadDatabaseSync()
    db = new DatabaseSync(dbPath)
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;')
    if (!hasSupportedBudgetSchema(db)) {
      return { ok: false, reason: 'budget ledger has an unsupported or incompatible schema' }
    }
    const timestamp = Date.now()
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare(
        `INSERT INTO user_caps (id, monthly_cap_micros, per_decision_cap_micros, updated_at_ms)
         VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET monthly_cap_micros = excluded.monthly_cap_micros,
                                       per_decision_cap_micros = excluded.per_decision_cap_micros,
                                       updated_at_ms = excluded.updated_at_ms`,
      ).run(monthlyCapMicros, perDecisionCapMicros, timestamp)
      db.exec('COMMIT')
    } catch (txError) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* preserve original error */
      }
      throw txError
    }
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, reason: `budget ledger write failed (${message})` }
  } finally {
    try {
      db?.close()
    } catch {
      /* ignore close errors */
    }
  }
}

type AutonomyGroup = SettingsTab['groups'][number]

function buildSchedulesGroup(input: { schedules: SchedulesLoad; isPt: boolean }): AutonomyGroup {
  const lang = input.isPt ? 'pt-BR' : 'en'
  const { schedules } = input
  const rows: AutonomyGroup['rows'] = [
    {
      id: 'autonomy.schedules.summary',
      name: t(I18N.autonomy.schedulesName, lang),
      value: schedules.state === 'corrupt' ? '?' : `${schedules.totalSchedules}`,
      note:
        schedules.state === 'corrupt'
          ? input.isPt
            ? 'store corrompido — runner falha fechado, estado desconhecido (não vazio)'
            : 'store corrupt — runner fails closed, state unknown (not empty)'
          : input.isPt
            ? 'somente leitura — pausar/remover agendamentos chega em fase posterior'
            : 'read-only — pause/remove actions arrive in a later phase',
    },
  ]
  if (schedules.corruptCount > 0) {
    rows.push({
      id: 'autonomy.schedules.corrupt',
      name: t(I18N.autonomy.schedulesName, lang),
      value: t(I18N.autonomy.corruptValue, lang),
      note: schedules.error ?? 'schedules.json: corrupt',
    })
  }
  schedules.schedules.slice(0, AUTONOMY_LIVE_MAX_ROWS).forEach((schedule, index) => {
    const expr =
      schedule.cron !== undefined
        ? schedule.cron
        : schedule.intervalMs !== undefined
          ? `interval ${schedule.intervalMs}ms`
          : schedule.triggerEvents.length > 0
            ? schedule.triggerEvents.join(', ')
            : '—'
    const nextText =
      schedule.nextRunSource === 'host'
        ? t(I18N.autonomy.scheduledByHost, lang)
        : schedule.nextRunSource === 'runner'
          ? t(I18N.memoryPlaybooks.nextComputedByRunner, lang)
          : schedule.nextRunText
    const value =
      schedule.hostMirrored && schedule.enabled
        ? t(I18N.autonomy.mirroredValue, lang)
        : schedule.enabledText
    const mirrorNote =
      schedule.hostMirrored && schedule.enabled
        ? input.isPt
          ? ` · origem: espelhado em automação do host (${schedule.hostAutomationId ?? '?'}) · timer local ignorado (skipped_mirrored)`
          : ` · source: mirrored to host automation (${schedule.hostAutomationId ?? '?'}) · local timer skipped (skipped_mirrored)`
        : ''
    const rate =
      schedule.maxRunsPerWindow !== undefined
        ? ` · max ${schedule.maxRunsPerWindow}/${schedule.windowMs ?? '?'}ms`
        : ''
    rows.push({
      id: `autonomy.schedules.entry.${index}`,
      name: schedule.id,
      value,
      note: `${schedule.kind} · ${expr}${schedule.timezone ? ` · ${schedule.timezone}` : ''}${rate}${mirrorNote} · next: ${nextText} (${schedule.nextRunSource})`,
    })
  })
  const hiddenByBuilder = Math.max(0, schedules.schedules.length - AUTONOMY_LIVE_MAX_ROWS)
  if (hiddenByBuilder > 0 || schedules.overflowCount > 0) {
    rows.push({
      id: 'autonomy.schedules.overflow',
      name: t(I18N.autonomy.schedulesName, lang),
      value: `+${hiddenByBuilder + schedules.overflowCount}`,
      note: input.isPt
        ? `mais ${hiddenByBuilder + schedules.overflowCount} agendamento(s) não listado(s) aqui`
        : `+${hiddenByBuilder + schedules.overflowCount} more schedule(s) not listed here`,
    })
  }
  return { title: t(I18N.autonomy.groupSchedules, lang), rows }
}

export function buildAutonomyTab(input: {
  budgets: DecisionBudgets
  languagePref?: string | undefined
  schedules?: SchedulesLoad | undefined
}): SettingsTab {
  const isPt = input.languagePref === 'pt-BR'

  return {
    id: 'autonomy',
    title: isPt ? 'Autonomia' : 'Autonomy',
    groups: [
      {
        title: isPt ? 'Orçamentos de Decisão (Jev)' : 'Decision Budgets (Jev)',
        rows: [
          {
            id: 'autonomy.budget.monthly',
            name: isPt ? 'Teto Mensal (USD)' : 'Monthly Budget Cap',
            value: formatUsd(input.budgets.monthlyUsd),
            cycle: MONTHLY_USD_CYCLE,
            note: isPt
              ? 'teto mensal em USD para arbitragem do Jev'
              : 'monthly USD ceiling for gated arbitrator decisions',
          },
          {
            id: 'autonomy.budget.perDecision',
            name: isPt ? 'Teto por Consulta' : 'Per-Decision Cap',
            value: formatUsd(input.budgets.perDecisionUsd),
            cycle: PER_DECISION_USD_CYCLE,
            note: isPt
              ? 'teto de custo por decisão — acima disso é recusada'
              : 'price cap — gated decisions above this are refused',
          },
        ],
      },
      ...(input.schedules ? [buildSchedulesGroup({ schedules: input.schedules, isPt })] : []),
      {
        title: isPt
          ? 'Gradiente de Decisão (política de referência · governado por J1 e Orçamentos)'
          : 'Decision Gradient (reference policy · governed by J1 & Budgets)',
        rows: [
          {
            id: 'autonomy.gradient.solo',
            name: isPt ? 'Decisão solo' : 'Decide solo',
            value: isPt ? 'autônomo' : 'autonomous',
            note: isPt
              ? 'ações rotineiras de baixo risco · reversível sem travas (sem portão)'
              : 'reversible & low-risk edits, routine fixes (no gate)',
          },
          {
            id: 'autonomy.gradient.jev',
            name: isPt ? 'Decisão Jev' : 'Jev decides',
            value: isPt ? 'arbitrado' : 'arbitrated',
            note: isPt
              ? 'ambiguidade de tipos e rotas · configurado nos Tetos de Orçamento acima'
              : 'typed ambiguity & candidate ranking · configured via Budgets above',
          },
          {
            id: 'autonomy.gradient.human',
            name: isPt ? 'Aprovação humana' : 'Human decides',
            value: isPt ? 'revisão humana' : 'human review',
            note: isPt
              ? 'ações destrutivas e de alto risco · configurado no limiar do Portão J1'
              : 'high-risk & destructive operations · configured via J1 Gate',
          },
        ],
      },
    ],
  }
}
