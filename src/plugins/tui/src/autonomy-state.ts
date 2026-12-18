/**
 * autonomy-state.ts — the Autonomy tab of the settings window.
 *
 * TUI-local copy doctrine. Two surfaces live here:
 *
 * 1. GOAL LOOP — the persisted-mission loop (Wave 3 mechanics) read/written
 *    to `options.goal_loop` in the user's opencode.json (the same V2 config
 *    copy the context pruner uses). Startup-applied: the runtime resolves it
 *    once at plugin setup, so saving requires an OpenCode restart — the tab
 *    says so.
 *
 * 2. DECISION BUDGETS — monthly/per-decision USD caps stored in
 *    decision-router.json's companion `decision-budget` semantics. The caps
 *    the CLI writes via setup-model flags; here they are read from the
 *    decision-router.json envelope extension `budget` (v2 superset — the
 *    exact-key validator tolerates it via the documented envelope) and
 *    applied live per gated call.
 *
 * The decision-gradiente (decide-solo → Jev → human) is DOCUMENTED here, not
 * enforced: J1 owns the risk axis, budgets own the money axis — this tab
 * shows where the thresholds sit today.
 *
 * Read-only live surfaces (F4): when the caller supplies `goals` /
 * `schedules` loads (from `goal-state.ts` / `schedules-state.ts`), this
 * builder appends persisted-goal and schedule groups. Config rows above
 * stay labeled as config; persisted fields are labeled persisted; the
 * runner's live in-memory timers are named as in-memory (never derived).
 */
import type { GoalsLoad } from './goal-state.ts'
import type { SettingsTab } from './pantheon-settings-state.ts'
import type { SchedulesLoad } from './schedules-state.ts'
import { I18N, t } from './settings-i18n.ts'

/** Max goal/schedule rows rendered per live group (overflow reported in-row). */
export const AUTONOMY_LIVE_MAX_ROWS = 10

export interface GoalLoopPrefs {
  enabled: boolean
  cooldownMs: number
  maxContinuations: number
}

export const DEFAULT_GOAL_LOOP_PREFS: GoalLoopPrefs = {
  enabled: false,
  cooldownMs: 5000,
  maxContinuations: 25,
}

export const GOAL_LOOP_ENABLED_CYCLE: readonly string[] = Object.freeze(['enabled', 'disabled'])

export const MAX_CONTINUATIONS_CYCLE: readonly string[] = Object.freeze([
  '10',
  '25',
  '50',
  '100',
  '200',
])

export const COOLDOWN_MS_CYCLE: readonly string[] = Object.freeze(['1000', '2000', '5000', '10000'])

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

type AutonomyGroup = SettingsTab['groups'][number]

function goalStatusLabel(statusText: string, isPt: boolean): string {
  if (!isPt) return statusText
  if (statusText === 'done') return 'concluída'
  if (statusText === 'in_progress') return 'em andamento'
  if (statusText === 'pending') return 'pendente'
  if (statusText === 'unknown') return 'desconhecido'
  return statusText
}

function buildGoalsGroup(input: {
  goals: GoalsLoad
  maxContinuations: number
  isPt: boolean
}): AutonomyGroup {
  const lang = input.isPt ? 'pt-BR' : 'en'
  const { goals } = input
  const rows: AutonomyGroup['rows'] = [
    {
      id: 'autonomy.goals.summary',
      name: t(I18N.autonomy.persistedGoalsName, lang),
      value: goals.state === 'empty' ? '0' : `${goals.goals.length}`,
      note:
        goals.state === 'empty'
          ? input.isPt
            ? 'nenhuma meta persistida em disco (.pantheon/goals) · metas manuais da memória ignoradas'
            : 'no persisted goals on disk (.pantheon/goals) · manual memory goals ignored'
          : input.isPt
            ? `${goals.totalGoalFiles} arquivo(s) GoalStore · ${goals.skippedManualCount} manual(is) ignorado(s) · valores acima são configuração`
            : `${goals.totalGoalFiles} GoalStore file(s) · ${goals.skippedManualCount} manual skipped · rows above are config values`,
    },
    {
      id: 'autonomy.goals.runner',
      name: t(I18N.autonomy.runnerLiveName, lang),
      value: t(I18N.autonomy.runnerLiveValue, lang),
      note: input.isPt
        ? 'timers e contadores ao vivo do runner ficam em memória e não são lidos — só campos persistidos (status, objective, continuationCount)'
        : 'runner live timers/counters are in-memory and not read — persisted fields only (status, objective, continuationCount)',
    },
  ]
  if (goals.corruptCount > 0) {
    rows.push({
      id: 'autonomy.goals.corrupt',
      name: t(I18N.autonomy.persistedGoalsName, lang),
      value: t(I18N.autonomy.corruptValue, lang),
      note: input.isPt
        ? `${goals.corruptCount} arquivo(s) de meta corrompido(s) — estado desconhecido, não vazio`
        : `${goals.corruptCount} corrupt goal file(s) — state unknown, not empty`,
    })
  }
  goals.goals.slice(0, AUTONOMY_LIVE_MAX_ROWS).forEach((goal, index) => {
    rows.push({
      id: `autonomy.goals.entry.${index}`,
      name: goal.sessionShort,
      value: goalStatusLabel(goal.statusText, input.isPt),
      note: `${goal.objectivePreview} · continuations ${goal.continuationCount}/${input.maxContinuations} (${input.isPt ? 'config' : 'config'}) · ${input.isPt ? 'persistido' : 'persisted'}`,
    })
  })
  const hiddenByBuilder = Math.max(0, goals.goals.length - AUTONOMY_LIVE_MAX_ROWS)
  if (hiddenByBuilder > 0 || goals.overflowCount > 0) {
    rows.push({
      id: 'autonomy.goals.overflow',
      name: t(I18N.autonomy.persistedGoalsName, lang),
      value: `+${hiddenByBuilder + goals.overflowCount}`,
      note: input.isPt
        ? `mais ${hiddenByBuilder + goals.overflowCount} meta(s) persistente(s) não listadas aqui`
        : `+${hiddenByBuilder + goals.overflowCount} more persisted goal(s) not listed here`,
    })
  }
  return { title: t(I18N.autonomy.groupGoalsPersisted, lang), rows }
}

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
  goalLoop: GoalLoopPrefs
  budgets: DecisionBudgets
  goalLoopRestartPending?: boolean | undefined
  languagePref?: string | undefined
  goals?: GoalsLoad | undefined
  schedules?: SchedulesLoad | undefined
}): SettingsTab {
  const isPt = input.languagePref === 'pt-BR'

  return {
    id: 'autonomy',
    title: isPt ? 'Autonomia' : 'Autonomy',
    groups: [
      {
        title: isPt
          ? 'Loop Contínuo (auto-continuação de sessões multi-turn)'
          : 'Auto-Continue Loop (multi-turn session auto-continuation)',
        rows: [
          {
            id: 'autonomy.goal_loop.enabled',
            name: isPt ? 'Loop Contínuo' : 'Auto-Continue Loop',
            value: input.goalLoop.enabled ? 'enabled' : 'disabled',
            cycle: GOAL_LOOP_ENABLED_CYCLE,
            note: isPt
              ? 'continua tarefas multi-turn quando a sessão fica ociosa' +
                (input.goalLoopRestartPending
                  ? ' · [!] reinício necessário para aplicar (restart)'
                  : ' · aplicado após reiniciar o OpenCode')
              : 'auto-continues multi-turn tasks when session goes idle' +
                (input.goalLoopRestartPending
                  ? ' · [!] restart required to apply'
                  : ' · applies after OpenCode restart'),
          },
          {
            id: 'autonomy.goal_loop.maxContinuations',
            name: isPt ? 'Limite continuações' : 'Max continuations',
            value: String(input.goalLoop.maxContinuations),
            cycle: MAX_CONTINUATIONS_CYCLE,
            note: isPt
              ? '1..200 — teto de segurança contra loops infinitos'
              : '1..200 — safety ceiling to prevent runaway tasks',
          },
          {
            id: 'autonomy.goal_loop.cooldownMs',
            name: isPt ? 'Pausa entre turnos (ms)' : 'Cooldown (ms)',
            value: String(input.goalLoop.cooldownMs),
            cycle: COOLDOWN_MS_CYCLE,
            note: isPt
              ? 'intervalo entre turnos autônomos (mín 1000ms)'
              : 'delay between autonomous turns (min 1000ms)',
          },
        ],
      },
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
      ...(input.goals
        ? [
            buildGoalsGroup({
              goals: input.goals,
              maxContinuations: input.goalLoop.maxContinuations,
              isPt,
            }),
          ]
        : []),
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
