/**
 * cockpit-view-model.ts — wording and bar geometry of the cockpit (pure: no I/O, no JSX).
 *
 * The snapshot keeps raw states, tags and session ids. Everything a person reads
 * on screen goes through here, so each screen speaks one language and no raw
 * identifier leaks into a sentence.
 */

import type {
  CockpitAttentionItem,
  CockpitChildActivity,
  CockpitChildEntry,
  CockpitStepEntry,
  CockpitStepSummary,
} from './cockpit-state.ts'
import type { Mission } from './mission-state.ts'

const STEP_STATES: Readonly<Record<string, readonly [en: string, pt: string]>> = {
  done: ['done', 'pronta'],
  in_progress: ['in progress', 'em andamento'],
  pending: ['waiting', 'na fila'],
  blocked: ['blocked', 'bloqueada'],
  rolled_back: ['rolled back', 'revertida'],
  interrupted: ['interrupted', 'interrompida'],
  cancelled: ['cancelled', 'cancelada'],
}

const WORKER_STATES: Readonly<Record<string, readonly [en: string, pt: string]>> = {
  running: ['running', 'trabalhando'],
  completed: ['done', 'pronto'],
  failed: ['failed', 'falhou'],
  interrupted: ['interrupted', 'interrompido'],
  unknown: ['unknown', 'sem informação'],
}

const VERBS: Readonly<Record<string, readonly [en: string, pt: string]>> = {
  edit: ['editing', 'editando'],
  editing: ['editing', 'editando'],
  read: ['reading', 'lendo'],
  reading: ['reading', 'lendo'],
  bash: ['running a command', 'rodando um comando'],
  exec: ['running a command', 'rodando um comando'],
  code: ['searching code', 'buscando no código'],
  mem: ['using memory', 'usando a memória'],
  plan: ['planning', 'planejando'],
  todo: ['updating the list', 'atualizando a lista'],
  web: ['searching the web', 'buscando na web'],
  agnt: ['calling an agent', 'chamando um agente'],
  ask: ['asking you', 'perguntando a você'],
}

const pick = (pair: readonly [string, string] | undefined, isPt: boolean, raw: string): string =>
  pair ? pair[isPt ? 1 : 0] : raw

export const stepStateLabel = (state: string, isPt: boolean): string =>
  pick(STEP_STATES[state], isPt, state.replaceAll('_', ' '))

export const workerStateLabel = (state: string, isPt: boolean): string =>
  pick(WORKER_STATES[state], isPt, state)

/** `editando auth.ts, api.ts` — empty when the worker reports nothing. */
export function activityText(activity: CockpitChildActivity | undefined, isPt: boolean): string {
  if (!activity) return ''
  const files = (activity.files ?? []).filter(Boolean)
  const shown = files.slice(0, 2).join(', ')
  const extra = files.length > 2 ? ` +${files.length - 2}` : ''
  const raw = activity.verb ?? activity.tool ?? ''
  const verb = pick(VERBS[raw], isPt, raw)
  return [verb, `${shown}${extra}`].filter(Boolean).join(' ')
}

const MESSAGE_TAGS: Readonly<Record<string, readonly [en: string, pt: string]>> = {
  claim: ['took it', 'assumiu'],
  handoff: ['handed over', 'passou adiante'],
  question: ['asked', 'perguntou'],
  rebuttal: ['disagreed', 'discordou'],
  consensus: ['agreed', 'concordou'],
  deadlock: ['deadlock', 'impasse'],
  done: ['finished', 'terminou'],
  blocker: ['blocked', 'travou'],
  alert: ['alert', 'alerta'],
  note: ['note', 'recado'],
}

export const messageTagLabel = (tag: string | undefined, isPt: boolean): string =>
  tag ? (MESSAGE_TAGS[tag]?.[isPt ? 1 : 0] ?? tag) : ''

/** Codes the server writes. `gui/pages.js` carries the same table for the Desktop. */
export const REASONS: Readonly<Record<string, readonly [en: string, pt: string]>> = {
  conflicting_verdict: ['reviewers disagree', 'as revisões discordam'],
  dispatch_timeout: ['the worker did not start in time', 'o agente não começou a tempo'],
  intent_mismatch: ['the change differs from the request', 'a mudança difere do que foi pedido'],
  missing_evidence: ['the evidence is missing', 'faltam as evidências'],
  missing_verdict: ['the review is missing', 'falta a revisão'],
  missing_verification_evidence: ['nobody checked the result', 'ninguém verificou o resultado'],
  review_finding: ['the review found a problem', 'a revisão achou um problema'],
  stale_approval: ['the approval is out of date', 'a aprovação ficou desatualizada'],
  mission_paused: ['the mission is paused', 'a missão está pausada'],
  worker_limit: [
    'too many workers at once, waiting for a free slot',
    'muitos agentes ao mesmo tempo, esperando vaga',
  ],
  worker_depth: ['a worker cannot start another worker', 'um agente não pode chamar outro'],
  worker_cost_limit: ['the mission reached its cost ceiling', 'a missão chegou ao teto de custo'],
  owned_files_taken: ['another worker has these files', 'outro agente está com estes arquivos'],
}

/**
 * A reason is a code, sometimes with `: detail` after it (which files, whose).
 * A sentence written by an agent passes unchanged.
 */
export function reasonText(reason: string, isPt: boolean): string {
  const [, code, detail] = /^([a-z]+(?:_[a-z]+)+)(?:: (.+))?$/s.exec(reason) ?? []
  if (!code) return reason
  const words = pick(REASONS[code], isPt, code.replaceAll('_', ' '))
  return detail ? `${words}: ${detail}` : words
}

/** What happened, in words: the board tag, the leading mentions and the session id go away. */
export function attentionText(item: CockpitAttentionItem): string {
  return item.detail
    .replace(/^\s*\[[a-z]+\]\s*/i, '')
    .replace(/^(?:@[a-z0-9_-]+\s+)+/i, '')
    .replace(/\s*\([^()\s]+\)\s*$/, '')
    .trim()
}

export function attentionLabel(item: CockpitAttentionItem, isPt: boolean): string {
  switch (item.category) {
    case 'decision':
      return /permiss/i.test(item.title)
        ? isPt
          ? 'Permissão'
          : 'Permission'
        : isPt
          ? 'Decisão'
          : 'Decision'
    case 'failure':
      return isPt ? 'Falha' : 'Failure'
    case 'review':
      return isPt ? 'Revisão' : 'Review'
    case 'stuck':
      return isPt ? 'Parado' : 'Stuck'
    default:
      return isPt ? 'Cota' : 'Quota'
  }
}

/** How long the screen keeps saying that everything was stopped. */
const CANCEL_NOTICE_MS = 60_000

export interface MissionCounts {
  readonly running: number
  readonly open: number
}

/** Something is running or still to do, so there is something to pause or stop. */
export const hasLiveMission = (counts: MissionCounts): boolean =>
  counts.running > 0 || counts.open > 0

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** The question asked before everything stops. */
export function stopQuestion(counts: MissionCounts, isPt: boolean): string {
  const parts = [
    counts.running > 0
      ? isPt
        ? `para ${plural(counts.running, 'agente', 'agentes')}`
        : `stops ${plural(counts.running, 'agent', 'agents')}`
      : '',
    counts.open > 0
      ? isPt
        ? `cancela ${plural(counts.open, 'etapa', 'etapas')}`
        : `cancels ${plural(counts.open, 'step', 'steps')}`
      : '',
  ].filter(Boolean)
  const what = parts.join(isPt ? ' e ' : ' and ')
  return isPt
    ? `Parar tudo? Isso ${what}. Os arquivos já alterados ficam.`
    : `Stop everything? This ${what}. Files already changed stay.`
}

/** One sentence about a pause or a stop, or nothing when the work simply goes on. */
export function missionNotice(
  mission: Mission | undefined,
  counts: MissionCounts,
  now: number,
  isPt: boolean,
): string | undefined {
  if (mission?.cancel && !mission.cancel.doneAt) return isPt ? 'Parando tudo…' : 'Stopping…'
  if (mission?.paused) {
    const { running } = counts
    if (isPt) {
      return running > 0
        ? `Pausada. Nenhum agente novo começa; ${plural(running, 'ainda termina a etapa', 'ainda terminam a etapa')}.`
        : 'Pausada. Nenhum agente novo começa.'
    }
    return running > 0
      ? `Paused. No new agent starts; ${running} still finishing a step.`
      : 'Paused. No new agent starts.'
  }
  const last = mission?.journal.at(-1)
  if (last?.action === 'resumed' && now - Date.parse(last.at) < CANCEL_NOTICE_MS) {
    return isPt ? 'Retomada. Peça ao Zeus para continuar.' : 'Resumed. Ask Zeus to carry on.'
  }
  if (mission?.cancel?.doneAt && now - Date.parse(mission.cancel.doneAt) < CANCEL_NOTICE_MS) {
    return isPt
      ? 'Tudo parado. Os arquivos já alterados ficaram.'
      : 'Everything stopped. Files already changed stayed.'
  }
  return undefined
}

export interface BarSegment {
  readonly kind: 'done' | 'active' | 'blocked' | 'empty'
  readonly cells: number
}

/** Split `width` cells between the step states. A state with steps never rounds down to nothing. */
export function stepProgressSegments(summary: CockpitStepSummary, width: number): BarSegment[] {
  const counts = [
    ['done', summary.done],
    ['active', summary.inProgress],
    ['blocked', summary.blocked + summary.rolledBack + summary.interrupted],
    ['empty', summary.pending],
  ] as const
  const total = counts.reduce((sum, [, count]) => sum + count, 0)
  if (total === 0 || width <= 0) return [{ kind: 'empty', cells: Math.max(0, width) }]
  let left = width
  let waiting = counts.filter(([, count]) => count > 0).length
  const cells = counts.map(([kind, count]) => {
    if (count === 0) return { kind, cells: 0 }
    // One cell stays reserved for each state still to come.
    waiting -= 1
    const room = Math.max(0, left - waiting)
    const size = Math.min(room, Math.max(1, Math.round((count / total) * width)))
    left -= size
    return { kind, cells: size }
  })
  // Rounding leftovers go to the largest segment, so the bar always fills its width.
  if (left > 0) {
    const largest = cells.reduce((best, seg) => (seg.cells > best.cells ? seg : best))
    largest.cells += left
  }
  return cells.filter((seg) => seg.cells > 0)
}

export interface TimelineSpan {
  readonly before: number
  readonly length: number
  readonly after: number
}

/** Where a worker sits on a shared `width`-cell timeline. */
export function timelineSpan(
  row: Pick<CockpitChildEntry, 'startedAt' | 'updatedAt' | 'status'>,
  window: { readonly from: number; readonly to: number },
  width: number,
): TimelineSpan {
  const total = Math.max(1, window.to - window.from)
  const at = (ms: number) => Math.max(0, Math.min(1, (ms - window.from) / total)) * width
  const end = row.status === 'running' ? window.to : row.updatedAt
  const before = Math.min(width - 1, Math.floor(at(row.startedAt)))
  const length = Math.max(1, Math.min(width - before, Math.ceil(at(end)) - before))
  return { before, length, after: width - before - length }
}

const clock = (ms: number): string => {
  const date = new Date(ms)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(date.getHours())}:${two(date.getMinutes())}`
}

/** What is known about a step, in one sentence. Figures the host did not report are said to be missing. */
export function stepDetailText(step: CockpitStepEntry, isPt: boolean): string {
  const { tokensIn, tokensOut } = step
  const known = typeof tokensIn === 'number' || typeof tokensOut === 'number'
  const files = step.mutatedCount
  const attempts = step.verificationAttempts ?? 0
  const failures = step.verificationFailures ?? 0
  return [
    step.stepKey,
    isPt
      ? `${files} ${files === 1 ? 'arquivo alterado' : 'arquivos alterados'}`
      : `${files} ${files === 1 ? 'file' : 'files'} changed`,
    step.hops !== undefined
      ? isPt
        ? `${step.hops} ${step.hops === 1 ? 'envio' : 'envios'}`
        : `sent ${step.hops} ${step.hops === 1 ? 'time' : 'times'}`
      : '',
    step.agent ? (isPt ? `agente: ${step.agent}` : `agent: ${step.agent}`) : '',
    step.sessionID ? (isPt ? `sessão: ${step.sessionID}` : `session: ${step.sessionID}`) : '',
    ...(['requestedRoute', 'resolvedRoute', 'observedRoute'] as const).flatMap((key) => {
      const route = step[key]
      if (!route) return []
      const label =
        key === 'requestedRoute'
          ? isPt
            ? 'solicitada'
            : 'requested'
          : key === 'resolvedRoute'
            ? isPt
              ? 'resolvida'
              : 'resolved'
            : isPt
              ? 'observada'
              : 'observed'
      return [
        `${isPt ? 'rota' : 'route'} ${label}: ${route.providerID}/${route.id}${route.variant ? ` (${route.variant})` : ''}`,
      ]
    }),
    known
      ? isPt
        ? `tokens: ${tokensIn ?? '?'} de entrada, ${tokensOut ?? '?'} de saída`
        : `tokens: ${tokensIn ?? '?'} in, ${tokensOut ?? '?'} out`
      : (step.hops ?? 0) > 0
        ? isPt
          ? 'tokens não informados'
          : 'tokens not reported'
        : '',
    attempts > 0
      ? isPt
        ? `${attempts} conferências${failures > 0 ? `, ${failures} com falha` : ''}`
        : `${attempts} checks${failures > 0 ? `, ${failures} failed` : ''}`
      : '',
    typeof step.lastVerifiedAt === 'number'
      ? isPt
        ? `conferida às ${clock(step.lastVerifiedAt)}`
        : `checked at ${clock(step.lastVerifiedAt)}`
      : isPt
        ? 'ainda não conferida'
        : 'not checked yet',
    step.dependsOn && step.dependsOn.length > 0
      ? `${isPt ? 'depende de' : 'depends on'} ${step.dependsOn.join(', ')}`
      : '',
    step.blockedBy && step.blockedBy.length > 0
      ? `${isPt ? 'travada por' : 'blocked by'} ${step.blockedBy.join(', ')}`
      : '',
    step.receiptId ? `${isPt ? 'recibo' : 'receipt'} ${step.receiptId}` : '',
  ]
    .filter(Boolean)
    .join(', ')
}
