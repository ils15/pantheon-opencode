/**
 * plan-texts.ts — What Deepwork writes for people, in the chosen language.
 *
 * Plan content (titles, tasks, questions) stays in the words the plan was
 * created with; only the frame around it follows the language.
 */

import type { UserLanguage } from '../user-language.ts'

const en = {
  defaultIntent: 'Structured Deepwork plan.',
  defaultDecision: 'Decision needed',
  defaultRisk: 'Risk not specified',
  recommended: '(Recommended)',

  openPlan: 'Open PLAN.md',
  openJson: 'Open plan.json',
  decisionsNeeded: (count: number) => `Decisions needed (${count})`,
  nextTask: 'Next task',
  phase: 'Phase',
  allDone: 'All tasks are done!',
  blocked: (count: number) =>
    `**Blocked**: ${count} ${count === 1 ? 'task' : 'tasks'} waiting for dependencies`,
  uncovered: (goals: string) => `**Goals without a task**: ${goals}`,
  noEvidenceCount: (count: number) =>
    `**No evidence**: ${count} done ${count === 1 ? 'task' : 'tasks'} with no proof recorded`,
  progress: (done: number, total: number, percent: number) =>
    `**Progress**: ${done}/${total} done (${percent}%)`,
  inProgress: (count: number) => `${count} in progress`,
  emptyDag: '(No tasks in the plan)',

  planId: 'Plan ID',
  createdAt: 'Created',
  updatedAt: 'Updated',
  intentHeading: 'Intent and goals',
  doneWhenHeading: 'Done when',
  goalTasks: (tasks: string) => `covered by ${tasks}`,
  goalUncovered: 'no task covers it yet',
  decisionsHeading: 'Plan decisions (needs you)',
  decisionsTable: '| ID | Question | Status | Chosen |',
  resolved: 'Resolved',
  pending: 'Pending',
  awaiting: '*(Waiting for a decision)*',
  dagHeading: 'Dependency graph (DAG)',
  tasksHeading: 'Tasks and acceptance criteria',
  agent: 'Agent',
  state: 'State',
  dependsOn: 'Depends on',
  covers: 'Covers',
  parallel: '**Parallel:** isolated in a worktree (`parallel_safe: true`)',
  description: 'Description',
  acceptance: 'Acceptance criteria (fail-first)',
  failsNow: 'fails before the implementation',
  evidence: 'Evidence',
  observed: 'seen by Pantheon',
  declared: 'declared by the agent',
  noEvidence: 'no evidence',
  result: 'Result',
  risksHeading: 'Risks and mitigations',
  mitigation: 'Mitigation',
  outOfScopeHeading: 'Out of scope',

  approve: (title: string, tasks: number) =>
    `Approve the Deepwork plan "${title}" (${tasks} ${tasks === 1 ? 'task' : 'tasks'})?`,
  approveOptions: [
    '(Recommended) Approve and start (Phase 1)',
    'Ask for changes or refine tasks',
    'Reject or cancel the plan',
  ],

  noPlans: 'No Deepwork plan found in .pantheon/deepwork/.',
  plansHeading: 'Deepwork plans available:',
  plansTable: '| Slug | Title | Progress | Updated |',
  planTasks: (done: number, total: number) => `${done}/${total} tasks`,
  slugRequired: (action: string) => `'slug' is required for the action '${action}'.`,
  paramRequired: (name: string, action: string) => `'${name}' is required for ${action}.`,
  planExists: (slug: string, done: number, total: number) =>
    `Deepwork plan '${slug}' already exists in .pantheon/deepwork/${slug}/plan.json ` +
    `(${done}/${total} tasks done). Use 'status' to inspect it, or pass force=true to overwrite it.`,
  planCreated: (title: string, slug: string) =>
    `Deepwork plan '${title}' created in \`.pantheon/deepwork/${slug}/\``,
  todoSync: '**TUI todo sync:** mirror the tasks by calling `todowrite` with:',
  approvalQuestion: 'Approval question (Gate 1):',
  planMissing: (slug: string) => `Deepwork plan '${slug}' not found.`,
  taskUpdated: (task: string, state: string) => `Task **[${task}]** is now \`${state}\`.`,
  taskCovers: (task: string, goals: string) => `Task **[${task}]** covers ${goals}.`,
  tasksAdded: (tasks: string) => `Added to the plan: ${tasks}.`,
  criterionVerified: (index: number, task: string, passed: boolean) =>
    `Acceptance criterion #${index} of task **[${task}]**: ${passed ? '✅ PASS' : '❌ FAIL'}.`,
  decisionResolved: (id: string, choice: string) => `Decision **[${id}]** resolved: "${choice}".`,
  stillOpen: (task: string, reasons: string) => `Task **[${task}]** is not done yet: ${reasons}`,
  reopened: (tasks: string) => `Started as pending because nothing proves they are done: ${tasks}.`,
  uncoveredAtStart: (goals: string) =>
    `Goals without a task: ${goals}. No task can start until each goal is covered: use ` +
    '`update_task` with `covers`, or `add_tasks`.',
}

export type PlanTexts = typeof en

const pt: PlanTexts = {
  defaultIntent: 'Plano de deepwork estruturado.',
  defaultDecision: 'Decisão necessária',
  defaultRisk: 'Risco não especificado',
  recommended: '(Recomendado)',

  openPlan: 'Abrir PLAN.md',
  openJson: 'Abrir plan.json',
  decisionsNeeded: (count) => `Decisões necessárias (${count})`,
  nextTask: 'Próxima tarefa',
  phase: 'Fase',
  allDone: 'Todas as tarefas foram concluídas!',
  blocked: (count) => `**Bloqueadas**: ${count} tarefa(s) aguardando dependências`,
  uncovered: (goals) => `**Objetivos sem tarefa**: ${goals}`,
  noEvidenceCount: (count) => `**Sem evidência**: ${count} tarefa(s) concluída(s) sem prova`,
  progress: (done, total, percent) => `**Progresso**: ${done}/${total} concluída(s) (${percent}%)`,
  inProgress: (count) => `${count} em andamento`,
  emptyDag: '(Sem tarefas no plano)',

  planId: 'ID do Plano',
  createdAt: 'Criado em',
  updatedAt: 'Atualizado em',
  intentHeading: 'Intenção & Objetivos',
  doneWhenHeading: 'Critérios de Conclusão (Done When)',
  goalTasks: (tasks) => `coberto por ${tasks}`,
  goalUncovered: 'nenhuma tarefa cobre ainda',
  decisionsHeading: 'Decisões do Plano (Needs You)',
  decisionsTable: '| ID | Pergunta | Status | Decisão Escolhida |',
  resolved: 'Resolvida',
  pending: 'Pendente',
  awaiting: '*(Aguardando decisão)*',
  dagHeading: 'Grafo de Dependências (DAG)',
  tasksHeading: 'Tarefas & Critérios de Aceite',
  agent: 'Agente Responsável',
  state: 'Estado',
  dependsOn: 'Depende de',
  covers: 'Cobre',
  parallel: '**Execução Paralela:** Isolado em worktree (`parallel_safe: true`)',
  description: 'Descrição',
  acceptance: 'Critérios de Aceite (Fail-First)',
  failsNow: 'falha antes da implementação',
  evidence: 'Evidência',
  observed: 'vista pelo Pantheon',
  declared: 'declarada pelo agente',
  noEvidence: 'sem evidência',
  result: 'Resultado',
  risksHeading: 'Riscos & Mitigações',
  mitigation: 'Mitigação',
  outOfScopeHeading: 'Fora de Escopo',

  approve: (title, tasks) => `Deseja aprovar o plano de Deepwork "${title}" (${tasks} tarefas)?`,
  approveOptions: [
    '(Recomendado) Aprovar e iniciar execução (Fase 1)',
    'Solicitar ajustes ou refinar tarefas',
    'Rejeitar / Cancelar plano',
  ],

  noPlans: 'Nenhum plano de Deepwork encontrado em .pantheon/deepwork/.',
  plansHeading: 'Planos de Deepwork Disponíveis:',
  plansTable: '| Slug | Título | Progresso | Atualizado em |',
  planTasks: (done, total) => `${done}/${total} tarefas`,
  slugRequired: (action) => `O parâmetro 'slug' é obrigatório para a ação '${action}'.`,
  paramRequired: (name, action) => `Parâmetro '${name}' obrigatório para ${action}.`,
  planExists: (slug, done, total) =>
    `Plano de Deepwork '${slug}' já existe em .pantheon/deepwork/${slug}/plan.json ` +
    `(${done}/${total} tarefas concluídas). Use 'status' para inspecionar ou passe force=true explicitamente para sobrescrever.`,
  planCreated: (title, slug) =>
    `Plano de Deepwork '${title}' inicializado com sucesso em \`.pantheon/deepwork/${slug}/\``,
  todoSync: '**TUI Todo Sync:** Espelhe as tarefas chamando `todowrite` com:',
  approvalQuestion: 'Pergunta de Aprovação Nativa (Gate 1):',
  planMissing: (slug) => `Plano de Deepwork '${slug}' não encontrado.`,
  taskUpdated: (task, state) => `Tarefa **[${task}]** atualizada para \`${state}\`.`,
  taskCovers: (task, goals) => `Tarefa **[${task}]** cobre ${goals}.`,
  tasksAdded: (tasks) => `Incluídas no plano: ${tasks}.`,
  criterionVerified: (index, task, passed) =>
    `Critério de aceite #${index} da tarefa **[${task}]** verificado: ${passed ? '✅ PASS' : '❌ FAIL'}.`,
  decisionResolved: (id, choice) => `Decisão **[${id}]** resolvida com a opção: "${choice}".`,
  stillOpen: (task, reasons) => `A tarefa **[${task}]** ainda não está concluída: ${reasons}`,
  reopened: (tasks) => `Começam pendentes, porque nada prova que estão concluídas: ${tasks}.`,
  uncoveredAtStart: (goals) =>
    `Objetivos sem tarefa: ${goals}. Nenhuma tarefa começa enquanto houver objetivo sem ` +
    'cobertura: use `update_task` com `covers`, ou `add_tasks`.',
}

export function planTexts(language: UserLanguage): PlanTexts {
  return language === 'pt-BR' ? pt : en
}
