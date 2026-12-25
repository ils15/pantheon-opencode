import { createComponent, createElement, createTextNode, effect, insert, insertNode, memo, mergeProps, setProp, spread, use, useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { execFile } from "node:child_process";
import { chmodSync, closeSync, copyFileSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Plugin } from "@opencode/plugin/tui";
import { ErrorBoundary, For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
// \0rolldown/runtime.js
var __require = /* #__PURE__ */ (() => createRequire(import.meta.url))();
// src/agent-names.ts
/**
* Mirror of `src/pantheon/agent-names.mjs`: the TUI ships without
* `src/pantheon`. `tests/pantheon/legacy-agent-name.test.ts` keeps them equal.
*/
const LEGACY_AGENT_NAMES = Object.freeze({ hermes: "brontes" });
function canonicalAgentName(name) {
	return Object.hasOwn(LEGACY_AGENT_NAMES, name) ? LEGACY_AGENT_NAMES[name] ?? name : name;
}
/** Copy of a map keyed by agent name with legacy keys converted; the current name wins. */
function canonicalAgentRecord(record) {
	const out = {};
	for (const [name, value] of Object.entries(record)) {
		const current = canonicalAgentName(name);
		if (current !== name && Object.hasOwn(record, current)) continue;
		out[current] = value;
	}
	return out;
}
Object.freeze([
	"auto",
	"pt-BR",
	"en"
]);
/**
* Resolve effective language: 'pt-BR' or 'en'.
* Defaults to 'pt-BR' if system locale contains 'pt', if Intl locale is pt,
* or if system timezone is Brazilian/Portuguese; otherwise 'en'.
*/
function resolveLanguage(preference = "auto", env = typeof process !== "undefined" ? process.env : void 0) {
	if (preference === "pt-BR") return "pt-BR";
	if (preference === "en") return "en";
	if (env) {
		if ((env.LC_ALL ?? env.LC_MESSAGES ?? env.LANG ?? env.LANGUAGE ?? "").toLowerCase().startsWith("pt")) return "pt-BR";
	}
	try {
		if ((typeof navigator !== "undefined" && typeof navigator.language === "string" ? navigator.language : "").toLowerCase().startsWith("pt")) return "pt-BR";
	} catch {}
	try {
		if (Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith("pt")) return "pt-BR";
	} catch {}
	try {
		const tz = (env?.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "").toLowerCase();
		if (tz.includes("sao_paulo") || tz.includes("brazil") || tz.includes("fortaleza") || tz.includes("recife") || tz.includes("manaus") || tz.includes("belem") || tz.includes("cuiaba") || tz.includes("campo_grande") || tz.includes("porto_velho") || tz.includes("rio_branco") || tz.includes("boa_vista") || tz.includes("maceio") || tz.includes("bahia") || tz.includes("noronha") || tz.includes("araguaina") || tz.includes("santarem") || tz.includes("lisbon") || tz.includes("madeira") || tz.includes("azores")) return "pt-BR";
	} catch {}
	return "en";
}
const I18N = {
	tabs: {
		decision: {
			en: "Decision (Jev)",
			pt: "Decisão (Jev)"
		},
		autonomy: {
			en: "Autonomy",
			pt: "Autonomia"
		},
		safety: {
			en: "Risk Filter (J1) — status",
			pt: "Filtro de Risco (J1) — status"
		},
		tui: {
			en: "TUI",
			pt: "TUI"
		}
	},
	decision: {
		groupRouter: {
			en: "Decision Router (Jev Assistant)",
			pt: "Assistente de Decisão (Jev)"
		},
		groupCredentials: {
			en: "Credentials (status only — values never enter the window)",
			pt: "Credenciais (apenas status — valores protegidos)"
		},
		routerName: {
			en: "Router (Decision Assistant)",
			pt: "Assistente Jev"
		},
		routerNote: {
			en: "applies live — enables intelligent route arbitration and candidate ranking",
			pt: "aplica em tempo real — motor de arbitragem inteligente e ranking de rotas"
		},
		modelName: {
			en: "Decision model",
			pt: "Modelo de Decisão"
		},
		modelNote: {
			en: "local routes on-device (free); auto/explicit pick a remote decision model",
			pt: "local decide no seu PC (grátis); auto/explícito usa modelo nuvem (OpenRouter)"
		},
		selectionModeName: {
			en: "Selection mode",
			pt: "Modo de operação"
		},
		selectionModeNote: {
			en: "local routes on-device; auto/explicit pick a remote decision model",
			pt: "local decide no dispositivo; auto/explícito usa modelo remoto"
		},
		egressName: {
			en: "Cloud API access (Egress)",
			pt: "Acesso à Nuvem (Egress)"
		},
		egressNoteGranted: {
			en: "granted = remote decision routes may call their gateway (budget-capped)",
			pt: "permitido = rotas remotas podem consultar a API (com limite de orçamento)"
		},
		egressNoteNotGranted: {
			en: "not granted = remote routes blocked; local heuristic decisions only",
			pt: "não permitido = chamadas remotas bloqueadas; apenas heurística local"
		},
		candidatesName: {
			en: "Active candidates",
			pt: "Candidatos ativos"
		}
	},
	autonomy: {
		groupBudgets: {
			en: "Decision budgets (applies live per gated call)",
			pt: "Orçamento Jev (teto financeiro de proteção)"
		},
		monthlyCapName: {
			en: "Monthly cap",
			pt: "Teto mensal (USD)"
		},
		monthlyCapNote: {
			en: "monthly USD ceiling for gated arbitrator decisions",
			pt: "teto mensal em dólares para decisões do assistente Jev"
		},
		perDecisionCapName: {
			en: "Per-decision cap",
			pt: "Teto por consulta (USD)"
		},
		perDecisionCapNote: {
			en: "price cap — gated decisions above this are refused",
			pt: "teto por decisão — consultas remotas que excederem são recusadas"
		},
		groupGradient: {
			en: "Decision gradient (reference policy · J1 owns the risk axis)",
			pt: "Níveis de Decisão & Segurança (Referência)"
		},
		soloName: {
			en: "Decide solo",
			pt: "Decisão direta"
		},
		soloNote: {
			en: "reversible & low-risk edits, routine fixes (no gate)",
			pt: "edições reversíveis e baixo risco, sem portão de bloqueio"
		},
		jevName: {
			en: "Jev decides",
			pt: "Decisão Jev"
		},
		jevNote: {
			en: "typed ambiguity & candidate ranking (budget-capped)",
			pt: "ambiguidade e ranking de skills com teto de orçamento"
		},
		humanName: {
			en: "Human decides",
			pt: "Aprovação humana"
		},
		humanNote: {
			en: "high-risk & destructive operations (J1 gate)",
			pt: "ações de alto risco e destrutivas (portão de segurança J1)"
		},
		groupSchedules: {
			en: "Schedules (read-only · .pantheon/schedules.json)",
			pt: "Agendamentos (somente leitura · .pantheon/schedules.json)"
		},
		schedulesName: {
			en: "Schedules",
			pt: "Agendamentos"
		},
		mirroredValue: {
			en: "mirrored to host automation",
			pt: "espelhado em automação do host"
		},
		scheduledByHost: {
			en: "scheduled by host",
			pt: "agendado pelo host"
		},
		corruptValue: {
			en: "corrupt",
			pt: "corrompido"
		}
	},
	memoryPlaybooks: {
		memoryTitle: {
			en: "Memory (read-only)",
			pt: "Memória (somente leitura)"
		},
		memoryMissing: {
			en: "No memory database yet (.pantheon/memory/memory.db missing).",
			pt: "Nenhum banco de memória ainda (.pantheon/memory/memory.db ausente)."
		},
		memoryCorrupt: {
			en: "Memory database corrupt — counts unknown, not empty",
			pt: "Banco de memória corrompido — contagens desconhecidas, não vazio"
		},
		memorySearchHint: {
			en: "Search: type in the / search above to query memory (FTS5, ≤20 hits).",
			pt: "Buscar: digite na busca / acima para consultar a memória (FTS5, ≤20 resultados)."
		},
		memoryNoHits: {
			en: "No memory hits for this search.",
			pt: "Nenhuma memória encontrada para esta busca."
		},
		playbooksTitle: {
			en: "Playbooks (read-only)",
			pt: "Playbooks (somente leitura)"
		},
		playbooksMissing: {
			en: "No playbooks yet (.pantheon/playbooks/ missing).",
			pt: "Nenhum playbook ainda (.pantheon/playbooks/ ausente)."
		},
		playbooksCorrupt: {
			en: "Playbook file(s) corrupt — listed below, content unknown",
			pt: "Playbook(s) corrompido(s) — listados abaixo, conteúdo desconhecido"
		},
		antiPatternSection: {
			en: "Anti-pattern playbooks (content excluded from excerpts):",
			pt: "Playbooks anti-pattern (conteúdo excluído dos excertos):"
		},
		nextComputedByRunner: {
			en: "next computed by runner",
			pt: "próxima calculada pelo runner"
		}
	},
	safety: {
		groupSafety: {
			en: "Safety & Risk Level (J1 Gate)",
			pt: "Nível de Proteção & Portão de Risco (J1)"
		},
		modeName: {
			en: "Protection mode",
			pt: "Modo de proteção"
		},
		thresholdName: {
			en: "Enforce threshold",
			pt: "Teto para bloqueio"
		},
		thresholdNote: {
			en: "deny at or above · 0..1 · default 0.8",
			pt: "bloqueia em ou acima de · 0..1 · padrão 0.8"
		},
		gateName: {
			en: "Safety gate",
			pt: "Portão de segurança"
		}
	},
	aboutCommands: {
		groupTitle: {
			en: "Commands & automation",
			pt: "Comandos & automação"
		},
		commandsName: {
			en: "Slash commands",
			pt: "Comandos slash"
		},
		commandsValue: {
			en: "{n} commands · {a} aliases",
			pt: "{n} comandos · {a} aliases"
		},
		workflowsName: {
			en: "Workflows",
			pt: "Workflows"
		},
		workflowsNoneValue: {
			en: "no manifests discovered",
			pt: "nenhum manifesto descoberto"
		},
		workflowsSummaryValue: {
			en: "{n} manifest(s) · {ok} structural-ok",
			pt: "{n} manifesto(s) · {ok} estrutural-ok"
		},
		workflowsStructuralNote: {
			en: "structural check only — full server validation runs in CI (check:workflows)",
			pt: "verificação estrutural apenas — validação completa do servidor roda no CI (check:workflows)"
		},
		workflowEntryValue: {
			en: "{stages} stages · {source}",
			pt: "{stages} estágios · {source}"
		},
		workflowSourceBuiltin: {
			en: "builtin",
			pt: "embutido"
		},
		workflowSourceProject: {
			en: "project",
			pt: "projeto"
		},
		workflowStructuralOkNote: {
			en: "structural-ok",
			pt: "estrutural-ok"
		},
		workflowInvalidNote: {
			en: "invalid structure",
			pt: "estrutura inválida"
		},
		workflowsOverflowValue: {
			en: "+{n} more not listed (cap 50)",
			pt: "+{n} mais não listados (limite 50)"
		},
		autosuggestName: {
			en: "Command autosuggest",
			pt: "Sugestão de comandos"
		},
		autosuggestEnabledValue: {
			en: "enabled",
			pt: "ativado"
		},
		autosuggestDisabledValue: {
			en: "disabled",
			pt: "desativado"
		},
		autosuggestUnknownValue: {
			en: "unknown in this process",
			pt: "desconhecido neste processo"
		},
		autosuggestNote: {
			en: "kill-switch env PANTHEON_COMMAND_AUTOSUGGEST (0/false/off/no disables)",
			pt: "env de desligamento PANTHEON_COMMAND_AUTOSUGGEST (0/false/off/no desativa)"
		},
		autosuggestUnknownNote: {
			en: "environment not readable in this process",
			pt: "ambiente não legível neste processo"
		},
		counterName: {
			en: "Usage counter",
			pt: "Contador de uso"
		},
		counterValue: {
			en: "in-memory only",
			pt: "apenas em memória"
		},
		counterNote: {
			en: "host-session scoped — not readable from the TUI; never persisted",
			pt: "escopo da sessão do host — não legível pela TUI; nunca persistido"
		}
	},
	cockpit: {
		attentionQueue: {
			en: "Attention Queue",
			pt: "Fila de Atenção"
		},
		noAttentionItems: {
			en: "  (no pending attention items)",
			pt: "  (nenhum item pendente de atenção)"
		},
		outcomeThreads: {
			en: "Outcome Threads (Goal -> Threads -> Workstreams)",
			pt: "Threads por Objetivo (Goal -> Threads -> Workstreams)"
		},
		noThreads: {
			en: "  (no board threads recorded yet)",
			pt: "  (nenhuma thread registrada no board ainda)"
		},
		workersGantt: {
			en: "Workers & Concurrency Gantt",
			pt: "Workers & Linha do Tempo Gantt"
		},
		noSubagents: {
			en: "No subagent delegations recorded in this session yet.",
			pt: "Nenhum subagente registrado nesta sessão ainda."
		},
		tokenMeter: {
			en: "Token Meter & Context",
			pt: "Medidor de Tokens & Contexto"
		},
		runtimeSurfaces: {
			en: "Runtime Surfaces & Health",
			pt: "Superfícies de Execução & Saúde"
		},
		stepLedgerTitle: {
			en: "Step-Ledger & Active Tasks",
			pt: "Step-Ledger & Tarefas Ativas"
		},
		eventStreamTitle: {
			en: "Semantic Event Stream",
			pt: "Fluxo de Eventos Semânticos"
		},
		generalGoal: {
			en: "General",
			pt: "Geral"
		},
		catDecision: {
			en: "DECISION",
			pt: "DECISÃO"
		},
		catFailure: {
			en: "FAILURE",
			pt: "FALHA"
		},
		catReview: {
			en: "REVIEW",
			pt: "REVISÃO"
		},
		catStuck: {
			en: "STUCK",
			pt: "TRAVADO"
		},
		catQuota: {
			en: "QUOTA",
			pt: "COTA"
		},
		interactionGraph: {
			en: "@mention Interaction Graph",
			pt: "Grafo de Interações (@mention)"
		},
		noInteractions: {
			en: "  (no @mention edges recorded yet)",
			pt: "  (nenhuma interação @mention registrada ainda)"
		},
		auditTitle: {
			en: "AUDIT",
			pt: "AUDITORIA"
		},
		approvalsTitle: {
			en: "Approvals",
			pt: "Aprovações"
		},
		noPendingApprovals: {
			en: "  ○ no pending approvals",
			pt: "  ○ nenhuma aprovação pendente"
		},
		policyReceiptsTitle: {
			en: "Policy & Jev receipts",
			pt: "Recibos de política & Jev"
		},
		noPolicyDecisions: {
			en: "  ○ no policy/Jev decision receipts recorded yet",
			pt: "  ○ nenhum recibo de decisão de política/Jev registrado ainda"
		},
		reviewVerdictsTitle: {
			en: "Review verdicts",
			pt: "Vereditos de revisão"
		},
		noReviewVerdicts: {
			en: "  ○ no review verdicts recorded yet",
			pt: "  ○ nenhum veredito de revisão registrado ainda"
		},
		summaryOnlyNoLens: {
			en: "summary only — no lens breakdown recorded",
			pt: "somente resumo — nenhuma análise por lente registrada"
		},
		auditReadOnlyNote: {
			en: "  (read-only — approve/reject via the chat approval flow)",
			pt: "  (somente leitura — aprove/rejeite pelo fluxo de aprovação no chat)"
		}
	}
};
/** Helper to get localized text */
function t(entry, lang) {
	return lang === "pt-BR" ? entry.pt : entry.en;
}
// src/sidebar-width.ts
const GRAPHEMES = new Intl.Segmenter(void 0, { granularity: "grapheme" });
/** A grapheme the host draws two cells wide: emoji presentation, an extended
*  pictograph (a bare `❤` counts too, exactly as the host's `emoji-regex`
*  does) and a regional-indicator pair (a flag). */
const EMOJI_GLYPH = /\p{Emoji_Presentation}|\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
/** VS16 asks for emoji presentation; without it `1` is one cell, with it the
*  keycap sequence is drawn as one two-cell glyph. */
const EMOJI_PRESENTATION_SELECTOR = "️";
/** Unicode default-ignorable code points carry no width of their own. */
const IGNORABLE_GLYPH = /^\p{Default_Ignorable_Code_Point}$/u;
/** East Asian Wide/Fullwidth ranges — two cells, never the ambiguous width
*  (the host measures ambiguous as narrow, so `▸`/`✓`/`—` stay one cell).
*  Generated from the host's own measurement (`string-width` over every code
*  point, emoji excluded), so this table can be regenerated verbatim when the
*  host upgrades its Unicode data instead of being hand-edited. */
const CELL_WIDE_RANGES = [
	[4352, 4446],
	[9001, 9002],
	[9776, 9783],
	[9866, 9871],
	[11904, 11929],
	[11931, 12019],
	[12032, 12245],
	[12272, 12335],
	[12337, 12348],
	[12350, 12350],
	[12353, 12438],
	[12441, 12543],
	[12549, 12591],
	[12593, 12643],
	[12645, 12686],
	[12688, 12773],
	[12783, 12830],
	[12832, 12871],
	[12880, 12950],
	[12952, 12952],
	[12954, 42124],
	[42128, 42182],
	[43360, 43388],
	[44032, 55203],
	[63744, 64255],
	[65040, 65049],
	[65072, 65106],
	[65108, 65126],
	[65128, 65131],
	[65281, 65376],
	[65504, 65510],
	[94176, 94180],
	[94192, 94198],
	[94208, 101594],
	[101631, 101664],
	[101760, 101874],
	[101888, 102801],
	[102816, 102866],
	[110576, 110579],
	[110581, 110587],
	[110589, 110590],
	[110592, 110888],
	[110898, 110898],
	[110928, 110930],
	[110933, 110933],
	[110948, 110952],
	[110960, 111355],
	[119552, 119638],
	[119648, 119670],
	[127488, 127488],
	[127504, 127513],
	[127515, 127534],
	[127536, 127537],
	[127547, 127547],
	[127552, 127560],
	[127584, 127589],
	[131072, 196605],
	[196608, 262141]
];
/** One code point the terminal draws no cell for: control characters, the
*  zero-width joiners/marks, combining marks and variation selectors. */
function isZeroWidthCodePoint(code, glyph) {
	if (code <= 31 || code >= 127 && code <= 159) return true;
	if (code >= 8203 && code <= 8207) return true;
	if (code === 65279) return true;
	if (code >= 768 && code <= 879) return true;
	if (code >= 6832 && code <= 6911) return true;
	if (code >= 7616 && code <= 7679) return true;
	if (code >= 8400 && code <= 8447) return true;
	if (code >= 65024 && code <= 65039) return true;
	if (code >= 65056 && code <= 65071) return true;
	if (code >= 917760 && code <= 917999) return true;
	if (code >= 55296 && code <= 57343) return true;
	return IGNORABLE_GLYPH.test(glyph);
}
function isWideCodePoint(code) {
	for (const [low, high] of CELL_WIDE_RANGES) {
		if (code < low) return false;
		if (code <= high) return true;
	}
	return false;
}
/** Cells one grapheme occupies. */
function graphemeWidth(segment) {
	if (EMOJI_GLYPH.test(segment)) return 2;
	if (segment.length > 1 && segment.includes(EMOJI_PRESENTATION_SELECTOR)) return 2;
	let width = 0;
	for (const glyph of segment) {
		const code = glyph.codePointAt(0) ?? 0;
		if (isZeroWidthCodePoint(code, glyph)) continue;
		width += isWideCodePoint(code) ? 2 : 1;
	}
	return width;
}
/** Terminal cells `value` occupies — the unit every column in this plugin is
*  measured in. Mirrors the host (that is how `@opentui/core` sizes a text
*  run): emoji count as two cells, East Asian Wide/Fullwidth as two, East
*  Asian Ambiguous as one, combining marks and variation selectors as none.
*  Pure. */
function cellWidth(value) {
	let width = 0;
	for (const { segment } of GRAPHEMES.segment(value)) width += graphemeWidth(segment);
	return width;
}
/** Clip `value` to at most `maxCells` terminal cells on grapheme boundaries,
*  appending `ellipsis` (default `'…'`) when truncated. Wide CJK/emoji glyphs
*  are never split. Pure. */
function clipToCellWidth(value, maxCells, ellipsis = "…") {
	const budget = Math.max(0, Math.floor(maxCells));
	if (budget === 0 || value === "") return "";
	if (cellWidth(value) <= budget) return value;
	const ellipsisWidth = ellipsis ? cellWidth(ellipsis) : 0;
	const target = ellipsisWidth > 0 && budget > ellipsisWidth ? budget - ellipsisWidth : budget;
	let out = "";
	let used = 0;
	for (const { segment } of GRAPHEMES.segment(value)) {
		const w = graphemeWidth(segment);
		if (used + w > target) break;
		out += segment;
		used += w;
	}
	return ellipsisWidth > 0 && budget > ellipsisWidth ? `${out}${ellipsis}` : out;
}
/** Resolve effective light-theme flag from `tui.theme.mode` (`'light' | 'dark' | 'auto'`). */
function resolveThemeIsLight(mode, hostIsLight) {
	return mode === "light" ? true : mode === "dark" ? false : hostIsLight;
}
/** Replica of the server `ID_PATTERN` (declarative-workflows.ts). */
const WORKFLOW_ID_PATTERN = /^pantheon-[a-z0-9]+(-[a-z0-9]+)*$/;
function emptyWorkflowDiscovery() {
	return {
		manifests: [],
		totalManifests: 0,
		corruptCount: 0,
		duplicateCount: 0,
		overflowCount: 0,
		structuralOkCount: 0,
		builtinDirsScanned: []
	};
}
function isRecord$4(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isNonEmptyString(value) {
	return typeof value === "string" && value.trim() !== "";
}
/**
* Structural replica of the server manifest shape — deliberately weaker
* than `parseWorkflowManifest`: id `pantheon-*`, version string,
* entryAgent string, stages array. First failure wins (deterministic).
* Full validation (semver, roster membership, DAG, gate kinds) stays with
* the server CI gate (`check:workflows`).
*/
function evaluateWorkflowStructure(data) {
	if (!isRecord$4(data)) return {
		status: "invalid-structure",
		reason: "manifest must be an object"
	};
	if (typeof data.id !== "string" || !WORKFLOW_ID_PATTERN.test(data.id)) return {
		status: "invalid-structure",
		reason: "id: must match pantheon-*"
	};
	if (!isNonEmptyString(data.version)) return {
		status: "invalid-structure",
		reason: "version: must be a string"
	};
	if (!isNonEmptyString(data.entryAgent)) return {
		status: "invalid-structure",
		reason: "entryAgent: must be a string"
	};
	if (!Array.isArray(data.stages)) return {
		status: "invalid-structure",
		reason: "stages: must be an array"
	};
	return { status: "structural-ok" };
}
function fileStem(fileName) {
	return fileName.endsWith(".json") ? fileName.slice(0, -5) : fileName;
}
function gateKindsOf(data) {
	if (!Array.isArray(data.gates)) return [];
	const seen = /* @__PURE__ */ new Set();
	const kinds = [];
	for (const gate of data.gates) {
		if (!isRecord$4(gate) || !isNonEmptyString(gate.kind) || seen.has(gate.kind)) continue;
		seen.add(gate.kind);
		kinds.push(gate.kind);
	}
	return kinds;
}
function entryFromUnknown(data, source, fileName) {
	const structure = evaluateWorkflowStructure(data);
	const record = isRecord$4(data) ? data : {};
	return {
		id: isNonEmptyString(record.id) ? record.id : fileStem(fileName),
		version: typeof record.version === "string" ? record.version : "",
		entryAgent: typeof record.entryAgent === "string" ? record.entryAgent : "",
		stageCount: Array.isArray(record.stages) ? record.stages.length : 0,
		gateKinds: gateKindsOf(record),
		source,
		structuralStatus: structure.status,
		...structure.reason !== void 0 ? { structuralReason: structure.reason } : {},
		fileName
	};
}
/**
* Package-relative builtin candidates resolved from the module URL
* (multi-candidate precedent: `index.tsx` package.json probes). From the
* repo source layout `../../../workflows` is `src/workflows`; from the
* bundled `dist/tui.js` the same relative resolves to the installed
* package's `src/workflows`. Missing candidates are filtered by the
* scanner — never invented.
*/
function packageBuiltinDirs(moduleUrl) {
	const dirs = [];
	for (const rel of ["../../../workflows", "../../../../workflows"]) try {
		dirs.push(fileURLToPath(new URL(rel, moduleUrl)));
	} catch {}
	return dirs;
}
function isDirectory(path) {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}
function scanDir(dir, source, state) {
	if (!existsSync(dir) || !isDirectory(dir)) return;
	let files;
	try {
		files = readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
	} catch {
		return;
	}
	state.scannedDirs.push(resolve(dir));
	for (const fileName of files) {
		const filePath = join(dir, fileName);
		let entry;
		let key;
		try {
			const parsed = JSON.parse(readFileSync(filePath, "utf8"));
			entry = entryFromUnknown(parsed, source, fileName);
			key = isRecord$4(parsed) && isNonEmptyString(parsed.id) ? `id:${parsed.id}` : `file:${filePath}`;
		} catch (error) {
			state.corruptCount += 1;
			const detail = error instanceof Error ? error.message : String(error);
			entry = {
				id: fileStem(fileName),
				version: "",
				entryAgent: "",
				stageCount: 0,
				gateKinds: [],
				source,
				structuralStatus: "invalid-structure",
				structuralReason: `invalid JSON: ${detail}`,
				fileName
			};
			key = `file:${filePath}`;
		}
		if (state.byKey.has(key)) state.duplicateCount += 1;
		state.byKey.set(key, entry);
	}
}
/**
* Discover workflow manifests for `workspaceDir`: builtin dirs first
* (workspace `src/workflows` + package-relative), then the project dir
* `.opencode/workflows` (wins on duplicate id). Never throws; corrupt
* files are counted entries; missing dirs scan nothing.
*/
function discoverWorkflowManifests(workspaceDir, opts = {}) {
	const limitRaw = opts.limit ?? 50;
	const limit = Math.max(0, Math.min(50, Number.isFinite(limitRaw) ? Math.trunc(limitRaw) : 50));
	const ws = typeof workspaceDir === "string" ? workspaceDir.trim() : "";
	const builtinDirs = opts.builtinDirs !== void 0 ? [...opts.builtinDirs] : [...ws !== "" ? [join(ws, "src", "workflows")] : [], ...packageBuiltinDirs(opts.moduleUrl ?? import.meta.url)];
	const projectDir = opts.projectDir !== void 0 ? opts.projectDir : ws !== "" ? join(ws, ".opencode", "workflows") : "";
	const state = {
		byKey: /* @__PURE__ */ new Map(),
		scannedDirs: [],
		corruptCount: 0,
		duplicateCount: 0
	};
	const seenDirs = /* @__PURE__ */ new Set();
	for (const dir of builtinDirs) {
		const resolved = resolve(dir);
		if (seenDirs.has(resolved)) continue;
		seenDirs.add(resolved);
		scanDir(dir, "builtin", state);
	}
	const builtinScanned = [...state.scannedDirs];
	state.scannedDirs = [];
	let projectScanned;
	if (projectDir !== "") {
		scanDir(projectDir, "project", state);
		projectScanned = state.scannedDirs[0];
	}
	const all = [...state.byKey.values()].sort((a, b) => {
		const byId = a.id.localeCompare(b.id);
		return byId !== 0 ? byId : a.fileName.localeCompare(b.fileName);
	});
	const manifests = all.slice(0, limit);
	return {
		manifests,
		totalManifests: all.length,
		corruptCount: state.corruptCount,
		duplicateCount: state.duplicateCount,
		overflowCount: Math.max(0, all.length - manifests.length),
		structuralOkCount: all.filter((m) => m.structuralStatus === "structural-ok").length,
		builtinDirsScanned: builtinScanned,
		...projectScanned !== void 0 ? { projectDirScanned: projectScanned } : {}
	};
}
const ELLIPSIS = "…";
/** Grapheme-safe prefix of `text` fitting `budget` cells. */
function takeCells(text, budget) {
	if (budget <= 0) return "";
	let cut = "";
	let used = 0;
	for (const { segment } of GRAPHEMES.segment(text)) {
		const width = cellWidth(segment);
		if (used + width > budget) break;
		cut += segment;
		used += width;
	}
	return cut;
}
/** Grapheme-safe suffix of `text` fitting `budget` cells. */
function takeCellsEnd(text, budget) {
	if (budget <= 0) return "";
	const segments = [...GRAPHEMES.segment(text)].map((part) => part.segment);
	let cut = "";
	let used = 0;
	for (let i = segments.length - 1; i >= 0; i--) {
		const segment = segments[i];
		const width = cellWidth(segment);
		if (used + width > budget) break;
		cut = segment + cut;
		used += width;
	}
	return cut;
}
/** End-ellipsis clamp to `width` cells; short text passes through. */
function ellipsizeEnd(text, width) {
	const budget = Math.max(0, Math.floor(width));
	if (budget <= 0) return "";
	if (cellWidth(text) <= budget) return text;
	if (budget === 1) return ELLIPSIS;
	return `${takeCells(text, budget - 1).replace(/\s+$/, "")}${ELLIPSIS}`;
}
/** Right-pad (cell-exact) or end-ellipsize `text` to exactly `width` cells. */
function padCellsEnd(text, width) {
	const clamped = ellipsizeEnd(text, width);
	const pad = Math.max(0, Math.floor(width) - cellWidth(clamped));
	return `${clamped}${" ".repeat(pad)}`;
}
/**
* Middle-ellipsis for `provider/model[:variant]` refs: the provider prefix
* and the trailing `:<token>` variant ALWAYS survive; the middle of the
* model id is what gives. Falls back to end-ellipsis of the ref head +
* suffix when the budget cannot even hold provider + suffix.
*/
function ellipsizeModelValue(text, width) {
	const budget = Math.max(0, Math.floor(width));
	if (budget <= 0) return "";
	if (cellWidth(text) <= budget) return text;
	if (budget === 1) return ELLIPSIS;
	const slash = text.indexOf("/");
	let suffix = "";
	let rest = text;
	if (slash >= 0) {
		const colon = text.lastIndexOf(":");
		if (colon > slash + 1 && colon < text.length - 1) {
			suffix = text.slice(colon);
			rest = text.slice(0, colon);
		}
	}
	const prefix = slash >= 0 ? text.slice(0, slash + 1) : "";
	const middle = slash >= 0 ? rest.slice(slash + 1) : rest;
	const suffixWidth = cellWidth(suffix);
	const avail = budget - cellWidth(prefix) - suffixWidth - 1;
	if (avail >= 2 && middle.length > 0) {
		const head = takeCells(middle, Math.ceil(avail / 2));
		const tail = takeCellsEnd(middle, avail - cellWidth(head));
		return `${prefix}${head}${ELLIPSIS}${tail}${suffix}`;
	}
	if (suffix && budget > suffixWidth + 1) return `${ellipsizeEnd(rest, budget - suffixWidth)}${suffix}`;
	return ellipsizeEnd(text, budget);
}
/** Value-column clamp: model refs (`/`-shaped) middle-ellipsize, prose ends. */
function ellipsizeSettingsValue(text, width) {
	return text.includes("/") ? ellipsizeModelValue(text, width) : ellipsizeEnd(text, width);
}
/**
* Full-text detail for the selected row: repeats the full name and/or the
* full display value ONLY when they were clamped, so nothing is reachable
* solely by the ellipsis. Undefined when everything fits (note stands alone).
*/
function settingsRowDetail(row, opts) {
	const nameWidth = opts?.nameWidth ?? 24;
	const valueWidth = opts?.valueWidth ?? 32;
	const parts = [];
	if (cellWidth(row.name) > nameWidth) parts.push(row.name);
	const displayValue = opts?.displayValue ?? row.value;
	if (displayValue && cellWidth(displayValue) > valueWidth) parts.push(displayValue);
	return parts.length > 0 ? parts.join(" · ") : void 0;
}
/** `provider/model` + `:variant` when a separate variant field exists and the model lacks it. */
function modelRefWithVariant(model, variant) {
	if (!variant || model.endsWith(`:${variant}`)) return model;
	return `${model}:${variant}`;
}
/** Mirrors routing.yml `behaviors:` — drift-pinned by the registry test. */
const SETTINGS_BEHAVIORS = Object.freeze([
	{
		id: "skill-auto-continue",
		kind: "install",
		title: "Auto-continue skill",
		description: "Continue multi-step todos while keeping safety gates.",
		titlePt: "Skill de continuação automática",
		descriptionPt: "Continua tarefas em múltiplas etapas mantendo os portões de segurança."
	},
	{
		id: "skill-tdd-with-agents",
		kind: "install",
		title: "TDD with agents skill",
		description: "RED, GREEN, REFACTOR test-driven implementation.",
		titlePt: "Skill TDD com agentes",
		descriptionPt: "Implementação orientada a testes: RED, GREEN, REFACTOR."
	},
	{
		id: "skill-code-review-checklist",
		kind: "install",
		title: "Code review checklist skill",
		description: "Systematic code review and quality gates.",
		titlePt: "Skill de checklist de revisão",
		descriptionPt: "Revisão sistemática de código e portões de qualidade."
	},
	{
		id: "skill-prompt-refinery",
		kind: "install",
		title: "Prompt refinery skill",
		description: "Vague requests refined — silent adjust, >> full contract.",
		titlePt: "Skill de refinamento de prompt",
		descriptionPt: "Refina pedidos vagos — ajuste silencioso, >> contrato completo."
	},
	{
		id: "gate-context-pruner",
		kind: "runtime",
		title: "Context pruner",
		description: "Prunes repeated tool output before summarization.",
		titlePt: "Poda de contexto",
		descriptionPt: "Remove saídas repetidas de ferramentas antes da sumarização."
	},
	{
		id: "gate-j1-risk-gate",
		kind: "runtime",
		title: "J1 risk gate",
		description: "High-risk tool calls demand explicit human approval.",
		titlePt: "Portão de risco J1",
		descriptionPt: "Chamadas de alto risco exigem aprovação humana explícita."
	}
]);
new Set(SETTINGS_BEHAVIORS.map((b) => b.id));
function isBehaviorDisabled(effective, id) {
	return effective[id]?.action === "disable";
}
const TOGGLE_REASON = "toggled in /pantheon-settings";
/**
* Toggle (a targeted write keeps the toggle semantics: a `replace` entry is
* never destroyed — disabling keeps its `content`, re-enabling restores the
* replace; a settings-written disable is removed outright, no toggle noise).
*/
function toggledOverrides(effective, id, reason = TOGGLE_REASON) {
	const next = { ...effective };
	const entry = next[id];
	if (entry?.action === "disable") {
		if (entry.content !== void 0) next[id] = entry.reason === reason ? {
			action: "replace",
			content: entry.content
		} : {
			action: "replace",
			content: entry.content,
			...entry.reason !== void 0 ? { reason: entry.reason } : {}
		};
		else delete next[id];
	} else next[id] = entry?.content !== void 0 ? {
		action: "disable",
		reason,
		content: entry.content
	} : {
		action: "disable",
		reason
	};
	return next;
}
/** Set an explicit on/off target (the cycler's save path) via the toggle semantics. */
function setOverrideState(effective, id, target, reason = TOGGLE_REASON) {
	const disabled = isBehaviorDisabled(effective, id);
	if (target === "disabled" === disabled) return effective;
	return toggledOverrides(effective, id, reason);
}
function serializeOverrides(effective) {
	const ordered = {};
	for (const id of Object.keys(effective).sort()) ordered[id] = effective[id];
	return `${JSON.stringify(ordered, null, 2)}\n`;
}
/** Merge for DISPLAY only, mirroring the runtime precedence: project wins per id. */
function mergedOverrides(load) {
	return {
		...load.global,
		...load.project
	};
}
function canWriteOverrides(load) {
	return !load.corruptGlobal;
}
/** Neutral tab for out-of-range indexes (noUncheckedIndexedAccess guard). */
const EMPTY_TAB = {
	id: "empty",
	title: "",
	groups: []
};
/** Flat, in-order rows of a tab (the up/down navigation space). */
function tabRows(tab) {
	return tab.groups.flatMap((group) => group.rows);
}
function findRow(tab, id) {
	return tabRows(tab).find((row) => row.id === id);
}
/** Step through the cycle with wrap-around; non-cyclable rows return the input. */
function cycleValue(value, cycle, direction) {
	if (cycle.length === 0) return value;
	const index = cycle.indexOf(value);
	if (index === -1) return cycle[0] ?? value;
	return cycle[(index + direction + cycle.length) % cycle.length] ?? value;
}
function stageValue(draft, row, direction) {
	if (row.cycle === void 0) return draft;
	const staged = cycleValue(draft[row.id] ?? row.value, row.cycle, direction);
	if (staged === row.value) {
		if (draft[row.id] === void 0) return draft;
		const next = { ...draft };
		delete next[row.id];
		return next;
	}
	return {
		...draft,
		[row.id]: staged
	};
}
/** Stage an explicit target value for one row (the Defaults action path). */
function stageRowToValue(draft, row, target) {
	if (!row.cycle?.includes(target)) return draft;
	if (target === row.value) {
		if (draft[row.id] === void 0) return draft;
		const next = { ...draft };
		delete next[row.id];
		return next;
	}
	return {
		...draft,
		[row.id]: target
	};
}
/**
* Stage every cyclable row's DEFAULT value of a tab. Rows already at their
* default have their staged entry dropped; rows staged elsewhere keep it
* until the Defaults action targets them.
*/
function stageDefaults(draft, tab) {
	let next = draft;
	for (const row of tabRows(tab)) {
		if (row.cycle === void 0 || row.def === void 0) continue;
		const candidate = next[row.id] ?? row.value;
		if (candidate === row.def) {
			if (next[row.id] !== void 0) {
				const copy = { ...next };
				delete copy[row.id];
				next = copy;
			}
			continue;
		}
		next = stageRowToValue(next, {
			...row,
			value: candidate
		}, row.def);
	}
	return next;
}
/** Drop every staged entry of one tab (ctrl+r). */
function resetTab(draft, tab) {
	const ids = new Set(tabRows(tab).map((row) => row.id));
	const next = {};
	for (const [id, value] of Object.entries(draft)) if (!ids.has(id)) next[id] = value;
	return next;
}
function draftCount(draft) {
	return Object.keys(draft).length;
}
function draftDirty(draft) {
	return draftCount(draft) > 0;
}
function tabDirty(draft, tab) {
	return tabRows(tab).some((row) => draft[row.id] !== void 0);
}
/** Apply every staged entry; failures are collected, never thrown. */
function applyDraft(draft, writer) {
	const applied = [];
	const failed = [];
	for (const [id, value] of Object.entries(draft)) {
		const result = writer(id, value);
		if (result.ok) applied.push(id);
		else failed.push({
			id,
			reason: result.reason ?? "write failed"
		});
	}
	return {
		applied,
		failed
	};
}
/** The rows that succeeded and are still in the draft (failed ones stay staged). */
function settledDraft(draft, applied) {
	const next = {};
	for (const [id, value] of Object.entries(draft)) if (!applied.includes(id)) next[id] = value;
	return next;
}
const GATES_ENABLED_CYCLE = Object.freeze(["enabled", "disabled"]);
const OVERRIDES_SCOPE_CYCLE = Object.freeze(["global", "project"]);
function buildGatesTab(load, languagePref, overridesScope) {
	const isPt = languagePref === "pt-BR";
	const merged = mergedOverrides(load);
	const editingProject = overridesScope === "project";
	const rowFor = (behavior) => {
		const fromProject = load.project[behavior.id] !== void 0;
		const effective = editingProject ? isBehaviorDisabled({
			...load.global,
			...load.project
		}, behavior.id) : isBehaviorDisabled(load.global, behavior.id);
		const writable = editingProject ? true : !fromProject && canWriteOverrides(load);
		const title = isPt ? behavior.titlePt ?? behavior.title : behavior.title;
		const description = isPt ? behavior.descriptionPt ?? behavior.description : behavior.description;
		return {
			id: `gate.${behavior.id}`,
			name: fromProject ? `${title} (${isPt ? "projeto" : "project"})` : title,
			value: (editingProject ? effective : isBehaviorDisabled(merged, behavior.id)) ? "disabled" : "enabled",
			...writable ? { cycle: GATES_ENABLED_CYCLE } : {},
			note: !editingProject && fromProject ? isPt ? "arquivo do projeto tem precedência · edite .pantheon/overrides.json" : "project file wins at runtime — edit .pantheon/overrides.json" : editingProject ? isPt ? "salva em .pantheon/overrides.json (escopo do projeto)" : "saves to .pantheon/overrides.json (project scope)" : description
		};
	};
	const install = SETTINGS_BEHAVIORS.filter((behavior) => behavior.kind === "install");
	const runtime = SETTINGS_BEHAVIORS.filter((behavior) => behavior.kind === "runtime");
	const groups = [];
	if (overridesScope !== void 0) groups.push({
		title: isPt ? "Escopo das regras" : "Rules Scope",
		rows: [{
			id: "gates.scope",
			name: isPt ? "Escopo de edição" : "Edit scope",
			value: overridesScope,
			cycle: OVERRIDES_SCOPE_CYCLE,
			note: isPt ? "alterne entre global (~/.config/opencode) e projeto (.pantheon)" : "switch between global (~/.config/opencode) and project (.pantheon)"
		}]
	});
	groups.push({
		title: isPt ? "Skills instaladas" : "Install skills",
		rows: install.map(rowFor)
	}, {
		title: isPt ? "Portões de execução" : "Runtime gates",
		rows: runtime.map(rowFor)
	});
	return {
		id: "gates",
		title: "Gates",
		groups
	};
}
/**
* The native tool inventory, grouped as the About tab shows it.
*
* Every native-tool count the runtime prints is derived from this array: each
* row's `N tools` value (its group's `tools.length`) and the group header
* `Native Tools (N)`. Hand-written totals drifted through 26/29/30/31 in shipped
* prose while the registered set kept growing, so the header must never be a
* literal again — adding a tool here moves both counts with it.
*/
const NATIVE_TOOL_GROUPS = Object.freeze([
	{
		id: "memory",
		en: "FTS5 Memory",
		pt: "Memória FTS5",
		tools: [
			"memory_store",
			"memory_recall",
			"memory_search",
			"memory_forget",
			"memory_list",
			"memory_stats"
		]
	},
	{
		id: "persistence",
		en: "Checkpoints & Goals",
		pt: "Checkpoints & Metas",
		tools: [
			"context_save",
			"context_get",
			"goal_create",
			"goal_get",
			"goal_update",
			"goal_done"
		]
	},
	{
		id: "codemap",
		en: "Codemap & AST",
		pt: "Codemap & AST",
		tools: [
			"code_index",
			"code_query",
			"code_neighbors",
			"ast_search",
			"ast_rewrite"
		]
	},
	{
		id: "edit",
		en: "Edit & Execution",
		pt: "Edição & Execução",
		tools: [
			"hashline_edit",
			"todowrite",
			"todoread"
		]
	},
	{
		id: "governance",
		en: "Orchestration & Cost",
		pt: "Orquestração & Custos",
		tools: [
			"pantheon_cost",
			"pantheon_model",
			"pantheon_skill_search",
			"pantheon_deepwork",
			"pantheon_step_ledger",
			"pantheon_agent_forge",
			"pantheon_local_decision",
			"pantheon_review_verdict",
			"pantheon_worktree",
			"pantheon_strategy",
			"pantheon_board",
			"pantheon_host_automations"
		]
	}
]);
/** Registered native-tool count, summed from {@link NATIVE_TOOL_GROUPS}. */
const NATIVE_TOOL_COUNT = NATIVE_TOOL_GROUPS.reduce((total, group) => total + group.tools.length, 0);
/**
* Static replica of `CANONICAL_SLASH_COMMANDS` (`src/plugin.ts:896`) — the
* TUI bundle cannot import the server module, so the About tab carries this
* copy and `tests/tui-workflows-status.test.mjs` drift-pins it by reading
* plugin.ts text (same doctrine as the preset-state replication).
*/
const CANONICAL_SLASH_COMMANDS_REPLICA = Object.freeze([
	{ name: "pantheon" },
	{ name: "pantheon-deepwork" },
	{
		name: "pantheon-teamwork",
		aliases: ["teamwork"]
	},
	{
		name: "pantheon-audit",
		aliases: ["audit"]
	},
	{
		name: "pantheon-focus",
		aliases: ["focus"]
	},
	{
		name: "pantheon-forge",
		aliases: ["forge"]
	},
	{ name: "pantheon-model" },
	{ name: "pantheon-optimize" },
	{ name: "pantheon-vision" }
]);
/** Alias count summed from {@link CANONICAL_SLASH_COMMANDS_REPLICA} (never a literal). */
const CANONICAL_ALIAS_COUNT = CANONICAL_SLASH_COMMANDS_REPLICA.reduce((total, cmd) => total + (cmd.aliases?.length ?? 0), 0);
/** Kill-switch env replicated from `command-autorouting.ts` (`COMMAND_AUTOSUGGEST_ENV`). */
const COMMAND_AUTOSUGGEST_ENV_VAR = "PANTHEON_COMMAND_AUTOSUGGEST";
const AUTOSUGGEST_DISABLED_VALUES = /* @__PURE__ */ new Set([
	"0",
	"false",
	"off",
	"no"
]);
/**
* Read the autosuggest kill-switch in THIS process. `process.env` is
* available in the TUI runtime (the doctor/preset readers use the same
* default-param pattern), so the state is honestly env-derived; a missing
* env surface (GUI without node env) reports `unknown`, never a guess.
* The host-session usage counter (`getCommandUsageCounts`) lives in the
* host process memory and is NOT readable from here — the About row says
* so instead of inventing persistence.
*/
function readCommandAutosuggestState(env) {
	if (env === void 0) return {
		enabled: false,
		source: "unknown"
	};
	try {
		const raw = env[COMMAND_AUTOSUGGEST_ENV_VAR];
		const normalized = (raw ?? "").trim().toLowerCase();
		return {
			enabled: !AUTOSUGGEST_DISABLED_VALUES.has(normalized),
			source: "env",
			...raw !== void 0 ? { raw } : {}
		};
	} catch {
		return {
			enabled: false,
			source: "unknown"
		};
	}
}
function buildAboutTab(version, extra) {
	const isPt = extra?.languagePref === "pt-BR";
	const sysRows = [{
		id: "about.version",
		name: isPt ? "Versão" : "Version",
		value: `v${version}`,
		note: isPt ? "OpenCode 2.x nativo — contrato V1 descontinuado" : "OpenCode 2.x only — the V1 contract is removed"
	}, {
		id: "about.behaviors",
		name: isPt ? "Comportamentos" : "Behaviors",
		value: String(SETTINGS_BEHAVIORS.length),
		note: isPt ? "portões e skills de governança registradas" : "registered governance gates and skills"
	}];
	if (extra?.nodeVersion) sysRows.push({
		id: "about.runtime",
		name: "Runtime Node.js",
		value: `v${extra.nodeVersion}`,
		note: extra.platform ? `${isPt ? "plataforma" : "platform"}: ${extra.platform}` : ""
	});
	const govRows = [
		{
			id: "about.preset",
			name: isPt ? "Predefinição" : "Active Preset",
			value: extra?.preset ?? "none",
			note: isPt ? "modelo global ativo do Pantheon" : "global model preset active in Pantheon"
		},
		{
			id: "about.decision",
			name: isPt ? "Assistente Jev" : "Decision Router",
			value: extra?.decisionEnabled ? isPt ? "ativado" : "enabled" : isPt ? "desativado" : "disabled",
			note: isPt ? "arbitragem de modelos e candidatos" : "model and candidate arbitration"
		},
		{
			id: "about.j1",
			name: isPt ? "Portão J1" : "J1 Risk Gate",
			value: extra?.j1Mode ?? "off",
			note: isPt ? "portão de risco de segurança operacional" : "operational safety risk score gate"
		}
	];
	const refRows = [{
		id: "about.license",
		name: isPt ? "Licença" : "License",
		value: "MIT",
		note: "Open source · Pantheon Project"
	}, {
		id: "about.repo",
		name: isPt ? "Repositório" : "Repository",
		value: "ils15/pantheon-opencode",
		note: "github.com/ils15/pantheon-opencode"
	}];
	const toolRows = NATIVE_TOOL_GROUPS.map((group) => ({
		id: `about.tools.${group.id}`,
		name: isPt ? group.pt : group.en,
		value: isPt ? `ativo · ${group.tools.length} tools` : `active · ${group.tools.length} tools`,
		note: group.tools.join(", ")
	}));
	const groups = [{
		title: isPt ? "Sistema & Plataforma" : "System & Platform",
		rows: sysRows
	}];
	if (extra?.preset !== void 0 || extra?.decisionEnabled !== void 0) groups.push({
		title: isPt ? "Governança & Roteamento" : "Governance & Routing",
		rows: govRows
	});
	groups.push({
		title: isPt ? "Projeto & Referências" : "Project & References",
		rows: refRows
	});
	groups.push({
		title: isPt ? `Ferramentas Nativas (${NATIVE_TOOL_COUNT})` : `Native Tools (${NATIVE_TOOL_COUNT})`,
		rows: toolRows
	});
	const lang = isPt ? "pt-BR" : "en";
	const fill = (template, vars) => {
		let out = template;
		for (const [key, value] of Object.entries(vars)) out = out.replaceAll(`{${key}}`, String(value));
		return out;
	};
	let discovery;
	if (extra?.workflowDiscovery !== void 0) discovery = extra.workflowDiscovery;
	else try {
		discovery = discoverWorkflowManifests(extra?.workspaceDir ?? (typeof process !== "undefined" && typeof process.cwd === "function" ? process.cwd() : ""));
	} catch {
		discovery = emptyWorkflowDiscovery();
	}
	const autosuggest = readCommandAutosuggestState(extra?.env ?? (typeof process !== "undefined" ? process.env : void 0));
	const aliasNote = CANONICAL_SLASH_COMMANDS_REPLICA.map((cmd) => cmd.aliases !== void 0 && cmd.aliases.length > 0 ? `${cmd.name} (${cmd.aliases.map((alias) => `/${alias}`).join(", ")})` : cmd.name).join(", ");
	const commandRows = [{
		id: "about.commands",
		name: t(I18N.aboutCommands.commandsName, lang),
		value: fill(t(I18N.aboutCommands.commandsValue, lang), {
			n: CANONICAL_SLASH_COMMANDS_REPLICA.length,
			a: CANONICAL_ALIAS_COUNT
		}),
		note: aliasNote
	}, {
		id: "about.workflows",
		name: t(I18N.aboutCommands.workflowsName, lang),
		value: discovery.totalManifests === 0 ? t(I18N.aboutCommands.workflowsNoneValue, lang) : fill(t(I18N.aboutCommands.workflowsSummaryValue, lang), {
			n: discovery.totalManifests,
			ok: discovery.structuralOkCount
		}),
		note: t(I18N.aboutCommands.workflowsStructuralNote, lang)
	}];
	for (const entry of discovery.manifests) {
		const slug = entry.id.replace(/[^a-zA-Z0-9-]/g, "-") || entry.fileName;
		const sourceWord = entry.source === "project" ? t(I18N.aboutCommands.workflowSourceProject, lang) : t(I18N.aboutCommands.workflowSourceBuiltin, lang);
		commandRows.push({
			id: `about.workflow.${slug}`,
			name: `${entry.id}@${entry.version !== "" ? entry.version : "?"}`,
			value: fill(t(I18N.aboutCommands.workflowEntryValue, lang), {
				stages: entry.stageCount,
				source: sourceWord
			}),
			note: entry.structuralStatus === "structural-ok" ? `${t(I18N.aboutCommands.workflowStructuralOkNote, lang)}${entry.gateKinds.length > 0 ? ` · gates: ${entry.gateKinds.join(", ")}` : ""}` : `${t(I18N.aboutCommands.workflowInvalidNote, lang)}: ${entry.structuralReason ?? ""}`
		});
	}
	if (discovery.overflowCount > 0) commandRows.push({
		id: "about.workflows.overflow",
		name: t(I18N.aboutCommands.workflowsName, lang),
		value: fill(t(I18N.aboutCommands.workflowsOverflowValue, lang), { n: discovery.overflowCount }),
		note: t(I18N.aboutCommands.workflowsStructuralNote, lang)
	});
	commandRows.push({
		id: "about.autosuggest",
		name: t(I18N.aboutCommands.autosuggestName, lang),
		value: autosuggest.source === "unknown" ? t(I18N.aboutCommands.autosuggestUnknownValue, lang) : autosuggest.enabled ? t(I18N.aboutCommands.autosuggestEnabledValue, lang) : t(I18N.aboutCommands.autosuggestDisabledValue, lang),
		note: autosuggest.source === "unknown" ? t(I18N.aboutCommands.autosuggestUnknownNote, lang) : `${t(I18N.aboutCommands.autosuggestNote, lang)}${autosuggest.raw !== void 0 ? ` (${COMMAND_AUTOSUGGEST_ENV_VAR}=${autosuggest.raw})` : ""}`
	}, {
		id: "about.commands.counter",
		name: t(I18N.aboutCommands.counterName, lang),
		value: t(I18N.aboutCommands.counterValue, lang),
		note: t(I18N.aboutCommands.counterNote, lang)
	});
	groups.push({
		title: t(I18N.aboutCommands.groupTitle, lang),
		rows: commandRows
	});
	return {
		id: "about",
		title: isPt ? "Sobre" : "About",
		groups
	};
}
function buildChangelogTab(version, items = [], languagePref) {
	const isPt = languagePref === "pt-BR";
	const rows = [];
	if (items.length > 0) items.forEach((item, index) => {
		rows.push({
			id: `changelog.item.${index + 1}`,
			name: item.title,
			value: "",
			note: item.detail
		});
	});
	else rows.push({
		id: "changelog.info",
		name: isPt ? "Versão" : "Release",
		value: `v${version}`,
		note: isPt ? "veja o histórico completo no CHANGELOG.md ou no GitHub" : "view full history in CHANGELOG.md or GitHub releases"
	});
	return {
		id: "changelog",
		title: isPt ? "Changelog" : "Changelog",
		groups: [{
			title: isPt ? `Novidades na versão v${version}` : `What's New in v${version}`,
			rows
		}, {
			title: isPt ? "Referências de Versão" : "Release References",
			rows: [{
				id: "changelog.docs",
				name: isPt ? "Documentação" : "Documentation",
				value: "CHANGELOG.md",
				note: isPt ? "incluído na raiz do plugin e do repositório" : "shipped at plugin root and repository root"
			}, {
				id: "changelog.repo",
				name: isPt ? "Repositório GitHub" : "GitHub Repository",
				value: "ils15/pantheon-opencode",
				note: isPt ? "versões, pull requests e discussões" : "releases, pull requests and discussion"
			}]
		}]
	};
}
const KNOWN_TABLES = [
	"memories",
	"context_checkpoints",
	"manual_goals",
	"memory_edges"
];
function openReadOnlyDb(dbPath) {
	const { DatabaseSync } = (typeof __require === "function" ? __require : createRequire(import.meta.url))("node:sqlite");
	return new DatabaseSync(dbPath, { readOnly: true });
}
function memoryDbPath(workspaceDir) {
	return join(workspaceDir, ".pantheon", "memory", "memory.db");
}
function tableExists$1(db, name) {
	return typeof db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name = ?").get(name)?.name === "string";
}
function countRows(db, table) {
	const row = db.prepare(`SELECT count(*) AS cnt FROM "${table}"`).get();
	const value = Number(row?.cnt ?? 0);
	return Number.isFinite(value) ? value : 0;
}
function shortError(err) {
	return err instanceof Error ? err.message : String(err);
}
function emptyStats(error) {
	return {
		state: error !== void 0 ? "corrupt" : "empty",
		counts: {
			memories: 0,
			contextCheckpoints: 0,
			manualGoals: 0,
			memoryEdges: 0
		},
		ftsPresent: false,
		total: 0,
		error
	};
}
/**
* Open the memory DB read-only once and run `fn`. Missing file short-
* circuits to `null` (empty). Any open/query failure propagates to the
* caller, which maps it to the corrupt state — this helper never writes
* and always closes.
*/
function withReadOnlyDb(workspaceDir, fn) {
	if (!workspaceDir) return null;
	const dbPath = memoryDbPath(workspaceDir);
	if (!existsSync(dbPath)) return null;
	const db = openReadOnlyDb(dbPath);
	try {
		return fn(db);
	} finally {
		try {
			db.close();
		} catch {}
	}
}
/**
* Per-table counts for the unified memory store. Missing tables count 0
* (honest empty). Missing DB = `empty`; unreadable present DB = `corrupt`.
* Never throws, never writes.
*/
function readMemoryStats(workspaceDir) {
	try {
		return withReadOnlyDb(workspaceDir, (db) => {
			const present = new Set(KNOWN_TABLES.filter((table) => tableExists$1(db, table)));
			const counts = {
				memories: present.has("memories") ? countRows(db, "memories") : 0,
				contextCheckpoints: present.has("context_checkpoints") ? countRows(db, "context_checkpoints") : 0,
				manualGoals: present.has("manual_goals") ? countRows(db, "manual_goals") : 0,
				memoryEdges: present.has("memory_edges") ? countRows(db, "memory_edges") : 0
			};
			const ftsPresent = tableExists$1(db, "memories_fts");
			const total = counts.memories + counts.contextCheckpoints + counts.manualGoals + counts.memoryEdges;
			return {
				state: present.size > 0 ? "ok" : "empty",
				counts,
				ftsPresent,
				total,
				error: void 0
			};
		}) ?? emptyStats();
	} catch (err) {
		return emptyStats(shortError(err));
	}
}
/**
* Sanitize a free-text query into a safe FTS5 MATCH expression: only word
* tokens survive (every FTS operator/quote/paren char is dropped), each
* token becomes a quoted prefix term, terms join with OR — mirroring
* `memory_search` in `native-memory-tools.ts`. Returns `''` when the
* query has no usable tokens (callers must not run an empty MATCH).
*/
function sanitizeFtsQuery(query) {
	return (String(query ?? "").match(/[\p{L}\p{N}_]+/gu) ?? []).map((token) => `"${token.replace(/"/g, "\"\"")}"*`).join(" OR ");
}
function toHit(row) {
	const value = typeof row.value === "string" ? row.value : String(row.value ?? "");
	const id = typeof row.id === "number" ? row.id : Number(row.id);
	return {
		id: Number.isFinite(id) ? id : void 0,
		namespace: typeof row.namespace === "string" ? row.namespace : String(row.namespace ?? ""),
		key: typeof row.key === "string" ? row.key : String(row.key ?? ""),
		value,
		excerpt: ellipsizeEnd(value.replace(/\s+/g, " ").trim(), 80),
		createdAt: typeof row.created_at === "string" ? row.created_at : void 0
	};
}
/**
* Bounded FTS5 search (≤ {@link MEMORY_SEARCH_MAX_HITS} hits, full values
* kept on each hit, clipped excerpts for display). Falls back to a
* parameterized LIKE search when the FTS table/MATCH is unavailable on a
* readable DB (`via: 'like'`). Missing DB = `empty`; unreadable DB =
* `corrupt`. Never throws — hostile queries (`"`, `OR`, `*`, parens) are
* sanitized to plain tokens first.
*/
function searchMemories(workspaceDir, query) {
	const ftsExpr = sanitizeFtsQuery(query);
	if (ftsExpr === "") return {
		state: "empty",
		hits: [],
		via: "none",
		overflowCount: 0,
		error: void 0
	};
	try {
		return withReadOnlyDb(workspaceDir, (db) => {
			if (!tableExists$1(db, "memories")) return {
				state: "empty",
				hits: [],
				via: "none",
				overflowCount: 0,
				error: void 0
			};
			if (tableExists$1(db, "memories_fts")) try {
				const totalRow = db.prepare(`SELECT count(*) AS cnt FROM memories_fts
                 JOIN memories m ON m.id = memories_fts.rowid
                 WHERE memories_fts MATCH ?`).get(ftsExpr);
				const totalHits = Number(totalRow?.cnt ?? 0);
				const rows = db.prepare(`SELECT m.id, m.namespace, m.key, m.value, m.created_at
                 FROM memories_fts
                 JOIN memories m ON m.id = memories_fts.rowid
                 WHERE memories_fts MATCH ?
                 ORDER BY bm25(memories_fts) LIMIT ?`).all(ftsExpr, 21);
				if (rows.length > 0) return {
					state: "ok",
					hits: rows.slice(0, 20).map(toHit),
					via: "fts",
					overflowCount: Math.max(0, (Number.isFinite(totalHits) ? totalHits : rows.length) - 20),
					error: void 0
				};
				return {
					state: "empty",
					hits: [],
					via: "fts",
					overflowCount: 0,
					error: void 0
				};
			} catch {}
			const tokens = String(query ?? "").match(/[\p{L}\p{N}_]+/gu) ?? [];
			const clauses = tokens.map(() => "(m.key LIKE ? OR m.value LIKE ? OR m.namespace LIKE ?)").join(" OR ");
			const params = [];
			for (const token of tokens) {
				const pattern = `%${token}%`;
				params.push(pattern, pattern, pattern);
			}
			const totalRow = db.prepare(`SELECT count(*) AS cnt FROM memories m WHERE ${clauses}`).get(...params);
			const totalHits = Number(totalRow?.cnt ?? 0);
			const rows = db.prepare(`SELECT m.id, m.namespace, m.key, m.value, m.created_at
             FROM memories m WHERE ${clauses} LIMIT ?`).all(...params, 21);
			return {
				state: rows.length > 0 ? "ok" : "empty",
				hits: rows.slice(0, 20).map(toHit),
				via: "like",
				overflowCount: Math.max(0, (Number.isFinite(totalHits) ? totalHits : rows.length) - 20),
				error: void 0
			};
		}) ?? {
			state: "empty",
			hits: [],
			via: "none",
			overflowCount: 0,
			error: void 0
		};
	} catch (err) {
		return {
			state: "corrupt",
			hits: [],
			via: "none",
			overflowCount: 0,
			error: shortError(err)
		};
	}
}
/**
* 1-hop neighbors of a `(type, id)` node, both directions
* (outgoing `from_* = node` and incoming `to_* = node`), ≤
* {@link MEMORY_TRAVERSE_MAX_NEIGHBORS}. Depth is fixed at 1 in this
* phase and labeled as such on the load. SELECT-only; missing DB/edges
* table = `empty`; unreadable DB = `corrupt`. Never throws.
*/
function traverseMemory1Hop(workspaceDir, nodeType, nodeId) {
	try {
		return withReadOnlyDb(workspaceDir, (db) => {
			if (!tableExists$1(db, "memory_edges")) return {
				state: "empty",
				depth: 1,
				neighbors: [],
				overflowCount: 0,
				error: void 0
			};
			const totalRow = db.prepare(`SELECT count(*) AS cnt FROM memory_edges
             WHERE (from_type = ? AND from_id = ?) OR (to_type = ? AND to_id = ?)`).get(nodeType, nodeId, nodeType, nodeId);
			const totalNeighbors = Number(totalRow?.cnt ?? 0);
			const rows = db.prepare(`SELECT 'out' AS direction, from_type, from_id, edge, to_type, to_id
             FROM memory_edges WHERE from_type = ? AND from_id = ?
             UNION ALL
             SELECT 'in' AS direction, from_type, from_id, edge, to_type, to_id
             FROM memory_edges WHERE to_type = ? AND to_id = ?
             LIMIT ?`).all(nodeType, nodeId, nodeType, nodeId, 51);
			const neighbors = rows.slice(0, 50).map((row) => {
				const direction = row.direction === "in" ? "in" : "out";
				return {
					direction,
					edge: String(row.edge ?? ""),
					fromType: String(row.from_type ?? ""),
					fromId: String(row.from_id ?? ""),
					toType: String(row.to_type ?? ""),
					toId: String(row.to_id ?? ""),
					neighborType: direction === "out" ? String(row.to_type ?? "") : String(row.from_type ?? ""),
					neighborId: direction === "out" ? String(row.to_id ?? "") : String(row.from_id ?? "")
				};
			});
			return {
				state: neighbors.length > 0 ? "ok" : "empty",
				depth: 1,
				neighbors,
				overflowCount: Math.max(0, (Number.isFinite(totalNeighbors) ? totalNeighbors : rows.length) - 50),
				error: void 0
			};
		}) ?? {
			state: "empty",
			depth: 1,
			neighbors: [],
			overflowCount: 0,
			error: void 0
		};
	} catch (err) {
		return {
			state: "corrupt",
			depth: 1,
			neighbors: [],
			overflowCount: 0,
			error: shortError(err)
		};
	}
}
// src/mermaid-ascii.ts
/**
* mermaid-ascii.ts — Zero-dependency Unicode diagram renderer for Mermaid
* code blocks displayed inside the `/pantheon-artifacts` terminal reader.
*/
function cleanLabel(raw) {
	return raw.replace(/<br\s*\/?>/gi, " / ").replace(/^["'`]|["'`]$/g, "").replace(/\s+/g, " ").trim();
}
function splitOperandsOutsideDelimiters(text) {
	const out = [];
	let cur = "";
	let quote = null;
	let bracketDepth = 0;
	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i] ?? "";
		if (quote) {
			if (ch === quote) quote = null;
			cur += ch;
			continue;
		}
		if (ch === "\"" || ch === "'") {
			quote = ch;
			cur += ch;
			continue;
		}
		if (ch === "[" || ch === "(" || ch === "{") {
			bracketDepth += 1;
			cur += ch;
			continue;
		}
		if ((ch === "]" || ch === ")" || ch === "}") && bracketDepth > 0) {
			bracketDepth -= 1;
			cur += ch;
			continue;
		}
		if (ch === "&" && bracketDepth === 0) {
			const part = cur.trim();
			if (part) out.push(part);
			cur = "";
			continue;
		}
		cur += ch;
	}
	const tail = cur.trim();
	if (tail) out.push(tail);
	return out;
}
function parseNodeToken(token) {
	const trimmed = token.trim();
	if (trimmed === "[*]") return {
		id: "__star__",
		label: "●"
	};
	const match = /^([A-Za-z0-9_.:-]+)\s*(?:\[\[([^\]]*)\]\]|\(\(([^)]*)\)\)|\(\[([^\]]*)\]\)|\{\{([^}]*)\}\}|\[([^\]]*)\]|\(([^)]*)\)|\{([^}]*)\})?$/.exec(trimmed);
	if (!match) return {
		id: trimmed.replace(/[^A-Za-z0-9_.:-]/g, "") || trimmed,
		label: cleanLabel(trimmed)
	};
	const id = match[1] ?? trimmed;
	const rawLabel = match[2] ?? match[3] ?? match[4] ?? match[5] ?? match[6] ?? match[7] ?? match[8];
	return rawLabel !== void 0 ? {
		id,
		label: cleanLabel(rawLabel)
	} : { id };
}
function truncateText(text, maxLen) {
	return clipToCellWidth(text, maxLen);
}
function drawBox(label, maxWidth, indent = "") {
	const text = truncateText(label, Math.max(8, maxWidth - cellWidth(indent) - 4));
	const bar = "─".repeat(cellWidth(text) + 2);
	return [
		`${indent}╭${bar}╮`,
		`${indent}│ ${text} │`,
		`${indent}╰${bar}╯`
	];
}
/** Write `text` into a cell-indexed buffer starting at `col`, reserving an
*  empty sentinel slot after two-cell glyphs so borders stay column-aligned. */
function writeAtCell(row, col, text, maxCols) {
	let x = col;
	for (const { segment } of GRAPHEMES.segment(text)) {
		const w = Math.max(0, cellWidth(segment));
		if (w === 0) continue;
		if (x >= 0 && x + w <= maxCols) {
			row[x] = segment;
			for (let d = 1; d < w; d += 1) row[x + d] = "";
		}
		x += w;
	}
}
const ARROW_PATTERN = String.raw`(?:(?:-->|-\.->|==>)\|([^|]+)\||--\s+([^->\n]+?)\s+-->|-\.\s*([^.]+?)\s*\.->|==\s*([^=]+?)\s*==>|-->|-\.->|==>|---)`;
const EDGE_RE = new RegExp(String.raw`^(.*?)\s+${ARROW_PATTERN}\s+(.*)$`);
function splitChainOperands(line) {
	const arrowTokenRe = new RegExp(String.raw`\s+(${ARROW_PATTERN})\s+`, "g");
	const parts = [];
	const connectors = [];
	let lastIdx = 0;
	for (const m of line.matchAll(arrowTokenRe)) {
		const idx = m.index ?? 0;
		parts.push(line.slice(lastIdx, idx).trim());
		const arrow = m[1] ?? "";
		const labelRaw = m[2] ?? m[3] ?? m[4] ?? m[5];
		connectors.push({
			label: labelRaw ? cleanLabel(labelRaw) : void 0,
			dashed: arrow.includes("-.")
		});
		lastIdx = idx + m[0].length;
	}
	parts.push(line.slice(lastIdx).trim());
	return {
		parts,
		connectors
	};
}
function parseFlowchart(lines) {
	const nodes = /* @__PURE__ */ new Map();
	const edges = [];
	let direction = "TD";
	const ensureNode = (id, label) => {
		const existing = nodes.get(id);
		if (existing) {
			if (label && existing.label === existing.id) existing.label = label;
			return;
		}
		nodes.set(id, {
			id,
			label: label ?? id
		});
	};
	for (const rawLine of lines) {
		const stripped = rawLine.trim();
		if (!stripped || stripped.startsWith("%%")) continue;
		if (/^(flowchart|graph)\s+/i.test(stripped)) {
			if (/\bLR\b|\bRL\b/i.test(stripped)) direction = "LR";
			continue;
		}
		if (/^(classDef|style|linkStyle|click|class|direction|subgraph|end)\b/i.test(stripped)) continue;
		for (const stmt of stripped.split(";")) {
			const s = stmt.trim();
			if (!s) continue;
			if (EDGE_RE.test(` ${s} `) || [
				"-->",
				"-.->",
				"==>",
				"---"
			].some((tok) => s.includes(tok))) {
				const { parts, connectors } = splitChainOperands(s);
				if (parts.length >= 2 && connectors.length === parts.length - 1) {
					for (let i = 0; i < connectors.length; i += 1) {
						const leftGroup = splitOperandsOutsideDelimiters(parts[i] ?? "");
						const rightGroup = splitOperandsOutsideDelimiters(parts[i + 1] ?? "");
						const conn = connectors[i];
						for (const lTok of leftGroup) {
							const left = parseNodeToken(lTok);
							ensureNode(left.id, left.label);
							for (const rTok of rightGroup) {
								const right = parseNodeToken(rTok);
								ensureNode(right.id, right.label);
								edges.push({
									from: left.id,
									to: right.id,
									label: conn?.label,
									dashed: Boolean(conn?.dashed)
								});
							}
						}
					}
					continue;
				}
			}
			const single = parseNodeToken(s);
			if (single.id) ensureNode(single.id, single.label);
		}
	}
	return {
		direction,
		nodes,
		edges
	};
}
function renderHorizontalChain(chain, edges, maxWidth) {
	if (chain.length < 2 || chain.length > 5) return null;
	const boxes = chain.map((n) => drawBox(n.label, 28));
	const edgeWidths = edges.map((e) => e.label ? Math.max(5, cellWidth(e.label) + 4) : 4);
	if (boxes.reduce((sum, b) => sum + cellWidth(b[0] ?? ""), 0) + edgeWidths.reduce((sum, w) => sum + w, 0) > maxWidth) return null;
	const top = [];
	const mid = [];
	const bot = [];
	for (let i = 0; i < boxes.length; i += 1) {
		const box = boxes[i];
		if (!box) continue;
		top.push(box[0] ?? "");
		mid.push(box[1] ?? "");
		bot.push(box[2] ?? "");
		if (i < edges.length) {
			const ew = edgeWidths[i] ?? 4;
			const lbl = edges[i]?.label;
			const arrowMid = `${(edges[i]?.dashed ? "╌" : "─").repeat(ew - 1)}►`;
			const arrowTop = lbl ? ` ${lbl}${" ".repeat(Math.max(0, ew - cellWidth(lbl) - 1))}` : " ".repeat(ew);
			top.push(arrowTop);
			mid.push(arrowMid);
			bot.push(" ".repeat(ew));
		}
	}
	return [
		top.join(""),
		mid.join(""),
		bot.join("")
	];
}
function renderFlowchart(lines, maxWidth) {
	const { direction, nodes, edges } = parseFlowchart(lines);
	if (nodes.size === 0) return null;
	const outEdges = /* @__PURE__ */ new Map();
	const inDegree = /* @__PURE__ */ new Map();
	const incomingSources = /* @__PURE__ */ new Map();
	for (const id of nodes.keys()) {
		outEdges.set(id, []);
		inDegree.set(id, 0);
		incomingSources.set(id, []);
	}
	for (const e of edges) {
		outEdges.get(e.from)?.push(e);
		inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
		incomingSources.get(e.to)?.push(e.from);
	}
	const isSimpleChain = edges.length === nodes.size - 1 && [...outEdges.values()].every((list) => list.length <= 1) && [...inDegree.values()].every((deg) => deg <= 1);
	if (direction === "LR" && isSimpleChain) {
		const startId = [...nodes.keys()].find((id) => (inDegree.get(id) ?? 0) === 0);
		if (startId) {
			const chain = [];
			const chainEdges = [];
			let cur = startId;
			const seen = /* @__PURE__ */ new Set();
			while (cur && !seen.has(cur)) {
				seen.add(cur);
				const node = nodes.get(cur);
				if (!node) break;
				chain.push(node);
				const nextEdge = outEdges.get(cur)?.[0];
				if (!nextEdge) break;
				chainEdges.push(nextEdge);
				cur = nextEdge.to;
			}
			const horiz = renderHorizontalChain(chain, chainEdges, maxWidth);
			if (horiz) return horiz;
		}
	}
	const out = [];
	const visited = /* @__PURE__ */ new Set();
	const renderedJoin = /* @__PURE__ */ new Set();
	const renderSubtree = (nodeId, prefix, isRoot, edgeFromParent) => {
		const node = nodes.get(nodeId);
		if (!node) return;
		const deg = inDegree.get(nodeId) ?? 0;
		if (!isRoot && deg > 1 && !renderedJoin.has(nodeId)) {
			if ((incomingSources.get(nodeId) ?? []).some((src) => !visited.has(src) && src !== edgeFromParent?.from)) {
				const lbl = edgeFromParent?.label ? ` (${edgeFromParent.label})` : "";
				out.push(`${prefix}  ╰─► converges at ${truncateText(node.label, Math.max(12, maxWidth - prefix.length - 20))}${lbl}`);
				return;
			}
			renderedJoin.add(nodeId);
		}
		if (visited.has(nodeId)) {
			const lbl = edgeFromParent?.label ? ` (${edgeFromParent.label})` : "";
			out.push(`${prefix}  ╰─► ↺ ${truncateText(node.label, Math.max(12, maxWidth - prefix.length - 10))}${lbl}`);
			return;
		}
		visited.add(nodeId);
		if (!isRoot && deg > 1) {
			const sources = (incomingSources.get(nodeId) ?? []).map((s) => nodes.get(s)?.id ?? s).filter((v, i, arr) => arr.indexOf(v) === i);
			out.push(`${prefix}  (from ${sources.join(", ")})`);
		}
		const box = drawBox(node.label, maxWidth, prefix);
		out.push(...box);
		const children = outEdges.get(nodeId) ?? [];
		if (children.length === 0) return;
		if (children.length === 1 && children[0]) {
			const child = children[0];
			const stemX = `${prefix}    `;
			const lineChar = child.dashed ? "┆" : "│";
			const lbl = child.label ? ` ${child.label}` : "";
			out.push(`${stemX}${lineChar}${lbl}`);
			out.push(`${stemX}▼`);
			renderSubtree(child.to, prefix, false, child);
			return;
		}
		for (let i = 0; i < children.length; i += 1) {
			const child = children[i];
			if (!child) continue;
			const isLast = i === children.length - 1;
			const branch = isLast ? "└──►" : "├──►";
			const edgeTag = child.label ? `[${child.label}] ` : "";
			const childPrefix = `${prefix}  ${isLast ? "    " : "│   "}`;
			out.push(`${prefix}  ${branch} ${edgeTag}${truncateText(nodes.get(child.to)?.label ?? child.to, Math.max(12, maxWidth - prefix.length - edgeTag.length - 8))}`);
			const grandChildren = outEdges.get(child.to) ?? [];
			if (!visited.has(child.to)) {
				visited.add(child.to);
				if (grandChildren.length > 0) for (let j = 0; j < grandChildren.length; j += 1) {
					const gc = grandChildren[j];
					if (!gc) continue;
					if ((inDegree.get(gc.to) ?? 0) > 1) {
						if ((incomingSources.get(gc.to) ?? []).some((s) => !visited.has(s))) {
							out.push(`${childPrefix}  ╰─► converges at ${truncateText(nodes.get(gc.to)?.label ?? gc.to, Math.max(12, maxWidth - childPrefix.length - 20))}`);
							continue;
						}
					}
					out.push(`${childPrefix}  │`);
					out.push(`${childPrefix}  ▼`);
					renderSubtree(gc.to, childPrefix, false, gc);
				}
			}
		}
	};
	const roots = [...nodes.keys()].filter((id) => (inDegree.get(id) ?? 0) === 0);
	const queue = roots.length > 0 ? roots : [...nodes.keys()].slice(0, 1);
	for (let i = 0; i < queue.length; i += 1) {
		const rootId = queue[i];
		if (!rootId || visited.has(rootId)) continue;
		if (out.length > 0) out.push("");
		renderSubtree(rootId, "", true);
	}
	for (const id of nodes.keys()) if (!visited.has(id)) {
		if (out.length > 0) out.push("");
		renderSubtree(id, "", true);
	}
	return out;
}
function renderSequence(lines, maxWidth) {
	const participants = /* @__PURE__ */ new Map();
	const messages = [];
	const addParticipant = (id, label) => {
		if (!participants.has(id)) participants.set(id, cleanLabel(label ?? id));
		else if (label) participants.set(id, cleanLabel(label));
	};
	for (const raw of lines) {
		const s = raw.trim();
		if (!s || s.startsWith("%%") || /^sequenceDiagram\b/i.test(s)) continue;
		const partMatch = /^(?:participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/i.exec(s);
		if (partMatch?.[1]) {
			addParticipant(partMatch[1], partMatch[2]);
			continue;
		}
		const msgMatch = /^([A-Za-z0-9_.-]+)\s*(-->>|->>|-->|->)\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(s);
		if (msgMatch?.[1] && msgMatch[2] && msgMatch[3]) {
			addParticipant(msgMatch[1]);
			addParticipant(msgMatch[3]);
			messages.push({
				from: msgMatch[1],
				to: msgMatch[3],
				text: cleanLabel(msgMatch[4] ?? ""),
				dashed: msgMatch[2].startsWith("--")
			});
		}
	}
	if (participants.size === 0 || messages.length === 0) return null;
	const ids = [...participants.keys()];
	const count = ids.length;
	const colStep = Math.floor((maxWidth - 4) / Math.max(1, count - 1));
	if (count >= 2 && count <= 4 && colStep >= 18) {
		const centers = ids.map((_, idx) => 5 + idx * Math.min(colStep, 22));
		const totalW = (centers[count - 1] ?? 10) + 8;
		const out = [];
		const topLine = Array(totalW).fill(" ");
		const midLine = Array(totalW).fill(" ");
		const botLine = Array(totalW).fill(" ");
		for (let i = 0; i < count; i += 1) {
			const id = ids[i];
			if (!id) continue;
			const label = truncateText(participants.get(id) ?? id, 12);
			const labelW = cellWidth(label);
			const boxW = labelW + 4;
			const start = Math.max(0, (centers[i] ?? 0) - Math.floor(boxW / 2));
			const top = `╭${"─".repeat(labelW + 2)}╮`;
			const mid = `│ ${label} │`;
			const bot = `╰${"─".repeat(labelW + 2)}╯`;
			writeAtCell(topLine, start, top, totalW);
			writeAtCell(midLine, start, mid, totalW);
			writeAtCell(botLine, start, bot, totalW);
			const center = centers[i] ?? 0;
			if (center >= 0 && center < totalW) botLine[center] = "┬";
		}
		out.push(topLine.join("").trimEnd(), midLine.join("").trimEnd(), botLine.join("").trimEnd());
		const emptyLifelines = () => {
			const arr = Array(totalW).fill(" ");
			for (const c of centers) arr[c] = "│";
			return arr;
		};
		for (const msg of messages) {
			const iFrom = ids.indexOf(msg.from);
			const iTo = ids.indexOf(msg.to);
			if (iFrom < 0 || iTo < 0) continue;
			const cFrom = centers[iFrom] ?? 0;
			const cTo = centers[iTo] ?? 0;
			if (iFrom === iTo) {
				const selfLabel = truncateText(msg.text, Math.max(6, maxWidth - cFrom - 4));
				const labelRow = emptyLifelines();
				writeAtCell(labelRow, cFrom + 2, `↻ ${selfLabel}`, Math.max(totalW, cFrom + 4 + cellWidth(selfLabel)));
				out.push(labelRow.join("").trimEnd());
				const arrowRow = emptyLifelines();
				const wire = msg.dashed ? "┄" : "─";
				if (cFrom < totalW) arrowRow[cFrom] = "├";
				if (cFrom + 1 < totalW) arrowRow[cFrom + 1] = wire;
				if (cFrom + 2 < totalW) arrowRow[cFrom + 2] = "╮";
				out.push(arrowRow.join("").trimEnd());
				continue;
			}
			const left = Math.min(cFrom, cTo);
			const right = Math.max(cFrom, cTo);
			const labelRow = emptyLifelines();
			const msgText = truncateText(msg.text, Math.max(6, right - left - 2));
			writeAtCell(labelRow, left + 2, msgText, totalW);
			out.push(labelRow.join("").trimEnd());
			const arrowRow = emptyLifelines();
			const wire = msg.dashed ? "┄" : "─";
			for (let x = left + 1; x < right; x += 1) arrowRow[x] = wire;
			if (cFrom < cTo) {
				arrowRow[left] = "├";
				arrowRow[right - 1] = "►";
			} else {
				arrowRow[left + 1] = "◄";
				arrowRow[right] = "┤";
			}
			out.push(arrowRow.join("").trimEnd());
		}
		out.push(emptyLifelines().join("").trimEnd());
		return out;
	}
	return messages.map((m, idx) => {
		const arrow = m.dashed ? "╌╌►" : "──►";
		const fromLbl = participants.get(m.from) ?? m.from;
		const toLbl = participants.get(m.to) ?? m.to;
		return truncateText(`${idx + 1}. [${fromLbl}] ${arrow} [${toLbl}]: ${m.text}`, maxWidth);
	});
}
function renderStateDiagram(lines, maxWidth) {
	return renderFlowchart(lines.map((line) => {
		const trimmed = line.trim();
		if (/^stateDiagram(?:-v2)?$/i.test(trimmed)) return "flowchart TD";
		const arrowWithLabel = /^(.+?)\s*-->\s*(.+?)\s*:\s*(.+)$/.exec(trimmed);
		if (arrowWithLabel?.[1] && arrowWithLabel[2] && arrowWithLabel[3]) return `${arrowWithLabel[1].trim()} -->|${arrowWithLabel[3].trim()}| ${arrowWithLabel[2].trim()}`;
		return line;
	}), maxWidth);
}
function renderMermaidToUnicode(rawLines, maxWidth = 76) {
	const firstMeaningful = rawLines.map((l) => l.trim()).find((l) => l && !l.startsWith("%%")) ?? "";
	if (/^(?:flowchart|graph)\b/i.test(firstMeaningful)) {
		const rendered = renderFlowchart(rawLines, maxWidth);
		if (rendered && rendered.length > 0) return {
			header: "[Diagram: Flowchart]",
			lines: rendered
		};
	} else if (/^sequenceDiagram\b/i.test(firstMeaningful)) {
		const rendered = renderSequence(rawLines, maxWidth);
		if (rendered && rendered.length > 0) return {
			header: "[Diagram: Sequence]",
			lines: rendered
		};
	} else if (/^stateDiagram/i.test(firstMeaningful)) {
		const rendered = renderStateDiagram(rawLines, maxWidth);
		if (rendered && rendered.length > 0) return {
			header: "[Diagram: State]",
			lines: rendered
		};
	}
	return {
		header: "[Mermaid Diagram]",
		lines: rawLines.map((l) => l.trim()).filter((l) => l.length > 0).map((l) => truncateText(`  ${l}`, maxWidth))
	};
}
const PLAYBOOK_EXCERPT_MAX_CHARS = 2e3;
const DEFAULT_PLAYBOOK_MAX_LINES = 120;
const RULE_RE = /^- \[(candidate|proven|anti_pattern)\]\s+(.+?)\s+:: cause:\s*(.+?)\s+:: id:([0-9a-f]{8,64})\s*(?::: at:(\S+))?\s*$/;
const VALID_STATUSES = /* @__PURE__ */ new Set([
	"candidate",
	"proven",
	"anti_pattern"
]);
function sortRank(entry) {
	if (entry.antiPatternOnly) return 2;
	if (entry.status === "proven" || entry.derivedStatus === "proven") return 0;
	return 1;
}
/** Bounded excerpt for parsed rules — mirrors `getPlaybookExcerpt` semantics. */
function playbookRulesExcerpt(rules, maxLines = 20, maxChars = PLAYBOOK_EXCERPT_MAX_CHARS) {
	const sorted = [...rules.filter((rule) => rule.status !== "anti_pattern")].sort((a, b) => {
		const rank = (rule) => rule.status === "proven" ? 0 : 1;
		const byStatus = rank(a) - rank(b);
		if (byStatus !== 0) return byStatus;
		return a.at < b.at ? 1 : a.at > b.at ? -1 : 0;
	});
	const lines = [];
	let chars = 0;
	for (const rule of sorted) {
		if (lines.length >= maxLines) break;
		const line = `- [${rule.status}] ${rule.rule}`;
		if (chars + line.length + 1 > maxChars && lines.length > 0) break;
		lines.push(line);
		chars += line.length + 1;
	}
	return lines.join("\n");
}
function parsePlaybookFile(content, file) {
	const lines = content.split(/\r?\n/);
	if (lines[0]?.trim() !== "---") return {
		ok: false,
		error: "missing frontmatter opening ---"
	};
	const closeIndex = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
	if (closeIndex < 0) return {
		ok: false,
		error: "missing frontmatter closing ---"
	};
	let stack = "";
	let status;
	let maxLines = DEFAULT_PLAYBOOK_MAX_LINES;
	let updatedAt = "";
	for (const line of lines.slice(1, closeIndex)) {
		const match = /^(stack|status|maxLines|updatedAt):\s*(.+)$/.exec(line.trim());
		if (!match) continue;
		const key = match[1];
		const value = (match[2] ?? "").trim();
		if (key === "stack") stack = value.replace(/^["']|["']$/g, "");
		else if (key === "status") {
			if (!VALID_STATUSES.has(value)) return {
				ok: false,
				error: `invalid frontmatter status: ${value}`
			};
			status = value;
		} else if (key === "maxLines") {
			const parsed = Number(value);
			if (!Number.isInteger(parsed) || parsed <= 0) return {
				ok: false,
				error: `invalid frontmatter maxLines: ${value}`
			};
			maxLines = parsed;
		} else if (key === "updatedAt") updatedAt = value;
	}
	if (stack === "") return {
		ok: false,
		error: "frontmatter stack is missing or empty"
	};
	const rules = [];
	for (const line of lines.slice(closeIndex + 1)) {
		const match = RULE_RE.exec(line);
		if (!match) continue;
		rules.push({
			status: match[1],
			rule: match[2] ?? "",
			rootCause: match[3] ?? "",
			id: match[4] ?? "",
			at: match[5] ?? updatedAt
		});
	}
	const proven = rules.filter((rule) => rule.status === "proven").length;
	const candidate = rules.filter((rule) => rule.status === "candidate").length;
	const antiPattern = rules.filter((rule) => rule.status === "anti_pattern").length;
	const antiPatternOnly = rules.length > 0 && proven === 0 && candidate === 0 && antiPattern > 0;
	const derivedStatus = antiPatternOnly ? "anti_pattern" : proven > 0 ? "proven" : "candidate";
	return {
		ok: true,
		entry: {
			stack,
			file,
			status: status ?? derivedStatus,
			derivedStatus,
			maxLines,
			updatedAt,
			rules,
			ruleCounts: {
				proven,
				candidate,
				antiPattern,
				total: rules.length
			},
			excerpt: playbookRulesExcerpt(rules),
			antiPatternOnly: status === "anti_pattern" ? true : antiPatternOnly
		}
	};
}
/**
* List `.pantheon/playbooks/*.md` read-only, sorted proven → candidate →
* anti-pattern-only. Files without valid frontmatter are corrupt entries.
* Never throws, never writes.
*/
function listPlaybooks(workspaceDir) {
	const dir = join(workspaceDir, ".pantheon", "playbooks");
	if (!workspaceDir || !existsSync(dir)) return {
		state: "empty",
		playbooks: [],
		corruptEntries: [],
		corruptCount: 0,
		overflowCount: 0,
		totalFiles: 0
	};
	let names;
	try {
		names = readdirSync(dir).filter((name) => name.endsWith(".md")).sort();
	} catch {
		return {
			state: "corrupt",
			playbooks: [],
			corruptEntries: [{
				file: basename(dir),
				error: "playbooks directory unreadable"
			}],
			corruptCount: 1,
			overflowCount: 0,
			totalFiles: 0
		};
	}
	if (names.length === 0) return {
		state: "empty",
		playbooks: [],
		corruptEntries: [],
		corruptCount: 0,
		overflowCount: 0,
		totalFiles: 0
	};
	const playbooks = [];
	const corruptEntries = [];
	for (const name of names) {
		let content;
		try {
			content = readFileSync(join(dir, name), "utf8");
		} catch (err) {
			corruptEntries.push({
				file: name,
				error: err instanceof Error ? err.message : "unreadable file"
			});
			continue;
		}
		const parsed = parsePlaybookFile(content, name);
		if (!parsed.ok) corruptEntries.push({
			file: name,
			error: parsed.error
		});
		else playbooks.push(parsed.entry);
	}
	const listed = [...playbooks].sort((a, b) => {
		const byRank = sortRank(a) - sortRank(b);
		if (byRank !== 0) return byRank;
		if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
		return a.stack.localeCompare(b.stack);
	}).slice(0, 50);
	return {
		state: corruptEntries.length > 0 ? "corrupt" : listed.length > 0 ? "ok" : "empty",
		playbooks: listed,
		corruptEntries,
		corruptCount: corruptEntries.length,
		overflowCount: Math.max(0, playbooks.length - listed.length),
		totalFiles: names.length
	};
}
const GFM_ALERT_RE = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i;
function resolveArtifactRoots(workspaceDir) {
	const roots = [];
	const seen = /* @__PURE__ */ new Set();
	const pushRoot = (candidate) => {
		try {
			if (!existsSync(candidate)) return;
			const real = realpathSync(candidate);
			if (!seen.has(real)) {
				seen.add(real);
				roots.push(real);
			}
		} catch {}
	};
	pushRoot(workspaceDir);
	try {
		let cur = resolve(workspaceDir);
		for (let depth = 0; depth < 24; depth += 1) {
			const dotGit = join(cur, ".git");
			if (existsSync(dotGit)) {
				if (statSync(dotGit).isFile()) {
					const content = readFileSync(dotGit, "utf8");
					const match = /^gitdir:\s*(.+)$/m.exec(content);
					if (match?.[1]) {
						const gitDir = resolve(cur, match[1].trim());
						const commonFile = join(gitDir, "commondir");
						const commonGitDir = existsSync(commonFile) ? resolve(gitDir, readFileSync(commonFile, "utf8").trim()) : basename(dirname(gitDir)) === "worktrees" ? dirname(dirname(gitDir)) : null;
						if (commonGitDir && basename(commonGitDir) === ".git") pushRoot(dirname(commonGitDir));
					}
				}
				break;
			}
			const parent = dirname(cur);
			if (parent === cur) break;
			cur = parent;
		}
	} catch {}
	return roots;
}
function extractTitle(content, fallbackFile) {
	for (const line of content.split(/\r?\n/)) {
		const match = /^#\s+(.+?)\s*$/.exec(line.trim());
		if (match?.[1]) return match[1].trim();
	}
	return fallbackFile.replace(/\.md$/i, "");
}
const TASK_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+/;
function countMarkdownTasks(markdown) {
	let done = 0;
	let total = 0;
	let fenceChar = null;
	let fenceLen = 0;
	for (const rawLine of markdown.split(/\r?\n/)) {
		const trimmed = rawLine.trim();
		const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
		if (fenceMatch?.[1]) {
			const ch = fenceMatch[1][0];
			const len = fenceMatch[1].length;
			if (!fenceChar) {
				fenceChar = ch;
				fenceLen = len;
			} else if (ch === fenceChar && len >= fenceLen) {
				fenceChar = null;
				fenceLen = 0;
			}
			continue;
		}
		if (fenceChar) continue;
		const taskMatch = TASK_ITEM_RE.exec(rawLine);
		if (taskMatch) {
			total += 1;
			if (taskMatch[1] !== " ") done += 1;
		}
	}
	return {
		done,
		total
	};
}
function addArtifactFile(out, seenPaths, root, filePath, kind) {
	try {
		const real = realpathSync(filePath);
		if (seenPaths.has(real)) return;
		const st = statSync(real);
		if (!st.isFile()) return;
		const raw = readFileSync(real, "utf8");
		const lineCount = raw === "" ? 0 : raw.split(/\r?\n/).length;
		const relPath = relative(root, real).replace(/\\/g, "/");
		const badge = kind === "plan" ? "PLAN" : kind === "report" ? "REPORT" : "ADR";
		const tasks = countMarkdownTasks(raw);
		seenPaths.add(real);
		out.push({
			id: real,
			kind,
			badge,
			title: extractTitle(raw, basename(real)),
			path: real,
			relPath,
			modifiedMs: st.mtimeMs,
			lineCount,
			bytes: st.size,
			...tasks.total > 0 ? {
				tasksDone: tasks.done,
				tasksTotal: tasks.total
			} : {}
		});
	} catch {}
}
function scanPantheonArtifacts(workspaceDir) {
	if (!workspaceDir || !existsSync(workspaceDir)) return [];
	const roots = resolveArtifactRoots(workspaceDir);
	const out = [];
	const seenPaths = /* @__PURE__ */ new Set();
	for (const root of roots) {
		const deepworkDir = join(root, ".pantheon", "deepwork");
		if (existsSync(deepworkDir)) try {
			for (const entry of readdirSync(deepworkDir, { withFileTypes: true })) {
				if (!entry.isDirectory()) continue;
				const slugDir = join(deepworkDir, entry.name);
				for (const file of readdirSync(slugDir, { withFileTypes: true })) {
					if (!file.isFile() || !file.name.endsWith(".md")) continue;
					const kind = file.name.startsWith("VERIFICATION") ? "report" : "plan";
					addArtifactFile(out, seenPaths, root, join(slugDir, file.name), kind);
				}
			}
		} catch {}
		const reportsDir = join(root, ".pantheon", "reports");
		if (existsSync(reportsDir)) try {
			for (const file of readdirSync(reportsDir, { withFileTypes: true })) {
				if (!file.isFile() || !file.name.endsWith(".md")) continue;
				addArtifactFile(out, seenPaths, root, join(reportsDir, file.name), "report");
			}
		} catch {}
		for (const adrDir of [join(root, "docs", "adr"), join(root, ".pantheon", "memory-bank", "adr")]) {
			if (!existsSync(adrDir)) continue;
			try {
				for (const file of readdirSync(adrDir, { withFileTypes: true })) {
					if (!file.isFile() || !file.name.endsWith(".md")) continue;
					if (file.name.toLowerCase() === "readme.md") continue;
					addArtifactFile(out, seenPaths, root, join(adrDir, file.name), "adr");
				}
			} catch {}
		}
	}
	return out.sort((a, b) => b.modifiedMs - a.modifiedMs || a.relPath.localeCompare(b.relPath));
}
function wrapLine(text, width) {
	const max = Number.isInteger(width) && width >= 20 ? width : 76;
	if (text.length <= max) return [text];
	const rows = [];
	let rest = text;
	while (rest.length > max) {
		let split = rest.lastIndexOf(" ", max);
		if (split < Math.floor(max * .4)) split = max;
		rows.push(rest.slice(0, split).trimEnd());
		rest = rest.slice(split).trimStart();
	}
	if (rest.length > 0) rows.push(rest);
	return rows;
}
function simplifyLinks(line) {
	return line.replace(/(?<!!)\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, target) => {
		if (target.startsWith("file://")) {
			const clean = target.replace(/^file:\/\//, "");
			const hashIdx = clean.indexOf("#");
			const pathPart = hashIdx >= 0 ? clean.slice(0, hashIdx) : clean;
			const anchor = hashIdx >= 0 ? clean.slice(hashIdx) : "";
			const base = basename(pathPart);
			return base === label ? `${label}${anchor}` : `${label} (${base}${anchor})`;
		}
		return label;
	});
}
/** Strip inline Markdown a terminal cannot style (code ticks, emphasis,
*  strikethrough, images, autolinks, HTML tags, footnote refs, backslash
*  escapes) while keeping the words. Applied after link simplification. */
function cleanInlineMarkdown(line) {
	const escaped = [];
	let out = line.replace(/\\([\\`*_{}[\]()#+\-.!~|<>])/g, (_m, ch) => {
		escaped.push(ch);
		return `\uE000${escaped.length - 1}\uE001`;
	});
	out = out.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt) => alt ? `[img: ${alt}]` : "[img]").replace(/<(https?:\/\/[^>\s]+)>/g, "$1").replace(/<\/?[a-zA-Z][^>]*>/g, "").replace(/\[\^[^\]]+\]/g, "").replace(/`+([^`]+)`+/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1").replace(/~~([^~]+)~~/g, "$1").replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, "$1$2").replace(/(^|[^\w_])_([^_\s][^_]*?)_(?![\w_])/g, "$1$2").replace(/[ \t]{2,}(?=\S)/g, (m) => m.length > 2 ? " " : m);
	out = out.replace(/\uE000(\d+)\uE001/g, (_m, i) => escaped[Number(i)] ?? "");
	return out.replace(/ +$/, "");
}
/** Safe modal reader width capped <= 84 so OpenCode's xlarge dialog never clips. */
function artifactModalLineWidthForColumns(columns) {
	if (typeof columns !== "number" || !Number.isFinite(columns)) return 76;
	return Math.max(52, Math.min(84, Math.floor(columns) - 28));
}
/** Full-screen routed reader line width matching the terminal viewport. */
function artifactFullscreenLineWidthForColumns(columns) {
	if (typeof columns !== "number" || !Number.isFinite(columns)) return 76;
	return Math.max(58, Math.min(132, Math.floor(columns) - 8));
}
const TABLE_SEPARATOR_RE = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;
function visualLength(text) {
	return [...text].length;
}
function truncateCell(text, width) {
	const chars = [...text];
	if (chars.length <= width) return text;
	if (width <= 1) return "…";
	return `${chars.slice(0, width - 1).join("")}…`;
}
function padCell$1(text, width, align) {
	const gap = Math.max(0, width - visualLength(text));
	if (align === "right") return `${" ".repeat(gap)}${text}`;
	if (align === "center") {
		const left = Math.floor(gap / 2);
		return `${" ".repeat(left)}${text}${" ".repeat(gap - left)}`;
	}
	return `${text}${" ".repeat(gap)}`;
}
function splitTableRow(line) {
	let body = line.trim();
	if (body.startsWith("|")) body = body.slice(1);
	if (body.endsWith("|") && !body.endsWith("\\|")) body = body.slice(0, -1);
	return body.split(/(?<!\\)\|/).map((cell) => cleanInlineMarkdown(simplifyLinks(cell.trim().replace(/\\\|/g, "|"))));
}
/** Render a GFM table as an aligned box-drawn table that fits `max` columns. */
function renderMarkdownTable(rawRows, max) {
	const headerCells = splitTableRow(rawRows[0] ?? "");
	const alignCells = splitTableRow(rawRows[1] ?? "");
	const bodyRows = rawRows.slice(2).map(splitTableRow);
	const cols = Math.max(headerCells.length, ...bodyRows.map((r) => r.length));
	if (cols === 0) return [];
	const align = Array.from({ length: cols }, (_, i) => {
		const spec = (alignCells[i] ?? "").trim();
		if (spec.startsWith(":") && spec.endsWith(":")) return "center";
		if (spec.endsWith(":")) return "right";
		return "left";
	});
	const all = [headerCells, ...bodyRows];
	const widths = Array.from({ length: cols }, (_, i) => Math.max(1, ...all.map((row) => visualLength(row[i] ?? ""))));
	const total = () => widths.reduce((a, b) => a + b, 0) + cols * 3 + 1;
	while (total() > max) {
		let widest = 0;
		for (let i = 1; i < cols; i += 1) if ((widths[i] ?? 0) > (widths[widest] ?? 0)) widest = i;
		if ((widths[widest] ?? 0) <= 3) break;
		widths[widest] = (widths[widest] ?? 0) - 1;
	}
	const border = (l, m, r) => `${l}${widths.map((w) => "─".repeat(w + 2)).join(m)}${r}`;
	const row = (cells, header) => `│${widths.map((w, i) => ` ${padCell$1(truncateCell(cells[i] ?? "", w), w, header ? "left" : align[i] ?? "left")} `).join("│")}│`;
	const out = [
		{
			text: border("┌", "┬", "┐"),
			header: false
		},
		{
			text: row(headerCells, true),
			header: true
		},
		{
			text: border("├", "┼", "┤"),
			header: false
		}
	];
	for (const r of bodyRows) out.push({
		text: row(r, false),
		header: false
	});
	out.push({
		text: border("└", "┴", "┘"),
		header: false
	});
	return out;
}
/** Markdown → styled terminal lines (headings, lists, tasks, alerts, code,
*  Mermaid diagrams, tables). Pure; the TUI and the GUI both render from it. */
function formatArtifactBlocks(markdown, width = 76) {
	const max = Number.isInteger(width) && width >= 20 ? width : 76;
	const out = [];
	let blockSeq = 0;
	const fresh = () => {
		blockSeq += 1;
		return blockSeq;
	};
	const push = (style, texts, block = fresh()) => {
		for (const text of texts) out.push({
			text,
			style,
			block
		});
	};
	const lastText = () => out[out.length - 1]?.text;
	const blank = () => {
		if (out.length > 0 && lastText() !== "") push("blank", [""]);
	};
	let inMermaid = false;
	let mermaidBuffer = [];
	let inCode = false;
	let codeBlock = 0;
	let activeAlert = null;
	const rows = markdown.split(/\r?\n/);
	for (let index = 0; index < rows.length; index += 1) {
		const rawLine = rows[index] ?? "";
		const trimmed = rawLine.trim();
		if (!inCode && /^```mermaid/i.test(trimmed)) {
			inMermaid = true;
			inCode = true;
			codeBlock = fresh();
			mermaidBuffer = [];
			continue;
		}
		if (/^```/.test(trimmed)) {
			if (inCode) {
				if (inMermaid) {
					const rendered = renderMermaidToUnicode(mermaidBuffer, max);
					push("diagram-label", [rendered.header], codeBlock);
					push("diagram", rendered.lines, codeBlock);
					mermaidBuffer = [];
				}
				inCode = false;
				inMermaid = false;
				push("blank", [""]);
			} else {
				inCode = true;
				codeBlock = fresh();
				const lang = trimmed.slice(3).trim();
				push("code-label", [lang ? `[Code: ${lang}]` : "[Code]"], codeBlock);
			}
			continue;
		}
		if (inCode) {
			if (inMermaid) mermaidBuffer.push(rawLine);
			else push("code", wrapLine(`  ${rawLine.replace(/\t/g, "  ").trimEnd()}`, max), codeBlock);
			continue;
		}
		if (trimmed.startsWith("|") && TABLE_SEPARATOR_RE.test((rows[index + 1] ?? "").trim())) {
			const tableRows = [];
			let cursor = index;
			while (cursor < rows.length && (rows[cursor] ?? "").trim().startsWith("|")) {
				tableRows.push((rows[cursor] ?? "").trim());
				cursor += 1;
			}
			index = cursor - 1;
			activeAlert = null;
			const tableBlock = fresh();
			for (const line of renderMarkdownTable(tableRows, max)) push(line.header ? "table-header" : "table", [line.text], tableBlock);
			continue;
		}
		const alertMatch = GFM_ALERT_RE.exec(trimmed);
		if (alertMatch?.[1]) {
			activeAlert = alertMatch[1].toUpperCase();
			push(alertStyle(activeAlert), [`[${activeAlert}]`]);
			continue;
		}
		if (trimmed.startsWith(">")) {
			const body = cleanInlineMarkdown(simplifyLinks(trimmed.replace(/^>\s?/, "")));
			if (body === "") continue;
			const prefix = activeAlert ? "  " : "> ";
			push(activeAlert ? alertStyle(activeAlert) : "quote", wrapLine(`${prefix}${body}`, max));
			continue;
		}
		activeAlert = null;
		if (trimmed === "---" || trimmed === "***" || trimmed === "___") {
			push("rule", ["─".repeat(Math.min(max, 64))]);
			continue;
		}
		if (trimmed === "") {
			blank();
			continue;
		}
		const cleaned = cleanInlineMarkdown(simplifyLinks(rawLine));
		const hMatch = /^(#{1,6})\s+(.+)$/.exec(cleaned.trim());
		if (hMatch?.[1] && hMatch[2]) {
			const level = hMatch[1].length;
			blank();
			if (level === 1) push("h1", wrapLine(hMatch[2].toUpperCase(), max));
			else if (level === 2) push("h2", wrapLine(hMatch[2], max));
			else push("h3", wrapLine(`· ${hMatch[2]}`, max));
			continue;
		}
		const taskMatch = /^[-*+]\s+\[([ xX])\]\s+(.+)$/.exec(cleaned.trim());
		if (taskMatch?.[2]) {
			const done = taskMatch[1] !== " ";
			push(done ? "task-done" : "task-open", wrapLine(`${done ? "☑" : "☐"} ${taskMatch[2]}`, max));
			continue;
		}
		const bulletMatch = /^([-*+])\s+(.+)$/.exec(cleaned.trim());
		if (bulletMatch?.[2]) {
			const depth = Math.min(3, Math.floor((cleaned.length - cleaned.trimStart().length) / 2));
			push("bullet", wrapLine(`${"  ".repeat(depth)}• ${bulletMatch[2]}`, max));
			continue;
		}
		if (/^\d+[.)]\s+/.test(cleaned.trim())) {
			push("bullet", wrapLine(cleaned.trim(), max));
			continue;
		}
		push("body", wrapLine(cleaned.trimEnd(), max));
	}
	while (out.length > 0 && out[out.length - 1]?.text === "") out.pop();
	return out;
}
function alertStyle(kind) {
	return kind === "NOTE" || kind === "TIP" ? "alert-info" : "alert-warn";
}
/** Paginate styled lines, moving an atomic block (table, code, diagram) to the
*  next page instead of splitting it whenever it fits on a page of its own. */
function paginateArtifactBlocks(lines, pageSize = 16) {
	const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 16;
	if (lines.length === 0) return [[]];
	const pages = [];
	let current = [];
	let index = 0;
	while (index < lines.length) {
		const line = lines[index];
		let blockEnd = index;
		while (blockEnd + 1 < lines.length && lines[blockEnd + 1]?.block === line.block) blockEnd += 1;
		const blockLen = blockEnd - index + 1;
		if (blockLen > 1 && blockLen <= size && current.length + blockLen > size && current.length > 0) {
			pages.push(current);
			current = [];
		}
		current.push(line);
		if (current.length >= size) {
			pages.push(current);
			current = [];
		}
		index += 1;
	}
	if (current.length > 0) pages.push(current);
	return pages.map((page) => page[0]?.style === "blank" && page.length > 1 ? page.slice(1) : page);
}
function artifactKindLabel(kind, isPt = false) {
	if (kind === "plan") return isPt ? "Plano" : "Plan";
	if (kind === "report") return isPt ? "Relatório" : "Report";
	return isPt ? "Decisão (ADR)" : "Decision (ADR)";
}
function artifactKindBadge(kind, isPt = false) {
	if (kind === "plan") return isPt ? "Plano" : "Plan";
	if (kind === "report") return isPt ? "Relatório" : "Report";
	return isPt ? "Decisão" : "Decision";
}
const ARTIFACT_KIND_FILTERS = [
	"all",
	"plan",
	"report",
	"adr"
];
function filterArtifactsByKind(entries, filter) {
	return filter === "all" ? [...entries] : entries.filter((entry) => entry.kind === filter);
}
function artifactCountsByKind(entries) {
	const counts = {
		all: entries.length,
		plan: 0,
		report: 0,
		adr: 0
	};
	for (const entry of entries) counts[entry.kind] += 1;
	return counts;
}
/** Compact relative age: `now`, `5m`, `3h`, `2d`, `2mo`. Empty for bad input. */
function formatArtifactAge(modifiedMs, now = Date.now(), isPt = false) {
	if (!Number.isFinite(modifiedMs) || !Number.isFinite(now)) return "";
	const sec = Math.max(0, Math.floor((now - modifiedMs) / 1e3));
	if (sec < 60) return isPt ? "agora" : "now";
	const min = Math.floor(sec / 60);
	if (min < 60) return `${min}m`;
	const hours = Math.floor(min / 60);
	if (hours < 24) return `${hours}h`;
	const days = Math.floor(hours / 24);
	if (days < 30) return `${days}d`;
	const months = Math.floor(days / 30);
	if (months < 12) return isPt ? `${months}m\u00EAs` : `${months}mo`;
	return `${Math.floor(months / 12)}y`;
}
/** Page-aligned visible window of a list that always contains `selected`. */
function artifactListWindow(selected, total, size) {
	const span = Math.max(1, Math.floor(size));
	const count = Math.max(0, Math.floor(total));
	if (count <= span) return {
		start: 0,
		end: count
	};
	const clamped = Math.min(Math.max(0, Math.floor(selected)), count - 1);
	const start = Math.floor(clamped / span) * span;
	return {
		start,
		end: Math.min(count, start + span)
	};
}
/** Compact `done/total` progress string for artifacts containing Markdown tasks. */
function formatTaskProgress(entry) {
	if (!entry || typeof entry.tasksTotal !== "number" || entry.tasksTotal <= 0) return "";
	return `${typeof entry.tasksDone === "number" && entry.tasksDone >= 0 ? Math.min(entry.tasksDone, entry.tasksTotal) : 0}/${entry.tasksTotal}`;
}
/** Human-readable byte size (`904 B`, `4.2 KB`, `1.5 MB`). */
function formatArtifactBytes(bytes) {
	if (!Number.isFinite(bytes) || bytes < 0) return "";
	if (bytes < 1024) return `${Math.round(bytes)} B`;
	if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / 1048576).toFixed(1)} MB`;
}
/** Case-insensitive substring filter over artifact `title` and `relPath`. */
function filterArtifactsByQuery(entries, query) {
	const q = query.trim().toLowerCase();
	if (!q) return [...entries];
	return entries.filter((entry) => entry.title.toLowerCase().includes(q) || entry.relPath.toLowerCase().includes(q));
}
/** Visual line wrapping mode: `'none'` only for pre-sized monospace blocks. */
function artifactLineWrapMode(style) {
	switch (style) {
		case "table":
		case "table-header":
		case "diagram":
		case "diagram-label":
		case "code":
		case "code-label":
		case "rule": return "none";
		default: return "word";
	}
}
/** Visual page progress bar + counter (e.g. `━━●──── 2/5`). */
function formatPageIndicator(pageIndex, pageCount, width = 7) {
	const total = Math.max(1, Math.floor(pageCount));
	if (total <= 1) return "1/1";
	const cur = Math.min(Math.max(0, Math.floor(pageIndex)), total - 1);
	const barWidth = Math.max(3, Math.floor(width));
	const pos = Math.round(cur / (total - 1) * (barWidth - 1));
	return `${`${"━".repeat(pos)}●${"─".repeat(barWidth - 1 - pos)}`} ${cur + 1}/${total}`;
}
/**
* Memory subsection lines: stats always (when readable), FTS search hits
* when `query` is given (the Artifacts search box drives it), plus the
* 1-hop neighbors of the first hit labeled `depth 1`.
*/
function buildMemorySectionLines(workspaceDir, opts) {
	const lang = opts?.isPt ? "pt-BR" : "en";
	const lines = [`◆ ${t(I18N.memoryPlaybooks.memoryTitle, lang)} — .pantheon/memory/memory.db`];
	const stats = readMemoryStats(workspaceDir);
	if (stats.state === "corrupt") {
		lines.push(`⚠ ${t(I18N.memoryPlaybooks.memoryCorrupt, lang)}${stats.error ? `: ${stats.error}` : ""}`);
		return lines;
	}
	if (stats.state === "empty") {
		lines.push(t(I18N.memoryPlaybooks.memoryMissing, lang));
		return lines;
	}
	lines.push(`memories ${stats.counts.memories} · checkpoints ${stats.counts.contextCheckpoints} · manual goals ${stats.counts.manualGoals} · edges ${stats.counts.memoryEdges} · FTS ${stats.ftsPresent ? "yes" : "no"}`);
	const query = (opts?.query ?? "").trim();
	if (query === "") {
		lines.push(t(I18N.memoryPlaybooks.memorySearchHint, lang));
		return lines;
	}
	const search = searchMemories(workspaceDir, query);
	if (search.state === "corrupt") {
		lines.push(`⚠ ${t(I18N.memoryPlaybooks.memoryCorrupt, lang)}${search.error ? `: ${search.error}` : ""}`);
		return lines;
	}
	if (search.hits.length === 0) {
		lines.push(t(I18N.memoryPlaybooks.memoryNoHits, lang));
		return lines;
	}
	for (const hit of search.hits) lines.push(`- [${hit.namespace}] ${hit.key}: ${hit.excerpt}`);
	if (search.overflowCount > 0) lines.push(`+${search.overflowCount} more (≤20 hits)`);
	const first = search.hits[0];
	const walk = traverseMemory1Hop(workspaceDir, "memory", first.key);
	if (walk.state === "corrupt") lines.push(`⚠ 1-hop: ${walk.error ?? "corrupt"}`);
	else if (walk.neighbors.length === 0) lines.push(`1-hop (depth 1) of memory:${first.key}: —`);
	else {
		const rendered = walk.neighbors.map((neighbor) => `${neighbor.direction === "out" ? "→" : "←"} ${neighbor.neighborType}:${neighbor.neighborId} (${neighbor.edge})`).join(" · ");
		lines.push(`1-hop (depth 1) of memory:${first.key}: ${rendered}`);
	}
	return lines;
}
/**
* Playbooks subsection lines: proven → candidate playbooks with bounded
* excerpt previews, then anti-pattern-only playbooks visually separated
* with status + rule count only (their rule text is excluded, mirroring
* `getPlaybookExcerpt`). Corrupt files banner and list by filename.
*/
function buildPlaybooksSectionLines(workspaceDir, opts) {
	const lang = opts?.isPt ? "pt-BR" : "en";
	const lines = [`◆ ${t(I18N.memoryPlaybooks.playbooksTitle, lang)} — .pantheon/playbooks`];
	const load = listPlaybooks(workspaceDir);
	if (load.state === "empty") {
		lines.push(t(I18N.memoryPlaybooks.playbooksMissing, lang));
		return lines;
	}
	if (load.corruptCount > 0) {
		lines.push(`⚠ ${t(I18N.memoryPlaybooks.playbooksCorrupt, lang)} (${load.corruptCount})`);
		for (const corrupt of load.corruptEntries) lines.push(`- ${corrupt.file}: ${corrupt.error}`);
	}
	const main = load.playbooks.filter((entry) => !entry.antiPatternOnly);
	const antiPattern = load.playbooks.filter((entry) => entry.antiPatternOnly);
	for (const entry of main) {
		lines.push(`- [${entry.status}] ${entry.stack} · ${entry.ruleCounts.total} rule(s)${entry.updatedAt ? ` · ${entry.updatedAt}` : ""}`);
		if (entry.excerpt !== "") for (const excerptLine of entry.excerpt.split("\n")) lines.push(`  ${excerptLine}`);
	}
	if (antiPattern.length > 0) {
		lines.push(t(I18N.memoryPlaybooks.antiPatternSection, lang));
		for (const entry of antiPattern) lines.push(`- [anti_pattern] ${entry.stack} · ${entry.ruleCounts.antiPattern} anti-pattern rule(s) excluded · ${entry.ruleCounts.total} total`);
	}
	if (load.overflowCount > 0) lines.push(`+${load.overflowCount} more playbook(s)`);
	return lines;
}
// src/mouse-click.ts
/** Shared mouse-event helpers for OpenTUI shortcuts and dialog controls.
*
*  Opening or closing a dialog inside `onMouseDown` lets the subsequent
*  `mouseup` event hit the newly-mounted (or underlying) surface — e.g. the
*  dialog backdrop's `onMouseUp` immediately dismisses a freshly opened modal.
*  Handling clicks on `onMouseUp` after stopping propagation on both `down`
*  and `up` keeps opened windows persistent across mouse release. */
function stopMouseEvent(event) {
	const stop = event?.stopPropagation;
	if (typeof stop === "function") stop.call(event);
}
function handleMouseClick(event, action) {
	stopMouseEvent(event);
	action?.();
}
// src/tui-prefs.ts
const LEGACY_TUI_PREFS_STORAGE_KEY = "tui-prefs";
const NAMESPACED_TUI_PREFS_STORAGE_KEY_PREFIX = "tui-prefs:";
/** Marker used to detect a freshly-created namespaced store (no exists API). */
const LEGACY_MIGRATION_PROBE_KEY = "__pantheonTuiPrefsMigrationProbe";
const PREFS_SYMBOL = Symbol.for("pantheon.tui.prefs.v1");
const DRAFT_PREVIEW_SYMBOL = Symbol.for("pantheon.tui.draft_preview.v1");
function normalizeTuiPrefsNamespace(value) {
	if (typeof value !== "string") return void 0;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : void 0;
}
/** Resolve the server/location namespace from a host `LocationRef`-shaped
*  object: workspace id when present (stable per server), else directory. */
function resolveTuiPrefsNamespace(location) {
	if (typeof location !== "object" || location === null) return void 0;
	const ref = location;
	return normalizeTuiPrefsNamespace(ref.workspaceID) ?? normalizeTuiPrefsNamespace(ref.directory);
}
/** The host storage key for a namespace; absent/blank stays on the legacy key. */
function resolveTuiPrefsStorageKey(namespace) {
	const normalized = normalizeTuiPrefsNamespace(namespace);
	return normalized === void 0 ? LEGACY_TUI_PREFS_STORAGE_KEY : `${NAMESPACED_TUI_PREFS_STORAGE_KEY_PREFIX}${normalized}`;
}
function deriveTuiPrefsNamespace(context) {
	try {
		const ctx = context;
		let location = ctx?.location;
		if (location === void 0 && typeof ctx?.data?.location?.default === "function") location = ctx.data.location.default();
		return resolveTuiPrefsNamespace(location);
	} catch {
		return;
	}
}
function getStoreRegistry() {
	const g = globalThis;
	const raw = g[PREFS_SYMBOL];
	if (typeof raw === "object" && raw !== null && "stores" in raw && raw.stores instanceof Map) return raw;
	const registry = { stores: /* @__PURE__ */ new Map() };
	if (Array.isArray(raw) && raw.length >= 2) registry.stores.set(LEGACY_TUI_PREFS_STORAGE_KEY, raw);
	g[PREFS_SYMBOL] = registry;
	return registry;
}
function stash() {
	const raw = globalThis[PREFS_SYMBOL];
	if (Array.isArray(raw)) return raw;
	if (typeof raw === "object" && raw !== null && "stores" in raw && raw.stores instanceof Map) {
		const registry = raw;
		return registry.activeKey === void 0 ? void 0 : registry.stores.get(registry.activeKey);
	}
}
function getDraftPreviewSignal() {
	const g = globalThis;
	if (!g[DRAFT_PREVIEW_SYMBOL]) g[DRAFT_PREVIEW_SYMBOL] = createSignal(void 0);
	return g[DRAFT_PREVIEW_SYMBOL];
}
/** Set the active draft preview overlay (used by settings window to provide live preview). */
function setTuiDraftPreview(draft) {
	const [, setDraft] = getDraftPreviewSignal();
	setDraft(draft && Object.keys(draft).length > 0 ? { ...draft } : void 0);
}
/** Clear the active draft preview overlay. */
function clearTuiDraftPreview() {
	const [, setDraft] = getDraftPreviewSignal();
	setDraft(void 0);
}
/** The active draft preview accessor. */
function tuiDraftPreview() {
	const [draft] = getDraftPreviewSignal();
	return draft();
}
function hasLegacyMigrationProbe(value) {
	if (typeof value !== "object" || value === null) return false;
	return value[LEGACY_MIGRATION_PROBE_KEY] === true;
}
function selfHealTuiPrefs(handle) {
	if (!handle[0]?.layout || typeof handle[0]?.sidebar?.context?.turnCost !== "boolean" || typeof handle[0]?.sidebar?.context?.tokenAnatomy !== "boolean") handle[1]((draft) => {
		if (!draft.layout) draft.layout = { ...DEFAULT_TUI_PREFS.layout };
		if (draft.sidebar?.context) {
			if (typeof draft.sidebar.context.turnCost !== "boolean") draft.sidebar.context.turnCost = true;
			if (typeof draft.sidebar.context.tokenAnatomy !== "boolean") draft.sidebar.context.tokenAnatomy = true;
		}
	}).catch(() => {});
}
function copyTuiPrefsIntoDraft(draft, prefs) {
	draft.version = 1;
	draft.layout = { ...prefs.layout };
	if (prefs.theme) draft.theme = { ...prefs.theme };
	else delete draft.theme;
	draft.sidebar = {
		header: { ...prefs.sidebar.header },
		pinnedSessions: [...prefs.sidebar.pinnedSessions ?? []],
		blocks: { ...prefs.sidebar.blocks },
		context: { ...prefs.sidebar.context }
	};
	draft.footer = { ...prefs.footer };
	delete draft[LEGACY_MIGRATION_PROBE_KEY];
}
/** Create (or reuse) the durable prefs store. Fail-open: without host
*  storage the consumers fall back to DEFAULT_TUI_PREFS (read-only).
*
*  The storage key is namespaced by `namespace` (server/location) when
*  available; otherwise it defaults to the legacy `tui-prefs` key. When the
*  namespaced key is opened for the first time, the legacy prefs are read
*  once, copied into the namespaced store, and the legacy key is left intact. */
function initTuiPrefs(context, namespace) {
	const registry = getStoreRegistry();
	const storageKey = resolveTuiPrefsStorageKey(normalizeTuiPrefsNamespace(namespace) ?? deriveTuiPrefsNamespace(context));
	if (registry.stores.has(storageKey)) {
		registry.activeKey = storageKey;
		return;
	}
	try {
		if (storageKey === "tui-prefs") {
			const handle = context.storage?.store?.(storageKey, { initial: DEFAULT_TUI_PREFS });
			if (handle !== void 0) {
				registry.stores.set(storageKey, handle);
				registry.activeKey = storageKey;
				selfHealTuiPrefs(handle);
			}
			return;
		}
		const probeInitial = {
			...DEFAULT_TUI_PREFS,
			[LEGACY_MIGRATION_PROBE_KEY]: true
		};
		const handle = context.storage?.store?.(storageKey, { initial: probeInitial });
		if (handle === void 0) return;
		const needsMigration = hasLegacyMigrationProbe(handle[0]);
		registry.stores.set(storageKey, handle);
		registry.activeKey = storageKey;
		if (needsMigration) {
			const legacyPrefs = normalizeTuiPrefs((context.storage?.store?.(LEGACY_TUI_PREFS_STORAGE_KEY, { initial: DEFAULT_TUI_PREFS }))?.[0]);
			handle[1]((draft) => {
				copyTuiPrefsIntoDraft(draft, legacyPrefs);
			}).catch(() => {});
			return;
		}
		selfHealTuiPrefs(handle);
	} catch {}
}
/** Deep clone and overlay staged settings draft onto base TuiPrefs. */
function previewTuiPrefs(base, draft) {
	if (!draft || Object.keys(draft).length === 0) return base;
	let hasTui = false;
	for (const k of Object.keys(draft)) if (k.startsWith("tui.")) {
		hasTui = true;
		break;
	}
	if (!hasTui) return base;
	const normalized = normalizeTuiPrefs(base);
	const effective = {
		version: 1,
		layout: { ...normalized.layout },
		...normalized.theme ? { theme: { ...normalized.theme } } : {},
		sidebar: {
			header: { ...normalized.sidebar.header },
			...normalized.sidebar.pinnedSessions ? { pinnedSessions: [...normalized.sidebar.pinnedSessions] } : {},
			blocks: { ...normalized.sidebar.blocks },
			context: { ...normalized.sidebar.context }
		},
		footer: { ...normalized.footer }
	};
	for (const [id, value] of Object.entries(draft)) if (id.startsWith("tui.")) applyTuiRow(effective, id, value);
	return effective;
}
/** The raw persisted prefs from host storage (no draft overlay). */
function savedTuiPrefs() {
	const s = stash()?.[0];
	if (!s) return DEFAULT_TUI_PREFS;
	return normalizeTuiPrefs(s);
}
/** The live reactive prefs (read properties inside memos/JSX — tracked).
*  When a settings window has an active draft, preview overlays on top
*  of durable storage in real time. */
function tuiPrefs() {
	const base = savedTuiPrefs();
	const preview = tuiDraftPreview();
	if (!preview) return base;
	return previewTuiPrefs(base, preview);
}
/** Stage a mutation against the durable store; resolves when persisted. */
function mutateTuiPrefs(mutation) {
	const handle = stash();
	if (handle === void 0) return Promise.resolve();
	return handle[1](mutation);
}
const GAUGE_STYLES = Object.freeze([
	"both",
	"bar",
	"percent",
	"off"
]);
const ENABLED_CYCLE = Object.freeze(["enabled", "disabled"]);
const BAR_SHAPES_CYCLE = Object.freeze([
	"smooth",
	"line",
	"block",
	"ascii",
	"dots",
	"braille"
]);
const BAR_WIDTHS_CYCLE = Object.freeze([
	"standard",
	"compact",
	"wide",
	"full"
]);
const LAYOUT_PRESETS_CYCLE = Object.freeze(["comfortable", "compact"]);
const SEPARATOR_STYLES_CYCLE = Object.freeze([
	"spaces",
	"pipes",
	"dots",
	"slashes"
]);
const SETTINGS_VIEW_MODES = Object.freeze([
	"docked",
	"fullscreen",
	"dialog"
]);
const LANGUAGE_CYCLE = Object.freeze([
	"auto",
	"pt-BR",
	"en"
]);
const THEME_MODES_CYCLE = Object.freeze([
	"auto",
	"dark",
	"light"
]);
const ACCENT_COLORS_CYCLE = Object.freeze([
	"host",
	"pantheon",
	"emerald",
	"cyan",
	"amber",
	"purple",
	"rose"
]);
const ACCENT_PALETTE = {
	host: {
		primary: "#fba970",
		hover: "#fdba74",
		muted: "#a1a1aa"
	},
	pantheon: {
		primary: "#fba970",
		hover: "#fdba74",
		muted: "#a1a1aa"
	},
	emerald: {
		primary: "#10b981",
		hover: "#34d399",
		muted: "#059669"
	},
	cyan: {
		primary: "#06b6d4",
		hover: "#22d3ee",
		muted: "#0891b2"
	},
	amber: {
		primary: "#f59e0b",
		hover: "#fbbf24",
		muted: "#d97706"
	},
	purple: {
		primary: "#a855f7",
		hover: "#c084fc",
		muted: "#9333ea"
	},
	rose: {
		primary: "#f43f5e",
		hover: "#fb7185",
		muted: "#e11d48"
	}
};
function resolveThemeIsLight$1(mode, hostIsLight) {
	if (mode === "light") return true;
	if (mode === "dark") return false;
	return hostIsLight;
}
function resolveAccentColor(accent, contextTheme) {
	if (!accent || accent === "host") return contextTheme?.text?.feedback?.warning?.base ?? contextTheme?.text?.base ?? "#fba970";
	return ACCENT_PALETTE[accent]?.primary ?? "#fba970";
}
const DEFAULT_TUI_PREFS = {
	version: 1,
	layout: {
		preset: "comfortable",
		separator: "spaces",
		settingsView: "docked",
		language: "auto"
	},
	theme: {
		mode: "auto",
		accent: "host"
	},
	sidebar: {
		header: {
			version: true,
			preset: true,
			session: true
		},
		pinnedSessions: [],
		blocks: {
			context: true,
			git: true,
			todo: true,
			dispatch: true
		},
		context: {
			gauge: "both",
			barShape: "smooth",
			barWidth: "standard",
			evenMark: false,
			tokens: true,
			spent: true,
			modelUsage: true,
			performance: true,
			localSpend: true,
			turnCost: true,
			tokenAnatomy: true
		}
	},
	footer: {
		prompt: true,
		home: true
	}
};
function asBool(value, fallback) {
	return typeof value === "boolean" ? value : fallback;
}
/** Deep-merge stored JSON over the defaults; unknown keys and junk are ignored. */
function normalizeTuiPrefs(raw) {
	const stored = typeof raw === "object" && raw !== null ? raw : {};
	const layout = typeof stored.layout === "object" && stored.layout !== null ? stored.layout : {};
	const sidebar = typeof stored.sidebar === "object" && stored.sidebar !== null ? stored.sidebar : {};
	const header = typeof sidebar.header === "object" && sidebar.header !== null ? sidebar.header : {};
	const blocks = typeof sidebar.blocks === "object" && sidebar.blocks !== null ? sidebar.blocks : {};
	const context = typeof sidebar.context === "object" && sidebar.context !== null ? sidebar.context : {};
	const footer = typeof stored.footer === "object" && stored.footer !== null ? stored.footer : {};
	const rawTheme = typeof stored.theme === "object" && stored.theme !== null ? stored.theme : {};
	const themeMode = THEME_MODES_CYCLE.includes(rawTheme.mode) ? rawTheme.mode : DEFAULT_TUI_PREFS.theme?.mode ?? "auto";
	const themeAccent = ACCENT_COLORS_CYCLE.includes(rawTheme.accent) ? rawTheme.accent : DEFAULT_TUI_PREFS.theme?.accent ?? "host";
	const preset = LAYOUT_PRESETS_CYCLE.includes(layout.preset) ? layout.preset : DEFAULT_TUI_PREFS.layout.preset;
	const separator = SEPARATOR_STYLES_CYCLE.includes(layout.separator) ? layout.separator : DEFAULT_TUI_PREFS.layout.separator;
	const settingsView = SETTINGS_VIEW_MODES.includes(layout.settingsView) ? layout.settingsView : DEFAULT_TUI_PREFS.layout.settingsView;
	const language = LANGUAGE_CYCLE.includes(layout.language) ? layout.language : DEFAULT_TUI_PREFS.layout.language;
	const gauge = GAUGE_STYLES.includes(context.gauge) ? context.gauge : DEFAULT_TUI_PREFS.sidebar.context.gauge;
	const barShape = BAR_SHAPES_CYCLE.includes(context.barShape) ? context.barShape : DEFAULT_TUI_PREFS.sidebar.context.barShape;
	const barWidth = BAR_WIDTHS_CYCLE.includes(context.barWidth) ? context.barWidth : DEFAULT_TUI_PREFS.sidebar.context.barWidth;
	const evenMark = asBool(context.evenMark, DEFAULT_TUI_PREFS.sidebar.context.evenMark);
	return {
		version: 1,
		layout: {
			preset,
			separator,
			settingsView,
			language
		},
		theme: {
			mode: themeMode,
			accent: themeAccent
		},
		sidebar: {
			header: {
				version: asBool(header.version, true),
				preset: asBool(header.preset, true),
				session: asBool(header.session, true)
			},
			pinnedSessions: Array.isArray(sidebar.pinnedSessions) ? sidebar.pinnedSessions.filter((s) => typeof s === "string") : [],
			blocks: {
				context: asBool(blocks.context, true),
				git: asBool(blocks.git, true),
				todo: asBool(blocks.todo, true),
				dispatch: asBool(blocks.dispatch, true)
			},
			context: {
				gauge,
				barShape,
				barWidth,
				evenMark,
				tokens: asBool(context.tokens, true),
				spent: asBool(context.spent, true),
				modelUsage: asBool(context.modelUsage, true),
				performance: asBool(context.performance, true),
				localSpend: asBool(context.localSpend, true),
				turnCost: asBool(context.turnCost, true),
				tokenAnatomy: asBool(context.tokenAnatomy, true)
			}
		},
		footer: {
			prompt: asBool(footer.prompt, true),
			home: asBool(footer.home, true)
		}
	};
}
const onOff = ENABLED_CYCLE;
const row = (id, name, value, note) => ({
	id,
	name,
	value: value ? "enabled" : "disabled",
	cycle: onOff,
	note
});
function buildTuiTab(prefs, languagePref) {
	const isPt = resolveLanguage(languagePref ?? prefs.layout?.language) === "pt-BR";
	return {
		id: "tui",
		title: "TUI",
		groups: [
			{
				title: isPt ? "Predefinição & Layout" : "Preset & Layout",
				rows: [
					{
						id: "tui.layout.preset",
						name: isPt ? "Predefinição de layout" : "Layout preset",
						value: prefs.layout?.preset ?? DEFAULT_TUI_PREFS.layout.preset,
						cycle: LAYOUT_PRESETS_CYCLE,
						note: isPt ? "comfortable | compact — define espaçamento e bordas" : "comfortable | compact — sets spacing & borders"
					},
					{
						id: "tui.layout.separator",
						name: isPt ? "Separador" : "Separator",
						value: prefs.layout?.separator ?? DEFAULT_TUI_PREFS.layout.separator,
						cycle: SEPARATOR_STYLES_CYCLE,
						note: isPt ? "spaces | pipes | dots | slashes — glifos na linha de status" : "spaces | pipes | dots | slashes — status line glyphs"
					},
					{
						id: "tui.layout.settingsView",
						name: isPt ? "Superfície de configurações" : "Settings surface",
						value: tuiRowValue(prefs, "tui.layout.settingsView") ?? "docked",
						cycle: SETTINGS_VIEW_MODES,
						note: isPt ? "docked (acima do prompt) | fullscreen | dialog" : "docked (above prompt) | fullscreen router page | dialog overlay"
					},
					{
						id: "tui.layout.language",
						name: isPt ? "Idioma / Language" : "Language / Idioma",
						value: tuiRowValue(prefs, "tui.layout.language") ?? "auto",
						cycle: LANGUAGE_CYCLE,
						note: isPt ? "auto (detecta via fuso/locale) | pt-BR (Português) | en (English)" : "auto (detect via timezone/locale) | pt-BR (Português) | en (English)"
					}
				]
			},
			{
				title: isPt ? "Cores & Tema" : "Colors & Theme",
				rows: [{
					id: "tui.theme.mode",
					name: isPt ? "Modo do tema" : "Theme mode",
					value: tuiRowValue(prefs, "tui.theme.mode") ?? "auto",
					cycle: THEME_MODES_CYCLE,
					note: isPt ? "auto (segue o OpenCode) | dark | light" : "auto (follow OpenCode theme) | dark | light"
				}, {
					id: "tui.theme.accent",
					name: isPt ? "Cor de destaque" : "Accent color",
					value: tuiRowValue(prefs, "tui.theme.accent") ?? "host",
					cycle: ACCENT_COLORS_CYCLE,
					note: isPt ? "host (segue tema) | pantheon | emerald | cyan | amber | purple | rose" : "host (follow theme) | pantheon | emerald | cyan | amber | purple | rose"
				}]
			},
			{
				title: isPt ? "Barras & Medidores" : "Bars & Gauges",
				rows: [
					{
						id: "tui.sidebar.context.barShape",
						name: isPt ? "Formato da barra" : "Bar shape",
						value: prefs.sidebar.context.barShape,
						cycle: BAR_SHAPES_CYCLE,
						note: "line (━─) | block (▰▱) | smooth (█░) | ascii (=) | dots (●○) | braille"
					},
					{
						id: "tui.sidebar.context.barWidth",
						name: isPt ? "Largura da barra" : "Bar width",
						value: prefs.sidebar.context.barWidth,
						cycle: BAR_WIDTHS_CYCLE,
						note: isPt ? "standard (12) | compact (8) | wide (16) | full (20 células)" : "standard (12) | compact (8) | wide (16) | full (20 cells)"
					},
					row("tui.sidebar.context.evenMark", isPt ? "Marca central (50%)" : "Even-use mark", prefs.sidebar.context.evenMark, isPt ? "| indicador aos 50% nas barras de medição" : "| indicator at 50% midpoint in gauge bars"),
					{
						id: "tui.sidebar.context.gauge",
						name: isPt ? "Estilo do medidor" : "Gauge style",
						value: prefs.sidebar.context.gauge,
						cycle: GAUGE_STYLES,
						note: "both | bar | percent | off — `▰▱ 42% of 200k`"
					}
				]
			},
			{
				title: isPt ? "Cabeçalho da barra lateral" : "Sidebar header",
				rows: [
					row("tui.sidebar.header.version", isPt ? "Linha de versão" : "Version line", prefs.sidebar.header.version, isPt ? "linha `Pantheon v…`" : "the `Pantheon v…` line"),
					row("tui.sidebar.header.preset", isPt ? "Linha de preset" : "Preset line", prefs.sidebar.header.preset, isPt ? "linha `▸ preset · provider`" : "the `▸ preset · provider` line"),
					row("tui.sidebar.header.session", isPt ? "Linha de sessão" : "Session line", prefs.sidebar.header.session, isPt ? "título da sessão ativa" : "the active session title")
				]
			},
			{
				title: isPt ? "Blocos da barra lateral" : "Sidebar blocks",
				rows: [
					row("tui.sidebar.block.context", isPt ? "Bloco de contexto" : "Context block", prefs.sidebar.blocks.context, isPt ? "tokens, medidor, custo, uso de modelos" : "tokens, gauge, spend, model usage"),
					row("tui.sidebar.block.git", isPt ? "Bloco do Git" : "Git block", prefs.sidebar.blocks.git, isPt ? "branch + contagem de alterações" : "branch + working-tree counts"),
					row("tui.sidebar.block.dispatch", isPt ? "Bloco Dispatch" : "Dispatch block", prefs.sidebar.blocks.dispatch, isPt ? "delegações em tempo real" : "live delegations + rollup")
				]
			},
			{
				title: isPt ? "Detalhe do bloco de contexto" : "Context block detail",
				rows: [
					row("tui.sidebar.context.tokens", isPt ? "Linha de tokens" : "Tokens row", prefs.sidebar.context.tokens, isPt ? "contagem bruta de tokens" : "the raw token count line"),
					row("tui.sidebar.context.spent", isPt ? "Linha de custo" : "Spent row", prefs.sidebar.context.spent, isPt ? "linha `$… gastos na sessão`" : "the `$… spent in session` line"),
					row("tui.sidebar.context.modelUsage", isPt ? "Tabela de uso de modelos" : "Model usage table", prefs.sidebar.context.modelUsage, isPt ? "resumo de chamadas por modelo" : "per-model tokens/USD"),
					row("tui.sidebar.context.performance", isPt ? "Linha de desempenho" : "Performance row", prefs.sidebar.context.performance, isPt ? "tokens/segundo e latência" : "cache % + tok/s"),
					row("tui.sidebar.context.turnCost", isPt ? "Custo do turno" : "Turn cost", prefs.sidebar.context.turnCost, isPt ? "linha `Turn: $… (prev: $…)`" : "the `Turn: $… (prev: $…)` line"),
					row("tui.sidebar.context.tokenAnatomy", isPt ? "Anatomia de tokens" : "Token anatomy", prefs.sidebar.context.tokenAnatomy, isPt ? "linha `↑in ↓out ✦think`" : "the `↑in ↓out ✦think` line"),
					row("tui.sidebar.context.localSpend", isPt ? "Linha de custo local" : "Local spend row", prefs.sidebar.context.localSpend, isPt ? "totais de hoje / 30 dias" : "hoje / 30d totals")
				]
			},
			{
				title: isPt ? "Rodapés" : "Footers",
				rows: [row("tui.footer.prompt", isPt ? "Prompt inferior" : "Prompt footer", prefs.footer.prompt, isPt ? "linha `▸preset · ✦n ativos` durante delegações" : "the `▸preset · ✦n ativos` line while delegations run"), row("tui.footer.home", isPt ? "Status inicial" : "Home status", prefs.footer.home, isPt ? "linha `Pantheon v…` sob o prompt inicial" : "the `Pantheon v…` line under the home prompt")]
			}
		]
	};
}
/**
* Apply one staged row INTO a prefs draft (in place — the storage mutate
* callback hands an immer-style draft). Unknown ids or junk values are no-ops.
*/
function applyTuiRow(draft, id, value) {
	const enabled = value === "enabled";
	switch (id) {
		case "tui.layout.preset":
			if (LAYOUT_PRESETS_CYCLE.includes(value)) {
				if (!draft.layout) draft.layout = { ...DEFAULT_TUI_PREFS.layout };
				draft.layout.preset = value;
			}
			return;
		case "tui.layout.separator":
			if (SEPARATOR_STYLES_CYCLE.includes(value)) {
				if (!draft.layout) draft.layout = { ...DEFAULT_TUI_PREFS.layout };
				draft.layout.separator = value;
			}
			return;
		case "tui.layout.settingsView":
			if (SETTINGS_VIEW_MODES.includes(value)) {
				if (!draft.layout) draft.layout = { ...DEFAULT_TUI_PREFS.layout };
				draft.layout.settingsView = value;
			}
			return;
		case "tui.layout.language":
			if (LANGUAGE_CYCLE.includes(value)) {
				if (!draft.layout) draft.layout = { ...DEFAULT_TUI_PREFS.layout };
				draft.layout.language = value;
			}
			return;
		case "tui.theme.mode":
			if (THEME_MODES_CYCLE.includes(value)) {
				if (!draft.theme) draft.theme = { ...DEFAULT_TUI_PREFS.theme };
				draft.theme.mode = value;
			}
			return;
		case "tui.theme.accent":
			if (ACCENT_COLORS_CYCLE.includes(value)) {
				if (!draft.theme) draft.theme = { ...DEFAULT_TUI_PREFS.theme };
				draft.theme.accent = value;
			}
			return;
		case "tui.sidebar.context.barShape":
			if (BAR_SHAPES_CYCLE.includes(value)) draft.sidebar.context.barShape = value;
			return;
		case "tui.sidebar.context.barWidth":
			if (BAR_WIDTHS_CYCLE.includes(value)) draft.sidebar.context.barWidth = value;
			return;
		case "tui.sidebar.context.evenMark":
			draft.sidebar.context.evenMark = enabled;
			return;
		case "tui.sidebar.header.version":
			draft.sidebar.header.version = enabled;
			return;
		case "tui.sidebar.header.preset":
			draft.sidebar.header.preset = enabled;
			return;
		case "tui.sidebar.header.session":
			draft.sidebar.header.session = enabled;
			return;
		case "tui.sidebar.block.context":
			draft.sidebar.blocks.context = enabled;
			return;
		case "tui.sidebar.block.git":
			draft.sidebar.blocks.git = enabled;
			return;
		case "tui.sidebar.block.todo":
			draft.sidebar.blocks.todo = enabled;
			return;
		case "tui.sidebar.block.dispatch":
			draft.sidebar.blocks.dispatch = enabled;
			return;
		case "tui.sidebar.context.gauge":
			if (GAUGE_STYLES.includes(value)) draft.sidebar.context.gauge = value;
			return;
		case "tui.sidebar.context.tokens":
			draft.sidebar.context.tokens = enabled;
			return;
		case "tui.sidebar.context.spent":
			draft.sidebar.context.spent = enabled;
			return;
		case "tui.sidebar.context.modelUsage":
			draft.sidebar.context.modelUsage = enabled;
			return;
		case "tui.sidebar.context.performance":
			draft.sidebar.context.performance = enabled;
			return;
		case "tui.sidebar.context.localSpend":
			draft.sidebar.context.localSpend = enabled;
			return;
		case "tui.sidebar.context.turnCost":
			draft.sidebar.context.turnCost = enabled;
			return;
		case "tui.sidebar.context.tokenAnatomy":
			draft.sidebar.context.tokenAnatomy = enabled;
			return;
		case "tui.footer.prompt":
			draft.footer.prompt = enabled;
			return;
		case "tui.footer.home":
			draft.footer.home = enabled;
			return;
		default: return;
	}
}
/** Read the current pref value for a row id ('enabled'/'disabled'/gauge/custom). */
function tuiRowValue(prefs, id) {
	if (id === "tui.layout.preset") return prefs.layout?.preset ?? DEFAULT_TUI_PREFS.layout.preset;
	if (id === "tui.layout.separator") return prefs.layout?.separator ?? DEFAULT_TUI_PREFS.layout.separator;
	if (id === "tui.layout.settingsView") return prefs.layout?.settingsView ?? DEFAULT_TUI_PREFS.layout.settingsView ?? "docked";
	if (id === "tui.layout.language") return prefs.layout?.language ?? "auto";
	if (id === "tui.theme.mode") return prefs.theme?.mode ?? DEFAULT_TUI_PREFS.theme?.mode ?? "auto";
	if (id === "tui.theme.accent") return prefs.theme?.accent ?? DEFAULT_TUI_PREFS.theme?.accent ?? "host";
	if (id === "tui.sidebar.context.barShape") return prefs.sidebar.context.barShape;
	if (id === "tui.sidebar.context.barWidth") return prefs.sidebar.context.barWidth;
	if (id === "tui.sidebar.context.gauge") return prefs.sidebar.context.gauge;
	if (id === "tui.sidebar.context.evenMark") return prefs.sidebar.context.evenMark ? "enabled" : "disabled";
	const enabled = (() => {
		switch (id) {
			case "tui.sidebar.header.version": return prefs.sidebar.header.version;
			case "tui.sidebar.header.preset": return prefs.sidebar.header.preset;
			case "tui.sidebar.header.session": return prefs.sidebar.header.session;
			case "tui.sidebar.block.context": return prefs.sidebar.blocks.context;
			case "tui.sidebar.block.git": return prefs.sidebar.blocks.git;
			case "tui.sidebar.block.todo": return prefs.sidebar.blocks.todo;
			case "tui.sidebar.block.dispatch": return prefs.sidebar.blocks.dispatch;
			case "tui.sidebar.context.tokens": return prefs.sidebar.context.tokens;
			case "tui.sidebar.context.spent": return prefs.sidebar.context.spent;
			case "tui.sidebar.context.modelUsage": return prefs.sidebar.context.modelUsage;
			case "tui.sidebar.context.performance": return prefs.sidebar.context.performance;
			case "tui.sidebar.context.localSpend": return prefs.sidebar.context.localSpend;
			case "tui.sidebar.context.turnCost": return prefs.sidebar.context.turnCost;
			case "tui.sidebar.context.tokenAnatomy": return prefs.sidebar.context.tokenAnatomy;
			case "tui.footer.prompt": return prefs.footer.prompt;
			case "tui.footer.home": return prefs.footer.home;
			default: return;
		}
	})();
	return enabled === void 0 ? void 0 : enabled ? "enabled" : "disabled";
}
function isSessionPinned(sessionID) {
	if (!sessionID) return false;
	const list = tuiPrefs().sidebar.pinnedSessions;
	return Array.isArray(list) && list.includes(sessionID);
}
// src/artifacts.tsx
/** @jsxImportSource @opentui/solid */
/**
* artifacts.tsx — Interactive `/pantheon-artifacts` (and `/artifacts`) TUI dialog.
*
* Scans `.pantheon/deepwork/<slug>/*.md`, `.pantheon/reports/*.md`, and
* `docs/adr/*.md` (resolving linked git worktrees back to the main repository),
* lets users browse artifacts with keyboard or mouse — filtered by kind, with a
* scrolling list and relative ages — and renders a styled, paginated reader
* (headings, task lists, alerts, code, box-drawn tables, Mermaid diagrams).
*/
function clipTailToCellWidth(value, maxCells) {
	const budget = Math.max(0, Math.floor(maxCells));
	if (budget === 0 || value === "") return "";
	if (cellWidth(value) <= budget) return value;
	if (budget <= 1) return clipToCellWidth(value, budget, "");
	const segments = [...GRAPHEMES.segment(value)].map((s) => s.segment);
	let used = 1;
	let start = segments.length;
	while (start > 0) {
		const w = cellWidth(segments[start - 1] ?? "");
		if (used + w > budget) break;
		used += w;
		start -= 1;
	}
	return `…${segments.slice(start).join("")}`;
}
/** Rows of the list view before it scrolls. */
const LIST_WINDOW = 12;
const ROUTE_NAME$2 = "pantheon.artifacts";
const ROUTE_MODE$2 = "pantheon-artifacts";
let routerReady$1 = false;
let pendingInitialArtifactId;
let pendingWorkspaceDir = "";
const [routeOpen, setRouteOpen] = createSignal(false);
let activeRouteController;
function readArtifactContent(entry) {
	try {
		return readFileSync(entry.path, "utf8");
	} catch {
		return "";
	}
}
/** Color + bold flag of one styled line. Pure so tests can pin the mapping. */
function artifactLineAppearance(style, palette) {
	const info = palette.info ?? "#60a5fa";
	const accent = palette.accent ?? "#a896ff";
	switch (style) {
		case "h1": return {
			fg: accent,
			bold: true
		};
		case "h2": return {
			fg: palette.fg,
			bold: true
		};
		case "h3": return {
			fg: palette.fg,
			bold: false
		};
		case "bullet":
		case "body":
		case "table":
		case "code": return {
			fg: palette.fg,
			bold: false
		};
		case "task-done": return {
			fg: palette.success ?? palette.fg,
			bold: false
		};
		case "task-open": return {
			fg: palette.fg,
			bold: false
		};
		case "alert-warn": return {
			fg: accent,
			bold: false
		};
		case "alert-info":
		case "code-label":
		case "diagram-label": return {
			fg: info,
			bold: false
		};
		case "diagram": return {
			fg: info,
			bold: false
		};
		case "table-header": return {
			fg: palette.fg,
			bold: true
		};
		default: return {
			fg: palette.muted ?? palette.fg,
			bold: false
		};
	}
}
function kindColor(kind, palette) {
	if (kind === "plan") return palette.accent ?? "#a896ff";
	if (kind === "report") return palette.info ?? "#60a5fa";
	return palette.success ?? "#49d9ab";
}
function filterLabel$1(filter, isPt) {
	if (filter === "all") return isPt ? "Todos" : "All";
	return artifactKindLabel(filter, isPt);
}
function ArtifactsDialogContent(props) {
	const fg = props.palette.fg;
	const muted = props.palette.muted;
	const accent = props.palette.accent ?? "#a896ff";
	const accentFg = props.palette.accentFg ?? "#0b1020";
	const buttonBg = props.palette.selectedBg ?? "#262626";
	const buttonFg = props.palette.buttonFg ?? "#ffffff";
	const allEntries = () => typeof props.allEntries === "function" ? props.allEntries() : props.allEntries;
	const activeEntry = () => props.entries()[props.selected()];
	const pageCount = () => Math.max(1, props.pages().length);
	const currentRows = () => props.pages()[Math.min(props.page(), pageCount() - 1)] ?? [];
	const fullLines = () => props.styledLines?.() ?? currentRows();
	const counts = () => artifactCountsByKind(allEntries());
	const searchQuery = () => props.searchQuery?.() ?? "";
	const searching = () => props.searching?.() ?? false;
	const listWindowSize = () => props.listWindowSize ?? LIST_WINDOW;
	const listWindow = () => artifactListWindow(props.selected(), props.entries().length, listWindowSize());
	const visibleEntries = () => props.entries().slice(listWindow().start, listWindow().end);
	const rule = () => "─".repeat(props.lineWidth);
	const readerTitleMax = () => Math.max(18, props.lineWidth - (props.canToggleViewMode ? 40 : 28));
	const listColLayout = (progressWidth) => {
		const fixedCols = 23 + progressWidth;
		const flexCols = Math.max(20, props.lineWidth - fixedCols);
		const pathMax = Math.max(10, Math.min(44, Math.floor(flexCols * .35)));
		return {
			titleMax: Math.max(10, flexCols - pathMax),
			pathMax
		};
	};
	return (() => {
		var _el$ = createElement("box"), _el$2 = createElement("box"), _el$3 = createElement("box"), _el$4 = createElement("box"), _el$5 = createElement("text"), _el$6 = createElement("box"), _el$1 = createElement("box"), _el$10 = createElement("text"), _el$24 = createElement("box"), _el$25 = createElement("text"), _el$29 = createElement("box"), _el$30 = createElement("text"), _el$31 = createElement("box"), _el$32 = createElement("box"), _el$40 = createElement("text"), _el$41 = createElement("box"), _el$42 = createElement("text");
		insertNode(_el$, _el$2);
		insertNode(_el$, _el$24);
		insertNode(_el$, _el$29);
		insertNode(_el$, _el$31);
		setProp(_el$, "flexDirection", "column");
		spread(_el$, mergeProps(() => props.fullscreen ? {
			width: "100%",
			height: "100%"
		} : {
			borderStyle: "rounded",
			borderColor: accent
		}, {
			"paddingLeft": 2,
			"paddingRight": 2,
			"paddingTop": 1,
			"paddingBottom": 1
		}), true);
		insertNode(_el$2, _el$3);
		insertNode(_el$2, _el$6);
		setProp(_el$2, "flexDirection", "row");
		setProp(_el$2, "alignItems", "center");
		setProp(_el$2, "justifyContent", "space-between");
		insertNode(_el$3, _el$4);
		setProp(_el$3, "flexDirection", "row");
		setProp(_el$3, "alignItems", "center");
		insertNode(_el$4, _el$5);
		setProp(_el$4, "backgroundColor", accent);
		setProp(_el$4, "paddingLeft", 1);
		setProp(_el$4, "paddingRight", 1);
		setProp(_el$4, "marginRight", 1);
		setProp(_el$5, "fg", accentFg);
		setProp(_el$5, "attributes", 1);
		insert(_el$5, () => props.isPt ? "DOCS & PLANOS" : "DOCS & PLANS");
		insert(_el$3, createComponent(Show, {
			get when() {
				return memo(() => props.mode() === "read")() && activeEntry();
			},
			get fallback() {
				return (() => {
					var _el$43 = createElement("text");
					setProp(_el$43, "attributes", 1);
					setProp(_el$43, "fg", fg);
					insert(_el$43, (() => {
						var _c$4 = memo(() => !!props.isPt);
						return () => _c$4() ? `Planos, Relatórios & Decisões (${counts().all})` : `Plans, Reports & Decisions (${counts().all})`;
					})());
					return _el$43;
				})();
			},
			children: (entry) => {
				const titleLimit = readerTitleMax();
				return (() => {
					var _el$44 = createElement("box"), _el$45 = createElement("text"), _el$46 = createElement("text");
					insertNode(_el$44, _el$45);
					insertNode(_el$44, _el$46);
					setProp(_el$44, "flexDirection", "row");
					setProp(_el$45, "wrapMode", "none");
					insert(_el$45, () => `[${artifactKindBadge(entry().kind, props.isPt).toUpperCase()}] `);
					setProp(_el$46, "attributes", 1);
					setProp(_el$46, "fg", fg);
					setProp(_el$46, "wrapMode", "none");
					insert(_el$46, () => clipToCellWidth(entry().title, titleLimit));
					effect((_$p) => setProp(_el$45, "fg", kindColor(entry().kind, props.palette), _$p));
					return _el$44;
				})();
			}
		}), null);
		insertNode(_el$6, _el$1);
		setProp(_el$6, "flexDirection", "row");
		setProp(_el$6, "alignItems", "center");
		setProp(_el$6, "gap", 1);
		insert(_el$6, createComponent(Show, {
			get when() {
				return memo(() => !!props.canToggleViewMode)() && props.onToggleViewMode;
			},
			get children() {
				var _el$7 = createElement("box"), _el$8 = createElement("text");
				insertNode(_el$7, _el$8);
				setProp(_el$7, "onMouseDown", stopMouseEvent);
				setProp(_el$7, "onMouseUp", (event) => handleMouseClick(event, () => props.onToggleViewMode?.()));
				setProp(_el$8, "fg", muted);
				insert(_el$8, (() => {
					var _c$ = memo(() => !!props.fullscreen);
					return () => _c$() ? props.isPt ? "[ m: Modal ]" : "[ m: Modal ]" : props.isPt ? "[ m: Tela cheia ]" : "[ m: Full ]";
				})());
				return _el$7;
			}
		}), _el$1);
		insert(_el$6, createComponent(Show, {
			get when() {
				return props.onRefresh;
			},
			get children() {
				var _el$9 = createElement("box"), _el$0 = createElement("text");
				insertNode(_el$9, _el$0);
				setProp(_el$9, "onMouseDown", stopMouseEvent);
				setProp(_el$9, "onMouseUp", (event) => handleMouseClick(event, () => props.onRefresh?.()));
				setProp(_el$0, "fg", muted);
				insert(_el$0, () => props.isPt ? "[ ↻ Atualizar ]" : "[ ↻ Refresh ]");
				return _el$9;
			}
		}), _el$1);
		insertNode(_el$1, _el$10);
		setProp(_el$1, "onMouseDown", stopMouseEvent);
		setProp(_el$1, "onMouseUp", (event) => handleMouseClick(event, () => props.onClose()));
		insertNode(_el$10, createTextNode(`[ Esc / Q ]`));
		setProp(_el$10, "fg", muted);
		insert(_el$, createComponent(Show, {
			get when() {
				return memo(() => props.mode() === "list")() && counts().all > 0;
			},
			get children() {
				return [(() => {
					var _el$12 = createElement("box"), _el$13 = createElement("box");
					insertNode(_el$12, _el$13);
					setProp(_el$12, "flexDirection", "row");
					setProp(_el$12, "alignItems", "center");
					setProp(_el$12, "justifyContent", "space-between");
					setProp(_el$12, "marginTop", 1);
					setProp(_el$13, "flexDirection", "row");
					setProp(_el$13, "gap", 1);
					insert(_el$13, createComponent(For, {
						each: ARTIFACT_KIND_FILTERS,
						children: (filter) => {
							const active = () => props.filter() === filter;
							return (() => {
								var _el$47 = createElement("box"), _el$48 = createElement("text");
								insertNode(_el$47, _el$48);
								setProp(_el$47, "paddingLeft", 1);
								setProp(_el$47, "paddingRight", 1);
								setProp(_el$47, "onMouseDown", stopMouseEvent);
								setProp(_el$47, "onMouseUp", (event) => handleMouseClick(event, () => props.onFilter(filter)));
								setProp(_el$48, "wrapMode", "none");
								spread(_el$48, mergeProps({ get fg() {
									return active() ? accent : muted;
								} }, () => active() ? { attributes: 1 } : {}), true);
								insert(_el$48, () => `${filterLabel$1(filter, props.isPt)} ${counts()[filter]}`);
								effect((_$p) => setProp(_el$47, "backgroundColor", active() ? props.palette.selectedBg ?? "#262626" : void 0, _$p));
								return _el$47;
							})();
						}
					}));
					insert(_el$12, createComponent(Show, {
						get when() {
							return memo(() => !!(props.onStartSearch && !searching()))() && searchQuery() === "";
						},
						get children() {
							var _el$14 = createElement("box"), _el$15 = createElement("text");
							insertNode(_el$14, _el$15);
							setProp(_el$14, "paddingLeft", 1);
							setProp(_el$14, "paddingRight", 1);
							setProp(_el$14, "onMouseDown", stopMouseEvent);
							setProp(_el$14, "onMouseUp", (event) => handleMouseClick(event, () => props.onStartSearch?.()));
							setProp(_el$15, "fg", muted);
							setProp(_el$15, "wrapMode", "none");
							insert(_el$15, () => props.isPt ? "[ / buscar ]" : "[ / search ]");
							return _el$14;
						}
					}), null);
					return _el$12;
				})(), createComponent(Show, {
					get when() {
						return searching() || searchQuery() !== "";
					},
					get children() {
						var _el$16 = createElement("box"), _el$17 = createElement("box"), _el$18 = createElement("text"), _el$20 = createElement("text"), _el$21 = createElement("text");
						insertNode(_el$16, _el$17);
						setProp(_el$16, "flexDirection", "row");
						setProp(_el$16, "alignItems", "center");
						setProp(_el$16, "justifyContent", "space-between");
						setProp(_el$16, "marginTop", 1);
						insertNode(_el$17, _el$18);
						insertNode(_el$17, _el$20);
						insertNode(_el$17, _el$21);
						setProp(_el$17, "flexDirection", "row");
						setProp(_el$17, "alignItems", "center");
						insertNode(_el$18, createTextNode(`/ `));
						setProp(_el$18, "fg", accent);
						setProp(_el$18, "attributes", 1);
						setProp(_el$18, "wrapMode", "none");
						setProp(_el$20, "fg", fg);
						setProp(_el$20, "wrapMode", "none");
						insert(_el$20, () => `${searchQuery()}${searching() ? "▌" : ""}`);
						setProp(_el$21, "fg", muted);
						setProp(_el$21, "wrapMode", "none");
						insert(_el$21, () => `  (${props.entries().length}/${counts().all})`);
						insert(_el$16, createComponent(Show, {
							get when() {
								return memo(() => !!props.onClearSearch)() && searchQuery() !== "";
							},
							get children() {
								var _el$22 = createElement("box"), _el$23 = createElement("text");
								insertNode(_el$22, _el$23);
								setProp(_el$22, "onMouseDown", stopMouseEvent);
								setProp(_el$22, "onMouseUp", (event) => handleMouseClick(event, () => props.onClearSearch?.()));
								setProp(_el$23, "fg", muted);
								setProp(_el$23, "wrapMode", "none");
								insert(_el$23, () => props.isPt ? "[× limpar]" : "[× clear]");
								return _el$22;
							}
						}), null);
						return _el$16;
					}
				})];
			}
		}), _el$24);
		insertNode(_el$24, _el$25);
		setProp(_el$24, "flexDirection", "row");
		setProp(_el$24, "height", 1);
		setProp(_el$24, "marginTop", 1);
		setProp(_el$24, "marginBottom", 1);
		setProp(_el$25, "fg", muted);
		insert(_el$25, rule);
		insert(_el$, createComponent(Show, {
			get when() {
				return memo(() => props.mode() === "read")() && activeEntry() !== void 0;
			},
			get fallback() {
				return (() => {
					var _el$49 = createElement("box");
					setProp(_el$49, "flexDirection", "column");
					spread(_el$49, mergeProps(() => props.fullscreen ? {
						flexGrow: 1,
						flexBasis: 0,
						minHeight: 0
					} : { minHeight: Math.min(10, listWindowSize()) }), true);
					insert(_el$49, createComponent(Show, {
						get when() {
							return props.entries().length > 0;
						},
						get fallback() {
							return (() => {
								var _el$53 = createElement("box"), _el$54 = createElement("text"), _el$55 = createElement("text"), _el$56 = createElement("text"), _el$58 = createElement("text"), _el$60 = createElement("text");
								insertNode(_el$53, _el$54);
								insertNode(_el$53, _el$55);
								insertNode(_el$53, _el$56);
								insertNode(_el$53, _el$58);
								insertNode(_el$53, _el$60);
								setProp(_el$53, "flexDirection", "column");
								setProp(_el$54, "fg", fg);
								setProp(_el$54, "attributes", 1);
								insert(_el$54, (() => {
									var _c$5 = memo(() => counts().all > 0);
									return () => _c$5() ? memo(() => searchQuery() !== "")() ? props.isPt ? "Nenhum documento corresponde à busca." : "No docs match this search." : props.isPt ? "Nenhum documento deste tipo." : "No docs of this kind." : props.isPt ? "Nenhum documento ou plano encontrado neste workspace." : "No docs or plans found in this workspace.";
								})());
								setProp(_el$55, "fg", muted);
								setProp(_el$55, "marginTop", 1);
								insert(_el$55, () => props.isPt ? "Onde o Pantheon salva docs e planos:" : "Where Pantheon stores docs & plans:");
								insertNode(_el$56, createTextNode(`• .pantheon/deepwork/&lt;slug>/PLAN.md  (/pantheon-deepwork / @athena)`));
								setProp(_el$56, "fg", muted);
								insertNode(_el$58, createTextNode(`• .pantheon/reports/*.md             (@apollo / @themis)`));
								setProp(_el$58, "fg", muted);
								insertNode(_el$60, createTextNode(`• docs/adr/*.md                      (@iris)`));
								setProp(_el$60, "fg", muted);
								return _el$53;
							})();
						},
						get children() {
							return [
								createComponent(Show, {
									get when() {
										return listWindow().start > 0;
									},
									get children() {
										var _el$50 = createElement("text");
										setProp(_el$50, "fg", muted);
										insert(_el$50, () => `  ↑ ${listWindow().start} ${props.isPt ? "acima" : "more"}`);
										return _el$50;
									}
								}),
								createComponent(For, {
									get each() {
										return visibleEntries();
									},
									children: (entry, localIdx) => {
										const idx = () => listWindow().start + localIdx();
										const isSelected = () => idx() === props.selected();
										const progress = formatTaskProgress(entry);
										const progressTag = progress ? `[${progress}] ` : "";
										const { titleMax, pathMax } = listColLayout(progressTag.length);
										const kindTag = `[${artifactKindBadge(entry.kind, props.isPt).toUpperCase()}]`.padEnd(13);
										const clippedTitle = clipToCellWidth(entry.title, titleMax);
										const title = `${clippedTitle}${" ".repeat(Math.max(0, titleMax + 1 - cellWidth(clippedTitle)))}`;
										const age = formatArtifactAge(entry.modifiedMs, props.now, props.isPt).padStart(5);
										const pathTail = clipTailToCellWidth(entry.relPath, pathMax);
										const allDone = progress !== "" && entry.tasksDone !== void 0 && entry.tasksDone === entry.tasksTotal;
										return (() => {
											var _el$62 = createElement("box"), _el$63 = createElement("text"), _el$64 = createElement("text"), _el$66 = createElement("text"), _el$67 = createElement("text");
											insertNode(_el$62, _el$63);
											insertNode(_el$62, _el$64);
											insertNode(_el$62, _el$66);
											insertNode(_el$62, _el$67);
											setProp(_el$62, "flexDirection", "row");
											setProp(_el$62, "onMouseDown", stopMouseEvent);
											setProp(_el$62, "onMouseUp", (event) => handleMouseClick(event, () => {
												if (isSelected()) props.onOpen(idx());
												else props.onSelect(idx());
											}));
											setProp(_el$63, "attributes", 1);
											setProp(_el$63, "wrapMode", "none");
											insert(_el$63, () => isSelected() ? "▸ " : "  ");
											setProp(_el$64, "wrapMode", "none");
											insert(_el$64, kindTag);
											insert(_el$62, createComponent(Show, {
												when: progressTag !== "",
												get children() {
													var _el$65 = createElement("text");
													setProp(_el$65, "wrapMode", "none");
													insert(_el$65, progressTag);
													effect((_$p) => setProp(_el$65, "fg", allDone ? props.palette.success ?? accent : accent, _$p));
													return _el$65;
												}
											}), _el$66);
											setProp(_el$66, "wrapMode", "none");
											spread(_el$66, mergeProps({ get fg() {
												return isSelected() ? fg : muted;
											} }, () => isSelected() ? { attributes: 1 } : {}), true);
											insert(_el$66, title);
											setProp(_el$67, "fg", muted);
											setProp(_el$67, "wrapMode", "none");
											insert(_el$67, `${age}  ${pathTail}`);
											effect((_p$) => {
												var _v$ = isSelected() ? props.palette.selectedBg ?? "#262626" : void 0, _v$2 = isSelected() ? accent : muted, _v$3 = kindColor(entry.kind, props.palette);
												_v$ !== _p$.e && (_p$.e = setProp(_el$62, "backgroundColor", _v$, _p$.e));
												_v$2 !== _p$.t && (_p$.t = setProp(_el$63, "fg", _v$2, _p$.t));
												_v$3 !== _p$.a && (_p$.a = setProp(_el$64, "fg", _v$3, _p$.a));
												return _p$;
											}, {
												e: void 0,
												t: void 0,
												a: void 0
											});
											return _el$62;
										})();
									}
								}),
								createComponent(Show, {
									get when() {
										return listWindow().end < props.entries().length;
									},
									get children() {
										var _el$51 = createElement("text");
										setProp(_el$51, "fg", muted);
										insert(_el$51, () => `  ↓ ${props.entries().length - listWindow().end} ${props.isPt ? "abaixo" : "more"}`);
										return _el$51;
									}
								})
							];
						}
					}), null);
					insert(_el$49, createComponent(Show, {
						get when() {
							return (props.memoryLines?.length ?? 0) > 0 || (props.playbookLines?.length ?? 0) > 0;
						},
						get children() {
							var _el$52 = createElement("box");
							setProp(_el$52, "flexDirection", "column");
							setProp(_el$52, "marginTop", 1);
							insert(_el$52, createComponent(For, {
								get each() {
									return [...props.memoryLines ?? [], ...props.playbookLines ?? []].slice(0, 48);
								},
								children: (line) => (() => {
									var _el$68 = createElement("text");
									setProp(_el$68, "fg", muted);
									setProp(_el$68, "wrapMode", "word");
									insert(_el$68, line === "" ? " " : line);
									return _el$68;
								})()
							}));
							return _el$52;
						}
					}), null);
					return _el$49;
				})();
			},
			get children() {
				var _el$26 = createElement("box"), _el$27 = createElement("text");
				insertNode(_el$26, _el$27);
				setProp(_el$26, "flexDirection", "column");
				spread(_el$26, mergeProps(() => props.fullscreen ? {
					flexGrow: 1,
					flexBasis: 0,
					minHeight: 0,
					overflow: "hidden"
				} : { minHeight: 12 }), true);
				setProp(_el$27, "fg", muted);
				setProp(_el$27, "marginBottom", 1);
				insert(_el$27, () => {
					const entry = activeEntry();
					const progress = formatTaskProgress(entry);
					const size = entry ? formatArtifactBytes(entry.bytes) : "";
					return [
						entry?.relPath ?? "",
						progress ? `${progress} ${props.isPt ? "tarefas" : "tasks"}` : "",
						`${entry?.lineCount ?? 0} ${props.isPt ? "linhas" : "lines"}`,
						size,
						formatArtifactAge(entry?.modifiedMs ?? NaN, props.now, props.isPt)
					].filter(Boolean).join(" · ");
				});
				insert(_el$26, createComponent(Show, {
					get when() {
						return props.fullscreen;
					},
					get fallback() {
						return createComponent(For, {
							get each() {
								return currentRows();
							},
							children: (line) => {
								const look = artifactLineAppearance(line.style, props.palette);
								return (() => {
									var _el$69 = createElement("text");
									spread(_el$69, mergeProps({
										get fg() {
											return look.fg;
										},
										get wrapMode() {
											return artifactLineWrapMode(line.style);
										}
									}, () => look.bold ? { attributes: 1 } : {}), true);
									insert(_el$69, (() => {
										var _c$6 = memo(() => line.text === "");
										return () => _c$6() ? " " : line.text;
									})());
									return _el$69;
								})();
							}
						});
					},
					get children() {
						var _el$28 = createElement("scrollbox");
						use((el) => props.onScrollRef?.(el), _el$28);
						setProp(_el$28, "flexGrow", 1);
						setProp(_el$28, "flexBasis", 0);
						setProp(_el$28, "minHeight", 0);
						insert(_el$28, createComponent(For, {
							get each() {
								return fullLines();
							},
							children: (line) => {
								const look = artifactLineAppearance(line.style, props.palette);
								return (() => {
									var _el$70 = createElement("text");
									spread(_el$70, mergeProps({
										get fg() {
											return look.fg;
										},
										get wrapMode() {
											return artifactLineWrapMode(line.style);
										}
									}, () => look.bold ? { attributes: 1 } : {}), true);
									insert(_el$70, (() => {
										var _c$7 = memo(() => line.text === "");
										return () => _c$7() ? " " : line.text;
									})());
									return _el$70;
								})();
							}
						}));
						return _el$28;
					}
				}), null);
				return _el$26;
			}
		}), _el$29);
		insertNode(_el$29, _el$30);
		setProp(_el$29, "flexDirection", "row");
		setProp(_el$29, "height", 1);
		setProp(_el$29, "marginTop", 1);
		setProp(_el$30, "fg", muted);
		insert(_el$30, rule);
		insertNode(_el$31, _el$32);
		insertNode(_el$31, _el$41);
		setProp(_el$31, "flexDirection", "row");
		setProp(_el$31, "alignItems", "center");
		setProp(_el$31, "justifyContent", "space-between");
		setProp(_el$31, "marginTop", 1);
		insertNode(_el$32, _el$40);
		setProp(_el$32, "flexDirection", "row");
		setProp(_el$32, "alignItems", "center");
		setProp(_el$32, "flexShrink", 1);
		insert(_el$32, createComponent(Show, {
			get when() {
				return props.mode() === "read";
			},
			get children() {
				return [(() => {
					var _el$33 = createElement("box"), _el$34 = createElement("text");
					insertNode(_el$33, _el$34);
					setProp(_el$33, "backgroundColor", buttonBg);
					setProp(_el$33, "paddingLeft", 1);
					setProp(_el$33, "paddingRight", 1);
					setProp(_el$33, "marginRight", 1);
					setProp(_el$33, "flexShrink", 0);
					setProp(_el$33, "onMouseDown", stopMouseEvent);
					setProp(_el$33, "onMouseUp", (event) => handleMouseClick(event, () => props.onBack()));
					setProp(_el$34, "fg", buttonFg);
					setProp(_el$34, "wrapMode", "none");
					insert(_el$34, () => props.isPt ? "‹ Lista" : "‹ List");
					return _el$33;
				})(), createComponent(Show, {
					get when() {
						return props.fullscreen || pageCount() > 1;
					},
					get children() {
						return [
							(() => {
								var _el$35 = createElement("box"), _el$36 = createElement("text");
								insertNode(_el$35, _el$36);
								setProp(_el$35, "backgroundColor", buttonBg);
								setProp(_el$35, "paddingLeft", 1);
								setProp(_el$35, "paddingRight", 1);
								setProp(_el$35, "marginRight", 1);
								setProp(_el$35, "flexShrink", 0);
								setProp(_el$35, "onMouseDown", stopMouseEvent);
								setProp(_el$35, "onMouseUp", (event) => handleMouseClick(event, () => props.onPrevPage()));
								setProp(_el$36, "fg", buttonFg);
								setProp(_el$36, "wrapMode", "none");
								insert(_el$36, () => props.isPt ? "‹ Anterior" : "‹ Prev");
								return _el$35;
							})(),
							createComponent(Show, {
								get when() {
									return !props.fullscreen;
								},
								get children() {
									var _el$37 = createElement("text");
									setProp(_el$37, "fg", muted);
									setProp(_el$37, "marginRight", 1);
									setProp(_el$37, "wrapMode", "none");
									insert(_el$37, () => formatPageIndicator(props.page(), pageCount()));
									return _el$37;
								}
							}),
							(() => {
								var _el$38 = createElement("box"), _el$39 = createElement("text");
								insertNode(_el$38, _el$39);
								setProp(_el$38, "backgroundColor", buttonBg);
								setProp(_el$38, "paddingLeft", 1);
								setProp(_el$38, "paddingRight", 1);
								setProp(_el$38, "marginRight", 1);
								setProp(_el$38, "flexShrink", 0);
								setProp(_el$38, "onMouseDown", stopMouseEvent);
								setProp(_el$38, "onMouseUp", (event) => handleMouseClick(event, () => props.onNextPage()));
								setProp(_el$39, "fg", buttonFg);
								setProp(_el$39, "wrapMode", "none");
								insert(_el$39, () => props.isPt ? "Próxima ›" : "Next ›");
								return _el$38;
							})()
						];
					}
				})];
			}
		}), _el$40);
		setProp(_el$40, "fg", muted);
		setProp(_el$40, "wrapMode", "none");
		insert(_el$40, (() => {
			var _c$2 = memo(() => props.mode() === "read");
			return () => _c$2() ? props.fullscreen ? "↑/↓/j/k scroll · n/p pg · g/G · r · b lista · esc" : "b list · n/p · g/G · r · esc" : memo(() => !!searching())() ? props.isPt ? "digite · backspace · enter manter · esc limpar" : "type · backspace · enter keep · esc clear" : memo(() => props.lineWidth < 72)() ? "↑/↓ · / · f · r · enter · esc" : props.isPt ? "↑/↓ · / buscar · f filtro · r atualiz · enter · esc" : "↑/↓ · / search · f filter · r refresh · enter · esc";
		})());
		insertNode(_el$41, _el$42);
		setProp(_el$41, "backgroundColor", accent);
		setProp(_el$41, "paddingLeft", 2);
		setProp(_el$41, "paddingRight", 2);
		setProp(_el$41, "flexShrink", 0);
		setProp(_el$41, "onMouseDown", stopMouseEvent);
		setProp(_el$41, "onMouseUp", (event) => handleMouseClick(event, () => {
			if (props.mode() === "list" && props.entries().length > 0) props.onOpen();
			else props.onClose();
		}));
		setProp(_el$42, "fg", accentFg);
		setProp(_el$42, "attributes", 1);
		setProp(_el$42, "wrapMode", "none");
		insert(_el$42, (() => {
			var _c$3 = memo(() => !!(props.mode() === "list" && props.entries().length > 0));
			return () => _c$3() ? props.isPt ? "Abrir" : "Open" : props.isPt ? "Fechar" : "Close";
		})());
		return _el$;
	})();
}
/** Reader page height for a terminal of `rows` lines (dialog chrome ≈ 14 rows). */
function artifactPageSizeForRows(rows) {
	if (typeof rows !== "number" || !Number.isFinite(rows)) return 16;
	return Math.max(16, Math.min(48, Math.floor(rows) - 16));
}
/** List rows visible before scrolling for a terminal of `rows` lines. */
function artifactListWindowForRows(rows, fullscreen = false) {
	if (typeof rows !== "number" || !Number.isFinite(rows)) return LIST_WINDOW;
	return Math.max(6, Math.min(fullscreen ? 40 : 20, Math.floor(rows) - (fullscreen ? 12 : 16)));
}
function resolveArtifactPalette(context) {
	const theme = context.theme?.text ?? {};
	const feedback = theme?.feedback ?? {};
	const light = resolveThemeIsLight(tuiPrefs().theme?.mode, context.themeMode === "light");
	return {
		fg: theme.base,
		muted: theme.muted,
		accent: light ? "#5b46e5" : feedback?.accent?.base ?? "#a896ff",
		accentFg: light ? "#ffffff" : "#0b1020",
		info: light ? "#1d4ed8" : feedback?.info?.base ?? "#60a5fa",
		success: light ? "#047857" : feedback?.success?.base ?? "#49d9ab",
		error: light ? "#b91c1c" : feedback?.error?.base ?? "#f87171",
		selectedBg: light ? "#e4e4e7" : "#262626",
		buttonFg: light ? "#18181b" : "#ffffff"
	};
}
function plainReturnRoute$1(cur) {
	if (!cur || typeof cur.type !== "string") return void 0;
	if (cur.type === "session" && typeof cur.sessionID === "string") return {
		type: "session",
		sessionID: cur.sessionID
	};
	if (cur.type === "home") return { type: "home" };
}
function buildArtifactsCommands(getCtrl) {
	return [
		{
			id: "pantheon.artifacts.close",
			title: "Close artifacts viewer or clear search",
			bind: "escape",
			run: () => {
				const c = getCtrl();
				if (!c?.open()) return false;
				if (c.searching() || c.mode() === "list" && c.hasSearchQuery()) {
					c.clearSearch();
					return;
				}
				c.close();
			}
		},
		{
			id: "pantheon.artifacts.close-q",
			title: "Close artifacts viewer",
			bind: "q",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.searching()) return false;
				c.close();
			}
		},
		{
			id: "pantheon.artifacts.up",
			title: "Previous artifact or scroll up",
			bind: "up",
			run: () => {
				const c = getCtrl();
				if (!c?.open()) return false;
				if (c.mode() === "list" && c.entriesLength() === 0) return false;
				c.moveUp();
			}
		},
		{
			id: "pantheon.artifacts.up-k",
			title: "Previous artifact or scroll up",
			bind: "k",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.searching()) return false;
				if (c.mode() === "list" && c.entriesLength() === 0) return false;
				c.moveUp();
			}
		},
		{
			id: "pantheon.artifacts.down",
			title: "Next artifact or scroll down",
			bind: "down",
			run: () => {
				const c = getCtrl();
				if (!c?.open()) return false;
				if (c.mode() === "list" && c.entriesLength() === 0) return false;
				c.moveDown();
			}
		},
		{
			id: "pantheon.artifacts.down-j",
			title: "Next artifact or scroll down",
			bind: "j",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.searching()) return false;
				if (c.mode() === "list" && c.entriesLength() === 0) return false;
				c.moveDown();
			}
		},
		{
			id: "pantheon.artifacts.filter",
			title: "Cycle artifact kind filter",
			bind: "f,tab",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.mode() !== "list" || c.searching()) return false;
				c.cycleFilter();
			}
		},
		{
			id: "pantheon.artifacts.search",
			title: "Search artifacts",
			bind: "/",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.mode() !== "list" || c.searching()) return false;
				c.enterSearch();
			}
		},
		{
			id: "pantheon.artifacts.refresh",
			title: "Refresh artifacts",
			bind: "r",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.searching()) return false;
				c.refresh();
			}
		},
		{
			id: "pantheon.artifacts.toggle-mode",
			title: "Toggle fullscreen or modal artifacts view",
			bind: "m",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.searching() || !c.toggleViewMode) return false;
				c.toggleViewMode();
			}
		},
		{
			id: "pantheon.artifacts.open-item",
			title: "Open selected artifact",
			bind: "enter",
			run: () => {
				const c = getCtrl();
				if (!c?.open()) return false;
				if (c.searching()) {
					c.finishSearchTyping();
					return;
				}
				if (c.mode() === "list" && c.entriesLength() > 0) c.openSelected();
				else c.close();
			}
		},
		{
			id: "pantheon.artifacts.open-space",
			title: "Open selected artifact",
			bind: "space",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.searching()) return false;
				if (c.mode() === "list" && c.entriesLength() > 0) c.openSelected();
				else c.close();
			}
		},
		{
			id: "pantheon.artifacts.back",
			title: "Back to artifacts list",
			bind: "b",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.searching()) return false;
				if (c.mode() === "read") c.backToList();
			}
		},
		{
			id: "pantheon.artifacts.back-backspace",
			title: "Back to artifacts list",
			bind: "backspace",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.mode() !== "read") return false;
				c.backToList();
			}
		},
		{
			id: "pantheon.artifacts.next-page",
			title: "Next artifact page",
			bind: "n,right,pagedown",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.mode() !== "read") return false;
				c.nextPage();
			}
		},
		{
			id: "pantheon.artifacts.prev-page",
			title: "Previous artifact page",
			bind: "p,left,pageup",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.mode() !== "read") return false;
				c.prevPage();
			}
		},
		{
			id: "pantheon.artifacts.first-page",
			title: "First artifact page",
			bind: "g,home",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.mode() !== "read") return false;
				c.firstPage();
			}
		},
		{
			id: "pantheon.artifacts.last-page",
			title: "Last artifact page",
			bind: "shift+g,end",
			run: () => {
				const c = getCtrl();
				if (!c?.open() || c.mode() !== "read") return false;
				c.lastPage();
			}
		}
	];
}
/** Tracks the terminal height and reports the reader page size it allows. */
function ArtifactsDialogHost(props) {
	let dims;
	try {
		dims = useTerminalDimensions();
	} catch {
		dims = void 0;
	}
	try {
		useKeyboard((key) => {
			if (props.onSearchKey?.(key)) {
				key.preventDefault?.();
				key.stopPropagation?.();
			}
		});
	} catch {}
	createEffect(() => props.onPageSize(artifactPageSizeForRows(dims?.().height)));
	createEffect(() => props.onListWindow(artifactListWindowForRows(dims?.().height, Boolean(props.fullscreen))));
	createEffect(() => props.onWidth(props.fullscreen ? artifactFullscreenLineWidthForColumns(dims?.().width) : artifactModalLineWidthForColumns(dims?.().width)));
	return props.children;
}
function createArtifactsViewerSession(opts) {
	const initialEntries = scanPantheonArtifacts(opts.workspaceDir);
	const initialIndex = opts.initialArtifactId ? initialEntries.findIndex((entry) => entry.id === opts.initialArtifactId) : -1;
	const resolvedIndex = Math.max(initialIndex, 0);
	const isPt = resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
	const [open, setOpen] = createSignal(false);
	const [entriesVersion, setEntriesVersion] = createSignal(0);
	const [allEntries, setAllEntries] = createSignal(initialEntries);
	const [filter, setFilter] = createSignal("all");
	const [searching, setSearching] = createSignal(false);
	const [searchQuery, setSearchQuery] = createSignal("");
	const [selected, setSelected] = createSignal(resolvedIndex);
	const [mode, setMode] = createSignal(initialIndex >= 0 || initialEntries.length === 1 ? "read" : "list");
	const [page, setPage] = createSignal(0);
	const [pageSize, setPageSize] = createSignal(16);
	const [listWindowSize, setListWindowSize] = createSignal(LIST_WINDOW);
	const [lineWidth, setLineWidth] = createSignal(76);
	let scrollRef;
	let skipNextSlash = false;
	const entries = createMemo(() => filterArtifactsByQuery(filterArtifactsByKind(allEntries(), filter()), searchQuery()));
	const memoryLines = createMemo(() => {
		entriesVersion();
		return buildMemorySectionLines(opts.workspaceDir, {
			query: searchQuery(),
			isPt
		});
	});
	const playbookLines = createMemo(() => {
		entriesVersion();
		return buildPlaybooksSectionLines(opts.workspaceDir, { isPt });
	});
	const styled = createMemo(() => {
		entriesVersion();
		const entry = entries()[selected()];
		if (!entry || mode() !== "read") return [];
		return formatArtifactBlocks(readArtifactContent(entry), lineWidth());
	});
	const pages = createMemo(() => paginateArtifactBlocks(styled(), pageSize()));
	const openSelected = (idx) => {
		if (entries().length === 0) return;
		if (typeof idx === "number") setSelected(Math.min(Math.max(idx, 0), entries().length - 1));
		setSearching(false);
		setPage(0);
		setMode("read");
		scrollRef?.scrollTo?.(0);
	};
	const applyFilter = (next) => {
		setFilter(next);
		setSelected(0);
		setPage(0);
		setMode("list");
	};
	const cycleFilter = () => {
		const idx = ARTIFACT_KIND_FILTERS.indexOf(filter());
		applyFilter(ARTIFACT_KIND_FILTERS[(idx + 1) % ARTIFACT_KIND_FILTERS.length] ?? "all");
	};
	const enterSearch = () => {
		skipNextSlash = true;
		queueMicrotask(() => {
			skipNextSlash = false;
		});
		setSearching(true);
	};
	const clearSearch = () => {
		setSearchQuery("");
		setSearching(false);
		setSelected(0);
	};
	const refreshEntries = () => {
		const prevId = entries()[selected()]?.id;
		const rescanned = scanPantheonArtifacts(opts.workspaceDir);
		setAllEntries(rescanned);
		setEntriesVersion((v) => v + 1);
		const nextList = entries();
		const nextIdx = prevId ? nextList.findIndex((entry) => entry.id === prevId) : -1;
		if (nextIdx >= 0) setSelected(nextIdx);
		else setSelected((cur) => Math.min(cur, Math.max(0, nextList.length - 1)));
		setPage((cur) => Math.min(cur, Math.max(0, pages().length - 1)));
	};
	const handleSearchKey = (key) => {
		if (!open() || mode() !== "list" || !searching()) return false;
		if (key.name === "backspace") {
			setSearchQuery((cur) => {
				const chars = [...cur];
				chars.pop();
				return chars.join("");
			});
			setSelected(0);
			return true;
		}
		if (key.ctrl || key.meta) return false;
		const seq = key.sequence ?? "";
		if (skipNextSlash && seq === "/") {
			skipNextSlash = false;
			return true;
		}
		if ([...seq].length === 1 && seq >= " " && seq !== "") {
			setSearchQuery((cur) => `${cur}${seq}`);
			setSelected(0);
			return true;
		}
		return false;
	};
	const scrollStep = () => Math.max(5, pageSize() - 2);
	const controller = {
		open,
		mode,
		searching,
		hasSearchQuery: () => searchQuery() !== "",
		entriesLength: () => entries().length,
		moveUp: () => {
			if (mode() === "read" && opts.fullscreen) scrollRef?.scrollBy?.(-1);
			else if (mode() === "list") setSelected((cur) => Math.max(0, cur - 1));
		},
		moveDown: () => {
			if (mode() === "read" && opts.fullscreen) scrollRef?.scrollBy?.(1);
			else if (mode() === "list") setSelected((cur) => Math.min(entries().length - 1, cur + 1));
		},
		cycleFilter,
		enterSearch,
		clearSearch,
		finishSearchTyping: () => setSearching(false),
		refresh: refreshEntries,
		openSelected: () => openSelected(),
		backToList: () => setMode("list"),
		nextPage: () => {
			if (opts.fullscreen) scrollRef?.scrollBy?.(scrollStep());
			else setPage((cur) => Math.min(cur + 1, Math.max(0, pages().length - 1)));
		},
		prevPage: () => {
			if (opts.fullscreen) scrollRef?.scrollBy?.(-scrollStep());
			else setPage((cur) => Math.max(0, cur - 1));
		},
		firstPage: () => {
			if (opts.fullscreen) scrollRef?.scrollTo?.(0);
			else setPage(0);
		},
		lastPage: () => {
			if (opts.fullscreen) scrollRef?.scrollTo?.(Number.POSITIVE_INFINITY);
			else setPage(Math.max(0, pages().length - 1));
		},
		...opts.onToggleViewMode ? { toggleViewMode: () => opts.onToggleViewMode?.(entries()[selected()]?.id) } : {},
		close: opts.onDismiss
	};
	const palette = resolveArtifactPalette(opts.context);
	const renderView = () => createComponent(ArtifactsDialogHost, {
		get fullscreen() {
			return opts.fullscreen;
		},
		onWidth: (width) => {
			if (width !== lineWidth()) {
				setLineWidth(width);
				setPage(0);
			}
		},
		onListWindow: (size) => {
			if (size !== listWindowSize()) setListWindowSize(size);
		},
		onPageSize: (size) => {
			if (size !== pageSize()) {
				setPageSize(size);
				setPage(0);
			}
		},
		onSearchKey: handleSearchKey,
		get children() {
			return createComponent(ArtifactsDialogContent, {
				entries,
				allEntries,
				filter,
				selected,
				mode,
				page,
				pages,
				styledLines: styled,
				get fullscreen() {
					return opts.fullscreen;
				},
				get canToggleViewMode() {
					return Boolean(opts.onToggleViewMode);
				},
				isPt,
				palette,
				get lineWidth() {
					return lineWidth();
				},
				get listWindowSize() {
					return listWindowSize();
				},
				searchQuery,
				searching,
				get memoryLines() {
					return memoryLines();
				},
				get playbookLines() {
					return playbookLines();
				},
				get now() {
					return Date.now();
				},
				onScrollRef: (el) => {
					scrollRef = el;
				},
				onSelect: (idx) => setSelected(idx),
				onOpen: (idx) => openSelected(idx),
				onFilter: applyFilter,
				onRefresh: refreshEntries,
				onStartSearch: enterSearch,
				onClearSearch: clearSearch,
				get onToggleViewMode() {
					return controller.toggleViewMode;
				},
				onBack: () => setMode("list"),
				get onPrevPage() {
					return controller.prevPage;
				},
				get onNextPage() {
					return controller.nextPage;
				},
				get onClose() {
					return opts.onDismiss;
				}
			});
		}
	});
	return {
		setOpen,
		controller,
		renderView
	};
}
function ArtifactsFullscreenView(props) {
	const session = createArtifactsViewerSession({
		context: props.context,
		workspaceDir: props.workspaceDir,
		initialArtifactId: props.initialArtifactId,
		fullscreen: true,
		onDismiss: props.onClose,
		onToggleViewMode: props.onSwitchToModal
	});
	onMount(() => {
		setRouteOpen(true);
		session.setOpen(true);
		activeRouteController = session.controller;
		let popMode;
		try {
			popMode = props.context?.keymap?.mode?.push?.(ROUTE_MODE$2);
		} catch {}
		onCleanup(() => {
			session.setOpen(false);
			activeRouteController = void 0;
			setRouteOpen(false);
			try {
				popMode?.();
			} catch {}
		});
	});
	return session.renderView();
}
function setupPantheonArtifacts(context, resolveCwd) {
	const ui = context?.ui;
	if (typeof ui?.router?.register === "function") try {
		ui.router.register({
			name: ROUTE_NAME$2,
			render: ({ data }) => {
				const ret = data?.returnRoute;
				const initialArtifactId = data?.initialArtifactId ?? pendingInitialArtifactId;
				pendingInitialArtifactId = void 0;
				const cwd = pendingWorkspaceDir || resolveCwd();
				const onClose = () => {
					if (ret) ui.router.navigate(ret);
					else ui.router.navigate({ type: "home" });
				};
				const onSwitchToModal = (activeId) => {
					onClose();
					openArtifactsDialog(context, cwd, {
						modal: true,
						...activeId ? { initialArtifactId: activeId } : {}
					});
				};
				return createComponent(ArtifactsFullscreenView, {
					context,
					workspaceDir: cwd,
					initialArtifactId,
					onClose,
					onSwitchToModal
				});
			}
		});
		routerReady$1 = true;
	} catch {
		routerReady$1 = false;
	}
	const routeGated = () => {
		try {
			const r = ui?.router?.current?.();
			return r?.type === "plugin" && r.name === ROUTE_NAME$2;
		} catch {
			return false;
		}
	};
	const commands = buildArtifactsCommands(() => activeRouteController);
	try {
		context.keymap?.layer?.(() => ({
			mode: ROUTE_MODE$2,
			priority: 1,
			enabled: () => routeGated() || routeOpen(),
			commands
		}));
		context.keymap?.layer?.(() => ({
			mode: "global",
			priority: 1,
			enabled: () => routeGated() || routeOpen(),
			commands
		}));
	} catch {}
}
function openArtifactsDialog(context, workspaceDir, options) {
	const ui = context?.ui;
	if (routerReady$1 && typeof ui?.router?.navigate === "function" && !options?.modal) {
		try {
			ui?.dialog?.clear?.();
		} catch {}
		let returnRoute;
		try {
			const cur = ui.router.current();
			if (!(cur?.type === "plugin" && cur.name === ROUTE_NAME$2)) returnRoute = plainReturnRoute$1(cur);
		} catch {
			returnRoute = void 0;
		}
		pendingWorkspaceDir = workspaceDir;
		pendingInitialArtifactId = options?.initialArtifactId;
		ui.router.navigate({
			type: "plugin",
			name: ROUTE_NAME$2,
			data: {
				...returnRoute ? { returnRoute } : {},
				...options?.initialArtifactId ? { initialArtifactId: options.initialArtifactId } : {}
			}
		});
		return;
	}
	let dismiss = () => {};
	const session = createArtifactsViewerSession({
		context,
		workspaceDir,
		initialArtifactId: options?.initialArtifactId,
		fullscreen: false,
		onDismiss: () => dismiss(),
		...routerReady$1 && typeof ui?.router?.navigate === "function" ? { onToggleViewMode: (activeId) => {
			dismiss();
			openArtifactsDialog(context, workspaceDir, {
				modal: false,
				...activeId ? { initialArtifactId: activeId } : {}
			});
		} } : {}
	});
	let disposeLayer;
	const cleanupLayer = () => {
		try {
			disposeLayer?.();
		} catch {}
		disposeLayer = void 0;
	};
	try {
		const registered = context.keymap.layer(() => ({
			mode: "global",
			priority: 1,
			enabled: () => session.controller.open(),
			commands: buildArtifactsCommands(() => session.controller)
		}));
		if (typeof registered === "function") disposeLayer = registered;
		else if (typeof registered?.dispose === "function") disposeLayer = () => registered.dispose();
	} catch {}
	const close = () => {
		session.setOpen(false);
		cleanupLayer();
	};
	dismiss = () => {
		try {
			context.ui.dialog.clear();
		} catch {}
		close();
	};
	session.setOpen(true);
	try {
		context.ui.dialog.show(session.renderView, close);
		context.ui.dialog.set({
			size: "xlarge",
			centered: true
		});
	} catch {
		close();
	}
}
const APPROVAL_CHECKPOINTS_FILENAME = "approval-checkpoints.json";
function emptyApprovalCheckpointsLoad() {
	return {
		state: "empty",
		checkpoints: [],
		totalCheckpoints: 0,
		overflowCount: 0,
		corruptEntries: 0,
		pendingCount: 0
	};
}
function emptyPolicyDecisionsLoad() {
	return {
		state: "empty",
		decisions: [],
		totalDecisions: 0,
		overflowCount: 0,
		corruptEntries: 0,
		invalidHashCount: 0
	};
}
function resolveSharedRoot(workspaceDir) {
	if (process.env.PANTHEON_ISOLATE_WORKTREE_MEMORY === "1") return workspaceDir;
	try {
		let cur = resolve(workspaceDir);
		for (let i = 0; i < 24; i += 1) {
			const gitEntry = join(cur, ".git");
			if (existsSync(gitEntry)) {
				if (statSync(gitEntry).isFile()) {
					const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(gitEntry, "utf8"));
					if (match?.[1]) {
						const gitDir = resolve(cur, match[1].trim());
						const commonPath = join(gitDir, "commondir");
						if (existsSync(commonPath)) {
							const commonDir = resolve(gitDir, readFileSync(commonPath, "utf8").trim());
							if (basename(commonDir) === ".git") return dirname(commonDir);
						}
					}
				}
				return cur;
			}
			const parent = dirname(cur);
			if (parent === cur) break;
			cur = parent;
		}
	} catch {}
	return workspaceDir;
}
/**
* Resolve the store file for `dir`. Accepts a workspace directory (canonical
* `.pantheon/ledger/approval-checkpoints.json` inside it, or in its shared
* main worktree), a `.pantheon` directory, a `.pantheon/ledger` directory,
* or the store file itself.
*/
function resolveApprovalCheckpointsPath(dir) {
	const input = String(dir ?? "").trim();
	if (!input) return "";
	const resolvedInput = resolve(input);
	if (basename(resolvedInput) === "approval-checkpoints.json") return resolvedInput;
	if (basename(resolvedInput) === "ledger" && basename(dirname(resolvedInput)) === ".pantheon") return join(resolvedInput, APPROVAL_CHECKPOINTS_FILENAME);
	if (basename(resolvedInput) === ".pantheon") return join(resolvedInput, "ledger", APPROVAL_CHECKPOINTS_FILENAME);
	const local = join(resolvedInput, ".pantheon", "ledger", APPROVAL_CHECKPOINTS_FILENAME);
	if (existsSync(local)) return local;
	const sharedRoot = resolveSharedRoot(resolvedInput);
	if (resolve(sharedRoot) !== resolvedInput) {
		const shared = join(sharedRoot, ".pantheon", "ledger", APPROVAL_CHECKPOINTS_FILENAME);
		if (existsSync(shared)) return shared;
	}
	return local;
}
/**
* Canonical JSON: object keys sorted recursively, array order preserved,
* `undefined`/function/symbol values dropped (arrays become null), matching
* JSON.stringify semantics otherwise — verbatim replica of the server
* `canonicalStringify` (approval-checkpoint-store.ts:216).
*/
function canonicalStringify(value) {
	const write = (v, seen) => {
		if (v === null) return "null";
		switch (typeof v) {
			case "string":
			case "boolean": return JSON.stringify(v);
			case "number": return Number.isFinite(v) ? JSON.stringify(v) : "null";
			case "bigint": return JSON.stringify(String(v));
			case "undefined":
			case "function":
			case "symbol": return;
			case "object": break;
			default: return;
		}
		if (seen.has(v)) throw new TypeError("Converting circular structure to JSON");
		seen.add(v);
		try {
			const withToJSON = v;
			if (typeof withToJSON.toJSON === "function") return write(withToJSON.toJSON.call(v), seen);
			if (Array.isArray(v)) return `[${v.map((item) => write(item, seen) ?? "null").join(",")}]`;
			const parts = [];
			for (const key of Object.keys(v).sort()) {
				const encoded = write(v[key], seen);
				if (encoded !== void 0) parts.push(`${JSON.stringify(key)}:${encoded}`);
			}
			return `{${parts.join(",")}}`;
		} finally {
			seen.delete(v);
		}
	};
	return write(value, /* @__PURE__ */ new Set()) ?? "undefined";
}
/** SHA-256 over canonical JSON — replica of server `computeActionHash` (:260). */
function sha256Canonical(value) {
	return createHash("sha256").update(canonicalStringify(value), "utf8").digest("hex");
}
function loadStoreFile(dir) {
	const filePath = resolveApprovalCheckpointsPath(dir);
	if (!filePath || !existsSync(filePath)) return {
		checkpointsRaw: null,
		decisionsRaw: null,
		missing: true
	};
	let parsed;
	try {
		parsed = JSON.parse(readFileSync(filePath, "utf8"));
	} catch {
		return {
			topError: "approval-checkpoints.json: invalid JSON",
			checkpointsRaw: null,
			decisionsRaw: null,
			missing: false
		};
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {
		topError: "approval-checkpoints.json: root is not an object",
		checkpointsRaw: null,
		decisionsRaw: null,
		missing: false
	};
	const root = parsed;
	if (root.version !== 1) return {
		topError: `approval-checkpoints.json: unsupported schema version ${String(root.version).slice(0, 32)}`,
		checkpointsRaw: null,
		decisionsRaw: null,
		missing: false
	};
	const checkpointsOk = Array.isArray(root.checkpoints);
	const decisionsOk = root.decisions === void 0 || Array.isArray(root.decisions);
	return {
		checkpointsRaw: checkpointsOk ? root.checkpoints : null,
		...checkpointsOk ? {} : { checkpointsError: "approval-checkpoints.json: checkpoints is not an array" },
		decisionsRaw: decisionsOk ? root.decisions ?? [] : null,
		...decisionsOk ? {} : { decisionsError: "approval-checkpoints.json: decisions is not an array" },
		missing: false
	};
}
function isRecord$3(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function clampLimit(limit, cap) {
	if (limit === void 0 || !Number.isFinite(limit)) return cap;
	return Math.max(0, Math.min(cap, Math.trunc(limit)));
}
const CHECKPOINT_STATUSES = /* @__PURE__ */ new Set([
	"pending",
	"approved",
	"rejected",
	"expired"
]);
const RESUME_ACTIONS = /* @__PURE__ */ new Set([
	"approve",
	"edit",
	"reject",
	"respond"
]);
const ACTION_HASH_RE = /^(?:[0-9a-f]{12}|[0-9a-f]{64})$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const DECISION_KINDS = /* @__PURE__ */ new Set(["policy-decision", "grant"]);
function parseCheckpointRecord(raw) {
	if (!isRecord$3(raw)) return null;
	if (typeof raw.id !== "string" || raw.id === "") return null;
	if (typeof raw.actionHash !== "string" || !ACTION_HASH_RE.test(raw.actionHash)) return null;
	if (typeof raw.sessionID !== "string" || raw.sessionID === "") return null;
	if (typeof raw.status !== "string" || !CHECKPOINT_STATUSES.has(raw.status)) return null;
	if (typeof raw.createdAt !== "number" || !Number.isFinite(raw.createdAt)) return null;
	if (typeof raw.expiresAt !== "number" || !Number.isFinite(raw.expiresAt) || raw.expiresAt < raw.createdAt) return null;
	if (raw.version !== 1) return null;
	if (raw.resume !== void 0 && (typeof raw.resume !== "string" || !RESUME_ACTIONS.has(raw.resume))) return null;
	if (raw.blockedReason !== void 0 && raw.blockedReason !== "awaiting_approval") return null;
	for (const field of [
		"stepKey",
		"tool",
		"callRef",
		"approver",
		"reason"
	]) if (raw[field] !== void 0 && typeof raw[field] !== "string") return null;
	return {
		id: raw.id,
		actionHash: raw.actionHash,
		sessionID: raw.sessionID,
		...typeof raw.stepKey === "string" ? { stepKey: raw.stepKey } : {},
		...typeof raw.tool === "string" ? { tool: raw.tool } : {},
		...typeof raw.callRef === "string" ? { callRef: raw.callRef } : {},
		storedStatus: raw.status,
		...typeof raw.approver === "string" ? { approver: raw.approver } : {},
		...typeof raw.reason === "string" ? { reason: raw.reason } : {},
		createdAt: raw.createdAt,
		expiresAt: raw.expiresAt,
		...typeof raw.resume === "string" ? { resume: raw.resume } : {},
		...raw.blockedReason === "awaiting_approval" ? { blockedReason: "awaiting_approval" } : {}
	};
}
/**
* Display entry with computed expiry — replica of server `withExpiry` (:297):
* a `pending` OR `approved` record with `now > expiresAt` displays `expired`
* (and loses the `awaiting_approval` overlay). Read-only: nothing is written.
*/
function withComputedExpiry(record, now) {
	const { storedStatus, ...rest } = record;
	const expiresInMs = storedStatus === "pending" || storedStatus === "approved" ? Math.max(0, record.expiresAt - now) : void 0;
	const isComputedExpired = (storedStatus === "pending" || storedStatus === "approved") && now > record.expiresAt;
	const status = isComputedExpired ? "expired" : storedStatus;
	const { blockedReason, ...withoutOverlay } = rest;
	return {
		...withoutOverlay,
		storedStatus,
		status,
		isComputedExpired,
		...expiresInMs !== void 0 ? { expiresInMs } : {},
		...status === "pending" && blockedReason !== void 0 ? { blockedReason } : {}
	};
}
function compareCheckpoints(a, b) {
	const aPending = a.status === "pending" ? 0 : 1;
	const bPending = b.status === "pending" ? 0 : 1;
	if (aPending !== bPending) return aPending - bPending;
	if (aPending === 0) return a.expiresAt - b.expiresAt || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
	return b.createdAt - a.createdAt || b.expiresAt - a.expiresAt || a.id.localeCompare(b.id);
}
/**
* Read approval checkpoints from `dir` (workspace dir, shared root,
* `.pantheon`/`ledger` dir, or the store file). Missing file → `empty`;
* unreadable/wrong-version file → `corrupt`; malformed records are counted
* in `corruptEntries` while valid siblings still list. Computed expiry is
* display-only — this reader never writes (unlike server `listCheckpoints`,
* which persists the lazy transition). Never throws.
*/
function readApprovalCheckpoints(dir, options = {}) {
	const now = Number.isFinite(options.now) ? options.now : Date.now();
	const limit = clampLimit(options.limit, 50);
	const store = loadStoreFile(dir);
	if (store.missing) return emptyApprovalCheckpointsLoad();
	if (store.topError !== void 0 || store.checkpointsRaw === null) return {
		state: "corrupt",
		checkpoints: [],
		totalCheckpoints: 0,
		overflowCount: 0,
		corruptEntries: 0,
		pendingCount: 0,
		error: store.topError ?? store.checkpointsError ?? "approval-checkpoints.json: corrupt"
	};
	let corruptEntries = 0;
	const valid = [];
	for (const raw of store.checkpointsRaw) {
		const parsed = parseCheckpointRecord(raw);
		if (parsed === null) corruptEntries += 1;
		else valid.push(parsed);
	}
	const entries = (options.sessionID === void 0 ? valid : valid.filter((c) => c.sessionID === options.sessionID)).map((c) => withComputedExpiry(c, now)).sort(compareCheckpoints);
	const pending = entries.filter((c) => c.status === "pending");
	const nextExpiry = pending.reduce((min, c) => min === void 0 ? c.expiresAt : Math.min(min, c.expiresAt), void 0);
	return {
		state: corruptEntries > 0 ? "corrupt" : "ok",
		checkpoints: entries.slice(0, limit),
		totalCheckpoints: entries.length,
		overflowCount: Math.max(0, entries.length - limit),
		corruptEntries,
		pendingCount: pending.length,
		...nextExpiry !== void 0 ? { nextExpiry } : {}
	};
}
function parseDecisionRecord(raw) {
	if (!isRecord$3(raw)) return null;
	if (typeof raw.id !== "string" || raw.id === "") return null;
	if (typeof raw.decision !== "string" || raw.decision === "") return null;
	if (typeof raw.verdict !== "string" || raw.verdict === "") return null;
	if (typeof raw.effect !== "string" || raw.effect === "") return null;
	if (typeof raw.sessionID !== "string" || raw.sessionID === "") return null;
	if (typeof raw.ts !== "number" || !Number.isFinite(raw.ts)) return null;
	if (typeof raw.inputHash !== "string") return null;
	if (typeof raw.hash !== "string") return null;
	if (typeof raw.kind !== "string") return null;
	if (typeof raw.policyVersion !== "number" || !Number.isFinite(raw.policyVersion)) return null;
	const version = typeof raw.version === "number" && Number.isFinite(raw.version) ? raw.version : 0;
	const policyVersion = raw.policyVersion;
	const optionalMalformed = raw.provider !== void 0 && typeof raw.provider !== "string" || raw.model !== void 0 && typeof raw.model !== "string";
	const provider = typeof raw.provider === "string" ? raw.provider : void 0;
	const model = typeof raw.model === "string" ? raw.model : void 0;
	const base = {
		version,
		kind: raw.kind,
		policyVersion,
		decision: raw.decision,
		...provider !== void 0 ? { provider } : {},
		...model !== void 0 ? { model } : {},
		inputHash: raw.inputHash,
		verdict: raw.verdict,
		effect: raw.effect,
		ts: raw.ts,
		sessionID: raw.sessionID
	};
	let recomputed;
	try {
		recomputed = sha256Canonical(base);
	} catch {
		recomputed = void 0;
	}
	const hashValid = !optionalMalformed && version === 1 && DECISION_KINDS.has(raw.kind) && Number.isSafeInteger(policyVersion) && policyVersion >= 1 && HEX64_RE.test(raw.inputHash) && HEX64_RE.test(raw.hash) && recomputed !== void 0 && recomputed === raw.hash;
	return {
		id: raw.id,
		version,
		kind: raw.kind,
		policyVersion,
		decision: raw.decision,
		...provider !== void 0 ? { provider } : {},
		...model !== void 0 ? { model } : {},
		inputHash: raw.inputHash,
		verdict: raw.verdict,
		effect: raw.effect,
		ts: raw.ts,
		sessionID: raw.sessionID,
		hash: raw.hash,
		hashValid
	};
}
/**
* Read Jev/policy decision receipts from `dir` (same resolution as
* {@link readApprovalCheckpoints}). Missing file → `empty`; unreadable /
* wrong-root-version file → `corrupt`; malformed records are counted in
* `corruptEntries`. Tampered and unknown-version records are listed with
* `hashValid: false`. Order and the optional `sessionID` filter mirror the
* server `listDecisions` (:673): oldest first (`ts` asc, then `id`). When
* the cap bites, the most recent records are kept and the rest reported in
* `overflowCount`. Read-only; never throws.
*/
function readPolicyDecisions(dir, options = {}) {
	const limit = clampLimit(options.limit, 50);
	const store = loadStoreFile(dir);
	if (store.missing) return emptyPolicyDecisionsLoad();
	if (store.topError !== void 0 || store.decisionsRaw === null) return {
		state: "corrupt",
		decisions: [],
		totalDecisions: 0,
		overflowCount: 0,
		corruptEntries: 0,
		invalidHashCount: 0,
		error: store.topError ?? store.decisionsError ?? "approval-checkpoints.json: corrupt"
	};
	let corruptEntries = 0;
	const valid = [];
	for (const raw of store.decisionsRaw) {
		const parsed = parseDecisionRecord(raw);
		if (parsed === null) corruptEntries += 1;
		else valid.push(parsed);
	}
	const sorted = [...options.sessionID === void 0 ? valid : valid.filter((d) => d.sessionID === options.sessionID)].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
	const kept = limit === 0 ? [] : sorted.slice(-limit);
	return {
		state: corruptEntries > 0 ? "corrupt" : "ok",
		decisions: kept,
		totalDecisions: sorted.length,
		overflowCount: Math.max(0, sorted.length - kept.length),
		corruptEntries,
		invalidHashCount: sorted.filter((d) => !d.hashValid).length
	};
}
/**
* Human countdown text for a computed-pending checkpoint (pure). `expired`
* once the TTL has passed; whole units only (never a fake sub-second claim
* beyond `<1m`).
*/
function formatApprovalCountdown(expiresInMs, isPt = false) {
	if (!Number.isFinite(expiresInMs) || expiresInMs <= 0) return isPt ? "expirado" : "expired";
	const totalSeconds = Math.ceil(expiresInMs / 1e3);
	if (totalSeconds < 60) return isPt ? `expira em <1m` : `expires in <1m`;
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	const range = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
	return isPt ? `expira em ${range}` : `expires in ${range}`;
}
const DEEPWORK_JOURNAL_TAIL_BYTES = 262144;
function emptyDeepworkPlansLoad() {
	return {
		state: "empty",
		plans: [],
		totalPlans: 0,
		overflowCount: 0,
		corruptCount: 0
	};
}
const VALID_TASK_STATES = /* @__PURE__ */ new Set([
	"pending",
	"ready",
	"in_progress",
	"done",
	"failed",
	"blocked"
]);
function clampTail(value, fallback, cap) {
	if (value === void 0 || !Number.isFinite(value)) return fallback;
	return Math.max(0, Math.min(cap, Math.trunc(value)));
}
function isRecord$2(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function stringField(record, key) {
	const value = record[key];
	return typeof value === "string" ? value.trim() : "";
}
/**
* Shared (main-worktree) root for a worktree workspace, mirroring the
* artifacts/cockpit scanners: plans written by the server live under the
* main checkout's `.pantheon/deepwork`, visible from any linked worktree.
*/
function resolveSharedDeepworkRoot(workspaceDir) {
	try {
		let cur = resolve(workspaceDir);
		for (let i = 0; i < 24; i += 1) {
			const gitEntry = join(cur, ".git");
			if (existsSync(gitEntry)) {
				if (statSync(gitEntry).isFile()) {
					const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(gitEntry, "utf8"));
					if (match?.[1]) {
						const gitDir = resolve(cur, match[1].trim());
						const commonPath = join(gitDir, "commondir");
						if (existsSync(commonPath)) {
							const commonDir = resolve(gitDir, readFileSync(commonPath, "utf8").trim());
							if (basename(commonDir) === ".git") return dirname(commonDir);
						}
					}
				}
				return cur;
			}
			const parent = dirname(cur);
			if (parent === cur) break;
			cur = parent;
		}
	} catch {}
	return workspaceDir;
}
function looksLikeDeepworkRoot(dir) {
	try {
		return readdirSync(dir, { withFileTypes: true }).some((entry) => entry.isDirectory() && (existsSync(join(dir, entry.name, "plan.json")) || existsSync(join(dir, entry.name, "journal.ndjson"))));
	} catch {
		return false;
	}
}
/**
* Resolve the deepwork root for `dir`. Accepts a workspace directory
* (canonical `.pantheon/deepwork` inside it, or in its shared main
* worktree) and, for direct callers, a deepwork root itself
* (a canonical `.../.pantheon/deepwork` path, or any directory whose
* children look like plan dirs). A workspace merely *named* `deepwork`
* is not a deepwork root: it resolves to its own `.pantheon/deepwork`.
*/
function resolveDeepworkRoot(dir) {
	const input = String(dir ?? "").trim();
	if (!input) return "";
	const resolvedInput = resolve(input);
	if (basename(resolvedInput) === "deepwork" && basename(dirname(resolvedInput)) === ".pantheon") return input;
	const local = join(input, ".pantheon", "deepwork");
	if (existsSync(local)) return local;
	const sharedRoot = resolveSharedDeepworkRoot(input);
	if (resolve(sharedRoot) !== resolve(input)) {
		const shared = join(sharedRoot, ".pantheon", "deepwork");
		if (existsSync(shared)) return shared;
	}
	if (looksLikeDeepworkRoot(input)) return input;
	return local;
}
function resolveJournalPath(planDir) {
	const input = String(planDir ?? "").trim();
	if (!input) return "";
	if (basename(input) === "journal.ndjson") return input;
	try {
		if (existsSync(input) && statSync(input).isFile()) return input;
	} catch {}
	return join(input, "journal.ndjson");
}
/**
* Bounded tail read: at most the last {@link DEEPWORK_JOURNAL_TAIL_BYTES}
* bytes of the file. When the window starts mid-file its first (partial)
* line is dropped — it is a window artefact, not a corrupt line. Throws
* only on non-ENOENT errors; callers map those to the corrupt state.
*/
function readJournalTailText(journalPath) {
	const size = statSync(journalPath).size;
	if (size <= 262144) return readFileSync(journalPath, "utf8");
	const fd = openSync(journalPath, "r");
	try {
		const buffer = Buffer.alloc(DEEPWORK_JOURNAL_TAIL_BYTES);
		const start = size - DEEPWORK_JOURNAL_TAIL_BYTES;
		const read = readSync(fd, buffer, 0, DEEPWORK_JOURNAL_TAIL_BYTES, start);
		const text = buffer.subarray(0, read).toString("utf8");
		const firstNewline = text.indexOf("\n");
		return firstNewline >= 0 ? text.slice(firstNewline + 1) : "";
	} finally {
		closeSync(fd);
	}
}
function journalTaskId(parsed) {
	const payload = isRecord$2(parsed.payload) ? parsed.payload : void 0;
	const candidates = [
		payload?.taskId,
		payload?.task_id,
		parsed.taskId,
		parsed.task_id,
		payload?.id
	];
	for (const candidate of candidates) if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
}
/**
* Read the last `maxTail` events (at most {@link DEEPWORK_JOURNAL_MAX_TAIL})
* from `<planDir>/journal.ndjson`. `planDir` is the plan directory
* (`.pantheon/deepwork/<slug>`); a direct `journal.ndjson` file path is
* also accepted. Missing file → `empty`; a scanned window with lines but
* no parseable event → `corrupt`; malformed lines are skipped and counted
* in `corruptLines`. Never throws.
*/
function readDeepworkJournal(planDir, maxTail = 50) {
	const limit = clampTail(maxTail, 50, 50);
	const journalPath = resolveJournalPath(planDir);
	if (!journalPath || !existsSync(journalPath)) return {
		state: "empty",
		events: [],
		corruptLines: 0,
		scannedLines: 0
	};
	let text;
	try {
		text = readJournalTailText(journalPath);
	} catch (err) {
		if (err.code === "ENOENT") return {
			state: "empty",
			events: [],
			corruptLines: 0,
			scannedLines: 0
		};
		return {
			state: "corrupt",
			events: [],
			corruptLines: 1,
			scannedLines: 0
		};
	}
	const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
	const window = limit === 0 ? [] : lines.slice(-limit);
	const events = [];
	let corruptLines = 0;
	for (const line of window) try {
		const parsed = JSON.parse(line);
		if (!isRecord$2(parsed) || typeof parsed.type !== "string" || !parsed.type.trim()) {
			corruptLines += 1;
			continue;
		}
		const timestamp = (typeof parsed.timestamp === "string" ? parsed.timestamp : "") || (typeof parsed.ts === "string" ? parsed.ts : "");
		const taskId = journalTaskId(parsed);
		events.push({
			type: parsed.type.trim(),
			timestamp,
			...taskId !== void 0 ? { taskId } : {}
		});
	} catch {
		corruptLines += 1;
	}
	return {
		state: events.length > 0 ? "ok" : window.length > 0 ? "corrupt" : "empty",
		events,
		corruptLines,
		scannedLines: window.length
	};
}
function parseTasks(raw) {
	if (!Array.isArray(raw)) return [];
	return raw.map((entry, idx) => {
		const task = isRecord$2(entry) ? entry : {};
		const id = stringField(task, "id") || `T${String(idx + 1).padStart(2, "0")}`;
		const title = stringField(task, "title") || stringField(task, "name") || `Task ${idx + 1}`;
		const rawState = (stringField(task, "state") || stringField(task, "status") || "pending").toLowerCase();
		return {
			id,
			title,
			state: VALID_TASK_STATES.has(rawState) ? rawState : "pending"
		};
	});
}
function parseDecisions(raw) {
	if (!Array.isArray(raw)) return [];
	return raw.map((entry, idx) => {
		const decision = isRecord$2(entry) ? entry : {};
		const chosen = stringField(decision, "chosen") || stringField(decision, "choice") || void 0;
		const status = stringField(decision, "status").toLowerCase() === "resolved" || chosen !== void 0 ? "resolved" : "pending";
		return {
			id: stringField(decision, "id") || `D${String(idx + 1).padStart(2, "0")}`,
			question: stringField(decision, "question") || stringField(decision, "title") || "Decision needed",
			status,
			...chosen !== void 0 ? { chosen } : {}
		};
	});
}
function emptyPlanEntry(slug, state, journalTail, updatedAt, error) {
	return {
		slug,
		title: slug,
		state,
		tasks: [],
		tasksTotal: 0,
		tasksTruncated: false,
		tasksDone: 0,
		tasksBlocked: 0,
		pendingDecisions: [],
		pendingDecisionCount: 0,
		decisionsTotal: 0,
		doneWhen: [],
		doneWhenCount: 0,
		updatedAt,
		journalTail,
		...error !== void 0 ? { error } : {}
	};
}
function readOnePlan(root, slugDir, journalTailLimit) {
	const planDir = join(root, slugDir);
	const journal = readDeepworkJournal(planDir, Math.max(journalTailLimit, 1));
	const journalTail = journalTailLimit === 0 ? [] : journal.events.slice(-journalTailLimit);
	const updatedFromJournal = journal.events[journal.events.length - 1]?.timestamp ?? "";
	const planPath = join(planDir, "plan.json");
	if (!existsSync(planPath)) return emptyPlanEntry(slugDir, "empty", journalTail, updatedFromJournal);
	let parsed;
	try {
		parsed = JSON.parse(readFileSync(planPath, "utf8"));
	} catch (err) {
		return emptyPlanEntry(slugDir, "corrupt", journalTail, updatedFromJournal, (err instanceof Error ? err.message : String(err)).slice(0, 160));
	}
	if (!isRecord$2(parsed)) return emptyPlanEntry(slugDir, "corrupt", journalTail, updatedFromJournal, "plan.json is not a JSON object");
	const slug = stringField(parsed, "plan_id") || stringField(parsed, "slug") || slugDir;
	const title = stringField(parsed, "title") || slug;
	const tasksAll = parseTasks(parsed.tasks);
	const decisionsAll = parseDecisions(Array.isArray(parsed.decisions_needed) ? parsed.decisions_needed : parsed.decisions);
	const pendingDecisions = decisionsAll.filter((d) => d.status === "pending");
	const doneWhenAll = Array.isArray(parsed.done_when) ? parsed.done_when.filter((value) => typeof value === "string").map((value) => value.trim()).filter(Boolean) : [];
	const metadata = isRecord$2(parsed.metadata) ? parsed.metadata : {};
	const updatedAt = updatedFromJournal || stringField(metadata, "updated_at") || stringField(metadata, "updatedAt");
	return {
		slug,
		title,
		state: "ok",
		tasks: tasksAll.slice(0, 50),
		tasksTotal: tasksAll.length,
		tasksTruncated: tasksAll.length > 50,
		tasksDone: tasksAll.filter((t) => t.state === "done").length,
		tasksBlocked: tasksAll.filter((t) => t.state === "blocked" || t.state === "failed").length,
		pendingDecisions,
		pendingDecisionCount: pendingDecisions.length,
		decisionsTotal: decisionsAll.length,
		doneWhen: doneWhenAll.slice(0, 20),
		doneWhenCount: doneWhenAll.length,
		updatedAt,
		journalTail
	};
}
/**
* List deepwork plans under `dir` (a workspace directory, its shared main
* worktree, or a deepwork root directly). Sorted most-recently-updated
* first (journal tail timestamp, then `metadata.updated_at`), slug as
* tie-break. At most {@link DEEPWORK_MAX_PLANS} entries are returned;
* `overflowCount` reports the rest. Never throws.
*/
function listDeepworkPlans(dir, opts) {
	const journalTailLimit = clampTail(opts?.journalTailLimit, 5, 50);
	const root = resolveDeepworkRoot(dir);
	if (!root || !existsSync(root)) return emptyDeepworkPlansLoad();
	let slugDirs;
	try {
		slugDirs = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name).sort((a, b) => a.localeCompare(b));
	} catch {
		return {
			state: "corrupt",
			plans: [],
			totalPlans: 0,
			overflowCount: 0,
			corruptCount: 1
		};
	}
	if (slugDirs.length === 0) return emptyDeepworkPlansLoad();
	const all = slugDirs.map((slugDir) => readOnePlan(root, slugDir, journalTailLimit));
	all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.slug.localeCompare(b.slug));
	const corruptCount = all.filter((plan) => plan.state === "corrupt").length;
	const anyOk = all.some((plan) => plan.state === "ok");
	return {
		state: corruptCount > 0 ? "corrupt" : anyOk ? "ok" : "empty",
		plans: all.slice(0, 20),
		totalPlans: all.length,
		overflowCount: Math.max(0, all.length - 20),
		corruptCount
	};
}
// src/cockpit-state.ts
/**
* cockpit-state.ts — Pure selectors, Gantt renderers, Work Map topology, and
* Gate Matrix aggregation for the TUI Mission Control Cockpit (`Overview`,
* `Swarm`, `Flightdeck`).
*/
/**
* Token segment of a step's detail row.
*
* The step ledger distinguishes two silences on purpose (2.7.1 audit, defect 2):
* a dispatched step whose host reported nothing writes explicit `null`, while an
* entry that was never dispatched carries no token keys at all. Collapsing the
* two hid the difference: `tokens=unreported` existed only as a render branch.
*
* - dispatched (`hops > 0`) with both directions null-or-absent → `tokens=unreported`
*   ("the step ran, the host reported no usage").
* - never dispatched (no hop, no keys) → `undefined`, so the segment is omitted:
*   absence is not a measurement, and claiming "unreported" would imply one happened.
* - mixed reporting (one direction null, the other a number) → the reported
*   direction is kept and the missing one is labelled `unreported`
*   (`tokens=120/unreported`), never a literal `null`/`undefined`.
*/
function formatStepTokens(step) {
	const hasIn = step.tokensIn !== void 0;
	const hasOut = step.tokensOut !== void 0;
	if (!hasIn && !hasOut) return step.hops !== void 0 && step.hops > 0 ? "tokens=unreported" : void 0;
	if (step.tokensIn === null && step.tokensOut === null) return "tokens=unreported";
	const direction = (value) => typeof value === "number" ? String(value) : "unreported";
	return `tokens=${direction(step.tokensIn)}/${direction(step.tokensOut)}`;
}
function formatStepTimestamp(value) {
	if (typeof value !== "number" || !Number.isFinite(value)) return void 0;
	try {
		return new Date(value).toISOString();
	} catch {
		return String(value);
	}
}
/**
* Derive explicit wait/blocked reason and next-action owner for a step (pure).
* Returns empty fields when the step is not waiting/blocked — never invents reasons.
*/
function formatStepWaitContext(step) {
	if (step.blockReason) return {
		reason: `blockReason=${step.blockReason}`,
		...step.agent ? { owner: step.agent } : {}
	};
	if (step.blockedBy && step.blockedBy.length > 0) return {
		reason: `blockedBy=${step.blockedBy.join(",")}`,
		...step.agent ? { owner: step.agent } : {}
	};
	if (step.state === "pending" && step.dependsOn && step.dependsOn.length > 0) return {
		reason: `waitingOn=${step.dependsOn.join(",")}`,
		...step.agent ? { owner: step.agent } : {}
	};
	if (step.state === "blocked" || step.state === "rolled_back") return {
		reason: "awaiting_remediation",
		...step.agent ? { owner: step.agent } : {}
	};
	return {};
}
/**
* One-line detail row for a Flightdeck task step (pure: no I/O, no JSX).
*/
function formatStepDetail(step) {
	const verify = step.verificationAttempts !== void 0 ? `verify=${step.verificationAttempts}${step.verificationFailures !== void 0 ? `/${step.verificationFailures}fail` : ""}` : void 0;
	const wait = formatStepWaitContext(step);
	const lastMutationAt = formatStepTimestamp(step.lastMutationAt);
	const lastVerifiedAt = formatStepTimestamp(step.lastVerifiedAt);
	return [
		`mutated=${step.mutatedCount}`,
		step.hops !== void 0 ? `hops=${step.hops}` : void 0,
		formatStepTokens(step),
		verify,
		step.receiptId ? `receipt=${step.receiptId}` : void 0,
		wait.reason,
		wait.owner ? `owner=@${wait.owner}` : void 0,
		lastMutationAt ? `lastMutationAt=${lastMutationAt}` : void 0,
		lastVerifiedAt ? `lastVerifiedAt=${lastVerifiedAt}` : void 0,
		step.updatedAt ? `updatedAt=${step.updatedAt}` : void 0
	].filter(Boolean).join("  ");
}
/** True when `NO_COLOR` is set to a non-empty value (https://no-color.org/). */
function isNoColorEnv$1(env = process.env) {
	return Boolean(env.NO_COLOR && env.NO_COLOR.length > 0);
}
/**
* Truncate `text` to at most `maxCells` terminal columns using Unicode-aware
* grapheme segmentation and `cellWidth()`, so wide CJK/emoji characters never
* overflow or split mid-glyph.
*/
function clipText(text, maxCells, ascii = false) {
	const limit = Math.max(0, Math.floor(maxCells));
	if (limit <= 0) return "";
	if (cellWidth(text) <= limit) return text;
	const ellipsis = ascii ? limit >= 3 ? "..." : "." : "…";
	const ellipsisWidth = cellWidth(ellipsis);
	if (limit <= ellipsisWidth) return ellipsis;
	const budget = limit - ellipsisWidth;
	let used = 0;
	let out = "";
	for (const { segment } of GRAPHEMES.segment(text)) {
		const w = cellWidth(segment);
		if (used + w > budget) break;
		out += segment;
		used += w;
	}
	return `${out}${ellipsis}`;
}
function formatGanttBar(startMs, endMs, minMs, maxMs, width = 24, ascii = false) {
	const span = Math.max(1, maxMs - minMs);
	const s = Math.max(0, Math.min(width - 1, Math.floor((startMs - minMs) / span * width)));
	const e = Math.max(s + 1, Math.min(width, Math.ceil((endMs - minMs) / span * width)));
	const fillChar = ascii ? "#" : "█";
	const emptyChar = ascii ? "-" : "░";
	const cells = [];
	for (let i = 0; i < width; i += 1) cells.push(i >= s && i < e ? fillChar : emptyChar);
	return cells.join("");
}
/** Compact duration: `8s`, `3m25s`, `1h04m`. */
function formatCockpitDuration(seconds) {
	const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
	if (total < 60) return `${total}s`;
	if (total < 3600) return `${Math.floor(total / 60)}m${String(total % 60).padStart(2, "0")}s`;
	return `${Math.floor(total / 3600)}h${String(Math.floor(total % 3600 / 60)).padStart(2, "0")}m`;
}
/** Time axis printed under the Gantt bars: `0s ───────── 3m25s`, `width` cells. */
function formatTimelineAxis(spanSec, width = 24, startLabel = "0s", endLabel, ascii = false) {
	const end = endLabel ?? formatCockpitDuration(spanSec);
	const fill = Math.max(1, width - [...startLabel].length - 2 - [...end].length);
	return `${startLabel} ${(ascii ? "-" : "─").repeat(fill)} ${end}`;
}
/** Longest stretch of history the swarm Gantt shows. Older children are
*  clamped to the left edge so a days-old finished run cannot squeeze the live
*  ones into a single cell. */
const SWARM_TIMELINE_WINDOW_MS = 18e5;
/** One-line live activity of a child: `editing · a.ts, b.ts +1`. */
function formatSwarmActivity(activity) {
	if (!activity) return "";
	const head = activity.verb?.trim() || activity.tool?.trim() || "";
	const files = (activity.files ?? []).filter((f) => typeof f === "string" && f.trim() !== "");
	const shown = files.slice(0, 2).join(", ");
	const more = files.length > 2 ? ` +${files.length - 2}` : "";
	const tail = shown ? `${shown}${more}` : "";
	if (head && tail) return `${head} · ${tail}`;
	return head || tail;
}
/** Counts of recorded steps only; events and subagents are different things and stay out. */
function formatStepSummary(summary, isPt = false, ascii = false) {
	const g = ascii ? {
		done: "[OK]",
		run: "[~]",
		pend: "[ ]",
		block: "[X]",
		roll: "[<]"
	} : {
		done: "✓",
		run: "◐",
		pend: "○",
		block: "✗",
		roll: "↺"
	};
	return (isPt ? [
		`${g.done} ${summary.done} concluídas (${summary.withReceipt} com recibo)`,
		`${g.run} ${summary.inProgress} em andamento`,
		`${g.pend} ${summary.pending} pendentes`,
		`${g.block} ${summary.blocked} bloqueadas`,
		`${g.roll} ${summary.rolledBack} revertidas`
	] : [
		`${g.done} ${summary.done} done (${summary.withReceipt} with receipt)`,
		`${g.run} ${summary.inProgress} in progress`,
		`${g.pend} ${summary.pending} pending`,
		`${g.block} ${summary.blocked} blocked`,
		`${g.roll} ${summary.rolledBack} rolled back`
	]).join(ascii ? " | " : " · ");
}
/**
* Build a cycle-safe parent->children tree from subagent/child session records.
* - Nested children (matching `parentID`) appear indented beneath their parent.
* - Orphan records (missing `parentID` target) are promoted to roots (`isOrphan: true`).
* - Self-references and pure cycle components are broken safely so every entry
*   appears exactly once and `cycleCount` records how many cycles were broken.
*/
function buildSubagentTree(children, options) {
	const ascii = Boolean(options?.ascii);
	if (children.length === 0) return {
		roots: [],
		flat: [],
		hasHierarchy: false,
		cycleCount: 0
	};
	const byId = /* @__PURE__ */ new Map();
	for (const child of children) if (!byId.has(child.id)) byId.set(child.id, child);
	const childMap = /* @__PURE__ */ new Map();
	const rootEntries = [];
	let cycleCount = 0;
	for (const entry of byId.values()) {
		const pid = entry.parentID?.trim();
		if (!pid) {
			rootEntries.push({
				entry,
				isOrphan: false
			});
			continue;
		}
		if (pid === entry.id) {
			cycleCount += 1;
			rootEntries.push({
				entry,
				isOrphan: true
			});
			continue;
		}
		if (!byId.has(pid)) {
			rootEntries.push({
				entry,
				isOrphan: true
			});
			continue;
		}
		const list = childMap.get(pid);
		if (list) list.push(entry);
		else childMap.set(pid, [entry]);
	}
	const sortEntries = (list) => list.sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id));
	for (const list of childMap.values()) sortEntries(list);
	rootEntries.sort((a, b) => a.entry.startedAt - b.entry.startedAt || a.entry.id.localeCompare(b.entry.id));
	const emitted = /* @__PURE__ */ new Set();
	const flat = [];
	let hasHierarchy = false;
	const buildNode = (entry, depth, isOrphan, ancestorsContinue, isLast) => {
		emitted.add(entry.id);
		if (depth > 0) hasHierarchy = true;
		let prefix = "";
		if (depth > 0) {
			for (let i = 0; i < ancestorsContinue.length; i += 1) prefix += ancestorsContinue[i] ? ascii ? "|  " : "│  " : "   ";
			prefix += isLast ? ascii ? "`- " : "└─ " : ascii ? "|- " : "├─ ";
		}
		flat.push({
			entry,
			depth,
			prefix,
			isOrphan
		});
		const rawKids = childMap.get(entry.id) ?? [];
		const visibleKids = [];
		for (const kid of rawKids) {
			if (emitted.has(kid.id)) {
				cycleCount += 1;
				continue;
			}
			visibleKids.push(kid);
		}
		const nextAncestors = depth > 0 ? [...ancestorsContinue, !isLast] : [];
		const nodeChildren = [];
		for (let i = 0; i < visibleKids.length; i += 1) {
			const kid = visibleKids[i];
			if (!kid) continue;
			if (emitted.has(kid.id)) {
				cycleCount += 1;
				continue;
			}
			nodeChildren.push(buildNode(kid, depth + 1, false, nextAncestors, i === visibleKids.length - 1));
		}
		return {
			entry,
			depth,
			...entry.parentID ? { parentID: entry.parentID } : {},
			children: nodeChildren,
			isOrphan
		};
	};
	const roots = [];
	for (const { entry, isOrphan } of rootEntries) {
		if (emitted.has(entry.id)) continue;
		roots.push(buildNode(entry, 0, isOrphan, [], true));
	}
	const remaining = [...byId.values()].sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id));
	for (const entry of remaining) {
		if (emitted.has(entry.id)) continue;
		cycleCount += 1;
		roots.push(buildNode(entry, 0, true, [], true));
	}
	return {
		roots,
		flat,
		hasHierarchy,
		cycleCount
	};
}
/**
* Group steps into topological execution waves from `dependsOn`.
* Independent steps share Wave 1; downstream steps enter the first wave
* after all of their in-set dependencies. Cycles are placed in a trailing wave
* and reported via `hasCycles` + `cycleStepKeys` (never infinite-loops).
*/
function computeExecutionWaves(steps) {
	if (steps.length === 0) return {
		waves: [],
		hasCycles: false,
		cycleStepKeys: []
	};
	const byKey = /* @__PURE__ */ new Map();
	for (const step of steps) if (step.stepKey && !byKey.has(step.stepKey)) byKey.set(step.stepKey, step);
	const inDegree = /* @__PURE__ */ new Map();
	const dependents = /* @__PURE__ */ new Map();
	for (const key of byKey.keys()) {
		inDegree.set(key, 0);
		dependents.set(key, []);
	}
	for (const [key, step] of byKey.entries()) {
		const seenDeps = /* @__PURE__ */ new Set();
		for (const dep of step.dependsOn ?? []) {
			if (!dep || dep === key || !byKey.has(dep) || seenDeps.has(dep)) continue;
			seenDeps.add(dep);
			inDegree.set(key, (inDegree.get(key) ?? 0) + 1);
			dependents.get(dep)?.push(key);
		}
	}
	const summarizeWave = (waveNum, waveSteps) => {
		let done = 0;
		let active = 0;
		let blocked = 0;
		let pending = 0;
		for (const s of waveSteps) if (s.state === "done") done += 1;
		else if (s.state === "in_progress" || s.state === "running") active += 1;
		else if (s.state === "blocked" || s.state === "rolled_back" || s.state === "failed") blocked += 1;
		else pending += 1;
		return {
			wave: waveNum,
			steps: waveSteps,
			done,
			active,
			blocked,
			pending
		};
	};
	const waves = [];
	let frontier = [...byKey.keys()].filter((key) => (inDegree.get(key) ?? 0) === 0).sort((a, b) => a.localeCompare(b));
	const placed = /* @__PURE__ */ new Set();
	while (frontier.length > 0) {
		const waveSteps = [];
		const nextFrontier = [];
		for (const key of frontier) {
			const step = byKey.get(key);
			if (!step || placed.has(key)) continue;
			placed.add(key);
			waveSteps.push(step);
			for (const depKey of dependents.get(key) ?? []) {
				const nextDeg = (inDegree.get(depKey) ?? 1) - 1;
				inDegree.set(depKey, nextDeg);
				if (nextDeg === 0) nextFrontier.push(depKey);
			}
		}
		if (waveSteps.length > 0) waves.push(summarizeWave(waves.length + 1, waveSteps));
		frontier = nextFrontier.sort((a, b) => a.localeCompare(b));
	}
	const cycleStepKeys = [...byKey.keys()].filter((key) => !placed.has(key)).sort((a, b) => a.localeCompare(b));
	const hasCycles = cycleStepKeys.length > 0;
	if (hasCycles) {
		const cycleSteps = cycleStepKeys.map((key) => byKey.get(key)).filter((s) => Boolean(s));
		waves.push(summarizeWave(waves.length + 1, cycleSteps));
	}
	return {
		waves,
		hasCycles,
		cycleStepKeys
	};
}
const J_TELEMETRY_MAX_BYTES = 262144;
const J_POINT_RE = /^(J[134])(?:\b|[_:-])/i;
function emptyPointSummary(point) {
	return {
		point,
		hits: 0,
		blocks: 0,
		avgLatencyMs: null,
		totalCostUsd: null
	};
}
function emptyJTelemetrySummary(state = "empty", corruptLines = 0) {
	return {
		state,
		totalLines: 0,
		corruptLines,
		truncated: false,
		points: {
			J1: emptyPointSummary("J1"),
			J3: emptyPointSummary("J3"),
			J4: emptyPointSummary("J4")
		}
	};
}
function isJTelemetryBlockRecord(rec) {
	for (const field of [
		"effect",
		"decision",
		"executedDecision",
		"outcome"
	]) {
		const raw = rec[field];
		if (typeof raw !== "string") continue;
		const val = raw.trim().toLowerCase();
		if (val === "block" || val === "blocked" || val === "deny" || val === "denied") return true;
	}
	return false;
}
/**
* Standalone, zero-`src/pantheon`-import bounded tail-reader for
* `.pantheon/logs/j-telemetry.jsonl`. Missing files return `state: 'empty'`,
* corrupt/invalid lines are skipped and counted, reads are bounded by bytes
* and lines, and only numeric aggregates are returned (zero secrets/prompts).
*/
function readJTelemetrySummary(workspaceDir, options) {
	if (!workspaceDir) return emptyJTelemetrySummary("empty");
	const maxBytes = Math.max(1024, Math.min(J_TELEMETRY_MAX_BYTES, Math.trunc(options?.maxBytes ?? 262144)));
	const maxLines = Math.max(1, Math.min(500, Math.trunc(options?.maxLines ?? 500)));
	try {
		const root = resolveSharedTelemetryRoot(workspaceDir);
		const filePath = join(root, ".pantheon", "logs", "j-telemetry.jsonl");
		if (!existsSync(filePath)) return emptyJTelemetrySummary("empty");
		const fd = openSync(filePath, "r");
		let text = "";
		let truncated = false;
		try {
			const size = fstatSync(fd).size;
			if (size === 0) return emptyJTelemetrySummary("empty");
			const start = Math.max(0, size - maxBytes);
			const len = size - start;
			truncated = start > 0;
			const buf = Buffer.allocUnsafe(len);
			let readTotal = 0;
			while (readTotal < len) {
				const bytes = readSync(fd, buf, readTotal, len - readTotal, start + readTotal);
				if (bytes <= 0) break;
				readTotal += bytes;
			}
			text = buf.subarray(0, readTotal).toString("utf8");
			if (start > 0) {
				const firstNewline = text.indexOf("\n");
				text = firstNewline >= 0 ? text.slice(firstNewline + 1) : "";
			}
		} finally {
			closeSync(fd);
		}
		const nonEmpty = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
		if (nonEmpty.length === 0) return emptyJTelemetrySummary("empty");
		const windowLines = nonEmpty.slice(-maxLines);
		if (nonEmpty.length > maxLines) truncated = true;
		const acc = {
			J1: {
				hits: 0,
				blocks: 0,
				latencySum: 0,
				latencyCount: 0,
				costSum: 0,
				costCount: 0
			},
			J3: {
				hits: 0,
				blocks: 0,
				latencySum: 0,
				latencyCount: 0,
				costSum: 0,
				costCount: 0
			},
			J4: {
				hits: 0,
				blocks: 0,
				latencySum: 0,
				latencyCount: 0,
				costSum: 0,
				costCount: 0
			}
		};
		let validLines = 0;
		let corruptLines = 0;
		for (const line of windowLines) {
			let parsed;
			try {
				parsed = JSON.parse(line);
			} catch {
				corruptLines += 1;
				continue;
			}
			if (!isRecordValue(parsed) || typeof parsed.point !== "string") {
				corruptLines += 1;
				continue;
			}
			const match = J_POINT_RE.exec(parsed.point.trim());
			if (!match?.[1]) {
				corruptLines += 1;
				continue;
			}
			const bucket = acc[match[1].toUpperCase()];
			validLines += 1;
			bucket.hits += 1;
			if (isJTelemetryBlockRecord(parsed)) bucket.blocks += 1;
			if (typeof parsed.latencyMs === "number" && Number.isFinite(parsed.latencyMs) && parsed.latencyMs >= 0) {
				bucket.latencySum += parsed.latencyMs;
				bucket.latencyCount += 1;
			}
			if (typeof parsed.providerCostUsd === "number" && Number.isFinite(parsed.providerCostUsd) && parsed.providerCostUsd >= 0) {
				bucket.costSum += parsed.providerCostUsd;
				bucket.costCount += 1;
			}
		}
		const finalize = (point) => {
			const b = acc[point];
			return {
				point,
				hits: b.hits,
				blocks: b.blocks,
				avgLatencyMs: b.latencyCount > 0 ? Math.round(b.latencySum / b.latencyCount * 10) / 10 : null,
				totalCostUsd: b.costCount > 0 ? Math.round(b.costSum * 1e6) / 1e6 : null
			};
		};
		return {
			state: validLines > 0 ? "ok" : "corrupt",
			totalLines: validLines,
			corruptLines,
			truncated,
			points: {
				J1: finalize("J1"),
				J3: finalize("J3"),
				J4: finalize("J4")
			}
		};
	} catch {
		return emptyJTelemetrySummary("corrupt", 1);
	}
}
/** Stable key identifying an attention item across refreshes. */
function attentionItemKey(item) {
	if (item.seq !== void 0) return `seq:${item.seq}:${item.category}`;
	if (item.stepKey !== void 0) return `step:${item.stepKey}:${item.category}`;
	return `ev:${item.category}:${item.agent}:${item.timestamp}:${item.title}`;
}
/** True when an attention item's underlying step or subagent has already resolved. */
function isAttentionItemResolved(item, context) {
	if (item.stepKey) {
		const step = context.steps.find((s) => s.stepKey === item.stepKey);
		if (step && step.state === "done") return true;
	}
	const idMatch = /\(([^()\s]+)\)\s*$/.exec(item.detail);
	if (idMatch?.[1]) {
		const child = context.children.find((c) => c.id === idMatch[1]);
		if (child && child.status === "completed") return true;
	}
	return false;
}
/**
* Clear resolved alerts cleanly while preserving every active unresolved alert.
* Returns the remaining active items and the keys of alerts that were cleared.
*/
function clearResolvedAlerts(items, context) {
	const active = [];
	const clearedKeys = [];
	for (const item of items) if (isAttentionItemResolved(item, context)) clearedKeys.push(attentionItemKey(item));
	else active.push(item);
	return {
		active,
		clearedKeys
	};
}
/** Determine where pressing Enter on an Attention Queue item should jump. */
function resolveAttentionTarget(item, children) {
	if (item.stepKey) return {
		kind: "step",
		tab: "flightdeck",
		stepKey: item.stepKey
	};
	const idMatch = /\(([^()\s]+)\)\s*$/.exec(item.detail);
	if (idMatch?.[1] && children.some((c) => c.id === idMatch[1])) return {
		kind: "session",
		tab: "swarm",
		sessionID: idMatch[1]
	};
	const agentMatch = children.find((c) => c.agent === item.agent);
	if (agentMatch) return {
		kind: "session",
		tab: "swarm",
		sessionID: agentMatch.id
	};
	return {
		kind: "tab",
		tab: item.category === "decision" || item.category === "review" ? "flightdeck" : "swarm"
	};
}
function loadStepDependencyField(step, field) {
	const raw = step[field];
	if (!Array.isArray(raw)) return {};
	const keys = raw.filter((value) => typeof value === "string" && value.length > 0);
	if (keys.length === 0) return {};
	return field === "dependsOn" ? { dependsOn: keys } : { blockedBy: keys };
}
function isRecordValue(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Where the selected row is now. When it left the list, the nearest row that still exists. */
function selectedIndex(keys, selection) {
	const at = selection.key === void 0 ? -1 : keys.indexOf(selection.key);
	return at >= 0 ? at : Math.max(0, Math.min(selection.index, keys.length - 1));
}
function loadStepEntries(workspaceDir) {
	const root = process.env.PANTHEON_ISOLATE_WORKTREE_MEMORY === "1" ? workspaceDir : resolveSharedTelemetryRoot(workspaceDir);
	const ledgerPath = join(root, ".pantheon", "ledger", "step-ledger.json");
	if (!existsSync(ledgerPath)) return {
		entries: [],
		corrupt: false
	};
	try {
		const parsed = JSON.parse(readFileSync(ledgerPath, "utf8"));
		return {
			entries: Object.values(parsed.steps ?? {}).map((s) => ({
				stepKey: String(s.stepKey ?? ""),
				objective: String(s.objective ?? ""),
				agent: String(s.agent ?? "specialist"),
				state: String(s.state ?? "pending"),
				...typeof s.taskType === "string" ? { taskType: s.taskType } : {},
				mutatedCount: Array.isArray(s.mutatedFiles) ? s.mutatedFiles.length : 0,
				...typeof s.hops === "number" && Number.isFinite(s.hops) && s.hops >= 0 ? { hops: s.hops } : {},
				...typeof s.tokensIn === "number" || s.tokensIn === null ? { tokensIn: s.tokensIn } : {},
				...typeof s.tokensOut === "number" || s.tokensOut === null ? { tokensOut: s.tokensOut } : {},
				...typeof s.verificationAttempts === "number" && Number.isFinite(s.verificationAttempts) && s.verificationAttempts >= 0 ? { verificationAttempts: s.verificationAttempts } : {},
				...typeof s.verificationFailures === "number" && Number.isFinite(s.verificationFailures) && s.verificationFailures >= 0 ? { verificationFailures: s.verificationFailures } : {},
				...typeof s.lastMutationAt === "number" && Number.isFinite(s.lastMutationAt) ? { lastMutationAt: s.lastMutationAt } : s.lastMutationAt === null ? { lastMutationAt: null } : {},
				...typeof s.lastVerifiedAt === "number" && Number.isFinite(s.lastVerifiedAt) ? { lastVerifiedAt: s.lastVerifiedAt } : s.lastVerifiedAt === null ? { lastVerifiedAt: null } : {},
				...typeof s.receiptId === "string" ? { receiptId: s.receiptId } : {},
				hasBaselineTree: typeof s.baselineTree === "string" && s.baselineTree.length === 40,
				...loadStepDependencyField(s, "dependsOn"),
				...loadStepDependencyField(s, "blockedBy"),
				...typeof s.blockReason === "string" && s.blockReason.trim() ? { blockReason: s.blockReason.trim() } : typeof s.cascadeReason === "string" && s.cascadeReason.trim() ? { blockReason: s.cascadeReason.trim() } : {},
				updatedAt: String(s.updatedAt ?? "")
			})).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
			corrupt: false
		};
	} catch {
		return {
			entries: [],
			corrupt: true
		};
	}
}
function resolveSharedTelemetryRoot(workspaceDir) {
	try {
		let cur = resolve(workspaceDir);
		for (let i = 0; i < 10; i += 1) {
			const gitEntry = join(cur, ".git");
			if (existsSync(gitEntry)) {
				const statText = readFileSync(gitEntry, "utf8");
				const gitDirMatch = /^gitdir:\s*(.+)$/m.exec(statText);
				if (gitDirMatch?.[1]) {
					const gitDir = resolve(cur, gitDirMatch[1].trim());
					const commonPath = join(gitDir, "commondir");
					if (existsSync(commonPath)) {
						const commonDir = resolve(gitDir, readFileSync(commonPath, "utf8").trim());
						if (commonDir.endsWith(`${sep}.git`)) return dirname(commonDir);
					}
				}
				return cur;
			}
			const parent = dirname(cur);
			if (parent === cur) break;
			cur = parent;
		}
	} catch {}
	return workspaceDir;
}
const VALID_BOARD_TAGS = /* @__PURE__ */ new Set([
	"claim",
	"handoff",
	"question",
	"rebuttal",
	"consensus",
	"deadlock",
	"done",
	"blocker",
	"alert",
	"note"
]);
const VALID_ATTENTION_CATEGORIES = /* @__PURE__ */ new Set([
	"decision",
	"failure",
	"review",
	"stuck",
	"quota"
]);
const ATTENTION_RANK = {
	decision: 1,
	failure: 2,
	review: 3,
	stuck: 4,
	quota: 5
};
function isQuotaText(text) {
	const lower = text.toLowerCase();
	return lower.includes("quota") || lower.includes("rate limit") || lower.includes("rate_limit") || lower.includes("429");
}
function parseEphemeralMeta(raw) {
	if (!raw || typeof raw !== "object") return void 0;
	const obj = raw;
	if (typeof obj.role !== "string" || typeof obj.baseAgent !== "string") return void 0;
	const status = obj.status === "running" || obj.status === "completed" || obj.status === "failed" || obj.status === "cleaned" ? obj.status : "running";
	return {
		role: obj.role,
		baseAgent: obj.baseAgent,
		status,
		...typeof obj.sessionID === "string" && obj.sessionID ? { sessionID: obj.sessionID } : {},
		...typeof obj.worktreeDir === "string" && obj.worktreeDir ? { worktreeDir: obj.worktreeDir } : {}
	};
}
function loadPersistedBoardMessages(workspaceDir) {
	try {
		const root = resolveSharedTelemetryRoot(workspaceDir);
		const filePath = join(root, ".pantheon", "board", "messages.ndjson");
		if (!existsSync(filePath)) return [];
		const lines = readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
		const out = [];
		for (const line of lines.slice(-200)) try {
			const parsed = JSON.parse(line);
			if (typeof parsed.seq !== "number" || !Number.isFinite(parsed.seq) || typeof parsed.from !== "string" || typeof parsed.body !== "string") continue;
			const tag = typeof parsed.tag === "string" && VALID_BOARD_TAGS.has(parsed.tag) ? parsed.tag : void 0;
			const ephemeral = parseEphemeralMeta(parsed.ephemeral);
			out.push({
				seq: parsed.seq,
				timestamp: typeof parsed.timestamp === "number" ? parsed.timestamp : 0,
				channel: typeof parsed.channel === "string" && parsed.channel.trim() ? parsed.channel.trim() : "swarm",
				threadId: typeof parsed.threadId === "string" && parsed.threadId.trim() ? parsed.threadId.trim() : "general",
				from: parsed.from,
				mentions: Array.isArray(parsed.mentions) ? parsed.mentions.filter((m) => typeof m === "string") : [],
				body: parsed.body,
				...typeof parsed.goal === "string" && parsed.goal.trim() ? { goal: parsed.goal.trim() } : {},
				...typeof parsed.workstream === "string" && parsed.workstream.trim() ? { workstream: parsed.workstream.trim() } : {},
				...typeof parsed.stepKey === "string" && parsed.stepKey.trim() ? { stepKey: parsed.stepKey.trim() } : {},
				...typeof parsed.replyToSeq === "number" && Number.isFinite(parsed.replyToSeq) ? { replyToSeq: parsed.replyToSeq } : {},
				...tag !== void 0 ? { tag } : {},
				...ephemeral !== void 0 ? { ephemeral } : {}
			});
		} catch {}
		return out;
	} catch {
		return [];
	}
}
/**
* Validate persisted review findings — replica of the server
* `normalizeFindings` (`review-verdict.ts`): severity falls back to `major`,
* a finding needs a non-empty `message`, and `file`/`line`/`suggestion`/
* `ruleId`/`lens` survive only when well-formed. Anything else is dropped
* here (the verdict summary itself is unaffected).
*/
function parseReviewFindings(raw) {
	if (!Array.isArray(raw)) return [];
	const out = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const rec = item;
		const message = typeof rec.message === "string" ? rec.message.trim() : "";
		if (!message) continue;
		const severity = rec.severity === "critical" || rec.severity === "major" || rec.severity === "minor" ? rec.severity : "major";
		const line = typeof rec.line === "number" && Number.isInteger(rec.line) && rec.line >= 1 ? rec.line : void 0;
		const text = (v) => typeof v === "string" && v.trim() ? v.trim() : void 0;
		out.push({
			severity,
			message,
			...text(rec.file) ? { file: text(rec.file) } : {},
			...line !== void 0 ? { line } : {},
			...text(rec.suggestion) ? { suggestion: text(rec.suggestion) } : {},
			...text(rec.ruleId) ? { ruleId: text(rec.ruleId) } : {},
			...text(rec.lens) ? { lens: text(rec.lens) } : {}
		});
	}
	return out;
}
const COCKPIT_AUDIT_RECENT_LIMIT = 8;
const REVIEW_VERDICT_DETAIL_RE = /^(APPROVE_WITH_NOTES|APPROVE|BLOCK):\s*([\s\S]*)$/;
/**
* Project recent `review:verdict` events (newest first, at most `limit`).
* Verdict + summary split the persisted flattened detail; lens breakdowns
* appear only when the record carries findings with `lens` fields.
*/
/**
* Classify a review verdict entry into an explicit display status distinguishing
* review-in-progress, blocked, fix-requested, fix-started, stalled, and complete.
* Pure; never invents a remediation state when absent.
*/
function formatReviewVerdictStatus(entry) {
	const rs = entry.remediationState;
	if (rs === "dispatch_failed") return "stalled:dispatch-failed";
	if (rs === "cap_exhausted") return "blocked:cap-exhausted";
	if (rs === "start_confirmed") return "fix-started";
	if (rs === "fix_requested") return "fix-requested";
	if (entry.verdict === "BLOCK") return "blocked";
	if (entry.verdict === "APPROVE" || entry.verdict === "APPROVE_WITH_NOTES") {
		if (entry.canApprove === true) return "approved";
		if (entry.canApprove === false) return "cannot-approve";
		return "approval-unconfirmed";
	}
	return "review-in-progress";
}
/**
* Compact metadata line for a `review:verdict` audit entry. Includes only
* optional fields actually recorded on the event — legacy summary-only records
* return `''` so nothing is fabricated.
*/
function formatReviewVerdictMeta(entry) {
	const parts = [];
	if (entry.remediationState) parts.push(`state=${entry.remediationState}`);
	if (entry.remediationAttempt !== void 0) parts.push(`attempt=${entry.remediationAttempt}${entry.maxRemediations !== void 0 ? `/${entry.maxRemediations}` : ""}`);
	if (typeof entry.syntheticTriggered === "boolean") parts.push(`synthetic=${entry.syntheticTriggered ? "yes" : "no"}`);
	if (typeof entry.canApprove === "boolean") parts.push(`canApprove=${entry.canApprove ? "yes" : "no"}`);
	if (entry.intentMismatch === true) parts.push("intentMismatch=yes");
	if (entry.blockReason) parts.push(`blockReason=${entry.blockReason}`);
	if (entry.controlMode) parts.push(`controlMode=${entry.controlMode}`);
	return parts.join(" · ");
}
function extractReviewVerdictMeta(source) {
	const text = (v) => typeof v === "string" && v.trim() ? v.trim() : void 0;
	const nonNeg = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : void 0;
	return {
		...text(source.remediationState) ? { remediationState: text(source.remediationState) } : {},
		...nonNeg(source.remediationAttempt) !== void 0 ? { remediationAttempt: nonNeg(source.remediationAttempt) } : {},
		...nonNeg(source.maxRemediations) !== void 0 ? { maxRemediations: nonNeg(source.maxRemediations) } : {},
		...typeof source.syntheticTriggered === "boolean" ? { syntheticTriggered: source.syntheticTriggered } : {},
		...typeof source.canApprove === "boolean" ? { canApprove: source.canApprove } : {},
		...source.intentMismatch === true ? { intentMismatch: true } : {},
		...text(source.blockReason) ? { blockReason: text(source.blockReason) } : {},
		...text(source.controlMode) ? { controlMode: text(source.controlMode) } : {}
	};
}
function buildReviewVerdictEntries(events, limit = COCKPIT_AUDIT_RECENT_LIMIT) {
	const cap = Math.max(0, Math.min(50, Math.trunc(Number.isFinite(limit) ? limit : COCKPIT_AUDIT_RECENT_LIMIT)));
	return events.filter((ev) => ev.kind === "review:verdict").sort((a, b) => b.timestamp - a.timestamp || a.agent.localeCompare(b.agent)).slice(0, cap).map((ev) => {
		const match = REVIEW_VERDICT_DETAIL_RE.exec(ev.detail);
		const verdict = match?.[1] ?? "unknown";
		const summary = match ? match[2] : ev.detail;
		const findings = parseReviewFindings(ev.findings);
		const byLens = /* @__PURE__ */ new Map();
		for (const finding of findings) {
			if (!finding.lens) continue;
			const group = byLens.get(finding.lens) ?? {
				count: 0,
				ruleIds: []
			};
			group.count += 1;
			if (finding.ruleId && !group.ruleIds.includes(finding.ruleId)) group.ruleIds.push(finding.ruleId);
			byLens.set(finding.lens, group);
		}
		const lensBreakdown = [...byLens.entries()].map(([lens, group]) => ({
			lens,
			count: group.count,
			ruleIds: group.ruleIds
		}));
		const meta = extractReviewVerdictMeta(ev);
		return {
			verdict,
			summary,
			agent: ev.agent,
			timestamp: ev.timestamp,
			severity: ev.severity,
			...findings.length > 0 ? { findings } : {},
			...lensBreakdown.length > 0 ? { lensBreakdown } : {},
			...meta
		};
	});
}
/** Build the snapshot audit projection (read-only; see CockpitAuditProjection). */
function buildCockpitAuditProjection(input) {
	const now = Number.isFinite(input.now) ? input.now : Date.now();
	const approvals = readApprovalCheckpoints(input.workspaceDir, { now });
	const decisions = readPolicyDecisions(input.workspaceDir);
	return {
		approvals,
		approvalsSummary: {
			pendingCount: approvals.pendingCount,
			...approvals.nextExpiry !== void 0 ? { nextExpiry: approvals.nextExpiry } : {},
			corrupt: approvals.state === "corrupt" || approvals.corruptEntries > 0,
			state: approvals.state,
			totalCheckpoints: approvals.totalCheckpoints,
			overflowCount: approvals.overflowCount,
			corruptEntries: approvals.corruptEntries
		},
		decisions,
		decisionsRecent: [...decisions.decisions].slice(-8).reverse(),
		verdictsRecent: buildReviewVerdictEntries(input.events, COCKPIT_AUDIT_RECENT_LIMIT)
	};
}
function loadPersistedCockpitEvents(workspaceDir) {
	try {
		const root = resolveSharedTelemetryRoot(workspaceDir);
		const filePath = join(root, ".pantheon", "telemetry", "cockpit-events.ndjson");
		if (!existsSync(filePath)) return [];
		const lines = readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
		const out = [];
		for (const line of lines.slice(-80)) try {
			const parsed = JSON.parse(line);
			if (typeof parsed.kind === "string" && typeof parsed.detail === "string") {
				const attentionCategory = typeof parsed.attentionCategory === "string" && VALID_ATTENTION_CATEGORIES.has(parsed.attentionCategory) ? parsed.attentionCategory : void 0;
				out.push({
					kind: parsed.kind,
					timestamp: typeof parsed.timestamp === "number" ? parsed.timestamp : Date.now(),
					agent: typeof parsed.agent === "string" ? parsed.agent : "pantheon",
					detail: parsed.detail,
					severity: parsed.severity === "ok" || parsed.severity === "warn" || parsed.severity === "error" ? parsed.severity : "info",
					...typeof parsed.seq === "number" && Number.isFinite(parsed.seq) ? { seq: parsed.seq } : {},
					...typeof parsed.threadId === "string" && parsed.threadId ? { threadId: parsed.threadId } : {},
					...typeof parsed.stepKey === "string" && parsed.stepKey ? { stepKey: parsed.stepKey } : {},
					...attentionCategory !== void 0 ? { attentionCategory } : {},
					...(() => {
						const findings = parseReviewFindings(parsed.findings);
						return findings.length > 0 ? { findings } : {};
					})(),
					...extractReviewVerdictMeta(parsed)
				});
			}
		} catch {}
		return out;
	} catch {
		return [];
	}
}
const WATERFALL_TRACE_ID_RE = /^[0-9a-f]{32}$/;
const WATERFALL_SPAN_ID_RE = /^[0-9a-f]{16}$/;
const WATERFALL_ZERO_TRACE_ID = "0".repeat(32);
const WATERFALL_ZERO_SPAN_ID = "0".repeat(16);
const SPAN_DENIED_KEY_RE = /^(prompt|objective|content|text|message|messages|summary|detail|notes?|body|input|output|code|secret|password|passwd|credential|token|api[_-]?key|apikey|authorization|auth|cookie|file[_-]?content|source|seed|context|extra[_-]?context)$/i;
const SPAN_SECRET_VALUE_RE = /(sk-[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9]{8,}|github_pat_[a-z0-9_]{8,}|AKIA[0-9A-Z]{12,}|xox[baprs]-[a-z0-9-]{8,}|bearer\s+[a-z0-9._-]{8,}|(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;
const SPAN_MAX_ATTRIBUTE_VALUE_CHARS = 128;
const SPAN_REDACTED = "[REDACTED]";
function isWaterfallTraceId(value) {
	return typeof value === "string" && WATERFALL_TRACE_ID_RE.test(value) && value !== WATERFALL_ZERO_TRACE_ID;
}
function isWaterfallSpanId(value) {
	return typeof value === "string" && WATERFALL_SPAN_ID_RE.test(value) && value !== WATERFALL_ZERO_SPAN_ID;
}
/** Verbatim replica of the server `sanitizeSpanAttributes` redaction. */
function sanitizeWaterfallAttributes(input) {
	const out = {};
	for (const [key, value] of Object.entries(input)) {
		if (!key || SPAN_DENIED_KEY_RE.test(key)) continue;
		if (typeof value === "string") out[key] = SPAN_SECRET_VALUE_RE.test(value) ? SPAN_REDACTED : value.length > SPAN_MAX_ATTRIBUTE_VALUE_CHARS ? value.slice(0, SPAN_MAX_ATTRIBUTE_VALUE_CHARS) : value;
		else if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
		else if (typeof value === "boolean") out[key] = value;
	}
	return out;
}
/**
* Read the waterfall projection for a workspace: the last `limit`
* (default {@link WATERFALL_MAX_SPANS}) non-empty lines of
* `.pantheon/telemetry/waterfall.jsonl`, validated and redacted like the
* server reader, corrupt lines skipped and counted. Never throws.
*/
function loadWaterfallProjection(workspaceDir, limit = 100) {
	const empty = {
		state: "empty",
		spans: [],
		corruptLines: 0,
		scannedLines: 0
	};
	if (!workspaceDir) return empty;
	try {
		const root = resolveSharedTelemetryRoot(workspaceDir);
		const filePath = join(root, ".pantheon", "telemetry", "waterfall.jsonl");
		if (!existsSync(filePath)) return empty;
		const lines = readFileSync(filePath, "utf8").split(/\r?\n/).filter((line) => line.trim().length > 0);
		if (lines.length === 0) return empty;
		const windowLines = lines.slice(-Math.max(1, Math.min(100, Math.trunc(limit) || 100)));
		const spans = [];
		let corruptLines = 0;
		for (const line of windowLines) try {
			const parsed = JSON.parse(line);
			if (parsed.kind !== "span" || !isWaterfallTraceId(parsed.traceId) || !isWaterfallSpanId(parsed.spanId) || typeof parsed.name !== "string" || typeof parsed.traceparent !== "string") {
				corruptLines += 1;
				continue;
			}
			const attributes = isRecordValue(parsed.attributes) ? sanitizeWaterfallAttributes(parsed.attributes) : {};
			const genAiName = attributes["gen_ai.operation.name"];
			spans.push({
				name: parsed.name,
				operationName: typeof genAiName === "string" && genAiName ? genAiName : parsed.name,
				traceId: parsed.traceId,
				spanId: parsed.spanId,
				...isWaterfallSpanId(parsed.parentSpanId) ? { parentSpanId: parsed.parentSpanId } : {},
				timestamp: typeof parsed.timestamp === "number" ? parsed.timestamp : 0,
				durationMs: typeof parsed.durationMs === "number" && Number.isFinite(parsed.durationMs) ? parsed.durationMs : 0,
				status: parsed.status === "error" ? "error" : "ok",
				attributes
			});
		} catch {
			corruptLines += 1;
		}
		return {
			state: spans.length > 0 ? "ok" : "corrupt",
			spans,
			corruptLines,
			scannedLines: windowLines.length
		};
	} catch {
		return {
			state: "corrupt",
			spans: [],
			corruptLines: 1,
			scannedLines: 0
		};
	}
}
function buildOutcomeThreads(messages, isPt) {
	if (messages.length === 0) return {
		totalMessages: 0,
		headSeq: 0,
		groups: []
	};
	const ordered = [...messages].sort((a, b) => a.seq - b.seq);
	const headSeq = ordered[ordered.length - 1]?.seq ?? 0;
	const threadGoalMap = /* @__PURE__ */ new Map();
	const seqWorkstreamMap = /* @__PURE__ */ new Map();
	const defaultGoal = isPt ? "Geral" : "General";
	for (const m of ordered) {
		if (m.goal?.trim()) threadGoalMap.set(m.threadId, m.goal.trim());
		const inheritedWs = m.replyToSeq !== void 0 ? seqWorkstreamMap.get(m.replyToSeq) : void 0;
		const ws = m.workstream?.trim() || inheritedWs || m.stepKey?.trim() || "default";
		seqWorkstreamMap.set(m.seq, ws);
	}
	const goalBuckets = /* @__PURE__ */ new Map();
	for (const m of ordered) {
		const fallbackGoal = m.channel === "council" ? isPt ? "Conselho" : "Council" : defaultGoal;
		const goal = threadGoalMap.get(m.threadId) ?? fallbackGoal;
		const wsName = seqWorkstreamMap.get(m.seq) ?? "default";
		let threadsMap = goalBuckets.get(goal);
		if (!threadsMap) {
			threadsMap = /* @__PURE__ */ new Map();
			goalBuckets.set(goal, threadsMap);
		}
		let threadBucket = threadsMap.get(m.threadId);
		if (!threadBucket) {
			threadBucket = {
				channel: m.channel,
				goal,
				messages: [],
				workstreams: /* @__PURE__ */ new Map()
			};
			threadsMap.set(m.threadId, threadBucket);
		}
		threadBucket.messages.push(m);
		let wsList = threadBucket.workstreams.get(wsName);
		if (!wsList) {
			wsList = [];
			threadBucket.workstreams.set(wsName, wsList);
		}
		wsList.push(m);
	}
	const groups = [];
	for (const [goal, threadsMap] of goalBuckets.entries()) {
		const threads = [];
		for (const [threadId, tBucket] of threadsMap.entries()) {
			const workstreams = [];
			for (const [wsName, wsMsgs] of tBucket.workstreams.entries()) {
				const latestWsMsg = wsMsgs[wsMsgs.length - 1];
				let latestStepKey;
				let latestEphemeral;
				for (const wm of wsMsgs) {
					if (wm.stepKey) latestStepKey = wm.stepKey;
					if (wm.ephemeral) latestEphemeral = wm.ephemeral;
				}
				workstreams.push({
					workstream: wsName,
					latestSeq: latestWsMsg?.seq ?? 0,
					statusTag: latestWsMsg?.tag ?? "active",
					messages: wsMsgs,
					...latestStepKey !== void 0 ? { stepKey: latestStepKey } : {},
					...latestEphemeral !== void 0 ? { ephemeral: latestEphemeral } : {}
				});
			}
			workstreams.sort((a, b) => b.latestSeq - a.latestSeq);
			const latestThreadMsg = tBucket.messages[tBucket.messages.length - 1];
			threads.push({
				threadId,
				channel: tBucket.channel,
				goal: tBucket.goal,
				latestSeq: latestThreadMsg?.seq ?? 0,
				statusTag: latestThreadMsg?.tag ?? "active",
				workstreams,
				messages: tBucket.messages
			});
		}
		threads.sort((a, b) => b.latestSeq - a.latestSeq);
		const topThread = threads[0];
		groups.push({
			goal,
			latestSeq: topThread?.latestSeq ?? 0,
			statusTag: topThread?.statusTag ?? "active",
			threads
		});
	}
	groups.sort((a, b) => b.latestSeq - a.latestSeq);
	return {
		totalMessages: ordered.length,
		headSeq,
		groups
	};
}
function isBoardMessageResolved(msg, ordered) {
	const isResolutionTag = (tag) => tag === "consensus" || tag === "done";
	return ordered.some((other) => {
		if (other.seq <= msg.seq) return false;
		if (other.replyToSeq === msg.seq && isResolutionTag(other.tag)) return true;
		if ((msg.tag === "deadlock" || msg.tag === "question") && other.threadId === msg.threadId && other.tag === "consensus") return true;
		if (msg.tag === "blocker" && other.threadId === msg.threadId && (other.tag === "done" || other.tag === "consensus") && (!msg.stepKey || other.stepKey === msg.stepKey)) return true;
		return false;
	});
}
function inferEventAttentionCategory(ev) {
	if (ev.attentionCategory && VALID_ATTENTION_CATEGORIES.has(ev.attentionCategory)) return ev.attentionCategory;
	if (ev.kind === "review:verdict") return ev.severity === "ok" ? void 0 : "review";
	if (ev.kind === "swarm:stall:detected") return isQuotaText(ev.detail) ? "quota" : "stuck";
	if (ev.kind === "themis:reflex:escalated") return "failure";
	if (ev.kind === "step:rollback") return ev.severity === "warn" || ev.severity === "error" ? "failure" : void 0;
	if (ev.kind === "reproduction:gate") return ev.severity === "warn" || ev.severity === "error" ? "review" : void 0;
	if (ev.kind === "ephemeral:worker") return ev.severity === "error" ? "failure" : void 0;
	if (isQuotaText(`${ev.kind} ${ev.detail}`) && ev.severity !== "ok") return "quota";
	if (ev.kind === "board:message") {
		const trimmed = ev.detail.trim().toLowerCase();
		if (trimmed.startsWith("[deadlock]") || trimmed.startsWith("[question]")) return "decision";
		if (trimmed.startsWith("[blocker]")) return "failure";
		if (trimmed.startsWith("[alert]")) return "stuck";
		return ev.severity === "error" ? "failure" : void 0;
	}
	if (ev.severity === "error") return "failure";
}
function buildRankedAttentionQueue(params) {
	const { messages, events, steps, children, isPt } = params;
	const items = [];
	const seenKeys = /* @__PURE__ */ new Set();
	const pushItem = (category, title, detail, agent, timestamp, refs) => {
		const dedupKey = refs.seq !== void 0 ? `seq:${refs.seq}:${category}` : refs.stepKey !== void 0 ? `step:${refs.stepKey}:${category}:${detail}` : `ev:${category}:${agent}:${timestamp}:${detail}`;
		if (seenKeys.has(dedupKey)) return;
		seenKeys.add(dedupKey);
		items.push({
			rank: ATTENTION_RANK[category],
			category,
			title,
			detail,
			agent,
			timestamp,
			...refs.seq !== void 0 ? { seq: refs.seq } : {},
			...refs.stepKey !== void 0 ? { stepKey: refs.stepKey } : {},
			...refs.threadId !== void 0 ? { threadId: refs.threadId } : {}
		});
	};
	const resolvedSeqs = /* @__PURE__ */ new Set();
	const orderedMsgs = [...messages].sort((a, b) => a.seq - b.seq);
	for (const m of orderedMsgs) {
		if (isBoardMessageResolved(m, orderedMsgs)) {
			resolvedSeqs.add(m.seq);
			continue;
		}
		if (m.tag === "deadlock") pushItem("decision", isPt ? "Impasse no conselho" : "Council deadlock", m.body, m.from, m.timestamp, {
			seq: m.seq,
			threadId: m.threadId,
			...m.stepKey !== void 0 ? { stepKey: m.stepKey } : {}
		});
		else if (m.tag === "question") pushItem("decision", isPt ? "Decisão pendente" : "Decision needed", m.body, m.from, m.timestamp, {
			seq: m.seq,
			threadId: m.threadId,
			...m.stepKey !== void 0 ? { stepKey: m.stepKey } : {}
		});
		else if (m.tag === "blocker") pushItem("failure", isPt ? "Bloqueio reportado" : "Blocker reported", m.body, m.from, m.timestamp, {
			seq: m.seq,
			threadId: m.threadId,
			...m.stepKey !== void 0 ? { stepKey: m.stepKey } : {}
		});
		else if (m.tag === "alert") {
			const cat = isQuotaText(m.body) ? "quota" : "stuck";
			pushItem(cat, cat === "quota" ? isPt ? "Alerta de cota" : "Quota warning" : isPt ? "Alerta do watchdog" : "Watchdog alert", m.body, m.from, m.timestamp, {
				seq: m.seq,
				threadId: m.threadId,
				...m.stepKey !== void 0 ? { stepKey: m.stepKey } : {}
			});
		} else if (m.ephemeral?.status === "failed") pushItem("failure", isPt ? "Worker efêmero falhou" : "Ephemeral worker failed", `${m.ephemeral.role}: ${m.body}`, m.from, m.timestamp, {
			seq: m.seq,
			threadId: m.threadId,
			...m.stepKey !== void 0 ? { stepKey: m.stepKey } : {}
		});
	}
	for (const ev of events) {
		if (ev.seq !== void 0 && resolvedSeqs.has(ev.seq)) continue;
		const category = inferEventAttentionCategory(ev);
		if (!category) continue;
		pushItem(category, ev.kind, ev.detail, ev.agent, ev.timestamp, {
			...ev.seq !== void 0 ? { seq: ev.seq } : {},
			...ev.stepKey !== void 0 ? { stepKey: ev.stepKey } : {},
			...ev.threadId !== void 0 ? { threadId: ev.threadId } : {}
		});
	}
	for (const st of steps) if (st.state === "blocked" || st.state === "rolled_back") {
		if (!items.some((i) => i.category === "failure" && i.stepKey === st.stepKey)) {
			const parsedTs = Date.parse(st.updatedAt);
			pushItem("failure", isPt ? `Passo ${st.state}` : `Step ${st.state}`, st.objective || st.stepKey, st.agent, Number.isFinite(parsedTs) ? parsedTs : 0, { stepKey: st.stepKey });
		}
	}
	for (const ch of children) {
		if (ch.attention === "permission" || ch.attention === "question") {
			const what = ch.description ?? ch.kind;
			pushItem("decision", ch.attention === "permission" ? isPt ? "Subagente aguarda permissão" : "Subagent awaits permission" : isPt ? "Subagente fez uma pergunta" : "Subagent asked a question", `${what} (${ch.id})`, ch.agent, ch.updatedAt, {});
			continue;
		}
		if (ch.attention === "error" && ch.status === "running") {
			pushItem("failure", isPt ? "Subagente com erro" : "Subagent hit an error", `${ch.description ?? ch.kind} (${ch.id})`, ch.agent, ch.updatedAt, {});
			continue;
		}
		if (ch.status === "failed" || ch.status === "interrupted") pushItem("failure", isPt ? `Subagente ${ch.status}` : `Subagent ${ch.status}`, `${ch.kind} (${ch.id})`, ch.agent, ch.updatedAt, {});
	}
	return items.sort((a, b) => {
		if (a.rank !== b.rank) return a.rank - b.rank;
		if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
		return (b.seq ?? 0) - (a.seq ?? 0);
	}).slice(0, 20);
}
function normalizeAgentHandle(raw) {
	return raw.trim().replace(/^@+/, "");
}
function extractBodyMentions(body) {
	const found = [];
	const seen = /* @__PURE__ */ new Set();
	for (const match of body.matchAll(/(?:^|[\s(])@([A-Za-z0-9][A-Za-z0-9_-]*)/g)) {
		const handle = match[1];
		if (handle && !seen.has(handle)) {
			seen.add(handle);
			found.push(handle);
		}
	}
	return found;
}
/**
* Extract directed `@mention` interaction edges (`from -> target`, `seq`, `tag`,
* `replyToSeq`, `timestamp`) from Agora Board messages, optionally capped at
* `maxSeqCap` for `#seq` causal replay.
*/
function buildBoardInteractionGraph(messages, maxSeqCap) {
	const sorted = [...messages].filter((m) => maxSeqCap === void 0 || m.seq <= maxSeqCap).sort((a, b) => a.seq - b.seq);
	const edges = [];
	const nodes = [];
	const seenNodes = /* @__PURE__ */ new Set();
	const edgeCountByPair = {};
	const addNode = (name) => {
		if (!name || seenNodes.has(name)) return;
		seenNodes.add(name);
		nodes.push(name);
	};
	for (const msg of sorted) {
		const from = normalizeAgentHandle(msg.from) || "unknown";
		addNode(from);
		const rawTargets = msg.mentions.length > 0 ? msg.mentions.map(normalizeAgentHandle) : extractBodyMentions(msg.body);
		const dedupTargets = [];
		const seenTargets = /* @__PURE__ */ new Set();
		for (const target of rawTargets) {
			if (!target || seenTargets.has(target)) continue;
			seenTargets.add(target);
			dedupTargets.push(target);
		}
		const preview = msg.body.trim().replace(/\s+/g, " ").slice(0, 72);
		for (const target of dedupTargets) {
			addNode(target);
			const pairKey = `${from}->${target}`;
			edgeCountByPair[pairKey] = (edgeCountByPair[pairKey] ?? 0) + 1;
			edges.push({
				from,
				target,
				seq: msg.seq,
				tag: msg.tag,
				replyToSeq: msg.replyToSeq,
				timestamp: msg.timestamp,
				channel: msg.channel,
				threadId: msg.threadId,
				bodyPreview: preview || void 0
			});
		}
	}
	return {
		edges,
		nodes,
		maxSeq: sorted.length > 0 ? sorted[sorted.length - 1]?.seq ?? 0 : 0,
		edgeCountByPair
	};
}
function sanitizeMermaidParticipant(name) {
	return name.replace(/[^A-Za-z0-9_-]/g, "") || "specialist";
}
function probeWorkspaceSurfaces(opts) {
	const isPt = Boolean(opts.isPt);
	const dir = opts.workspaceDir.trim();
	const dirExists = dir !== "" && existsSync(dir);
	const localizeState = (state) => {
		if (!isPt) return state;
		if (state === "active") return "ativo";
		if (state === "ready") return "pronto";
		if (state === "idle") return "ocioso";
		return "ausente";
	};
	let toolsStatus;
	let memoryWorktreeStatus;
	let guardrailsStatus;
	if (!dirExists) {
		toolsStatus = localizeState("missing");
		memoryWorktreeStatus = localizeState("missing");
		guardrailsStatus = localizeState("missing");
	} else {
		const hasToolsConfig = [
			"pantheon.json",
			".opencode/pantheon.json",
			"opencode.json",
			".opencode/opencode.json"
		].some((rel) => existsSync(join(dir, rel)));
		const hasPantheonDir = existsSync(join(dir, ".pantheon"));
		toolsStatus = localizeState(hasToolsConfig || hasPantheonDir ? opts.hasLiveActivity ? "active" : "ready" : "idle");
		const sharedRoot = resolveSharedTelemetryRoot(dir);
		const hasMemoryDb = existsSync(join(dir, ".pantheon", "memory", "memory.db")) || sharedRoot !== "" && existsSync(join(sharedRoot, ".pantheon", "memory", "memory.db"));
		const hasMemoryDir = existsSync(join(dir, ".pantheon", "memory"));
		const hasGit = existsSync(join(dir, ".git"));
		memoryWorktreeStatus = localizeState(hasMemoryDb && hasGit ? "active" : hasMemoryDb || hasMemoryDir || hasGit ? "ready" : "idle");
		const hasLspMarker = [
			"tsconfig.json",
			"package.json",
			"pyproject.toml",
			"Cargo.toml",
			"go.mod"
		].some((rel) => existsSync(join(dir, rel)));
		const hasGuardrailConfig = [
			"biome.json",
			"biome.jsonc",
			"ruff.toml",
			".eslintrc.json",
			".eslintrc.js",
			".eslintrc.cjs",
			"pantheon.json"
		].some((rel) => existsSync(join(dir, rel))) || existsSync(join(dir, ".pantheon", "ledger", "step-ledger.json"));
		guardrailsStatus = localizeState(opts.events.some((ev) => ev.kind.includes("lsp") || ev.kind.includes("guardrail") || ev.kind.includes("edit")) || hasLspMarker && hasGuardrailConfig ? "active" : hasLspMarker || hasGuardrailConfig ? "ready" : "idle");
	}
	return [
		{
			label: isPt ? "Ferramentas Pantheon" : "Pantheon Tools",
			status: toolsStatus
		},
		{
			label: isPt ? "Memória & Branches Isoladas" : "Memory & Isolated Branches",
			status: memoryWorktreeStatus
		},
		{
			label: isPt ? "Etapas & Checkpoints" : "Task Steps & Checkpoints",
			status: opts.stepsCorrupt ? isPt ? "ilegível — registro corrompido" : "unreadable — ledger corrupt" : isPt ? `${opts.stepsDone}/${opts.stepsTotal} concluídas` : `${opts.stepsDone}/${opts.stepsTotal} done`
		},
		{
			label: isPt ? "Erros de Código & Proteções" : "Code Checks & Guardrails",
			status: guardrailsStatus
		},
		{
			label: isPt ? "Docs & Planos (Mermaid)" : "Docs & Plans (Mermaid)",
			status: isPt ? `${opts.artifactCounts.plan} plano · ${opts.artifactCounts.report} rel. · ${opts.artifactCounts.adr} ADR` : `${opts.artifactCounts.plan} plan · ${opts.artifactCounts.report} report · ${opts.artifactCounts.adr} ADR`
		}
	];
}
function buildCockpitSnapshot(input) {
	const isPt = Boolean(input.isPt);
	const ascii = input.ascii ?? isNoColorEnv$1();
	const ctxTokens = Math.max(0, input.contextTokens ?? 0);
	const rawWindow = input.contextWindow;
	const ctxWindow = typeof rawWindow === "number" && Number.isFinite(rawWindow) && rawWindow > 0 ? rawWindow : 0;
	const ctxPct = ctxWindow > 0 ? Math.min(100, Math.round(ctxTokens / ctxWindow * 100)) : 0;
	const filled = ctxWindow > 0 ? Math.min(20, Math.round(ctxPct / 100 * 20)) : 0;
	const gaugeFill = ascii ? "#" : "█";
	const gaugeEmpty = ascii ? "-" : "░";
	const gauge = ctxWindow > 0 ? `[${gaugeFill.repeat(filled)}${gaugeEmpty.repeat(20 - filled)}] ${ctxPct}%` : "";
	const artifacts = input.workspaceDir ? scanPantheonArtifacts(input.workspaceDir) : [];
	const deepwork = input.workspaceDir ? listDeepworkPlans(input.workspaceDir) : emptyDeepworkPlansLoad();
	const waterfall = input.workspaceDir ? loadWaterfallProjection(input.workspaceDir) : {
		state: "empty",
		spans: [],
		corruptLines: 0,
		scannedLines: 0
	};
	const jTelemetry = input.workspaceDir ? readJTelemetrySummary(input.workspaceDir) : emptyJTelemetrySummary("empty");
	const stepLedger = input.workspaceDir ? loadStepEntries(input.workspaceDir) : {
		entries: [],
		corrupt: false
	};
	const steps = stepLedger.entries;
	const executionWaves = computeExecutionWaves(steps);
	const stepsDone = steps.filter((s) => s.state === "done").length;
	const runningCount = input.children.filter((c) => c.status === "running").length;
	const completedCount = input.children.filter((c) => c.status === "completed").length;
	const failedCount = input.children.filter((c) => c.status === "failed" || c.status === "interrupted").length;
	const childCost = input.children.reduce((acc, c) => acc + c.cost, 0);
	const now = Number.isFinite(input.now) ? input.now : Date.now();
	const endOf = (c) => c.status === "running" ? Math.max(c.updatedAt, now) : c.updatedAt;
	const minMs = input.children.reduce((m, c) => Math.min(m, c.startedAt), 1e400);
	const maxMs = input.children.reduce((m, c) => Math.max(m, endOf(c)), 0);
	const safeMin = Number.isFinite(minMs) ? minMs : 0;
	const safeMax = maxMs > safeMin ? maxMs : safeMin + 1e3;
	const windowed = safeMax - safeMin > SWARM_TIMELINE_WINDOW_MS;
	const winMin = windowed ? safeMax - SWARM_TIMELINE_WINDOW_MS : safeMin;
	const swarmRows = input.children.map((c) => ({
		...c,
		durationSec: Math.max(0, Math.round((endOf(c) - c.startedAt) / 100) / 10),
		ganttBar: formatGanttBar(Math.max(c.startedAt, winMin), Math.max(Math.max(c.startedAt, winMin) + 1, endOf(c)), winMin, safeMax, 24, ascii),
		activityLine: c.status === "running" ? formatSwarmActivity(c.activity) : ""
	}));
	const waitingCount = input.children.filter((c) => c.status === "running" && (c.attention === "permission" || c.attention === "question")).length;
	const artifactCounts = {
		all: artifacts.length,
		plan: 0,
		report: 0,
		adr: 0
	};
	for (const a of artifacts) artifactCounts[a.kind] += 1;
	const recentArtifacts = artifacts.slice(0, 3).map((a) => ({
		id: a.id,
		kind: a.kind,
		title: a.title,
		relPath: a.relPath,
		age: formatArtifactAge(a.modifiedMs, now, isPt),
		...a.tasksTotal && a.tasksTotal > 0 ? {
			tasksDone: a.tasksDone ?? 0,
			tasksTotal: a.tasksTotal
		} : {}
	}));
	const persistedEvents = input.workspaceDir ? loadPersistedCockpitEvents(input.workspaceDir) : [];
	const mergedEvents = [...input.events ?? [], ...persistedEvents];
	const dedup = /* @__PURE__ */ new Map();
	for (const ev of mergedEvents) dedup.set(`${ev.kind}:${ev.timestamp}:${ev.agent}:${ev.seq ?? ""}:${ev.detail}`, ev);
	const events = Array.from(dedup.values()).sort((a, b) => b.timestamp - a.timestamp).slice(0, 40);
	const persistedBoard = input.workspaceDir ? loadPersistedBoardMessages(input.workspaceDir) : [];
	const boardDedup = /* @__PURE__ */ new Map();
	for (const m of [...persistedBoard, ...input.boardMessages ?? []]) boardDedup.set(m.seq, m);
	const boardMessages = Array.from(boardDedup.values()).sort((a, b) => a.seq - b.seq);
	const threads = buildOutcomeThreads(boardMessages, isPt);
	const interactions = buildBoardInteractionGraph(boardMessages);
	const attention = buildRankedAttentionQueue({
		messages: boardMessages,
		events,
		steps,
		children: input.children,
		isPt
	});
	const inState = (state) => steps.filter((s) => s.state === state).length;
	const stepSummary = {
		done: stepsDone,
		withReceipt: steps.filter((s) => Boolean(s.receiptId)).length,
		inProgress: inState("in_progress"),
		pending: inState("pending"),
		blocked: inState("blocked"),
		rolledBack: inState("rolled_back")
	};
	const velocityBlocks = input.children.length > 0 ? input.children.slice(0, 14).map((c) => ascii ? c.tokens > 2e4 ? "#" : c.tokens > 1e4 ? "=" : c.tokens > 3e3 ? "-" : "." : c.tokens > 2e4 ? "█" : c.tokens > 1e4 ? "▆" : c.tokens > 3e3 ? "▄" : "▂").join("") : "";
	return {
		sessionTitle: input.sessionTitle?.trim() || (isPt ? "Sessão ativa" : "Active Session"),
		modelName: input.modelName?.trim() || "auto",
		overview: {
			contextTokens: ctxTokens,
			contextWindow: ctxWindow,
			contextPercent: ctxPct,
			contextGauge: gauge,
			sessionCost: input.sessionCost ?? childCost,
			cacheRate: input.cacheRate ?? 0,
			subagentCount: input.children.length,
			runningCount,
			velocityBars: velocityBlocks,
			surfaces: probeWorkspaceSurfaces({
				workspaceDir: input.workspaceDir,
				hasLiveActivity: events.length > 0 || input.children.length > 0 || boardMessages.length > 0,
				events,
				stepsDone,
				stepsTotal: steps.length,
				stepsCorrupt: stepLedger.corrupt,
				artifactCounts,
				isPt
			}),
			artifactCounts,
			recentArtifacts
		},
		swarm: {
			activeCount: runningCount,
			completedCount,
			failedCount,
			waitingCount,
			totalCost: childCost,
			timelineAxis: formatTimelineAxis((safeMax - winMin) / 1e3, 24, windowed ? "-30m" : "0s", windowed ? "now" : void 0, ascii),
			rows: swarmRows
		},
		threads,
		interactions,
		attention,
		deepwork,
		audit: buildCockpitAuditProjection({
			workspaceDir: input.workspaceDir,
			now,
			events,
			boardMessages
		}),
		flightdeck: {
			stepSummary,
			gateSummary: formatStepSummary(stepSummary, isPt, ascii),
			steps,
			stepsCorrupt: stepLedger.corrupt,
			logs: events,
			waterfall,
			executionWaves,
			jTelemetry
		}
	};
}
/**
* Render a deterministic Markdown + Mermaid Flightdeck replay trace ready for
* archival under `.pantheon/reports/` and inspection via `/pantheon-artifacts`.
*/
function formatCockpitReplayArtifact(snapshot, now = /* @__PURE__ */ new Date()) {
	const filename = `cockpit-replay-${now.toISOString().replace(/[:.]/g, "-").slice(0, 19)}.md`;
	const relPath = `.pantheon/reports/${filename}`;
	const seqLines = [
		"```mermaid",
		"sequenceDiagram",
		"  participant You",
		"  participant Zeus"
	];
	const seenAgents = /* @__PURE__ */ new Set(["You", "Zeus"]);
	const ensureParticipant = (raw) => {
		const clean = sanitizeMermaidParticipant(raw);
		if (!seenAgents.has(clean)) {
			seenAgents.add(clean);
			seqLines.push(`  participant ${clean}`);
		}
		return clean;
	};
	const interactionEdges = snapshot.interactions?.edges ?? [];
	for (const edge of interactionEdges.slice(0, 24)) {
		const cleanFrom = ensureParticipant(edge.from);
		const cleanTarget = ensureParticipant(edge.target);
		const tagPart = edge.tag ? ` [${edge.tag}]` : "";
		const replyPart = edge.replyToSeq !== void 0 ? ` (re:#${edge.replyToSeq})` : "";
		seqLines.push(`  ${cleanFrom}->>${cleanTarget}: #${edge.seq}${tagPart}${replyPart}`);
	}
	for (const row of snapshot.swarm.rows.slice(0, 12)) {
		const cleanAgent = ensureParticipant(row.agent);
		seqLines.push(`  Zeus->>${cleanAgent}: ${row.kind} ($${row.cost.toFixed(3)}, ${row.durationSec}s)`);
		seqLines.push(`  ${cleanAgent}-->>Zeus: ${row.status}`);
	}
	if (interactionEdges.length === 0 && snapshot.swarm.rows.length === 0) {
		seqLines.push("  You->>Zeus: active session telemetry snapshot");
		seqLines.push("  Zeus-->>You: Flightdeck gate check");
	}
	seqLines.push("```");
	const ganttRows = snapshot.swarm.rows.length > 0 ? snapshot.swarm.rows.map((r) => `| \`@${r.agent}\` | ${r.status} | \`${r.ganttBar}\` | ${r.durationSec}s | $${r.cost.toFixed(4)} |`).join("\n") : "| _none_ | — | `░░░░░░░░░░░░` | 0s | $0.0000 |";
	const stepLines = snapshot.flightdeck.stepsCorrupt ? "- **⚠ `step-ledger.json` is unreadable (corrupt)** — step state is unknown, not empty. Inspect `.pantheon/ledger/` (`*.corrupt.<ts>` quarantine or a manual repair)." : snapshot.flightdeck.steps.length > 0 ? snapshot.flightdeck.steps.map((s) => `- **${s.stepKey}** (\`${s.state}\`, \`@${s.agent}\`) — ${s.objective}`).join("\n") : "- No step-ledger entries recorded.";
	const eventLines = snapshot.flightdeck.logs.length > 0 ? snapshot.flightdeck.logs.map((e) => `- \`[${e.kind}]\` **@${e.agent}**: ${e.detail}`).join("\n") : "- No semantic bus events recorded.";
	const attentionLines = snapshot.attention.length > 0 ? snapshot.attention.map((a) => {
		const refs = [a.seq !== void 0 ? `#${a.seq}` : void 0, a.stepKey ? `\`${a.stepKey}\`` : void 0].filter(Boolean).join(" · ");
		return `- **[${a.category.toUpperCase()}]**${refs ? ` (${refs})` : ""} **@${a.agent}**: ${a.detail}`;
	}).join("\n") : "- No pending attention items.";
	const threadLines = snapshot.threads.groups.length > 0 ? snapshot.threads.groups.flatMap((g) => [`- **${g.goal}** (#${g.latestSeq}, \`${g.statusTag}\`)`, ...g.threads.map((t) => `  - \`${t.channel}/${t.threadId}\` (#${t.latestSeq}, \`${t.statusTag}\`, ${t.workstreams.length} workstreams)`)]).join("\n") : "- No board threads recorded.";
	const interactionLines = interactionEdges.length > 0 ? interactionEdges.map((edge) => {
		const tagPart = edge.tag ? ` \`[${edge.tag}]\`` : "";
		const replyPart = edge.replyToSeq !== void 0 ? ` (re: #${edge.replyToSeq})` : "";
		const preview = edge.bodyPreview ? ` — ${edge.bodyPreview}` : "";
		return `- #${edge.seq} **@${edge.from} → @${edge.target}**${tagPart}${replyPart}${preview}`;
	}).join("\n") : "- No @mention interaction edges recorded.";
	return {
		filename,
		relPath,
		markdown: [
			`# Pantheon Cockpit Flightdeck Replay`,
			"",
			`- **Session:** ${snapshot.sessionTitle}`,
			`- **Model:** ${snapshot.modelName}`,
			`- **Captured At:** ${now.toISOString()}`,
			`- **Spend / Context:** $${snapshot.overview.sessionCost.toFixed(4)} · ${snapshot.overview.contextTokens} tokens (${snapshot.overview.contextWindow > 0 ? `${snapshot.overview.contextPercent}%` : "limit unknown"})`,
			`- **Steps:** ${snapshot.flightdeck.gateSummary}`,
			"",
			"## Execution Replay Diagram",
			"",
			...seqLines,
			"",
			"## @mention Interaction Graph (#seq Causal Replay)",
			"",
			interactionLines,
			"",
			"## Ranked Attention Queue",
			"",
			attentionLines,
			"",
			"## Outcome Threads",
			"",
			threadLines,
			"",
			"## Swarm Concurrency Timeline",
			"",
			"| Agent | Status | Gantt Window | Duration | Cost |",
			"|---|---|---|---|---|",
			ganttRows,
			"",
			"## Step-Ledger Checkpoints",
			"",
			stepLines,
			"",
			"## Semantic Event Stream",
			"",
			eventLines,
			""
		].join("\n")
	};
}
/** Confined export helper writing a Cockpit replay trace under `<workspaceDir>/.pantheon/reports/`. */
function writeCockpitReplayArtifact(workspaceDir, snapshot, now = /* @__PURE__ */ new Date()) {
	const reportsDir = join(workspaceDir, ".pantheon", "reports");
	mkdirSync(reportsDir, { recursive: true });
	const canonicalReports = realpathSync(reportsDir);
	const artifact = formatCockpitReplayArtifact(snapshot, now);
	const target = resolve(canonicalReports, artifact.filename);
	const prefix = canonicalReports.endsWith(sep) ? canonicalReports : `${canonicalReports}${sep}`;
	if (!target.startsWith(prefix)) throw new Error("Cockpit replay target escaped .pantheon/reports");
	writeFileSync(target, artifact.markdown, "utf8");
	return artifact.relPath;
}
// src/cockpit.tsx
const ROUTE_NAME$1 = "pantheon.cockpit";
const ROUTE_MODE$1 = "pantheon-cockpit";
const TABS = [
	{
		id: "overview",
		en: "1 Overview",
		pt: "1 Visão Geral",
		shortEn: "1 Home",
		shortPt: "1 Início"
	},
	{
		id: "swarm",
		en: "2 Team",
		pt: "2 Equipe",
		shortEn: "2 Team",
		shortPt: "2 Equipe"
	},
	{
		id: "flightdeck",
		en: "3 Safety & Steps",
		pt: "3 Segurança & Passos",
		shortEn: "3 Steps",
		shortPt: "3 Passos"
	}
];
let routerReady = false;
let cockpitController;
/** Rows drawn per list. The rest is counted on screen, and the cursor stops at the last drawn row. */
const WORKER_ROWS = 40;
const STEP_ROWS = 60;
const rowId = (index) => `pantheon-cockpit-row-${index}`;
/** 0 can mean a free model or a price the host does not know, so it is never shown as "$0". */
function formatCost(cost, digits = 3) {
	return cost > 0 ? `$${cost.toFixed(digits)}` : "—";
}
const [cockpitOpen, setCockpitOpen] = createSignal(false);
/** Tab the next mount starts on (set by `openPantheonCockpit`, consumed once). */
let pendingInitialTab = "overview";
/** Live data the host-aware layer (index.tsx) feeds the cockpit. Injected so
*  the cockpit reuses the exact collectors the sidebar and Dispatch panel use
*  (V2 `session.family` / `session.message.list`) instead of its own copy. */
let cockpitProviders = {};
function collectHostLogs() {
	const g = globalThis;
	if (!Array.isArray(g.__pantheonCockpitLogs)) return [];
	return g.__pantheonCockpitLogs;
}
function safeChildren(context, sessionID) {
	try {
		return cockpitProviders.children?.(context, sessionID) ?? [];
	} catch {
		return [];
	}
}
function safeTelemetry(context, sessionID) {
	try {
		const t = cockpitProviders.telemetry?.(context, sessionID);
		if (t) return t;
	} catch {}
	return {
		contextTokens: 0,
		contextWindow: 0
	};
}
function swarmStatusColor(status, light = false) {
	return status === "running" ? light ? "#047857" : "#49d9ab" : status === "failed" ? light ? "#b91c1c" : "#f87171" : status === "interrupted" ? light ? "#b45309" : "#fbbf24" : light ? "#0369a1" : "#38bdf8";
}
function kindTone(kind, light = false) {
	return kind === "plan" ? light ? "#5b46e5" : "#a896ff" : kind === "report" ? light ? "#1d4ed8" : "#60a5fa" : light ? "#047857" : "#49d9ab";
}
/** Swarm agent column (cells): widens at >=80 cols so canonical agent names
*  fit; narrow panes keep the historic 8/11 clips. Full name lives in the
*  row detail (`agent=…`) on selection. */
function cockpitAgentWidth(cols) {
	return cols < 76 ? 8 : cols < 80 ? 11 : 14;
}
/** Header remainder ` · <title> (<model>)` within a shared cell budget:
*  title takes up to 60%, the model middle-ellipsizes (provider + :variant
*  survive) in what is left. Pure. */
function formatCockpitHeader(sessionTitle, modelName, width) {
	const budget = Math.max(8, Math.floor(width));
	const sep = " · ";
	const avail = Math.max(4, budget - cellWidth(sep) - 2);
	const titleBudget = Math.max(4, Math.min(cellWidth(sessionTitle), Math.floor(avail * .6)));
	const modelBudget = Math.max(3, avail - titleBudget);
	const title = ellipsizeEnd(sessionTitle, titleBudget);
	if (!modelName) return `${sep}${title}`;
	return `${sep}${title} (${ellipsizeSettingsValue(modelName, modelBudget)})`;
}
function CockpitView(props) {
	const lang = () => resolveLanguage(tuiPrefs().layout?.language);
	const isPt = () => lang() === "pt-BR";
	const [tab, setTab] = createSignal(pendingInitialTab);
	pendingInitialTab = "overview";
	const [selection, setSelection] = createSignal({ index: 0 });
	const [showDetail, setShowDetail] = createSignal(false);
	/** Subagent view mode on Team tab: flat Gantt list vs nested tree + execution waves. */
	const [swarmView, setSwarmView] = createSignal("flat");
	/** Slug of the expanded Deepwork plan (click or press `d` to cycle/expand/collapse). */
	const [expandedDeepwork, setExpandedDeepwork] = createSignal(null);
	/** Attention item keys cleared after resolving (#605). Active unresolved alerts are never cleared. */
	const [clearedAlertKeys, setClearedAlertKeys] = createSignal(/* @__PURE__ */ new Set());
	const [alertNotice, setAlertNotice] = createSignal(null);
	const [exportNote, setExportNote] = createSignal(null);
	const [tick, setTick] = createSignal(0);
	const noColor = () => isNoColorEnv$1();
	const sym = (unicode, asciiFallback) => noColor() ? asciiFallback : unicode;
	const clip = (text, maxCells) => clipText(text, maxCells, noColor());
	let scrollRef;
	let dims;
	try {
		dims = useTerminalDimensions();
	} catch {
		dims = void 0;
	}
	/** Terminal columns; 100 when the host does not report them. */
	const cols = () => dims?.().width ?? 100;
	/** Terminal rows; undefined when unknown, and then the body keeps its natural height. */
	const termRows = () => dims?.().height;
	/** Usable inner width inside the 2-cell horizontal padding. */
	const innerWidth = () => Math.max(20, Math.min(120, cols() - 4));
	/** Room left for the task description on a Swarm row. The offset grows by
	*  the agent-column widening past 11 cells so the row total never overflows. */
	const descMax = () => Math.max(8, Math.min(60, innerWidth() - (cols() < 76 ? 50 : 56 + (cockpitAgentWidth(cols()) - 11))));
	/** Header budget for ` · title (model)` beside the static prefix + Esc hint. */
	const headerBudget = () => innerWidth() - cellWidth("◈ PANTHEON COCKPIT ") - cellWidth(" [ Esc / Q ]");
	const footerHint = () => {
		const pt = isPt();
		const team = tab() === "swarm";
		const hints = [
			pt ? "Esc sair" : "Esc close",
			pt ? "1-3 abas" : "1-3 tabs",
			pt ? `${sym("↑↓", "jk")} mover` : `${sym("↑↓", "jk")} move`,
			...team ? [pt ? "o abrir" : "o open"] : [],
			...team ? [pt ? "t árvore" : "t tree"] : [],
			...team && snapshot().swarm.waitingCount > 0 ? [pt ? "w espera" : "w waiting"] : [],
			pt ? "d deepwork" : "d deepwork",
			pt ? "c limpar" : "c clear",
			pt ? "PgUp/PgDn rolar" : "PgUp/PgDn scroll",
			pt ? "Enter detalhe" : "Enter detail",
			"a docs",
			pt ? "x exportar" : "x export"
		];
		let line = "";
		const sep = sym(" · ", " | ");
		for (const hint of hints) {
			const candidate = line ? `${line}${sep}${hint}` : hint;
			if (cellWidth(candidate) > innerWidth()) break;
			line = candidate;
		}
		return line;
	};
	const formatAttentionBadge = (category) => {
		const l = lang();
		if (category === "decision") return t(I18N.cockpit.catDecision, l);
		if (category === "failure") return t(I18N.cockpit.catFailure, l);
		if (category === "review") return t(I18N.cockpit.catReview, l);
		if (category === "stuck") return t(I18N.cockpit.catStuck, l);
		return t(I18N.cockpit.catQuota, l);
	};
	const activeSid = () => props.sessionID ?? (props.context?.ui?.router?.current?.()?.type === "session" ? props.context.ui.router.current().sessionID : void 0);
	const snapshot = createMemo(() => {
		tick();
		const sid = activeSid();
		const telemetry = safeTelemetry(props.context, sid);
		return buildCockpitSnapshot({
			workspaceDir: props.workspaceDir,
			sessionTitle: telemetry.title,
			modelName: telemetry.modelName,
			contextTokens: telemetry.contextTokens,
			contextWindow: telemetry.contextWindow,
			sessionCost: telemetry.sessionCost,
			children: safeChildren(props.context, sid),
			events: collectHostLogs(),
			isPt: isPt(),
			ascii: noColor(),
			now: Date.now()
		});
	});
	const visibleAttention = createMemo(() => {
		const cleared = clearedAlertKeys();
		return snapshot().attention.filter((item) => !cleared.has(attentionItemKey(item)));
	});
	const resolvedAttentionCount = createMemo(() => visibleAttention().filter((item) => isAttentionItemResolved(item, {
		steps: snapshot().flightdeck.steps,
		children: snapshot().swarm.rows
	})).length);
	const swarmTree = createMemo(() => buildSubagentTree(snapshot().swarm.rows, { ascii: noColor() }));
	/** Ids of the rows the arrows can reach on this tab, in drawn order. */
	const rowKeys = () => {
		const snap = snapshot();
		if (tab() === "swarm") {
			const workerCount = swarmView() === "tree" ? Math.min(WORKER_ROWS, swarmTree().flat.length) : Math.min(WORKER_ROWS, snap.swarm.rows.length);
			const workerKeys = swarmView() === "tree" ? swarmTree().flat.slice(0, workerCount).map((node) => node.entry.id) : snap.swarm.rows.slice(0, workerCount).map((r) => r.id);
			const attnKeys = visibleAttention().slice(0, 6).map((item) => `attn:${attentionItemKey(item)}`);
			return [...workerKeys, ...attnKeys];
		}
		if (tab() === "flightdeck") return snap.flightdeck.steps.slice(0, STEP_ROWS).map((s) => s.stepKey);
		return snap.overview.recentArtifacts.map((a) => a.id);
	};
	const selectedRow = createMemo(() => selectedIndex(rowKeys(), selection()));
	const setSelectedRow = (index) => setSelection({
		index,
		key: rowKeys()[index]
	});
	createEffect(() => {
		const index = selectedRow();
		if (rowKeys()[index] !== selection().key) setSelectedRow(index);
	});
	/** Audit-section slices (read-only projections off the snapshot). */
	const auditPending = () => (snapshot().audit?.approvals.checkpoints ?? []).filter((c) => c.status === "pending");
	const auditHistory = () => (snapshot().audit?.approvals.checkpoints ?? []).filter((c) => c.status !== "pending");
	const auditDecisions = () => snapshot().audit?.decisionsRecent ?? [];
	const auditVerdicts = () => snapshot().audit?.verdictsRecent ?? [];
	const colorOr = (color) => noColor() ? void 0 : color;
	const fg = () => colorOr(props.context?.theme?.text?.base);
	const muted = () => colorOr(props.context?.theme?.text?.muted ?? props.context?.theme?.text?.base);
	const isLight = () => {
		const mode = tuiPrefs().theme?.mode;
		if (mode === "light") return true;
		if (mode === "dark") return false;
		return props.context?.themeMode === "light";
	};
	const accent = () => {
		if (noColor()) return void 0;
		const pref = tuiPrefs().theme?.accent;
		if (pref && pref !== "host" && pref !== "pantheon") return resolveAccentColor(pref, props.context?.theme);
		const hostWarn = props.context?.theme?.text?.feedback?.warning?.base;
		if (pref === "host" && hostWarn) return hostWarn;
		return isLight() ? "#5b46e5" : "#a896ff";
	};
	const success = () => noColor() ? void 0 : isLight() ? "#047857" : props.context?.theme?.text?.feedback?.success?.base ?? "#49d9ab";
	const errFg = () => noColor() ? void 0 : props.context?.theme?.text?.feedback?.error?.base ?? accent();
	const warnFg = () => noColor() ? void 0 : isLight() ? "#b45309" : "#fbbf24";
	const jumpToAttentionItem = (item) => {
		const target = resolveAttentionTarget(item, snapshot().swarm.rows);
		if (target.kind === "step") {
			cockpitController?.setTab("flightdeck");
			const idx = snapshot().flightdeck.steps.findIndex((s) => s.stepKey === target.stepKey);
			if (idx >= 0) {
				setSelection({
					index: idx,
					key: target.stepKey
				});
				setShowDetail(true);
				scrollRef?.scrollChildIntoView?.(rowId(idx));
			}
			return;
		}
		if (target.kind === "session") {
			cockpitProviders.openSession?.(target.sessionID);
			return;
		}
		cockpitController?.setTab(target.tab);
	};
	onMount(() => {
		setCockpitOpen(true);
		let popMode;
		try {
			popMode = props.context?.keymap?.mode?.push?.(ROUTE_MODE$1);
		} catch {}
		const timer = setInterval(() => setTick((t) => t + 1), 1500);
		cockpitController = {
			setTab: (id) => {
				setTab(id);
				setSelection({ index: 0 });
				scrollRef?.scrollTo?.(0);
			},
			scroll: (pages) => scrollRef?.scrollBy?.(pages, "viewport"),
			scrollTo: (edge) => scrollRef?.scrollTo?.(edge === "top" ? 0 : Number.MAX_SAFE_INTEGER),
			openWorker: () => {
				const row = tab() === "swarm" ? snapshot().swarm.rows[selectedRow()] : void 0;
				if (row) cockpitProviders.openSession?.(row.id);
			},
			openWaiting: () => {
				const row = snapshot().swarm.rows.find((r) => r.attention === "permission" || r.attention === "question");
				if (row) cockpitProviders.openSession?.(row.id);
			},
			nextTab: () => {
				const idx = TABS.findIndex((t) => t.id === tab());
				const next = TABS[(idx + 1) % TABS.length];
				if (next) cockpitController?.setTab(next.id);
			},
			prevTab: () => {
				const idx = TABS.findIndex((t) => t.id === tab());
				const prev = TABS[(idx - 1 + TABS.length) % TABS.length];
				if (prev) cockpitController?.setTab(prev.id);
			},
			moveRow: (delta) => {
				const next = selectedRow() + delta;
				if (next < 0 || next >= rowKeys().length) {
					scrollRef?.scrollBy?.(delta * 2);
					return;
				}
				setSelectedRow(next);
				scrollRef?.scrollChildIntoView?.(rowId(next));
			},
			toggleDetail: () => {
				if (tab() === "overview") {
					cockpitController?.openArtifacts();
					return;
				}
				if (tab() === "swarm") {
					const selKey = rowKeys()[selectedRow()];
					if (selKey?.startsWith("attn:")) {
						const targetKey = selKey.slice(5);
						const item = visibleAttention().find((a) => attentionItemKey(a) === targetKey);
						if (item) {
							jumpToAttentionItem(item);
							return;
						}
					}
				}
				setShowDetail((v) => !v);
			},
			toggleTreeView: () => {
				setSwarmView((v) => v === "flat" ? "tree" : "flat");
				setSelection({ index: 0 });
			},
			toggleDeepwork: () => {
				const plans = snapshot().deepwork?.plans ?? [];
				if (tab() !== "flightdeck") {
					cockpitController?.setTab("flightdeck");
					setExpandedDeepwork(plans[0]?.slug ?? null);
					return;
				}
				if (plans.length === 0) {
					setExpandedDeepwork(null);
					return;
				}
				const cur = expandedDeepwork();
				if (!cur) {
					setExpandedDeepwork(plans[0]?.slug ?? null);
					return;
				}
				const idx = plans.findIndex((p) => p.slug === cur);
				setExpandedDeepwork(idx >= 0 && idx + 1 < plans.length ? plans[idx + 1]?.slug ?? null : null);
			},
			clearResolved: () => {
				const result = clearResolvedAlerts(visibleAttention(), {
					steps: snapshot().flightdeck.steps,
					children: snapshot().swarm.rows
				});
				if (result.clearedKeys.length === 0) {
					setAlertNotice(isPt() ? "0 alertas resolvidos" : "0 resolved alerts");
					return;
				}
				setClearedAlertKeys((prev) => {
					const next = new Set(prev);
					for (const k of result.clearedKeys) next.add(k);
					return next;
				});
				setAlertNotice(isPt() ? `${result.clearedKeys.length} alerta(s) resolvido(s) limpo(s)` : `Cleared ${result.clearedKeys.length} resolved alert(s)`);
			},
			openArtifacts: () => {
				if (!cockpitProviders.openArtifacts) return;
				const snap = snapshot();
				const first = tab() === "overview" ? snap.overview.recentArtifacts[selectedRow()] : void 0;
				cockpitProviders.openArtifacts(first?.id);
			},
			exportReplay: () => {
				try {
					const relPath = writeCockpitReplayArtifact(props.workspaceDir, snapshot());
					setExportNote(relPath);
					setTick((t) => t + 1);
				} catch {
					setExportNote("export_failed");
				}
			},
			refresh: () => setTick((t) => t + 1),
			close: props.onClose
		};
		onCleanup(() => {
			clearInterval(timer);
			cockpitController = void 0;
			setCockpitOpen(false);
			try {
				popMode?.();
			} catch {}
		});
	});
	return (() => {
		var _el$ = createElement("box"), _el$2 = createElement("box"), _el$3 = createElement("box"), _el$4 = createElement("text"), _el$5 = createElement("text"), _el$6 = createElement("box"), _el$7 = createElement("text"), _el$9 = createElement("box"), _el$0 = createElement("text"), _el$1 = createElement("scrollbox"), _el$79 = createElement("text"), _el$80 = createElement("text");
		insertNode(_el$, _el$2);
		insertNode(_el$, _el$9);
		insertNode(_el$, _el$0);
		insertNode(_el$, _el$1);
		insertNode(_el$, _el$79);
		insertNode(_el$, _el$80);
		setProp(_el$, "flexDirection", "column");
		setProp(_el$, "paddingLeft", 2);
		setProp(_el$, "paddingRight", 2);
		insertNode(_el$2, _el$3);
		insertNode(_el$2, _el$6);
		setProp(_el$2, "flexDirection", "row");
		setProp(_el$2, "justifyContent", "space-between");
		setProp(_el$2, "flexShrink", 0);
		setProp(_el$2, "height", 1);
		insertNode(_el$3, _el$4);
		insertNode(_el$3, _el$5);
		setProp(_el$3, "flexDirection", "row");
		setProp(_el$4, "attributes", 1);
		insert(_el$4, () => `${sym("◈", "*")} PANTHEON COCKPIT `);
		insert(_el$5, () => formatCockpitHeader(snapshot().sessionTitle, snapshot().modelName, headerBudget()));
		insertNode(_el$6, _el$7);
		setProp(_el$6, "onMouseDown", stopMouseEvent);
		setProp(_el$6, "onMouseUp", (event) => handleMouseClick(event, props.onClose));
		insertNode(_el$7, createTextNode(`[ Esc / Q ]`));
		setProp(_el$9, "flexDirection", "row");
		setProp(_el$9, "flexShrink", 0);
		setProp(_el$9, "height", 1);
		insert(_el$9, createComponent(For, {
			each: TABS,
			children: (t) => {
				const active = () => tab() === t.id;
				return (() => {
					var _el$81 = createElement("box"), _el$82 = createElement("text");
					insertNode(_el$81, _el$82);
					setProp(_el$81, "onMouseDown", stopMouseEvent);
					setProp(_el$81, "onMouseUp", (event) => handleMouseClick(event, () => cockpitController?.setTab(t.id)));
					setProp(_el$82, "wrapMode", "none");
					insert(_el$82, () => `[${cols() < 64 ? isPt() ? t.shortPt : t.shortEn : isPt() ? t.pt : t.en}]`);
					effect((_p$) => {
						var _v$37 = active() ? accent() : muted(), _v$38 = active() ? 1 : 0;
						_v$37 !== _p$.e && (_p$.e = setProp(_el$82, "fg", _v$37, _p$.e));
						_v$38 !== _p$.t && (_p$.t = setProp(_el$82, "attributes", _v$38, _p$.t));
						return _p$;
					}, {
						e: void 0,
						t: void 0
					});
					return _el$81;
				})();
			}
		}));
		setProp(_el$0, "flexShrink", 0);
		setProp(_el$0, "height", 1);
		setProp(_el$0, "wrapMode", "none");
		insert(_el$0, () => sym("─", "-").repeat(innerWidth()));
		use((el) => {
			scrollRef = el;
		}, _el$1);
		setProp(_el$1, "flexGrow", 1);
		setProp(_el$1, "flexBasis", 0);
		setProp(_el$1, "minHeight", 0);
		insert(_el$1, createComponent(Show, {
			get when() {
				return tab() === "overview";
			},
			get children() {
				var _el$10 = createElement("box"), _el$11 = createElement("text"), _el$12 = createElement("box"), _el$13 = createElement("text"), _el$14 = createElement("text"), _el$15 = createElement("text"), _el$16 = createElement("text"), _el$20 = createElement("box"), _el$21 = createElement("text"), _el$22 = createElement("box"), _el$23 = createElement("text");
				insertNode(_el$10, _el$11);
				insertNode(_el$10, _el$12);
				insertNode(_el$10, _el$20);
				insertNode(_el$10, _el$22);
				setProp(_el$10, "flexDirection", "column");
				setProp(_el$10, "marginTop", 1);
				setProp(_el$11, "attributes", 1);
				insert(_el$11, () => t(I18N.cockpit.tokenMeter, lang()));
				insertNode(_el$12, _el$13);
				insertNode(_el$12, _el$14);
				insertNode(_el$12, _el$15);
				insertNode(_el$12, _el$16);
				setProp(_el$12, "flexDirection", "row");
				insert(_el$13, () => isPt() ? "Contexto " : "Context ");
				insert(_el$14, (() => {
					var _c$ = memo(() => !!(snapshot().overview.contextTokens > 0 && snapshot().overview.contextWindow > 0));
					return () => _c$() ? snapshot().overview.contextGauge : memo(() => snapshot().overview.contextTokens > 0)() ? isPt() ? "(limite de contexto indisponível)" : "(context limit unavailable)" : isPt() ? "(sem leitura de contexto ainda)" : "(no context reading yet)";
				})());
				insert(_el$15, () => isPt() ? "   Gasto " : "   Spend ");
				insert(_el$16, () => formatCost(snapshot().overview.sessionCost, 4));
				insert(_el$10, createComponent(Show, {
					get when() {
						return snapshot().overview.velocityBars !== "";
					},
					get children() {
						var _el$17 = createElement("box"), _el$18 = createElement("text"), _el$19 = createElement("text");
						insertNode(_el$17, _el$18);
						insertNode(_el$17, _el$19);
						setProp(_el$17, "flexDirection", "row");
						insert(_el$18, () => isPt() ? "Tokens/subagente " : "Tokens/subagent ");
						insert(_el$19, () => snapshot().overview.velocityBars);
						effect((_p$) => {
							var _v$ = muted(), _v$2 = accent();
							_v$ !== _p$.e && (_p$.e = setProp(_el$18, "fg", _v$, _p$.e));
							_v$2 !== _p$.t && (_p$.t = setProp(_el$19, "fg", _v$2, _p$.t));
							return _p$;
						}, {
							e: void 0,
							t: void 0
						});
						return _el$17;
					}
				}), _el$20);
				insertNode(_el$20, _el$21);
				setProp(_el$20, "marginTop", 1);
				setProp(_el$20, "flexDirection", "column");
				setProp(_el$21, "attributes", 1);
				insert(_el$21, () => isPt() ? "FERRAMENTAS & SAÚDE" : "TOOLS & HEALTH");
				insert(_el$20, createComponent(For, {
					get each() {
						return snapshot().overview.surfaces;
					},
					children: (item) => {
						const labelWidth = Math.min(28, Math.max(16, Math.floor(innerWidth() * .42)));
						const statusMax = Math.max(10, innerWidth() - labelWidth - 6);
						const isIssue = item.status === "missing" || item.status === "ausente" || item.status.startsWith("unreadable") || item.status.startsWith("ilegível");
						const isIdle = item.status === "idle" || item.status === "ocioso";
						const dotColor = isIssue ? errFg() : isIdle ? muted() : success();
						const dotGlyph = isIssue ? `  ${sym("✗", "x")} ` : isIdle ? `  ${sym("○", "o")} ` : `  ${sym("●", "*")} `;
						return (() => {
							var _el$83 = createElement("box"), _el$84 = createElement("text"), _el$85 = createElement("text"), _el$86 = createElement("text");
							insertNode(_el$83, _el$84);
							insertNode(_el$83, _el$85);
							insertNode(_el$83, _el$86);
							setProp(_el$83, "flexDirection", "row");
							setProp(_el$84, "fg", dotColor);
							insert(_el$84, dotGlyph);
							insert(_el$85, () => clip(item.label, labelWidth).padEnd(labelWidth));
							insert(_el$86, () => ` ${clip(item.status, statusMax)}`);
							effect((_p$) => {
								var _v$39 = fg(), _v$40 = isIssue ? errFg() : muted();
								_v$39 !== _p$.e && (_p$.e = setProp(_el$85, "fg", _v$39, _p$.e));
								_v$40 !== _p$.t && (_p$.t = setProp(_el$86, "fg", _v$40, _p$.t));
								return _p$;
							}, {
								e: void 0,
								t: void 0
							});
							return _el$83;
						})();
					}
				}), null);
				insertNode(_el$22, _el$23);
				setProp(_el$22, "marginTop", 1);
				setProp(_el$22, "flexDirection", "column");
				setProp(_el$23, "attributes", 1);
				insert(_el$23, () => `${isPt() ? "Docs & Planos recentes" : "Recent Docs & Plans"} (${snapshot().overview.artifactCounts.all})`);
				insert(_el$22, createComponent(Show, {
					get when() {
						return snapshot().overview.recentArtifacts.length > 0;
					},
					get fallback() {
						return (() => {
							var _el$87 = createElement("text");
							insert(_el$87, () => isPt() ? "  nenhum plano, relatório ou decisão ainda" : "  no plans, reports or decisions yet");
							effect((_$p) => setProp(_el$87, "fg", muted(), _$p));
							return _el$87;
						})();
					},
					get children() {
						return createComponent(For, {
							get each() {
								return snapshot().overview.recentArtifacts;
							},
							children: (art, idx) => {
								const sel = () => idx() === selectedRow();
								const progress = formatTaskProgress(art);
								const progressBadge = progress ? `[${progress}] ` : "";
								const kindTag = `[${artifactKindBadge(art.kind, isPt()).toUpperCase()}]`;
								const titleMax = Math.max(12, Math.min(44, innerWidth() - 22 - progressBadge.length));
								const allTasksDone = progress !== "" && art.tasksDone !== void 0 && art.tasksDone === art.tasksTotal;
								return (() => {
									var _el$88 = createElement("box"), _el$89 = createElement("text"), _el$90 = createElement("text"), _el$92 = createElement("text"), _el$93 = createElement("text");
									insertNode(_el$88, _el$89);
									insertNode(_el$88, _el$90);
									insertNode(_el$88, _el$92);
									insertNode(_el$88, _el$93);
									setProp(_el$88, "flexDirection", "row");
									setProp(_el$88, "onMouseDown", stopMouseEvent);
									setProp(_el$88, "onMouseUp", (event) => handleMouseClick(event, () => cockpitProviders.openArtifacts?.(art.id)));
									insert(_el$89, (() => {
										var _c$15 = memo(() => !!sel());
										return () => _c$15() ? `  ${sym("▸", ">")} ` : "    ";
									})());
									insert(_el$90, () => kindTag.padEnd(11));
									insert(_el$88, createComponent(Show, {
										when: progressBadge !== "",
										get children() {
											var _el$91 = createElement("text");
											insert(_el$91, progressBadge);
											effect((_$p) => setProp(_el$91, "fg", allTasksDone ? success() : accent(), _$p));
											return _el$91;
										}
									}), _el$92);
									insert(_el$92, () => clip(art.title, titleMax).padEnd(titleMax + 1));
									insert(_el$93, () => art.age);
									effect((_p$) => {
										var _v$41 = rowId(idx()), _v$42 = sel() ? accent() : muted(), _v$43 = colorOr(kindTone(art.kind, isLight())), _v$44 = sel() ? fg() : muted(), _v$45 = sel() ? 1 : 0, _v$46 = muted();
										_v$41 !== _p$.e && (_p$.e = setProp(_el$88, "id", _v$41, _p$.e));
										_v$42 !== _p$.t && (_p$.t = setProp(_el$89, "fg", _v$42, _p$.t));
										_v$43 !== _p$.a && (_p$.a = setProp(_el$90, "fg", _v$43, _p$.a));
										_v$44 !== _p$.o && (_p$.o = setProp(_el$92, "fg", _v$44, _p$.o));
										_v$45 !== _p$.i && (_p$.i = setProp(_el$92, "attributes", _v$45, _p$.i));
										_v$46 !== _p$.n && (_p$.n = setProp(_el$93, "fg", _v$46, _p$.n));
										return _p$;
									}, {
										e: void 0,
										t: void 0,
										a: void 0,
										o: void 0,
										i: void 0,
										n: void 0
									});
									return _el$88;
								})();
							}
						});
					}
				}), null);
				effect((_p$) => {
					var _v$3 = accent(), _v$4 = muted(), _v$5 = snapshot().overview.contextPercent >= 85 ? errFg() : snapshot().overview.contextPercent >= 60 ? accent() : success(), _v$6 = muted(), _v$7 = success(), _v$8 = accent(), _v$9 = accent();
					_v$3 !== _p$.e && (_p$.e = setProp(_el$11, "fg", _v$3, _p$.e));
					_v$4 !== _p$.t && (_p$.t = setProp(_el$13, "fg", _v$4, _p$.t));
					_v$5 !== _p$.a && (_p$.a = setProp(_el$14, "fg", _v$5, _p$.a));
					_v$6 !== _p$.o && (_p$.o = setProp(_el$15, "fg", _v$6, _p$.o));
					_v$7 !== _p$.i && (_p$.i = setProp(_el$16, "fg", _v$7, _p$.i));
					_v$8 !== _p$.n && (_p$.n = setProp(_el$21, "fg", _v$8, _p$.n));
					_v$9 !== _p$.s && (_p$.s = setProp(_el$23, "fg", _v$9, _p$.s));
					return _p$;
				}, {
					e: void 0,
					t: void 0,
					a: void 0,
					o: void 0,
					i: void 0,
					n: void 0,
					s: void 0
				});
				return _el$10;
			}
		}), null);
		insert(_el$1, createComponent(Show, {
			get when() {
				return tab() === "swarm";
			},
			get children() {
				var _el$24 = createElement("box"), _el$25 = createElement("text"), _el$26 = createElement("box"), _el$27 = createElement("box"), _el$28 = createElement("text"), _el$29 = createElement("box"), _el$30 = createElement("text"), _el$33 = createElement("box"), _el$34 = createElement("box"), _el$35 = createElement("text"), _el$36 = createElement("box"), _el$39 = createElement("box"), _el$40 = createElement("text"), _el$41 = createElement("box"), _el$42 = createElement("text");
				insertNode(_el$24, _el$25);
				insertNode(_el$24, _el$26);
				insertNode(_el$24, _el$33);
				insertNode(_el$24, _el$39);
				insertNode(_el$24, _el$41);
				setProp(_el$24, "flexDirection", "column");
				setProp(_el$24, "marginTop", 1);
				setProp(_el$25, "attributes", 1);
				insert(_el$25, (() => {
					var _c$2 = memo(() => !!isPt());
					return () => _c$2() ? `${sym("●", "*")} ${snapshot().swarm.activeCount} ativos  ${sym("◐", "~")} ${snapshot().swarm.waitingCount} aguardando  ${sym("✓", "+")} ${snapshot().swarm.completedCount} concluídos  ${sym("✗", "x")} ${snapshot().swarm.failedCount} falhas  ${sym("·", "|")} ${formatCost(snapshot().swarm.totalCost, 4)}${cols() >= 100 ? `  ${sym("·", "|")} ${snapshot().threads.totalMessages} msgs (#${snapshot().threads.headSeq})` : ""}  ${sym("·", "|")} ${visibleAttention().length} atenção` : `${sym("●", "*")} ${snapshot().swarm.activeCount} active  ${sym("◐", "~")} ${snapshot().swarm.waitingCount} waiting  ${sym("✓", "+")} ${snapshot().swarm.completedCount} done  ${sym("✗", "x")} ${snapshot().swarm.failedCount} failed  ${sym("·", "|")} ${formatCost(snapshot().swarm.totalCost, 4)}${cols() >= 100 ? `  ${sym("·", "|")} ${snapshot().threads.totalMessages} msgs (#${snapshot().threads.headSeq})` : ""}  ${sym("·", "|")} ${visibleAttention().length} attn`;
				})());
				insertNode(_el$26, _el$27);
				setProp(_el$26, "marginTop", 1);
				setProp(_el$26, "flexDirection", "column");
				insertNode(_el$27, _el$28);
				insertNode(_el$27, _el$29);
				setProp(_el$27, "flexDirection", "row");
				setProp(_el$27, "justifyContent", "space-between");
				setProp(_el$28, "attributes", 1);
				insert(_el$28, (() => {
					var _c$3 = memo(() => swarmView() === "tree");
					return () => _c$3() ? isPt() ? "EQUIPE — ÁRVORE & ONDAS" : "TEAM — TREE & WAVES" : isPt() ? "EQUIPE & CRONOLOGIA" : "TEAM & TIMELINE";
				})());
				insertNode(_el$29, _el$30);
				setProp(_el$29, "onMouseDown", stopMouseEvent);
				setProp(_el$29, "onMouseUp", (event) => handleMouseClick(event, () => cockpitController?.toggleTreeView()));
				insert(_el$30, (() => {
					var _c$4 = memo(() => swarmView() === "tree");
					return () => _c$4() ? isPt() ? "[ t: Lista ]" : "[ t: Flat ]" : isPt() ? "[ t: Árvore ]" : "[ t: Tree ]";
				})());
				insert(_el$26, createComponent(Show, {
					get when() {
						return snapshot().swarm.rows.length > 0;
					},
					get fallback() {
						return (() => {
							var _el$94 = createElement("text");
							insert(_el$94, () => t(I18N.cockpit.noSubagents, lang()));
							effect((_$p) => setProp(_el$94, "fg", muted(), _$p));
							return _el$94;
						})();
					},
					get children() {
						return createComponent(Show, {
							get when() {
								return swarmView() === "flat";
							},
							get fallback() {
								return (() => {
									var _el$95 = createElement("box"), _el$97 = createElement("box"), _el$98 = createElement("text");
									insertNode(_el$95, _el$97);
									setProp(_el$95, "flexDirection", "column");
									insert(_el$95, createComponent(For, {
										get each() {
											return swarmTree().flat.slice(0, WORKER_ROWS);
										},
										children: (node, idx) => {
											const row = node.entry;
											const sel = () => idx() === selectedRow();
											const waiting = row.attention === "permission" || row.attention === "question";
											const marker = waiting ? sym("◐", "~") : row.status === "running" ? sym("●", "*") : row.status === "failed" ? sym("✗", "x") : row.status === "interrupted" ? sym("◌", ".") : sym("✓", "+");
											const color = waiting ? warnFg() : colorOr(swarmStatusColor(row.status, isLight()));
											const orphanTag = node.isOrphan ? isPt() ? " [órfão]" : " [orphan]" : "";
											const desc = row.description ?? row.kind;
											return (() => {
												var _el$100 = createElement("box"), _el$101 = createElement("box"), _el$102 = createElement("text"), _el$103 = createElement("text"), _el$104 = createElement("text"), _el$105 = createElement("text"), _el$106 = createElement("text"), _el$107 = createElement("text"), _el$108 = createElement("text");
												insertNode(_el$100, _el$101);
												setProp(_el$100, "flexDirection", "column");
												setProp(_el$100, "onMouseDown", stopMouseEvent);
												setProp(_el$100, "onMouseUp", (event) => handleMouseClick(event, () => {
													setSelectedRow(idx());
													setShowDetail((v) => !v);
												}));
												insertNode(_el$101, _el$102);
												insertNode(_el$101, _el$103);
												insertNode(_el$101, _el$104);
												insertNode(_el$101, _el$105);
												insertNode(_el$101, _el$106);
												insertNode(_el$101, _el$107);
												insertNode(_el$101, _el$108);
												setProp(_el$101, "flexDirection", "row");
												insert(_el$102, () => `${sel() ? sym("▸", ">") : " "} `);
												insert(_el$103, () => node.prefix);
												setProp(_el$104, "fg", color);
												insert(_el$104, `${marker} `);
												insert(_el$105, () => `@${row.agent}${orphanTag} `);
												insert(_el$106, () => `${formatCockpitDuration(row.durationSec)} `);
												insert(_el$107, () => `${formatCost(row.cost)} `);
												insert(_el$108, () => clip(desc, Math.max(8, innerWidth() - cellWidth(node.prefix) - row.agent.length - 26)));
												insert(_el$100, createComponent(Show, {
													get when() {
														return memo(() => !!sel())() && showDetail();
													},
													get children() {
														var _el$109 = createElement("text");
														insert(_el$109, () => `      id=${row.id}${row.parentID ? ` parent=${row.parentID}` : ""} agent=${row.agent} kind=${row.kind} tokens=${row.tokens}`);
														effect((_$p) => setProp(_el$109, "fg", muted(), _$p));
														return _el$109;
													}
												}), null);
												effect((_p$) => {
													var _v$47 = rowId(idx()), _v$48 = sel() ? accent() : muted(), _v$49 = muted(), _v$50 = sel() ? accent() : fg(), _v$51 = row.status === "running" ? 1 : 0, _v$52 = muted(), _v$53 = success(), _v$54 = sel() ? fg() : muted();
													_v$47 !== _p$.e && (_p$.e = setProp(_el$100, "id", _v$47, _p$.e));
													_v$48 !== _p$.t && (_p$.t = setProp(_el$102, "fg", _v$48, _p$.t));
													_v$49 !== _p$.a && (_p$.a = setProp(_el$103, "fg", _v$49, _p$.a));
													_v$50 !== _p$.o && (_p$.o = setProp(_el$105, "fg", _v$50, _p$.o));
													_v$51 !== _p$.i && (_p$.i = setProp(_el$105, "attributes", _v$51, _p$.i));
													_v$52 !== _p$.n && (_p$.n = setProp(_el$106, "fg", _v$52, _p$.n));
													_v$53 !== _p$.s && (_p$.s = setProp(_el$107, "fg", _v$53, _p$.s));
													_v$54 !== _p$.h && (_p$.h = setProp(_el$108, "fg", _v$54, _p$.h));
													return _p$;
												}, {
													e: void 0,
													t: void 0,
													a: void 0,
													o: void 0,
													i: void 0,
													n: void 0,
													s: void 0,
													h: void 0
												});
												return _el$100;
											})();
										}
									}), _el$97);
									insert(_el$95, createComponent(Show, {
										get when() {
											return swarmTree().cycleCount > 0;
										},
										get children() {
											var _el$96 = createElement("text");
											insert(_el$96, (() => {
												var _c$16 = memo(() => !!isPt());
												return () => _c$16() ? `  ${sym("⚠", "!")} ${swarmTree().cycleCount} ciclo(s) de subagente protegido(s)` : `  ${sym("⚠", "!")} ${swarmTree().cycleCount} subagent cycle(s) broken safely`;
											})());
											effect((_$p) => setProp(_el$96, "fg", warnFg(), _$p));
											return _el$96;
										}
									}), _el$97);
									insertNode(_el$97, _el$98);
									setProp(_el$97, "marginTop", 1);
									setProp(_el$97, "flexDirection", "column");
									setProp(_el$98, "attributes", 1);
									insert(_el$98, () => isPt() ? "ONDAS DE EXECUÇÃO" : "EXECUTION WAVES");
									insert(_el$97, createComponent(Show, {
										get when() {
											return (snapshot().flightdeck.executionWaves?.waves.length ?? 0) > 0;
										},
										get fallback() {
											return (() => {
												var _el$110 = createElement("text");
												insert(_el$110, (() => {
													var _c$18 = memo(() => !!isPt());
													return () => _c$18() ? `  ${sym("○", "o")} nenhuma onda de execução registrada` : `  ${sym("○", "o")} no execution waves recorded`;
												})());
												effect((_$p) => setProp(_el$110, "fg", muted(), _$p));
												return _el$110;
											})();
										},
										get children() {
											return [createComponent(For, {
												get each() {
													return snapshot().flightdeck.executionWaves?.waves ?? [];
												},
												children: (wave) => (() => {
													var _el$111 = createElement("text");
													insert(_el$111, () => clip(`  Wave ${wave.wave}: ${wave.steps.length} step(s) (${wave.done} done, ${wave.active} active, ${wave.blocked} blocked, ${wave.pending} pending) — ${wave.steps.map((s) => s.stepKey).join(", ")}`, Math.max(12, innerWidth() - 2)));
													effect((_$p) => setProp(_el$111, "fg", wave.blocked > 0 ? errFg() : muted(), _$p));
													return _el$111;
												})()
											}), createComponent(Show, {
												get when() {
													return snapshot().flightdeck.executionWaves?.hasCycles;
												},
												get children() {
													var _el$99 = createElement("text");
													insert(_el$99, (() => {
														var _c$17 = memo(() => !!isPt());
														return () => _c$17() ? `  ${sym("⚠", "!")} Ciclo detectado em: ${snapshot().flightdeck.executionWaves?.cycleStepKeys.join(", ")}` : `  ${sym("⚠", "!")} Dependency cycle detected: ${snapshot().flightdeck.executionWaves?.cycleStepKeys.join(", ")}`;
													})());
													effect((_$p) => setProp(_el$99, "fg", warnFg(), _$p));
													return _el$99;
												}
											})];
										}
									}), null);
									effect((_$p) => setProp(_el$98, "fg", accent(), _$p));
									return _el$95;
								})();
							},
							get children() {
								return [
									createComponent(For, {
										get each() {
											return snapshot().swarm.rows.slice(0, WORKER_ROWS);
										},
										children: (row, idx) => {
											const sel = () => idx() === selectedRow();
											const waiting = row.attention === "permission" || row.attention === "question";
											const marker = waiting ? sym("◐", "~") : row.status === "running" ? sym("●", "*") : row.status === "failed" ? sym("✗", "x") : row.status === "interrupted" ? sym("◌", ".") : sym("✓", "+");
											const color = waiting ? warnFg() : colorOr(swarmStatusColor(row.status, isLight()));
											const desc = row.description ?? row.kind;
											return (() => {
												var _el$112 = createElement("box"), _el$113 = createElement("box"), _el$114 = createElement("text"), _el$115 = createElement("text"), _el$116 = createElement("text"), _el$117 = createElement("text"), _el$118 = createElement("text"), _el$119 = createElement("text"), _el$120 = createElement("text");
												insertNode(_el$112, _el$113);
												setProp(_el$112, "flexDirection", "column");
												setProp(_el$112, "onMouseDown", stopMouseEvent);
												setProp(_el$112, "onMouseUp", (event) => handleMouseClick(event, () => {
													setSelectedRow(idx());
													setShowDetail((v) => !v);
												}));
												insertNode(_el$113, _el$114);
												insertNode(_el$113, _el$115);
												insertNode(_el$113, _el$116);
												insertNode(_el$113, _el$117);
												insertNode(_el$113, _el$118);
												insertNode(_el$113, _el$119);
												insertNode(_el$113, _el$120);
												setProp(_el$113, "flexDirection", "row");
												insert(_el$114, () => `${sel() ? sym("▸", ">") : " "} `);
												setProp(_el$115, "fg", color);
												insert(_el$115, `${marker} `);
												insert(_el$116, () => `@${clip(row.agent, cockpitAgentWidth(cols())).padEnd(cockpitAgentWidth(cols()))} `);
												setProp(_el$117, "fg", color);
												insert(_el$117, () => `${row.ganttBar} `);
												insert(_el$118, () => `${formatCockpitDuration(row.durationSec).padStart(6)} `);
												insert(_el$119, () => `${formatCost(row.cost).padStart(6)} `);
												insert(_el$120, () => clip(desc, descMax()));
												insert(_el$112, createComponent(Show, {
													when: waiting,
													get children() {
														var _el$121 = createElement("text");
														insert(_el$121, () => `      ${sym("⚠", "!")} ${row.attention === "permission" ? isPt() ? "aguardando sua permissão" : "waiting for your permission" : isPt() ? "aguardando sua resposta" : "waiting for your answer"}`);
														effect((_$p) => setProp(_el$121, "fg", warnFg(), _$p));
														return _el$121;
													}
												}), null);
												insert(_el$112, createComponent(Show, {
													get when() {
														return !waiting && row.activityLine !== "";
													},
													get children() {
														var _el$122 = createElement("text");
														insert(_el$122, () => `      ${sym("↳", ">")} ${row.activityLine}`);
														effect((_$p) => setProp(_el$122, "fg", muted(), _$p));
														return _el$122;
													}
												}), null);
												insert(_el$112, createComponent(Show, {
													get when() {
														return memo(() => !!sel())() && showDetail();
													},
													get children() {
														var _el$123 = createElement("text");
														insert(_el$123, () => `      id=${row.id} agent=${row.agent} kind=${row.kind} tokens=${row.tokens} model=${row.model ?? "inherited"}${row.background ? " background" : ""}`);
														effect((_$p) => setProp(_el$123, "fg", muted(), _$p));
														return _el$123;
													}
												}), null);
												effect((_p$) => {
													var _v$55 = rowId(idx()), _v$56 = sel() ? accent() : muted(), _v$57 = sel() ? accent() : fg(), _v$58 = row.status === "running" ? 1 : 0, _v$59 = muted(), _v$60 = success(), _v$61 = sel() ? fg() : muted();
													_v$55 !== _p$.e && (_p$.e = setProp(_el$112, "id", _v$55, _p$.e));
													_v$56 !== _p$.t && (_p$.t = setProp(_el$114, "fg", _v$56, _p$.t));
													_v$57 !== _p$.a && (_p$.a = setProp(_el$116, "fg", _v$57, _p$.a));
													_v$58 !== _p$.o && (_p$.o = setProp(_el$116, "attributes", _v$58, _p$.o));
													_v$59 !== _p$.i && (_p$.i = setProp(_el$118, "fg", _v$59, _p$.i));
													_v$60 !== _p$.n && (_p$.n = setProp(_el$119, "fg", _v$60, _p$.n));
													_v$61 !== _p$.s && (_p$.s = setProp(_el$120, "fg", _v$61, _p$.s));
													return _p$;
												}, {
													e: void 0,
													t: void 0,
													a: void 0,
													o: void 0,
													i: void 0,
													n: void 0,
													s: void 0
												});
												return _el$112;
											})();
										}
									}),
									(() => {
										var _el$31 = createElement("text");
										insert(_el$31, () => `${" ".repeat(cockpitAgentWidth(cols()) + 6)}${snapshot().swarm.timelineAxis}`);
										effect((_$p) => setProp(_el$31, "fg", muted(), _$p));
										return _el$31;
									})(),
									createComponent(Show, {
										get when() {
											return snapshot().swarm.rows.length > WORKER_ROWS;
										},
										get children() {
											var _el$32 = createElement("text");
											insert(_el$32, (() => {
												var _c$5 = memo(() => !!isPt());
												return () => _c$5() ? `  mais ${snapshot().swarm.rows.length - WORKER_ROWS} não exibidos` : `  ${snapshot().swarm.rows.length - WORKER_ROWS} more not shown`;
											})());
											effect((_$p) => setProp(_el$32, "fg", muted(), _$p));
											return _el$32;
										}
									})
								];
							}
						});
					}
				}), null);
				insertNode(_el$33, _el$34);
				setProp(_el$33, "marginTop", 1);
				setProp(_el$33, "flexDirection", "column");
				insertNode(_el$34, _el$35);
				insertNode(_el$34, _el$36);
				setProp(_el$34, "flexDirection", "row");
				setProp(_el$34, "justifyContent", "space-between");
				setProp(_el$35, "attributes", 1);
				insert(_el$35, () => isPt() ? "PRECISA DA SUA ATENÇÃO" : "NEEDS YOUR ATTENTION");
				setProp(_el$36, "flexDirection", "row");
				setProp(_el$36, "gap", 1);
				insert(_el$36, createComponent(Show, {
					get when() {
						return alertNotice();
					},
					children: (note) => (() => {
						var _el$124 = createElement("text");
						insert(_el$124, note);
						effect((_$p) => setProp(_el$124, "fg", success(), _$p));
						return _el$124;
					})()
				}), null);
				insert(_el$36, createComponent(Show, {
					get when() {
						return resolvedAttentionCount() > 0;
					},
					get children() {
						var _el$37 = createElement("box"), _el$38 = createElement("text");
						insertNode(_el$37, _el$38);
						setProp(_el$37, "onMouseDown", stopMouseEvent);
						setProp(_el$37, "onMouseUp", (event) => handleMouseClick(event, () => cockpitController?.clearResolved()));
						insert(_el$38, (() => {
							var _c$6 = memo(() => !!isPt());
							return () => _c$6() ? `[ c: Limpar resolvidos (${resolvedAttentionCount()}) ]` : `[ c: Clear resolved (${resolvedAttentionCount()}) ]`;
						})());
						effect((_$p) => setProp(_el$38, "fg", accent(), _$p));
						return _el$37;
					}
				}), null);
				insert(_el$33, createComponent(Show, {
					get when() {
						return visibleAttention().length > 0;
					},
					get fallback() {
						return (() => {
							var _el$125 = createElement("text");
							insert(_el$125, () => t(I18N.cockpit.noAttentionItems, lang()));
							effect((_$p) => setProp(_el$125, "fg", muted(), _$p));
							return _el$125;
						})();
					},
					get children() {
						return createComponent(For, {
							get each() {
								return visibleAttention().slice(0, 6);
							},
							children: (item, aIdx) => {
								const workerLen = Math.min(WORKER_ROWS, swarmView() === "tree" ? swarmTree().flat.length : snapshot().swarm.rows.length);
								const rowIdx = () => workerLen + aIdx();
								const sel = () => rowIdx() === selectedRow();
								const refs = [item.seq !== void 0 ? `#${item.seq}` : void 0, item.stepKey ? `step=${item.stepKey}` : void 0].filter(Boolean).join(" ");
								const badge = formatAttentionBadge(item.category);
								const resolved = isAttentionItemResolved(item, {
									steps: snapshot().flightdeck.steps,
									children: snapshot().swarm.rows
								});
								const tone = resolved ? muted() : item.category === "decision" || item.category === "failure" ? errFg() : accent();
								const detailMax = Math.max(12, innerWidth() - badge.length - (refs ? refs.length + 1 : 0) - item.agent.length - item.title.length - 12);
								return (() => {
									var _el$126 = createElement("box"), _el$127 = createElement("text");
									insertNode(_el$126, _el$127);
									setProp(_el$126, "onMouseDown", stopMouseEvent);
									setProp(_el$126, "onMouseUp", (event) => handleMouseClick(event, () => {
										setSelectedRow(rowIdx());
										jumpToAttentionItem(item);
									}));
									insert(_el$127, () => `${sel() ? sym("▸", ">") : " "} [${badge}${resolved ? " ok" : ""}] ${refs ? `${refs} ` : ""}@${item.agent}: ${item.title} ${sym("—", "-")} ${clip(item.detail, detailMax)}`);
									effect((_p$) => {
										var _v$62 = rowId(rowIdx()), _v$63 = sel() ? accent() : tone, _v$64 = sel() ? 1 : 0;
										_v$62 !== _p$.e && (_p$.e = setProp(_el$126, "id", _v$62, _p$.e));
										_v$63 !== _p$.t && (_p$.t = setProp(_el$127, "fg", _v$63, _p$.t));
										_v$64 !== _p$.a && (_p$.a = setProp(_el$127, "attributes", _v$64, _p$.a));
										return _p$;
									}, {
										e: void 0,
										t: void 0,
										a: void 0
									});
									return _el$126;
								})();
							}
						});
					}
				}), null);
				insertNode(_el$39, _el$40);
				setProp(_el$39, "marginTop", 1);
				setProp(_el$39, "flexDirection", "column");
				setProp(_el$40, "attributes", 1);
				insert(_el$40, () => isPt() ? "OBJETIVOS & FRENTES" : "GOALS & WORKSTREAMS");
				insert(_el$39, createComponent(Show, {
					get when() {
						return snapshot().threads.groups.length > 0;
					},
					get fallback() {
						return (() => {
							var _el$128 = createElement("text");
							insert(_el$128, () => t(I18N.cockpit.noThreads, lang()));
							effect((_$p) => setProp(_el$128, "fg", muted(), _$p));
							return _el$128;
						})();
					},
					get children() {
						return createComponent(For, {
							get each() {
								return snapshot().threads.groups.slice(0, 4);
							},
							children: (group) => (() => {
								var _el$129 = createElement("box"), _el$130 = createElement("text");
								insertNode(_el$129, _el$130);
								setProp(_el$129, "flexDirection", "column");
								setProp(_el$130, "attributes", 1);
								insert(_el$130, () => `  ▸ ${group.goal} [#${group.latestSeq} · ${group.statusTag}]`);
								insert(_el$129, createComponent(For, {
									get each() {
										return group.threads.slice(0, 3);
									},
									children: (thread) => (() => {
										var _el$131 = createElement("box"), _el$132 = createElement("text");
										insertNode(_el$131, _el$132);
										setProp(_el$131, "flexDirection", "column");
										insert(_el$132, () => `    ├─ ${thread.channel}/${thread.threadId} (#${thread.latestSeq} · ${thread.statusTag})`);
										insert(_el$131, createComponent(For, {
											get each() {
												return thread.workstreams.slice(0, 3);
											},
											children: (ws) => {
												const latestMsg = ws.messages[ws.messages.length - 1];
												const ephBadge = ws.ephemeral ? ` [eph:${ws.ephemeral.role}->${ws.ephemeral.baseAgent}:${ws.ephemeral.status}]` : "";
												const stepRef = ws.stepKey ? ` step=${ws.stepKey}` : "";
												const bodyPreview = latestMsg ? ` #${latestMsg.seq} @${latestMsg.from}: ${latestMsg.body.slice(0, 32)}` : "";
												return (() => {
													var _el$133 = createElement("text");
													insert(_el$133, () => `    │  • ${ws.workstream}${stepRef}${ephBadge} [${ws.statusTag}]${bodyPreview}`);
													effect((_$p) => setProp(_el$133, "fg", fg(), _$p));
													return _el$133;
												})();
											}
										}), null);
										effect((_$p) => setProp(_el$132, "fg", muted(), _$p));
										return _el$131;
									})()
								}), null);
								effect((_$p) => setProp(_el$130, "fg", fg(), _$p));
								return _el$129;
							})()
						});
					}
				}), null);
				insertNode(_el$41, _el$42);
				setProp(_el$41, "marginTop", 1);
				setProp(_el$41, "flexDirection", "column");
				setProp(_el$42, "attributes", 1);
				insert(_el$42, () => `${isPt() ? "TROCAS ENTRE AGENTES (@menções)" : "AGENT HANDOFFS (@mentions)"} (${snapshot().interactions.edges.length})`);
				insert(_el$41, createComponent(Show, {
					get when() {
						return snapshot().interactions.edges.length > 0;
					},
					get fallback() {
						return (() => {
							var _el$134 = createElement("text");
							insert(_el$134, () => t(I18N.cockpit.noInteractions, lang()));
							effect((_$p) => setProp(_el$134, "fg", muted(), _$p));
							return _el$134;
						})();
					},
					get children() {
						return createComponent(For, {
							get each() {
								return snapshot().interactions.edges.slice(-8);
							},
							children: (edge) => {
								const tagColor = edge.tag === "done" ? isLight() ? "#047857" : "#49d9ab" : edge.tag === "blocker" || edge.tag === "deadlock" ? errFg() : edge.tag === "claim" || edge.tag === "handoff" ? accent() : isLight() ? "#0369a1" : "#38bdf8";
								const replyRef = edge.replyToSeq !== void 0 ? ` re:#${edge.replyToSeq}` : "";
								const tagPill = edge.tag ? ` [${edge.tag}]` : "";
								return (() => {
									var _el$135 = createElement("box"), _el$136 = createElement("text"), _el$137 = createElement("text"), _el$138 = createElement("text");
									insertNode(_el$135, _el$136);
									insertNode(_el$135, _el$137);
									insertNode(_el$135, _el$138);
									setProp(_el$135, "flexDirection", "row");
									insert(_el$136, () => `  #${edge.seq} `);
									insert(_el$137, () => `@${edge.from} → @${edge.target}`);
									setProp(_el$138, "fg", tagColor);
									insert(_el$138, tagPill);
									insert(_el$135, createComponent(Show, {
										get when() {
											return replyRef.length > 0;
										},
										get children() {
											var _el$139 = createElement("text");
											insert(_el$139, replyRef);
											effect((_$p) => setProp(_el$139, "fg", muted(), _$p));
											return _el$139;
										}
									}), null);
									effect((_p$) => {
										var _v$65 = muted(), _v$66 = fg();
										_v$65 !== _p$.e && (_p$.e = setProp(_el$136, "fg", _v$65, _p$.e));
										_v$66 !== _p$.t && (_p$.t = setProp(_el$137, "fg", _v$66, _p$.t));
										return _p$;
									}, {
										e: void 0,
										t: void 0
									});
									return _el$135;
								})();
							}
						});
					}
				}), null);
				effect((_p$) => {
					var _v$0 = fg(), _v$1 = accent(), _v$10 = accent(), _v$11 = accent(), _v$12 = accent(), _v$13 = accent();
					_v$0 !== _p$.e && (_p$.e = setProp(_el$25, "fg", _v$0, _p$.e));
					_v$1 !== _p$.t && (_p$.t = setProp(_el$28, "fg", _v$1, _p$.t));
					_v$10 !== _p$.a && (_p$.a = setProp(_el$30, "fg", _v$10, _p$.a));
					_v$11 !== _p$.o && (_p$.o = setProp(_el$35, "fg", _v$11, _p$.o));
					_v$12 !== _p$.i && (_p$.i = setProp(_el$40, "fg", _v$12, _p$.i));
					_v$13 !== _p$.n && (_p$.n = setProp(_el$42, "fg", _v$13, _p$.n));
					return _p$;
				}, {
					e: void 0,
					t: void 0,
					a: void 0,
					o: void 0,
					i: void 0,
					n: void 0
				});
				return _el$24;
			}
		}), null);
		insert(_el$1, createComponent(Show, {
			get when() {
				return tab() === "flightdeck";
			},
			get children() {
				var _el$43 = createElement("box"), _el$44 = createElement("text"), _el$45 = createElement("text"), _el$48 = createElement("box"), _el$49 = createElement("text"), _el$51 = createElement("box"), _el$52 = createElement("text"), _el$55 = createElement("box"), _el$56 = createElement("text"), _el$57 = createElement("box"), _el$58 = createElement("text"), _el$60 = createElement("box"), _el$61 = createElement("text"), _el$64 = createElement("box"), _el$65 = createElement("text"), _el$66 = createElement("text"), _el$67 = createElement("text"), _el$72 = createElement("text"), _el$75 = createElement("text"), _el$76 = createElement("box"), _el$77 = createElement("box"), _el$78 = createElement("text");
				insertNode(_el$43, _el$44);
				insertNode(_el$43, _el$45);
				insertNode(_el$43, _el$48);
				insertNode(_el$43, _el$51);
				insertNode(_el$43, _el$55);
				insertNode(_el$43, _el$57);
				insertNode(_el$43, _el$60);
				insertNode(_el$43, _el$64);
				insertNode(_el$43, _el$76);
				setProp(_el$43, "flexDirection", "column");
				setProp(_el$43, "marginTop", 1);
				setProp(_el$44, "attributes", 1);
				insert(_el$44, () => isPt() ? "RESUMO DAS ETAPAS" : "STEP SUMMARY");
				insert(_el$45, () => `  ${snapshot().flightdeck.gateSummary}`);
				insert(_el$43, createComponent(Show, {
					get when() {
						return snapshot().attention.length > 0;
					},
					get fallback() {
						return (() => {
							var _el$140 = createElement("text");
							insert(_el$140, () => isPt() ? "  ✓ 0 itens de atenção pendentes" : "  ✓ 0 attention items pending");
							effect((_$p) => setProp(_el$140, "fg", muted(), _$p));
							return _el$140;
						})();
					},
					get children() {
						var _el$46 = createElement("box"), _el$47 = createElement("text");
						insertNode(_el$46, _el$47);
						setProp(_el$46, "onMouseDown", stopMouseEvent);
						setProp(_el$46, "onMouseUp", (event) => handleMouseClick(event, () => cockpitController?.setTab("swarm")));
						setProp(_el$47, "attributes", 1);
						insert(_el$47, (() => {
							var _c$7 = memo(() => !!isPt());
							return () => _c$7() ? `  ⚠ ${snapshot().attention.length} item(ns) aguardando revisão — pressione 2 (Equipe)` : `  ⚠ ${snapshot().attention.length} item(s) awaiting review — press 2 (Team)`;
						})());
						effect((_$p) => setProp(_el$47, "fg", isLight() ? "#b45309" : "#fbbf24", _$p));
						return _el$46;
					}
				}), _el$48);
				insertNode(_el$48, _el$49);
				setProp(_el$48, "marginTop", 1);
				setProp(_el$48, "flexDirection", "column");
				setProp(_el$49, "attributes", 1);
				insert(_el$49, () => isPt() ? "ETAPAS DAS TAREFAS" : "TASK STEPS");
				insert(_el$48, createComponent(Show, {
					get when() {
						return snapshot().flightdeck.stepsCorrupt;
					},
					get children() {
						var _el$50 = createElement("text");
						insert(_el$50, () => isPt() ? "  ⚠ step-ledger.json está ilegível (corrompido) — estado desconhecido" : "  ⚠ step-ledger.json is unreadable (corrupt) — state unknown, not empty");
						effect((_$p) => setProp(_el$50, "fg", errFg(), _$p));
						return _el$50;
					}
				}), null);
				insert(_el$48, createComponent(Show, {
					get when() {
						return snapshot().flightdeck.steps.length > 0;
					},
					get fallback() {
						return (() => {
							var _el$141 = createElement("text");
							insert(_el$141, () => isPt() ? "  (nenhuma etapa registrada ainda)" : "  (no active task steps yet)");
							effect((_$p) => setProp(_el$141, "fg", muted(), _$p));
							return _el$141;
						})();
					},
					get children() {
						return createComponent(For, {
							get each() {
								return snapshot().flightdeck.steps.slice(0, STEP_ROWS);
							},
							children: (st, idx) => {
								const sel = () => idx() === selectedRow();
								const keyWidth = Math.max(10, Math.min(20, Math.floor(innerWidth() * .24)));
								const stateWidth = 11;
								const objMax = Math.max(0, innerWidth() - keyWidth - stateWidth - st.agent.length - 12);
								const baseColor = st.state === "blocked" || st.state === "rolled_back" ? errFg() : st.state === "done" ? success() : fg();
								return (() => {
									var _el$142 = createElement("box"), _el$143 = createElement("text");
									insertNode(_el$142, _el$143);
									setProp(_el$142, "flexDirection", "column");
									setProp(_el$142, "onMouseDown", stopMouseEvent);
									setProp(_el$142, "onMouseUp", (event) => handleMouseClick(event, () => {
										setSelectedRow(idx());
										setShowDetail((v) => !v);
									}));
									insert(_el$143, () => `  ${sel() ? sym("▸", ">") : " "} ${clip(st.stepKey, keyWidth).padEnd(keyWidth)} [${st.state.padEnd(stateWidth)}] @${st.agent}  ${clip(st.objective, objMax)}`);
									insert(_el$142, createComponent(Show, {
										get when() {
											return memo(() => !!sel())() && showDetail();
										},
										get children() {
											return [(() => {
												var _el$144 = createElement("text");
												insert(_el$144, () => `      ${st.objective}`);
												effect((_$p) => setProp(_el$144, "fg", fg(), _$p));
												return _el$144;
											})(), (() => {
												var _el$145 = createElement("text");
												insert(_el$145, () => `      ${formatStepDetail(st)}`);
												effect((_$p) => setProp(_el$145, "fg", muted(), _$p));
												return _el$145;
											})()];
										}
									}), null);
									effect((_p$) => {
										var _v$67 = rowId(idx()), _v$68 = sel() ? accent() : baseColor, _v$69 = sel() ? 1 : 0;
										_v$67 !== _p$.e && (_p$.e = setProp(_el$142, "id", _v$67, _p$.e));
										_v$68 !== _p$.t && (_p$.t = setProp(_el$143, "fg", _v$68, _p$.t));
										_v$69 !== _p$.a && (_p$.a = setProp(_el$143, "attributes", _v$69, _p$.a));
										return _p$;
									}, {
										e: void 0,
										t: void 0,
										a: void 0
									});
									return _el$142;
								})();
							}
						});
					}
				}), null);
				insertNode(_el$51, _el$52);
				setProp(_el$51, "marginTop", 1);
				setProp(_el$51, "flexDirection", "column");
				setProp(_el$52, "attributes", 1);
				insert(_el$52, () => `${isPt() ? "PLANOS DEEPWORK" : "DEEPWORK PLANS"} (${snapshot().deepwork?.totalPlans ?? 0})`);
				insert(_el$51, createComponent(Show, {
					get when() {
						return (snapshot().deepwork?.corruptCount ?? 0) > 0;
					},
					get children() {
						var _el$53 = createElement("text");
						insert(_el$53, (() => {
							var _c$8 = memo(() => !!isPt());
							return () => _c$8() ? `  ⚠ ${snapshot().deepwork?.corruptCount ?? 0} plano(s) deepwork corrompido(s) — plan.json ilegível, estado desconhecido (não vazio)` : `  ⚠ ${snapshot().deepwork?.corruptCount ?? 0} corrupt deepwork plan(s) — plan.json unreadable, state unknown (not empty)`;
						})());
						effect((_$p) => setProp(_el$53, "fg", errFg(), _$p));
						return _el$53;
					}
				}), null);
				insert(_el$51, createComponent(Show, {
					get when() {
						return (snapshot().deepwork?.plans?.length ?? 0) > 0;
					},
					get fallback() {
						return (() => {
							var _el$146 = createElement("text");
							insert(_el$146, () => isPt() ? "  ○ nenhum plano deepwork (plan.json) ainda" : "  ○ no deepwork plans (plan.json) yet");
							effect((_$p) => setProp(_el$146, "fg", muted(), _$p));
							return _el$146;
						})();
					},
					get children() {
						return [createComponent(For, {
							get each() {
								return snapshot().deepwork?.plans ?? [];
							},
							children: (plan) => {
								const expanded = () => expandedDeepwork() === plan.slug;
								const stateBadge = plan.state === "corrupt" ? isPt() ? "[corrompido]" : "[corrupt]" : plan.state === "empty" ? isPt() ? "[vazio]" : "[empty]" : "";
								const decisionBadge = plan.pendingDecisionCount > 0 ? isPt() ? `[⚠ ${plan.pendingDecisionCount} decisão(ões) pendente(s)]` : `[⚠ ${plan.pendingDecisionCount} decision(s) pending]` : isPt() ? "[✓ decisões em dia]" : "[✓ decisions clear]";
								const blockedBadge = plan.tasksBlocked > 0 ? isPt() ? `[bloqueadas/falhas ${plan.tasksBlocked}]` : `[blocked/failed ${plan.tasksBlocked}]` : "";
								return (() => {
									var _el$147 = createElement("box"), _el$148 = createElement("text");
									insertNode(_el$147, _el$148);
									setProp(_el$147, "flexDirection", "column");
									setProp(_el$147, "onMouseDown", stopMouseEvent);
									setProp(_el$147, "onMouseUp", (event) => handleMouseClick(event, () => setExpandedDeepwork((cur) => cur === plan.slug ? null : plan.slug)));
									insert(_el$148, () => clip(`  ${expanded() ? sym("▾", "v") : sym("▸", ">")} ${plan.slug} ${sym("—", "-")} ${plan.title} [${plan.tasksDone}/${plan.tasksTotal} ${isPt() ? "concluídas" : "done"}] ${decisionBadge}${blockedBadge ? ` ${blockedBadge}` : ""}${stateBadge ? ` ${stateBadge}` : ""}${plan.updatedAt ? ` updated=${plan.updatedAt}` : ""}`, Math.max(10, innerWidth() - 2)));
									insert(_el$147, createComponent(Show, {
										get when() {
											return plan.state === "corrupt";
										},
										get children() {
											var _el$149 = createElement("text");
											insert(_el$149, () => clip(`      ${sym("⚠", "!")} ${isPt() ? "plan.json corrompido — estado desconhecido" : "corrupt plan.json — state unknown"}${plan.error ? `: ${plan.error}` : ""}`, Math.max(10, innerWidth() - 8)));
											effect((_$p) => setProp(_el$149, "fg", errFg(), _$p));
											return _el$149;
										}
									}), null);
									insert(_el$147, createComponent(Show, {
										get when() {
											return expanded();
										},
										get children() {
											return [
												createComponent(For, {
													get each() {
														return plan.tasks.slice(0, 8);
													},
													children: (task) => (() => {
														var _el$154 = createElement("text");
														insert(_el$154, () => clipText(`      [${task.state}] ${task.id} ${task.title}`, Math.max(10, innerWidth() - 8)));
														effect((_$p) => setProp(_el$154, "fg", muted(), _$p));
														return _el$154;
													})()
												}),
												createComponent(Show, {
													get when() {
														return plan.tasksTotal > 8;
													},
													get children() {
														var _el$150 = createElement("text");
														insert(_el$150, (() => {
															var _c$19 = memo(() => !!isPt());
															return () => _c$19() ? `      +${plan.tasksTotal - 8} tarefa(s) a mais (mostrando 8 de ${plan.tasksTotal})` : `      +${plan.tasksTotal - 8} more task(s) (showing 8 of ${plan.tasksTotal})`;
														})());
														effect((_$p) => setProp(_el$150, "fg", muted(), _$p));
														return _el$150;
													}
												}),
												createComponent(Show, {
													get when() {
														return plan.tasksTruncated;
													},
													get children() {
														var _el$151 = createElement("text");
														insert(_el$151, (() => {
															var _c$20 = memo(() => !!isPt());
															return () => _c$20() ? `      tarefas limitadas a 50 no estado (total ${plan.tasksTotal})` : `      tasks capped at 50 in state (total ${plan.tasksTotal})`;
														})());
														effect((_$p) => setProp(_el$151, "fg", muted(), _$p));
														return _el$151;
													}
												}),
												createComponent(Show, {
													get when() {
														return plan.pendingDecisions.length > 0;
													},
													get fallback() {
														return (() => {
															var _el$155 = createElement("text");
															insert(_el$155, () => isPt() ? "      ✓ nenhuma decisão pendente" : "      ✓ no pending decisions");
															effect((_$p) => setProp(_el$155, "fg", muted(), _$p));
															return _el$155;
														})();
													},
													get children() {
														return [createComponent(For, {
															get each() {
																return plan.pendingDecisions.slice(0, 5);
															},
															children: (dec) => (() => {
																var _el$156 = createElement("text");
																insert(_el$156, () => clipText(`      [pending ${dec.id}] ${dec.question}`, Math.max(10, innerWidth() - 8)));
																effect((_$p) => setProp(_el$156, "fg", errFg(), _$p));
																return _el$156;
															})()
														}), createComponent(Show, {
															get when() {
																return plan.pendingDecisionCount > 5;
															},
															get children() {
																var _el$152 = createElement("text");
																insert(_el$152, (() => {
																	var _c$21 = memo(() => !!isPt());
																	return () => _c$21() ? `      +${plan.pendingDecisionCount - 5} mais decisão(ões) pendente(s) (mostrando 5 de ${plan.pendingDecisionCount})` : `      +${plan.pendingDecisionCount - 5} more pending decision(s) (showing 5 of ${plan.pendingDecisionCount})`;
																})());
																effect((_$p) => setProp(_el$152, "fg", muted(), _$p));
																return _el$152;
															}
														})];
													}
												}),
												(() => {
													var _el$153 = createElement("text");
													insert(_el$153, (() => {
														var _c$22 = memo(() => !!isPt());
														return () => _c$22() ? `      done_when: ${plan.doneWhenCount} critério(s) de conclusão` : `      done_when: ${plan.doneWhenCount} completion criteria`;
													})());
													effect((_$p) => setProp(_el$153, "fg", muted(), _$p));
													return _el$153;
												})(),
												createComponent(Show, {
													get when() {
														return plan.journalTail.length > 0;
													},
													get children() {
														return createComponent(For, {
															get each() {
																return plan.journalTail.slice(-3);
															},
															children: (ev) => (() => {
																var _el$157 = createElement("text");
																insert(_el$157, () => clipText(`      journal: ${ev.type} @${ev.timestamp || "?"}${ev.taskId ? ` task=${ev.taskId}` : ""}`, Math.max(10, innerWidth() - 8)));
																effect((_$p) => setProp(_el$157, "fg", muted(), _$p));
																return _el$157;
															})()
														});
													}
												})
											];
										}
									}), null);
									effect((_p$) => {
										var _v$70 = plan.state === "corrupt" ? errFg() : fg(), _v$71 = expanded() ? 1 : 0;
										_v$70 !== _p$.e && (_p$.e = setProp(_el$148, "fg", _v$70, _p$.e));
										_v$71 !== _p$.t && (_p$.t = setProp(_el$148, "attributes", _v$71, _p$.t));
										return _p$;
									}, {
										e: void 0,
										t: void 0
									});
									return _el$147;
								})();
							}
						}), createComponent(Show, {
							get when() {
								return (snapshot().deepwork?.overflowCount ?? 0) > 0;
							},
							get children() {
								var _el$54 = createElement("text");
								insert(_el$54, (() => {
									var _c$9 = memo(() => !!isPt());
									return () => _c$9() ? `  +${snapshot().deepwork?.overflowCount ?? 0} plano(s) deepwork não listados (limite 20)` : `  +${snapshot().deepwork?.overflowCount ?? 0} more deepwork plan(s) not listed (cap 20)`;
								})());
								effect((_$p) => setProp(_el$54, "fg", muted(), _$p));
								return _el$54;
							}
						})];
					}
				}), null);
				insertNode(_el$55, _el$56);
				setProp(_el$55, "marginTop", 1);
				setProp(_el$55, "flexDirection", "column");
				setProp(_el$56, "attributes", 1);
				insert(_el$56, () => isPt() ? "EVENTOS RECENTES" : "RECENT EVENTS");
				insert(_el$55, createComponent(Show, {
					get when() {
						return snapshot().flightdeck.logs.length > 0;
					},
					get fallback() {
						return (() => {
							var _el$158 = createElement("text");
							insert(_el$158, () => isPt() ? "  (nenhum evento de telemetria capturado ainda)" : "  (no bus telemetry events captured yet)");
							effect((_$p) => setProp(_el$158, "fg", muted(), _$p));
							return _el$158;
						})();
					},
					get children() {
						return createComponent(For, {
							get each() {
								return snapshot().flightdeck.logs.slice(0, 8);
							},
							children: (ev, idx) => {
								const detailMax = Math.max(12, innerWidth() - ev.kind.length - ev.agent.length - 8);
								const showLogDetail = () => snapshot().flightdeck.steps.length === 0 && idx() === selectedRow() && showDetail();
								return (() => {
									var _el$159 = createElement("box"), _el$160 = createElement("text");
									insertNode(_el$159, _el$160);
									setProp(_el$159, "flexDirection", "column");
									insert(_el$160, () => `  [${ev.kind}] @${ev.agent}: ${clipText(ev.detail, detailMax)}`);
									insert(_el$159, createComponent(Show, {
										get when() {
											return showLogDetail();
										},
										get children() {
											var _el$161 = createElement("text");
											insert(_el$161, () => `      ${ev.detail}`);
											effect((_$p) => setProp(_el$161, "fg", fg(), _$p));
											return _el$161;
										}
									}), null);
									effect((_$p) => setProp(_el$160, "fg", ev.severity === "error" ? errFg() : muted(), _$p));
									return _el$159;
								})();
							}
						});
					}
				}), null);
				insertNode(_el$57, _el$58);
				setProp(_el$57, "marginTop", 1);
				setProp(_el$57, "flexDirection", "column");
				setProp(_el$58, "attributes", 1);
				insert(_el$58, () => isPt() ? "TELEMETRIA J-SERIES (J1/J3/J4)" : "J-SERIES TELEMETRY (J1/J3/J4)");
				insert(_el$57, createComponent(For, {
					each: [
						"J1",
						"J3",
						"J4"
					],
					children: (ptKey) => {
						const ptData = () => snapshot().flightdeck.jTelemetry?.points[ptKey];
						const hits = () => {
							const d = ptData();
							return d && snapshot().flightdeck.jTelemetry?.state === "ok" ? String(d.hits) : "—";
						};
						const blocks = () => {
							const d = ptData();
							return d && snapshot().flightdeck.jTelemetry?.state === "ok" ? String(d.blocks) : "—";
						};
						const latency = () => {
							const ms = ptData()?.avgLatencyMs;
							return typeof ms === "number" ? `${ms.toFixed(1)}ms` : "—";
						};
						const cost = () => {
							const usd = ptData()?.totalCostUsd;
							return typeof usd === "number" ? `$${usd.toFixed(4)}` : "—";
						};
						return (() => {
							var _el$162 = createElement("text");
							insert(_el$162, () => `  ${ptKey}  hits=${hits()}  blocks=${blocks()}  latency=${latency()}  cost=${cost()}`);
							effect((_$p) => setProp(_el$162, "fg", muted(), _$p));
							return _el$162;
						})();
					}
				}), null);
				insert(_el$57, createComponent(Show, {
					get when() {
						return (snapshot().flightdeck.jTelemetry?.corruptLines ?? 0) > 0;
					},
					get children() {
						var _el$59 = createElement("text");
						insert(_el$59, (() => {
							var _c$0 = memo(() => !!isPt());
							return () => _c$0() ? `  ${sym("⚠", "!")} linhas corrompidas ignoradas: ${snapshot().flightdeck.jTelemetry?.corruptLines ?? 0}` : `  ${sym("⚠", "!")} corrupt lines skipped: ${snapshot().flightdeck.jTelemetry?.corruptLines ?? 0}`;
						})());
						effect((_$p) => setProp(_el$59, "fg", warnFg(), _$p));
						return _el$59;
					}
				}), null);
				insertNode(_el$60, _el$61);
				setProp(_el$60, "marginTop", 1);
				setProp(_el$60, "flexDirection", "column");
				setProp(_el$61, "attributes", 1);
				insert(_el$61, () => `${isPt() ? "CASCATA / RASTROS" : "WATERFALL / TRACES"} (${snapshot().flightdeck.waterfall?.spans?.length ?? 0})`);
				insert(_el$60, createComponent(Show, {
					get when() {
						return snapshot().flightdeck.waterfall?.state === "corrupt";
					},
					get children() {
						var _el$62 = createElement("text");
						insert(_el$62, (() => {
							var _c$1 = memo(() => !!isPt());
							return () => _c$1() ? `  ⚠ waterfall.jsonl corrompido — nenhum span válido (linhas corrompidas ignoradas: ${snapshot().flightdeck.waterfall?.corruptLines ?? 0})` : `  ⚠ waterfall.jsonl corrupt — no valid spans (corrupt lines skipped: ${snapshot().flightdeck.waterfall?.corruptLines ?? 0})`;
						})());
						effect((_$p) => setProp(_el$62, "fg", errFg(), _$p));
						return _el$62;
					}
				}), null);
				insert(_el$60, createComponent(Show, {
					get when() {
						return (snapshot().flightdeck.waterfall?.spans?.length ?? 0) > 0;
					},
					get fallback() {
						return (() => {
							var _el$163 = createElement("text");
							insert(_el$163, () => isPt() ? "  ○ nenhum span de cascata ainda" : "  ○ no waterfall spans yet");
							effect((_$p) => setProp(_el$163, "fg", muted(), _$p));
							return _el$163;
						})();
					},
					get children() {
						return [createComponent(For, {
							get each() {
								return (snapshot().flightdeck.waterfall?.spans ?? []).slice(-8);
							},
							children: (span) => (() => {
								var _el$164 = createElement("text");
								insert(_el$164, () => clipText(`  [${span.status}] ${span.operationName} trace=${span.traceId.slice(0, 8)} span=${span.spanId.slice(0, 8)} parent=${span.parentSpanId ? span.parentSpanId.slice(0, 8) : "root"} ${Math.round(span.durationMs)}ms`, Math.max(10, innerWidth() - 2)));
								effect((_$p) => setProp(_el$164, "fg", span.status === "error" ? errFg() : muted(), _$p));
								return _el$164;
							})()
						}), createComponent(Show, {
							get when() {
								return (snapshot().flightdeck.waterfall?.corruptLines ?? 0) > 0;
							},
							get children() {
								var _el$63 = createElement("text");
								insert(_el$63, (() => {
									var _c$10 = memo(() => !!isPt());
									return () => _c$10() ? `  linhas corrompidas ignoradas: ${snapshot().flightdeck.waterfall?.corruptLines ?? 0}` : `  corrupt lines skipped: ${snapshot().flightdeck.waterfall?.corruptLines ?? 0}`;
								})());
								effect((_$p) => setProp(_el$63, "fg", muted(), _$p));
								return _el$63;
							}
						})];
					}
				}), null);
				insertNode(_el$64, _el$65);
				insertNode(_el$64, _el$66);
				insertNode(_el$64, _el$67);
				insertNode(_el$64, _el$72);
				insertNode(_el$64, _el$75);
				setProp(_el$64, "marginTop", 1);
				setProp(_el$64, "flexDirection", "column");
				setProp(_el$65, "attributes", 1);
				insert(_el$65, () => `${t(I18N.cockpit.auditTitle, lang())} (${snapshot().audit?.approvalsSummary.pendingCount ?? 0} ${isPt() ? "pendentes" : "pending"})`);
				insert(_el$66, () => t(I18N.cockpit.auditReadOnlyNote, lang()));
				setProp(_el$67, "attributes", 1);
				insert(_el$67, () => `  ${t(I18N.cockpit.approvalsTitle, lang())}`);
				insert(_el$64, createComponent(Show, {
					get when() {
						return snapshot().audit?.approvalsSummary.corrupt;
					},
					get children() {
						var _el$68 = createElement("text");
						insert(_el$68, () => clipText(`  ⚠ ${isPt() ? "approval-checkpoints.json corrompido — estado desconhecido (não vazio)" : "approval-checkpoints.json corrupt — state unknown (not empty)"} (${snapshot().audit?.approvalsSummary.corruptEntries ?? 0} ${isPt() ? "registro(s) corrompido(s)" : "corrupt entr(ies)"})${snapshot().audit?.approvals.error ? `: ${snapshot().audit?.approvals.error}` : ""}`, Math.max(10, innerWidth() - 2)));
						effect((_$p) => setProp(_el$68, "fg", errFg(), _$p));
						return _el$68;
					}
				}), _el$72);
				insert(_el$64, createComponent(Show, {
					get when() {
						return auditPending().length > 0;
					},
					get fallback() {
						return (() => {
							var _el$165 = createElement("text");
							insert(_el$165, () => t(I18N.cockpit.noPendingApprovals, lang()));
							effect((_$p) => setProp(_el$165, "fg", muted(), _$p));
							return _el$165;
						})();
					},
					get children() {
						return [createComponent(For, {
							get each() {
								return auditPending().slice(0, 5);
							},
							children: (cp) => (() => {
								var _el$166 = createElement("text");
								insert(_el$166, () => clipText(`  [${cp.status}] ${cp.id.slice(0, 16)} ${cp.tool ?? cp.stepKey ?? "approval"}${cp.stepKey && cp.tool ? ` · ${cp.stepKey}` : ""} · ${formatApprovalCountdown(cp.expiresInMs ?? 0, isPt())}`, Math.max(10, innerWidth() - 2)));
								effect((_$p) => setProp(_el$166, "fg", muted(), _$p));
								return _el$166;
							})()
						}), createComponent(Show, {
							get when() {
								return (snapshot().audit?.approvalsSummary.pendingCount ?? 0) > 5;
							},
							get children() {
								var _el$69 = createElement("text");
								insert(_el$69, (() => {
									var _c$11 = memo(() => !!isPt());
									return () => _c$11() ? `  +${(snapshot().audit?.approvalsSummary.pendingCount ?? 0) - 5} aprovação(ões) pendente(s) não listada(s)` : `  +${(snapshot().audit?.approvalsSummary.pendingCount ?? 0) - 5} more pending approval(s) not listed`;
								})());
								effect((_$p) => setProp(_el$69, "fg", muted(), _$p));
								return _el$69;
							}
						})];
					}
				}), _el$72);
				insert(_el$64, createComponent(Show, {
					get when() {
						return auditHistory().length > 0;
					},
					get children() {
						return [
							(() => {
								var _el$70 = createElement("text");
								insert(_el$70, () => `  ${isPt() ? "Histórico" : "History"}`);
								effect((_$p) => setProp(_el$70, "fg", muted(), _$p));
								return _el$70;
							})(),
							createComponent(For, {
								get each() {
									return auditHistory().slice(0, 5);
								},
								children: (cp) => (() => {
									var _el$167 = createElement("text");
									insert(_el$167, () => clipText(`  [${cp.status}] ${cp.id.slice(0, 16)} ${cp.tool ?? cp.stepKey ?? "approval"}${cp.stepKey && cp.tool ? ` · ${cp.stepKey}` : ""}${cp.approver ? ` · ${cp.approver}` : ""}${cp.reason ? ` · ${cp.reason}` : ""}`, Math.max(10, innerWidth() - 2)));
									effect((_$p) => setProp(_el$167, "fg", muted(), _$p));
									return _el$167;
								})()
							}),
							createComponent(Show, {
								get when() {
									return (snapshot().audit?.approvalsSummary.totalCheckpoints ?? 0) - (snapshot().audit?.approvalsSummary.pendingCount ?? 0) > Math.min(5, auditHistory().length);
								},
								get children() {
									var _el$71 = createElement("text");
									insert(_el$71, (() => {
										var _c$12 = memo(() => !!isPt());
										return () => _c$12() ? `  +${(snapshot().audit?.approvalsSummary.totalCheckpoints ?? 0) - (snapshot().audit?.approvalsSummary.pendingCount ?? 0) - Math.min(5, auditHistory().length)} no histórico não listado(s) (limite 50)` : `  +${(snapshot().audit?.approvalsSummary.totalCheckpoints ?? 0) - (snapshot().audit?.approvalsSummary.pendingCount ?? 0) - Math.min(5, auditHistory().length)} more in history not listed (cap 50)`;
									})());
									effect((_$p) => setProp(_el$71, "fg", muted(), _$p));
									return _el$71;
								}
							})
						];
					}
				}), _el$72);
				setProp(_el$72, "attributes", 1);
				insert(_el$72, () => `  ${t(I18N.cockpit.policyReceiptsTitle, lang())} (${snapshot().audit?.decisions.totalDecisions ?? 0})`);
				insert(_el$64, createComponent(Show, {
					get when() {
						return (snapshot().audit?.decisions.invalidHashCount ?? 0) > 0;
					},
					get children() {
						var _el$73 = createElement("text");
						insert(_el$73, (() => {
							var _c$13 = memo(() => !!isPt());
							return () => _c$13() ? `  ⚠ ${snapshot().audit?.decisions.invalidHashCount ?? 0} recibo(s) com hash inválido — listados, não confiáveis` : `  ⚠ ${snapshot().audit?.decisions.invalidHashCount ?? 0} receipt(s) with invalid hash — listed, not trusted`;
						})());
						effect((_$p) => setProp(_el$73, "fg", errFg(), _$p));
						return _el$73;
					}
				}), _el$75);
				insert(_el$64, createComponent(Show, {
					get when() {
						return auditDecisions().length > 0;
					},
					get fallback() {
						return (() => {
							var _el$168 = createElement("text");
							insert(_el$168, () => t(I18N.cockpit.noPolicyDecisions, lang()));
							effect((_$p) => setProp(_el$168, "fg", muted(), _$p));
							return _el$168;
						})();
					},
					get children() {
						return [createComponent(For, {
							get each() {
								return auditDecisions();
							},
							children: (d) => (() => {
								var _el$169 = createElement("text");
								insert(_el$169, () => clipText(`  ${d.decision} → ${d.effect} · policy v${d.policyVersion} · ses ${d.sessionID.slice(0, 12)} · hash ${d.hashValid ? "✓" : "✗"}`, Math.max(10, innerWidth() - 2)));
								effect((_$p) => setProp(_el$169, "fg", d.hashValid ? muted() : errFg(), _$p));
								return _el$169;
							})()
						}), createComponent(Show, {
							get when() {
								return (snapshot().audit?.decisions.totalDecisions ?? 0) > auditDecisions().length;
							},
							get children() {
								var _el$74 = createElement("text");
								insert(_el$74, (() => {
									var _c$14 = memo(() => !!isPt());
									return () => _c$14() ? `  +${(snapshot().audit?.decisions.totalDecisions ?? 0) - auditDecisions().length} recibo(s) não listados` : `  +${(snapshot().audit?.decisions.totalDecisions ?? 0) - auditDecisions().length} more receipt(s) not listed`;
								})());
								effect((_$p) => setProp(_el$74, "fg", muted(), _$p));
								return _el$74;
							}
						})];
					}
				}), _el$75);
				setProp(_el$75, "attributes", 1);
				insert(_el$75, () => `  ${t(I18N.cockpit.reviewVerdictsTitle, lang())} (${auditVerdicts().length})`);
				insert(_el$64, createComponent(Show, {
					get when() {
						return auditVerdicts().length > 0;
					},
					get fallback() {
						return (() => {
							var _el$170 = createElement("text");
							insert(_el$170, () => t(I18N.cockpit.noReviewVerdicts, lang()));
							effect((_$p) => setProp(_el$170, "fg", muted(), _$p));
							return _el$170;
						})();
					},
					get children() {
						return createComponent(For, {
							get each() {
								return auditVerdicts();
							},
							children: (v) => {
								const statusLabel = formatReviewVerdictStatus(v);
								const metaLine = formatReviewVerdictMeta(v);
								const isError = v.severity === "error" || statusLabel === "blocked" || statusLabel.startsWith("blocked:") || statusLabel.startsWith("stalled:");
								return (() => {
									var _el$171 = createElement("box"), _el$172 = createElement("text");
									insertNode(_el$171, _el$172);
									setProp(_el$171, "flexDirection", "column");
									insert(_el$172, () => clipText(`  [${v.verdict}] [${statusLabel}] @${v.agent}: ${v.summary}`, Math.max(10, innerWidth() - 2)));
									insert(_el$171, createComponent(Show, {
										when: metaLine !== "",
										get children() {
											var _el$173 = createElement("text");
											insert(_el$173, () => clipText(`      ${metaLine}`, Math.max(10, innerWidth() - 6)));
											effect((_$p) => setProp(_el$173, "fg", muted(), _$p));
											return _el$173;
										}
									}), null);
									insert(_el$171, createComponent(Show, {
										get when() {
											return (v.lensBreakdown?.length ?? 0) > 0;
										},
										get fallback() {
											return (() => {
												var _el$174 = createElement("text");
												insert(_el$174, () => `      ${t(I18N.cockpit.summaryOnlyNoLens, lang())}`);
												effect((_$p) => setProp(_el$174, "fg", muted(), _$p));
												return _el$174;
											})();
										},
										get children() {
											return createComponent(For, {
												get each() {
													return v.lensBreakdown ?? [];
												},
												children: (lens) => (() => {
													var _el$175 = createElement("text");
													insert(_el$175, () => clipText(`      lens ${lens.lens}: ${lens.count} finding(s)${lens.ruleIds.length > 0 ? ` (${lens.ruleIds.join(", ")})` : ""}`, Math.max(10, innerWidth() - 6)));
													effect((_$p) => setProp(_el$175, "fg", muted(), _$p));
													return _el$175;
												})()
											});
										}
									}), null);
									effect((_$p) => setProp(_el$172, "fg", isError ? errFg() : muted(), _$p));
									return _el$171;
								})();
							}
						});
					}
				}), null);
				insertNode(_el$76, _el$77);
				setProp(_el$76, "marginTop", 1);
				setProp(_el$76, "flexDirection", "row");
				setProp(_el$76, "gap", 2);
				insertNode(_el$77, _el$78);
				setProp(_el$77, "onMouseDown", stopMouseEvent);
				setProp(_el$77, "onMouseUp", (event) => handleMouseClick(event, () => cockpitController?.exportReplay()));
				setProp(_el$78, "attributes", 1);
				insert(_el$78, () => isPt() ? "[ x Exportar Relatório de Execução ]" : "[ x Export Replay Trace ]");
				insert(_el$76, createComponent(Show, {
					get when() {
						return exportNote();
					},
					children: (note) => (() => {
						var _el$176 = createElement("text");
						insert(_el$176, () => `✓ ${note()}`);
						effect((_$p) => setProp(_el$176, "fg", success(), _$p));
						return _el$176;
					})()
				}), null);
				effect((_p$) => {
					var _v$14 = accent(), _v$15 = muted(), _v$16 = accent(), _v$17 = accent(), _v$18 = accent(), _v$19 = accent(), _v$20 = accent(), _v$21 = accent(), _v$22 = muted(), _v$23 = accent(), _v$24 = accent(), _v$25 = accent(), _v$26 = accent();
					_v$14 !== _p$.e && (_p$.e = setProp(_el$44, "fg", _v$14, _p$.e));
					_v$15 !== _p$.t && (_p$.t = setProp(_el$45, "fg", _v$15, _p$.t));
					_v$16 !== _p$.a && (_p$.a = setProp(_el$49, "fg", _v$16, _p$.a));
					_v$17 !== _p$.o && (_p$.o = setProp(_el$52, "fg", _v$17, _p$.o));
					_v$18 !== _p$.i && (_p$.i = setProp(_el$56, "fg", _v$18, _p$.i));
					_v$19 !== _p$.n && (_p$.n = setProp(_el$58, "fg", _v$19, _p$.n));
					_v$20 !== _p$.s && (_p$.s = setProp(_el$61, "fg", _v$20, _p$.s));
					_v$21 !== _p$.h && (_p$.h = setProp(_el$65, "fg", _v$21, _p$.h));
					_v$22 !== _p$.r && (_p$.r = setProp(_el$66, "fg", _v$22, _p$.r));
					_v$23 !== _p$.d && (_p$.d = setProp(_el$67, "fg", _v$23, _p$.d));
					_v$24 !== _p$.l && (_p$.l = setProp(_el$72, "fg", _v$24, _p$.l));
					_v$25 !== _p$.u && (_p$.u = setProp(_el$75, "fg", _v$25, _p$.u));
					_v$26 !== _p$.c && (_p$.c = setProp(_el$78, "fg", _v$26, _p$.c));
					return _p$;
				}, {
					e: void 0,
					t: void 0,
					a: void 0,
					o: void 0,
					i: void 0,
					n: void 0,
					s: void 0,
					h: void 0,
					r: void 0,
					d: void 0,
					l: void 0,
					u: void 0,
					c: void 0
				});
				return _el$43;
			}
		}), null);
		setProp(_el$79, "flexShrink", 0);
		setProp(_el$79, "height", 1);
		setProp(_el$79, "wrapMode", "none");
		insert(_el$79, () => sym("─", "-").repeat(innerWidth()));
		setProp(_el$80, "flexShrink", 0);
		setProp(_el$80, "height", 1);
		setProp(_el$80, "wrapMode", "none");
		insert(_el$80, footerHint);
		effect((_p$) => {
			var _v$27 = (termRows() ?? 0) >= 30 ? 1 : 0, _v$28 = termRows() || void 0, _v$29 = accent(), _v$30 = fg(), _v$31 = muted(), _v$32 = (termRows() ?? 0) >= 30 ? 1 : 0, _v$33 = cols() < 64 ? 1 : 2, _v$34 = muted(), _v$35 = muted(), _v$36 = muted();
			_v$27 !== _p$.e && (_p$.e = setProp(_el$, "paddingTop", _v$27, _p$.e));
			_v$28 !== _p$.t && (_p$.t = setProp(_el$, "height", _v$28, _p$.t));
			_v$29 !== _p$.a && (_p$.a = setProp(_el$4, "fg", _v$29, _p$.a));
			_v$30 !== _p$.o && (_p$.o = setProp(_el$5, "fg", _v$30, _p$.o));
			_v$31 !== _p$.i && (_p$.i = setProp(_el$7, "fg", _v$31, _p$.i));
			_v$32 !== _p$.n && (_p$.n = setProp(_el$9, "marginTop", _v$32, _p$.n));
			_v$33 !== _p$.s && (_p$.s = setProp(_el$9, "gap", _v$33, _p$.s));
			_v$34 !== _p$.h && (_p$.h = setProp(_el$0, "fg", _v$34, _p$.h));
			_v$35 !== _p$.r && (_p$.r = setProp(_el$79, "fg", _v$35, _p$.r));
			_v$36 !== _p$.d && (_p$.d = setProp(_el$80, "fg", _v$36, _p$.d));
			return _p$;
		}, {
			e: void 0,
			t: void 0,
			a: void 0,
			o: void 0,
			i: void 0,
			n: void 0,
			s: void 0,
			h: void 0,
			r: void 0,
			d: void 0
		});
		return _el$;
	})();
}
function plainReturnRoute(cur) {
	if (!cur || typeof cur.type !== "string") return void 0;
	if (cur.type === "session" && typeof cur.sessionID === "string") return {
		type: "session",
		sessionID: cur.sessionID
	};
	if (cur.type === "home") return { type: "home" };
}
function setupPantheonCockpit(context, resolveCwd, providers = {}) {
	cockpitProviders = providers;
	const ui = context?.ui;
	if (typeof ui?.router?.register === "function") try {
		ui.router.register({
			name: ROUTE_NAME$1,
			render: ({ data }) => {
				const ret = data?.returnRoute;
				const onClose = () => {
					if (ret) ui.router.navigate(ret);
					else ui.router.navigate({ type: "home" });
				};
				return createComponent(CockpitView, {
					context,
					get workspaceDir() {
						return resolveCwd();
					},
					get sessionID() {
						return memo(() => !!(ret && ret.type === "session"))() ? ret.sessionID : void 0;
					},
					onClose
				});
			}
		});
		routerReady = true;
	} catch {
		routerReady = false;
	}
	const routeGated = () => {
		try {
			const r = ui?.router?.current?.();
			return r?.type === "plugin" && r.name === ROUTE_NAME$1;
		} catch {
			return false;
		}
	};
	const commands = [
		{
			id: "pantheon.cockpit.tab1",
			title: "Overview tab",
			bind: "1",
			run: () => {
				cockpitController?.setTab("overview");
			}
		},
		{
			id: "pantheon.cockpit.tab2",
			title: "Swarm tab",
			bind: "2",
			run: () => {
				cockpitController?.setTab("swarm");
			}
		},
		{
			id: "pantheon.cockpit.tab3",
			title: "Flightdeck tab",
			bind: "3",
			run: () => {
				cockpitController?.setTab("flightdeck");
			}
		},
		{
			id: "pantheon.cockpit.next",
			title: "Next Cockpit tab",
			bind: "tab",
			run: () => {
				cockpitController?.nextTab();
			}
		},
		{
			id: "pantheon.cockpit.prev",
			title: "Previous Cockpit tab",
			bind: "shift+tab",
			run: () => {
				cockpitController?.prevTab();
			}
		},
		{
			id: "pantheon.cockpit.up",
			title: "Previous row",
			bind: "up,k",
			run: () => {
				cockpitController?.moveRow(-1);
			}
		},
		{
			id: "pantheon.cockpit.down",
			title: "Next row",
			bind: "down,j",
			run: () => {
				cockpitController?.moveRow(1);
			}
		},
		{
			id: "pantheon.cockpit.page-down",
			title: "Scroll Cockpit down",
			bind: "pagedown",
			run: () => {
				cockpitController?.scroll(.9);
			}
		},
		{
			id: "pantheon.cockpit.page-up",
			title: "Scroll Cockpit up",
			bind: "pageup",
			run: () => {
				cockpitController?.scroll(-.9);
			}
		},
		{
			id: "pantheon.cockpit.top",
			title: "Cockpit top",
			bind: "home",
			run: () => {
				cockpitController?.scrollTo("top");
			}
		},
		{
			id: "pantheon.cockpit.bottom",
			title: "Cockpit bottom",
			bind: "end",
			run: () => {
				cockpitController?.scrollTo("bottom");
			}
		},
		{
			id: "pantheon.cockpit.open-worker",
			title: "Open the selected subagent",
			bind: "o",
			run: () => {
				cockpitController?.openWorker();
			}
		},
		{
			id: "pantheon.cockpit.open-waiting",
			title: "Open the subagent waiting for you",
			bind: "w",
			run: () => {
				cockpitController?.openWaiting();
			}
		},
		{
			id: "pantheon.cockpit.detail",
			title: "Toggle row detail",
			bind: "enter",
			run: () => {
				cockpitController?.toggleDetail();
			}
		},
		{
			id: "pantheon.cockpit.tree-toggle",
			title: "Toggle subagent tree and waves view",
			bind: "t",
			run: () => {
				cockpitController?.toggleTreeView();
			}
		},
		{
			id: "pantheon.cockpit.deepwork",
			title: "Toggle Deepwork plan inspection",
			bind: "d",
			run: () => {
				cockpitController?.toggleDeepwork();
			}
		},
		{
			id: "pantheon.cockpit.clear-resolved",
			title: "Clear resolved attention alerts",
			bind: "c",
			run: () => {
				cockpitController?.clearResolved();
			}
		},
		{
			id: "pantheon.cockpit.artifacts",
			title: "Open artifacts from Cockpit",
			bind: "a",
			run: () => {
				cockpitController?.openArtifacts();
			}
		},
		{
			id: "pantheon.cockpit.export",
			title: "Export Flightdeck replay trace",
			bind: "x",
			run: () => {
				cockpitController?.exportReplay();
			}
		},
		{
			id: "pantheon.cockpit.refresh",
			title: "Refresh Cockpit",
			bind: "r",
			run: () => {
				cockpitController?.refresh();
			}
		},
		{
			id: "pantheon.cockpit.close",
			title: "Close Cockpit",
			bind: "escape,q",
			run: () => {
				cockpitController?.close();
			}
		}
	];
	try {
		context.keymap?.layer?.(() => ({
			mode: ROUTE_MODE$1,
			priority: 1,
			enabled: () => routeGated() || cockpitOpen(),
			commands
		}));
		context.keymap?.layer?.(() => ({
			mode: "global",
			priority: 1,
			enabled: () => cockpitOpen(),
			commands
		}));
	} catch {}
}
function openPantheonCockpit(context, workspaceDir, initialTab = "overview") {
	pendingInitialTab = initialTab;
	const ui = context?.ui;
	if (routerReady && typeof ui?.router?.navigate === "function") {
		let returnRoute;
		try {
			const cur = ui.router.current();
			if (!(cur?.type === "plugin" && cur.name === ROUTE_NAME$1)) returnRoute = plainReturnRoute(cur);
		} catch {
			returnRoute = void 0;
		}
		ui.router.navigate({
			type: "plugin",
			name: ROUTE_NAME$1,
			...returnRoute ? { data: { returnRoute } } : {}
		});
		return;
	}
	try {
		const curSid = ui?.router?.current?.()?.type === "session" ? ui.router.current().sessionID : void 0;
		ui?.dialog?.show?.(() => createComponent(CockpitView, {
			context,
			workspaceDir,
			sessionID: curSid,
			onClose: () => ui?.dialog?.clear?.()
		}), () => {});
		ui?.dialog?.set?.({
			size: "large",
			centered: true
		});
	} catch {}
}
// src/context-gauge.ts
const CONTEXT_BAR_CELLS = 12;
const CONTEXT_BAR_FILLED_CELL = "▰";
const CONTEXT_BAR_EMPTY_CELL = "▱";
const BAR_SHAPES = {
	block: {
		filled: "▰",
		empty: "▱",
		mark: "│"
	},
	line: {
		filled: "━",
		empty: "─",
		mark: "┼"
	},
	smooth: {
		filled: "█",
		empty: "░",
		mark: "┆"
	},
	ascii: {
		filled: "=",
		empty: "-",
		mark: "|"
	},
	dots: {
		filled: "●",
		empty: "○",
		mark: "│"
	},
	braille: {
		filled: "⣿",
		empty: "⣀",
		mark: "⡇"
	}
};
function numberOrNull$1(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function contextUsageTone(percent) {
	if (percent > 90) return "error";
	if (percent > 50) return "warning";
	if (percent > 25) return "success";
	return "info";
}
function formatTokenCount(tokens) {
	const value = numberOrNull$1(tokens);
	if (value === null || value < 0) return null;
	return Math.round(value).toLocaleString("en-US");
}
function formatContextWindow(limit) {
	const value = numberOrNull$1(limit);
	if (value === null || value <= 0) return null;
	if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
	if (value >= 1e3) return `${Math.floor(value / 1e3)}K`;
	return `${Math.floor(value)}`;
}
function contextBarFilled(percent, cells = 12) {
	const total = Math.max(1, Math.floor(cells));
	const filled = Math.round(percent / 100 * total);
	if (!Number.isFinite(filled)) return 0;
	return Math.min(total, Math.max(0, filled));
}
function contextBar(percent, options = 12) {
	const value = numberOrNull$1(percent);
	if (value === null) return null;
	const total = Math.max(1, Math.floor(typeof options === "number" ? options : options?.cells ?? 12));
	const shapeKey = typeof options === "object" && options?.shape && options.shape in BAR_SHAPES ? options.shape : "block";
	const glyphs = BAR_SHAPES[shapeKey] ?? BAR_SHAPES.block;
	const evenMark = typeof options === "object" ? Boolean(options?.evenMark) : false;
	const filledCount = contextBarFilled(value, total);
	const emptyCount = total - filledCount;
	if (!evenMark || total < 4) return {
		filled: glyphs.filled.repeat(filledCount),
		empty: glyphs.empty.repeat(emptyCount)
	};
	const mid = Math.floor(total / 2);
	const mark = glyphs.mark ?? "|";
	if (filledCount <= mid) {
		const emptyBefore = mid - filledCount;
		const emptyAfter = Math.max(0, emptyCount - emptyBefore - 1);
		return {
			filled: glyphs.filled.repeat(filledCount),
			empty: `${glyphs.empty.repeat(emptyBefore)}${mark}${glyphs.empty.repeat(emptyAfter)}`
		};
	}
	const filledBefore = mid;
	const filledAfter = Math.max(0, filledCount - filledBefore - 1);
	return {
		filled: `${glyphs.filled.repeat(filledBefore)}${mark}${glyphs.filled.repeat(filledAfter)}`,
		empty: glyphs.empty.repeat(emptyCount)
	};
}
function formatSpent(cost) {
	const value = numberOrNull$1(cost);
	if (value === null || value < 0) return null;
	return `$${value.toFixed(2)}`;
}
// src/j1-gate-status.ts
const J1_FLAG_ENV = "PANTHEON_J1_RISK_SCORE";
const J1_THRESHOLD_ENV = "PANTHEON_J1_ENFORCE_THRESHOLD";
const J1_THRESHOLD_DEFAULT = .8;
/** `1`/`on`/`true` map to `shadow` for back-compatibility with the shipped setup. */
const FLAG_ON = /* @__PURE__ */ new Set([
	"1",
	"on",
	"true",
	"shadow"
]);
function j1ModeFromEnv(env = process.env) {
	const raw = (env["PANTHEON_J1_RISK_SCORE"] ?? "").trim().toLowerCase();
	if (raw === "enforce") return "enforce";
	if (raw === "warn") return "warn";
	return FLAG_ON.has(raw) ? "shadow" : "off";
}
/** Invalid or out-of-range values fall back to the default — a typo must not disable the gate. */
function j1ThresholdFromEnv(env = process.env) {
	const text = (env["PANTHEON_J1_ENFORCE_THRESHOLD"] ?? "").trim();
	if (text === "") return J1_THRESHOLD_DEFAULT;
	const raw = Number(text);
	if (!Number.isFinite(raw) || raw < 0 || raw > 1) return J1_THRESHOLD_DEFAULT;
	return raw;
}
const MODE_DESCRIPTION_EN = {
	off: "nothing fires (hard zero)",
	shadow: "observe + record; invisible in the session",
	warn: "RESERVED — behaves as shadow in this release",
	enforce: "high-risk scores DENY the tool call (fail-open on gate unavailability)"
};
const MODE_DESCRIPTION_PT = {
	off: "desativado (hard zero)",
	shadow: "observa + registra telemetria (modo silencioso)",
	warn: "RESERVADO (RESERVED) — comporta-se como shadow nesta versão",
	enforce: "alto risco bloqueia a ferramenta (fail-open se indisponível)"
};
function buildJ1Tab(env, disabledByOverride, languagePref) {
	const isPt = resolveLanguage(languagePref) === "pt-BR";
	const mode = j1ModeFromEnv(env);
	const threshold = j1ThresholdFromEnv(env);
	const gateState = disabledByOverride ? "disabled via overrides" : mode === "off" ? "off (env unset)" : "active";
	const desc = isPt ? MODE_DESCRIPTION_PT[mode] : MODE_DESCRIPTION_EN[mode];
	return {
		id: "j1",
		title: isPt ? "Segurança J1" : "J1 Safety",
		groups: [{
			title: isPt ? "Portão de Segurança (J1)" : "Safety Risk Gate (J1)",
			rows: [
				{
					id: "j1.mode",
					name: isPt ? "Modo de Operação" : "Operation Mode",
					value: mode,
					note: `${desc} · ${isPt ? "reinício necessário (restart applies)" : "restart applies"}`
				},
				{
					id: "j1.threshold",
					name: isPt ? "Limiar de bloqueio" : "Enforce threshold",
					value: String(threshold),
					note: isPt ? "bloqueia em ou acima · 0..1 · padrão 0.8" : "deny at or above · 0..1 · default 0.8"
				},
				{
					id: "j1.gate",
					name: isPt ? "Portão de Segurança" : "Safety Risk Gate",
					value: gateState,
					note: `${J1_FLAG_ENV} / ${J1_THRESHOLD_ENV} · ${isPt ? "lido na inicialização" : "read once at startup"}`
				}
			]
		}]
	};
}
// src/model-usage-limits.ts
/** Shared bounds for cached recent model-usage aggregation. */
const MODEL_USAGE_VISIBLE_CEILING = 3;
const MODEL_USAGE_MESSAGE_LIMIT = 400;
const MODEL_USAGE_SESSION_LIMIT = 8;
// src/observability.ts
/**
* Observability helpers for the OpenCode V2 TUI.
*
* Everything here is pure and fail-open: the host publishes several token
* shapes across `session.stats`, messages and the local cost ledger, and
* `data.job` / `prompt.hints` are experimental or config-owned surfaces that
* older hosts do not expose. Missing data returns `null` (or the conservative
* default) instead of inventing zeros, so callers can omit the row safely.
*/
const RUNNING_JOBS_CEILING = 3;
function asRecord$1(value) {
	return typeof value === "object" && value !== null ? value : void 0;
}
function finiteNonNegative(value) {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}
function firstNumber(record, keys) {
	if (!record) return null;
	for (const key of keys) {
		const value = finiteNonNegative(record[key]);
		if (value !== null) return value;
	}
	return null;
}
function firstString(record, keys) {
	if (!record) return null;
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.trim() !== "") return value.trim();
	}
	return null;
}
/** Accept either a raw token object or a stats payload carrying `tokens`. */
function tokenRecord(value) {
	const record = asRecord$1(value);
	if (!record) return void 0;
	if (record.tokens !== void 0) {
		const nested = asRecord$1(record.tokens);
		if (nested) return nested;
	}
	return record;
}
function extractTokenParts(value) {
	const record = tokenRecord(value);
	const cache = asRecord$1(record?.cache);
	return {
		input: firstNumber(record, [
			"input",
			"inputTokens",
			"tokensInput"
		]),
		output: firstNumber(record, [
			"output",
			"outputTokens",
			"tokensOutput"
		]),
		reasoning: firstNumber(record, [
			"reasoning",
			"reasoningTokens",
			"tokensReasoning"
		]),
		cacheRead: firstNumber(cache, ["read"]) ?? firstNumber(record, [
			"cacheRead",
			"cacheReadTokens",
			"cache_read",
			"tokensCacheRead"
		]),
		cacheWrite: firstNumber(cache, ["write"]) ?? firstNumber(record, [
			"cacheWrite",
			"cacheWriteTokens",
			"cache_write",
			"tokensCacheWrite"
		])
	};
}
/** Normalize the token shapes the host publishes (message tokens, stats tokens,
*  token-metrics counters and cost-data totals). Null when no counter exists. */
function normalizeTokenCounters(value) {
	const parts = extractTokenParts(value);
	if (parts.input === null && parts.output === null && parts.reasoning === null && parts.cacheRead === null && parts.cacheWrite === null) return null;
	return {
		input: parts.input ?? 0,
		output: parts.output ?? 0,
		reasoning: parts.reasoning ?? 0,
		cacheRead: parts.cacheRead ?? 0,
		cacheWrite: parts.cacheWrite ?? 0
	};
}
/** Cache hit rate as a percentage: `cache.read / (input + cache.read)`. The
*  denominator must be positive and both counters must be present, otherwise
*  the ratio is meaningless and null is returned. Pure. */
function cacheHitRate(tokens) {
	const parts = extractTokenParts(tokens);
	if (parts.input === null || parts.cacheRead === null) return null;
	const denominator = parts.input + parts.cacheRead;
	if (!(denominator > 0)) return null;
	return parts.cacheRead / denominator * 100;
}
function explicitCacheHit(record) {
	const value = firstNumber(record, [
		"cacheHitPercent",
		"cache_hit_percent",
		"cacheHit",
		"cache_hit"
	]);
	if (value === null) return null;
	return value <= 100 ? value : null;
}
function hasStatsFields(record) {
	return [
		"cost",
		"costUSD",
		"tokens",
		"subagents",
		"subagentCount",
		"subagentSpend",
		"subagentCost",
		"subagentsCost",
		"models"
	].some((key) => record[key] !== void 0);
}
/** Normalize one `session.stats` payload (or a wrapped `{ data }` response)
*  defensively. Every field is optional; absent/malformed values stay null. */
function normalizeSessionStats(result) {
	const record = asRecord$1(result);
	const payload = record !== void 0 ? hasStatsFields(record) ? record : asRecord$1(record.data) ?? record : void 0;
	const tokens = normalizeTokenCounters(payload?.tokens ?? payload);
	const cacheHit = explicitCacheHit(payload) ?? cacheHitRate(payload?.tokens) ?? cacheHitRate(payload) ?? null;
	const subagentRecord = asRecord$1(payload?.subagents);
	const subagentCount = firstNumber(payload, ["subagents", "subagentCount"]) ?? firstNumber(subagentRecord, ["count"]);
	const subagentSpend = firstNumber(payload, [
		"subagentSpend",
		"subagentCost",
		"subagentsCost",
		"subagent_spend"
	]) ?? firstNumber(subagentRecord, ["cost", "spend"]) ?? null;
	return {
		cost: firstNumber(payload, ["cost", "costUSD"]),
		cacheHit,
		subagentCount,
		subagentSpend,
		tokens
	};
}
/** Spend attributed to delegated children. Prefers the sum of child session
*  costs; when those are missing, falls back to the host footer's
*  `familyTotal - rootCost`, then to an explicit stats field. Never returns a
*  negative amount. Pure. */
function computeSubagentSpend(input) {
	const rootID = typeof input.rootID === "string" ? input.rootID : "";
	const children = Array.isArray(input.children) ? input.children : [];
	let childTotal = 0;
	let foundChildCost = false;
	for (const raw of children) {
		const child = asRecord$1(raw);
		if (!child) continue;
		const id = typeof child.id === "string" ? child.id : "";
		if (rootID !== "" && id === rootID) continue;
		const cost = finiteNonNegative(child.cost);
		if (cost === null) continue;
		childTotal += cost;
		foundChildCost = true;
	}
	if (foundChildCost) return childTotal;
	const familyTotal = finiteNonNegative(input.familyTotal);
	const rootCost = finiteNonNegative(input.rootCost);
	if (familyTotal !== null && rootCost !== null) return Math.max(0, familyTotal - rootCost);
	const statsSpend = finiteNonNegative(input.statsSubagentSpend);
	if (statsSpend !== null) return statsSpend;
	return null;
}
function formatUSD(cost) {
	const value = finiteNonNegative(cost);
	if (value === null) return null;
	if (value === 0) return "$0.00";
	if (value >= .01) return `$${value.toFixed(2)}`;
	const cents = value.toFixed(2);
	if (cents !== "0.00") return `$${cents}`;
	const cents4 = value.toFixed(4);
	return cents4 === "0.0000" ? "<$0.0001" : `$${cents4}`;
}
/** Context-block row for delegated spend. Zero/absent spend is omitted. Pure. */
function formatSubagentSpendLine(spend, isPt = false) {
	const value = finiteNonNegative(spend);
	if (value === null || value <= 0) return null;
	const amount = formatUSD(value);
	if (amount === null) return null;
	return `${isPt ? "Subagentes" : "Subagents"}: ${amount}`;
}
/** Read running background jobs from the experimental `data.job.list(sessionID)`
*  surface. Returns null when the API is absent, throws or returns a non-array
*  so older hosts keep their current sidebar behavior without a crash. */
function readRunningJobs(context, sessionID, ceiling = 3) {
	const id = typeof sessionID === "string" ? sessionID.trim() : "";
	if (id === "") return null;
	const job = asRecord$1(asRecord$1(asRecord$1(context)?.data)?.job);
	const list = job?.list;
	if (typeof list !== "function") return null;
	let raw;
	try {
		raw = list.call(job, id);
	} catch {
		return null;
	}
	if (!Array.isArray(raw)) return null;
	const all = [];
	for (const entry of raw) {
		const record = asRecord$1(entry);
		if (!record) continue;
		const status = record.status;
		if (typeof status === "string" && status !== "" && status !== "running") continue;
		const kind = firstString(record, ["kind"]) ?? "job";
		const label = firstString(record, [
			"title",
			"description",
			"command",
			"agent",
			"path",
			"model"
		]) ?? firstString(record, ["id"]) ?? kind;
		const jobID = firstString(record, ["id"]) ?? label;
		all.push({
			id: jobID,
			kind,
			label
		});
	}
	const limit = Math.max(0, Math.floor(finiteNonNegative(ceiling) ?? 3));
	const items = all.slice(0, limit);
	return {
		count: all.length,
		items,
		hidden: all.length - items.length
	};
}
/** One job row: `<kind>: <label>`. Callers truncate to the sidebar width. Pure. */
function formatRunningJobLine(job) {
	return `${typeof job.kind === "string" && job.kind.trim() !== "" ? job.kind.trim() : "job"}: ${typeof job.label === "string" && job.label.trim() !== "" ? job.label.trim() : job.id}`;
}
/** Running-jobs header/count line; null when there is nothing to show. Pure. */
function formatRunningJobsSummary(view, isPt = false) {
	const count = finiteNonNegative(view?.count);
	if (count === null || count <= 0) return null;
	return isPt ? `Jobs: ${Math.round(count)} em execução` : `Jobs: ${Math.round(count)} running`;
}
function readPath(root, path) {
	let current = root;
	for (const key of path) {
		const record = asRecord$1(current);
		if (!record) return void 0;
		try {
			current = record[key];
		} catch {
			return;
		}
	}
	return current;
}
/** Honor the host's `prompt.hints` setting when it is exposed. The host config
*  owns that flag (it is not duplicated in Pantheon's TUI prefs); when no
*  exposed surface answers, the previous behavior (hints shown) is kept. */
function resolvePromptHints(context, slotProps) {
	const candidates = [
		readPath(asRecord$1(slotProps), ["hints"]),
		readPath(asRecord$1(context), ["prompt", "hints"]),
		readPath(asRecord$1(context), [
			"config",
			"prompt",
			"hints"
		]),
		readPath(asRecord$1(context), [
			"ui",
			"prompt",
			"hints"
		]),
		readPath(asRecord$1(context), [
			"options",
			"prompt",
			"hints"
		]),
		readPath(asRecord$1(context), [
			"app",
			"prompt",
			"hints"
		]),
		readPath(asRecord$1(context), [
			"app",
			"config",
			"prompt",
			"hints"
		])
	];
	for (const candidate of candidates) if (typeof candidate === "boolean") return candidate;
	return true;
}
const DEFAULT_DECISION_BUDGETS = {
	monthlyUsd: 5,
	perDecisionUsd: .1
};
/** Format USD compactly for a cycler cell ("$5", "$0.10"). */
function formatUsd(value) {
	return `$${value < 1 ? value.toFixed(2) : String(Math.round(value))}`;
}
/** Build the USD step ladder used by the budget cyclers. */
const MONTHLY_USD_CYCLE = Object.freeze([
	1,
	2,
	5,
	10,
	20,
	50,
	100
].map((value) => formatUsd(value)));
const PER_DECISION_USD_CYCLE = Object.freeze([
	.01,
	.025,
	.05,
	.1,
	.25,
	.5,
	1
].map((value) => formatUsd(value)));
/** Parse a staged USD cell back to a number; junk keeps the input. */
function parseUsd(cell) {
	const value = Number(cell.replace("$", ""));
	return Number.isFinite(value) && value > 0 ? value : null;
}
const BUDGET_DB_FILENAME = "decision-budget.sqlite";
const BUDGET_APPLICATION_ID = 0x50424c31;
const BUDGET_SUPPORTED_VERSIONS = /* @__PURE__ */ new Set([3, 4]);
const MICROS_PER_USD = 1e6;
/** Resolve the canonical SQLite budget ledger path (`~/.local/state/pantheon/decision-budget.sqlite`). */
function decisionBudgetDbPath(env = process.env) {
	const xdgStateHome = env.XDG_STATE_HOME;
	const home = env.HOME && isAbsolute(env.HOME) ? env.HOME : homedir();
	const base = xdgStateHome && isAbsolute(xdgStateHome) ? xdgStateHome : join(home, ".local", "state");
	return resolve(base, "pantheon", BUDGET_DB_FILENAME);
}
function loadDatabaseSync() {
	const { DatabaseSync } = (typeof __require === "function" ? __require : createRequire(import.meta.url))("node:sqlite");
	return DatabaseSync;
}
function hasSupportedBudgetSchema(db) {
	const applicationId = db.prepare("PRAGMA application_id").get()?.application_id;
	const userVersion = db.prepare("PRAGMA user_version").get()?.user_version;
	return applicationId === BUDGET_APPLICATION_ID && typeof userVersion === "number" && BUDGET_SUPPORTED_VERSIONS.has(userVersion);
}
function usdToMicros(value) {
	if (!Number.isFinite(value) || value <= 0) return null;
	const micros = Math.round(value * MICROS_PER_USD);
	return Number.isSafeInteger(micros) && micros > 0 ? micros : null;
}
/**
* Read monthly/per-decision USD caps from the canonical SQLite budget ledger
* (`decision-budget.sqlite`, `user_caps` table). Strictly read-only: never
* creates or migrates the database, and never touches `decision-router.json`.
*/
function readDecisionBudgets(env = process.env) {
	const fallback = { ...DEFAULT_DECISION_BUDGETS };
	const dbPath = decisionBudgetDbPath(env);
	try {
		const stat = lstatSync(dbPath);
		if (!stat.isFile() || stat.isSymbolicLink()) return fallback;
	} catch {
		return fallback;
	}
	let db;
	try {
		db = new (loadDatabaseSync())(dbPath, { readOnly: true });
		if (!hasSupportedBudgetSchema(db)) return fallback;
		const row = db.prepare("SELECT monthly_cap_micros, per_decision_cap_micros FROM user_caps WHERE id = 1").get();
		if (!row) return fallback;
		const monthlyMicros = Number(row.monthly_cap_micros);
		const perDecisionMicros = Number(row.per_decision_cap_micros);
		return {
			monthlyUsd: Number.isFinite(monthlyMicros) && monthlyMicros > 0 ? monthlyMicros / MICROS_PER_USD : fallback.monthlyUsd,
			perDecisionUsd: Number.isFinite(perDecisionMicros) && perDecisionMicros > 0 ? perDecisionMicros / MICROS_PER_USD : fallback.perDecisionUsd
		};
	} catch {
		return fallback;
	} finally {
		try {
			db?.close();
		} catch {}
	}
}
/**
* Persist monthly/per-decision USD caps to the canonical SQLite budget ledger
* (`decision-budget.sqlite`, `user_caps` table). Fails safely with a clear
* reason if the ledger DB does not exist yet or cannot be written, and NEVER
* touches `decision-router.json`.
*/
function writeDecisionBudgets(budgets, env = process.env) {
	const monthlyCapMicros = usdToMicros(budgets.monthlyUsd);
	const perDecisionCapMicros = usdToMicros(budgets.perDecisionUsd);
	if (monthlyCapMicros === null || perDecisionCapMicros === null) return {
		ok: false,
		reason: "invalid USD budget cap"
	};
	const dbPath = decisionBudgetDbPath(env);
	let stat;
	try {
		stat = lstatSync(dbPath);
	} catch (error) {
		if (error?.code === "ENOENT") return {
			ok: false,
			reason: "budget ledger not initialized — configure via `decision-router setup-model` first"
		};
		return {
			ok: false,
			reason: "budget ledger path is inaccessible"
		};
	}
	if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) return {
		ok: false,
		reason: "budget ledger path is not a private regular file"
	};
	if (typeof process.getuid === "function" && stat.uid !== process.getuid()) return {
		ok: false,
		reason: "budget ledger must be owned by the current user"
	};
	let db;
	try {
		db = new (loadDatabaseSync())(dbPath);
		db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
		if (!hasSupportedBudgetSchema(db)) return {
			ok: false,
			reason: "budget ledger has an unsupported or incompatible schema"
		};
		const timestamp = Date.now();
		db.exec("BEGIN IMMEDIATE");
		try {
			db.prepare(`INSERT INTO user_caps (id, monthly_cap_micros, per_decision_cap_micros, updated_at_ms)
         VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET monthly_cap_micros = excluded.monthly_cap_micros,
                                       per_decision_cap_micros = excluded.per_decision_cap_micros,
                                       updated_at_ms = excluded.updated_at_ms`).run(monthlyCapMicros, perDecisionCapMicros, timestamp);
			db.exec("COMMIT");
		} catch (txError) {
			try {
				db.exec("ROLLBACK");
			} catch {}
			throw txError;
		}
		return { ok: true };
	} catch (error) {
		return {
			ok: false,
			reason: `budget ledger write failed (${error instanceof Error ? error.message : String(error)})`
		};
	} finally {
		try {
			db?.close();
		} catch {}
	}
}
function buildSchedulesGroup(input) {
	const lang = input.isPt ? "pt-BR" : "en";
	const { schedules } = input;
	const rows = [{
		id: "autonomy.schedules.summary",
		name: t(I18N.autonomy.schedulesName, lang),
		value: schedules.state === "corrupt" ? "?" : `${schedules.totalSchedules}`,
		note: schedules.state === "corrupt" ? input.isPt ? "store corrompido — runner falha fechado, estado desconhecido (não vazio)" : "store corrupt — runner fails closed, state unknown (not empty)" : input.isPt ? "somente leitura — pausar/remover agendamentos chega em fase posterior" : "read-only — pause/remove actions arrive in a later phase"
	}];
	if (schedules.corruptCount > 0) rows.push({
		id: "autonomy.schedules.corrupt",
		name: t(I18N.autonomy.schedulesName, lang),
		value: t(I18N.autonomy.corruptValue, lang),
		note: schedules.error ?? "schedules.json: corrupt"
	});
	schedules.schedules.slice(0, 10).forEach((schedule, index) => {
		const expr = schedule.cron !== void 0 ? schedule.cron : schedule.intervalMs !== void 0 ? `interval ${schedule.intervalMs}ms` : schedule.triggerEvents.length > 0 ? schedule.triggerEvents.join(", ") : "—";
		const nextText = schedule.nextRunSource === "host" ? t(I18N.autonomy.scheduledByHost, lang) : schedule.nextRunSource === "runner" ? t(I18N.memoryPlaybooks.nextComputedByRunner, lang) : schedule.nextRunText;
		const value = schedule.hostMirrored && schedule.enabled ? t(I18N.autonomy.mirroredValue, lang) : schedule.enabledText;
		const mirrorNote = schedule.hostMirrored && schedule.enabled ? input.isPt ? ` · origem: espelhado em automação do host (${schedule.hostAutomationId ?? "?"}) · timer local ignorado (skipped_mirrored)` : ` · source: mirrored to host automation (${schedule.hostAutomationId ?? "?"}) · local timer skipped (skipped_mirrored)` : "";
		const rate = schedule.maxRunsPerWindow !== void 0 ? ` · max ${schedule.maxRunsPerWindow}/${schedule.windowMs ?? "?"}ms` : "";
		rows.push({
			id: `autonomy.schedules.entry.${index}`,
			name: schedule.id,
			value,
			note: `${schedule.kind} · ${expr}${schedule.timezone ? ` · ${schedule.timezone}` : ""}${rate}${mirrorNote} · next: ${nextText} (${schedule.nextRunSource})`
		});
	});
	const hiddenByBuilder = Math.max(0, schedules.schedules.length - 10);
	if (hiddenByBuilder > 0 || schedules.overflowCount > 0) rows.push({
		id: "autonomy.schedules.overflow",
		name: t(I18N.autonomy.schedulesName, lang),
		value: `+${hiddenByBuilder + schedules.overflowCount}`,
		note: input.isPt ? `mais ${hiddenByBuilder + schedules.overflowCount} agendamento(s) não listado(s) aqui` : `+${hiddenByBuilder + schedules.overflowCount} more schedule(s) not listed here`
	});
	return {
		title: t(I18N.autonomy.groupSchedules, lang),
		rows
	};
}
function buildAutonomyTab(input) {
	const isPt = input.languagePref === "pt-BR";
	return {
		id: "autonomy",
		title: isPt ? "Autonomia" : "Autonomy",
		groups: [
			{
				title: isPt ? "Orçamentos de Decisão (Jev)" : "Decision Budgets (Jev)",
				rows: [{
					id: "autonomy.budget.monthly",
					name: isPt ? "Teto Mensal (USD)" : "Monthly Budget Cap",
					value: formatUsd(input.budgets.monthlyUsd),
					cycle: MONTHLY_USD_CYCLE,
					note: isPt ? "teto mensal em USD para arbitragem do Jev" : "monthly USD ceiling for gated arbitrator decisions"
				}, {
					id: "autonomy.budget.perDecision",
					name: isPt ? "Teto por Consulta" : "Per-Decision Cap",
					value: formatUsd(input.budgets.perDecisionUsd),
					cycle: PER_DECISION_USD_CYCLE,
					note: isPt ? "teto de custo por decisão — acima disso é recusada" : "price cap — gated decisions above this are refused"
				}]
			},
			...input.schedules ? [buildSchedulesGroup({
				schedules: input.schedules,
				isPt
			})] : [],
			{
				title: isPt ? "Gradiente de Decisão (política de referência · governado por J1 e Orçamentos)" : "Decision Gradient (reference policy · governed by J1 & Budgets)",
				rows: [
					{
						id: "autonomy.gradient.solo",
						name: isPt ? "Decisão solo" : "Decide solo",
						value: isPt ? "autônomo" : "autonomous",
						note: isPt ? "ações rotineiras de baixo risco · reversível sem travas (sem portão)" : "reversible & low-risk edits, routine fixes (no gate)"
					},
					{
						id: "autonomy.gradient.jev",
						name: isPt ? "Decisão Jev" : "Jev decides",
						value: isPt ? "arbitrado" : "arbitrated",
						note: isPt ? "ambiguidade de tipos e rotas · configurado nos Tetos de Orçamento acima" : "typed ambiguity & candidate ranking · configured via Budgets above"
					},
					{
						id: "autonomy.gradient.human",
						name: isPt ? "Aprovação humana" : "Human decides",
						value: isPt ? "revisão humana" : "human review",
						note: isPt ? "ações destrutivas e de alto risco · configurado no limiar do Portão J1" : "high-risk & destructive operations · configured via J1 Gate"
					}
				]
			}
		]
	};
}
// src/decision-router-state.ts
/**
* decision-router-state.ts — the Decision Model section of the settings window.
*
* TUI-local replica of the user-level decision-router config
* (scripts/install/decision-router-config.mjs — the bundle must stay
* self-contained); tests/tui-decision-router-state.test.mjs pins the schema
* version, the exact key set and the provider matrix against that source.
*
* The runtime re-reads this file on EVERY gated call (jev-decision-tool.ts),
* so a write here applies live — no restart. The strict exact-key schema is
* load-bearing: any unknown key fail-closes the runtime to disabled/local,
* so the writer validates before persisting.
*
* Egress consent is toggled explicitly in this tab (and revoked automatically
* per D9 whenever the remote target or mode changes); enabling remote routes
* without granted consent is refused.
*/
const DECISION_ENABLED_CYCLE = Object.freeze(["enabled", "disabled"]);
/** Allowed decision-type keys for per-route model overrides (drift-pinned against canonical config). */
const DECISION_TYPES = Object.freeze([
	"J1",
	"J2",
	"J3",
	"J4",
	"classification",
	"routing",
	"ranking",
	"verify",
	"review",
	"escalation"
]);
/** Exact top-level key set — anything else fail-closes the runtime. */
const DECISION_CONFIG_KEYS = Object.freeze([
	"egress_consent",
	"enabled",
	"enabled_candidates",
	"routes",
	"schema_version",
	"selection"
]);
const DEFAULT_DECISION_CONFIG = Object.freeze({
	schema_version: 3,
	enabled: false,
	selection: Object.freeze({ mode: "local" }),
	egress_consent: false,
	enabled_candidates: Object.freeze([]),
	routes: Object.freeze({})
});
/** The runtime's provider→model matrix (drift-pinned against the installer source). */
const DECISION_KNOWN_PROVIDERS = Object.freeze([
	"openrouter-jev",
	"opencode-go-jev",
	"opencode-console-jev"
]);
const DECISION_CONSENT_CYCLE = Object.freeze(["not granted", "granted"]);
/** provider → default model, straight from the runtime matrix (drift-pinned in tests). */
const DECISION_KNOWN_MODELS = Object.freeze({
	"openrouter-jev": "typesafe/jev-1.16",
	"opencode-go-jev": "jev-1.16",
	"opencode-console-jev": "jev-1.13-free"
});
Object.freeze({
	"openrouter-jev": Object.freeze([
		"typesafe/jev-1.16",
		"typesafe/jev-1.14",
		"typesafe/jev-1.13",
		"~typesafe/jev-latest",
		"google/gemini-decision-2",
		"liquid/d1.3-ultra",
		"liquid/d1.3",
		"perplexity/pplx-decider-v1.3:free",
		"openai/gpt-6-luna-decisions"
	]),
	"opencode-go-jev": Object.freeze([
		"jev-1.16",
		"jev-1.14",
		"gemini-decision-1",
		"gemini-decision-2",
		"gpt-6-luna-decision"
	]),
	"opencode-console-jev": Object.freeze([
		"jev-1.13-free",
		"jev-1.16",
		"jev-1.14",
		"jev-1.13",
		"gemini-decision-2",
		"gemini-decision-1",
		"gpt-6-luna-decision"
	])
});
/**
* Credential surface per provider: the ENV VAR the host provider entry reads
* (`{env:VAR}` indirection — the window NEVER holds key values) plus the setup
* note. Drift-pinned against the installer/runtime sources in tests.
*/
const DECISION_PROVIDER_CREDENTIALS = Object.freeze({
	"openrouter-jev": {
		env: "OPENROUTER_API_KEY",
		note: "export OPENROUTER_API_KEY=… then restart",
		notePt: "export OPENROUTER_API_KEY=… e depois reinicie"
	},
	"opencode-go-jev": {
		note: "rides your OpenCode Go login — no separate key",
		notePt: "utiliza login do OpenCode Go — sem chave separada"
	},
	"opencode-console-jev": {
		note: "rides your OpenCode login — no separate key",
		notePt: "utiliza login do OpenCode — sem chave separada"
	}
});
const DECISION_TARGET_CYCLE = Object.freeze([
	"openrouter-jev/typesafe/jev-1.16",
	"openrouter-jev/typesafe/jev-1.14",
	"openrouter-jev/typesafe/jev-1.13",
	"openrouter-jev/~typesafe/jev-latest",
	"openrouter-jev/google/gemini-decision-2",
	"openrouter-jev/liquid/d1.3-ultra",
	"openrouter-jev/liquid/d1.3",
	"openrouter-jev/perplexity/pplx-decider-v1.3:free",
	"openrouter-jev/openai/gpt-6-luna-decisions",
	"opencode-go-jev/jev-1.16",
	"opencode-go-jev/jev-1.14",
	"opencode-go-jev/gemini-decision-1",
	"opencode-go-jev/gemini-decision-2",
	"opencode-go-jev/gpt-6-luna-decision",
	"opencode-console-jev/jev-1.13-free",
	"opencode-console-jev/jev-1.16",
	"opencode-console-jev/jev-1.14",
	"opencode-console-jev/jev-1.13",
	"opencode-console-jev/gemini-decision-2",
	"opencode-console-jev/gemini-decision-1",
	"opencode-console-jev/gpt-6-luna-decision"
]);
const DECISION_ROUTE_NONE = "inherit";
const DECISION_ROUTE_CYCLE = Object.freeze([
	DECISION_ROUTE_NONE,
	"local",
	"auto",
	...DECISION_TARGET_CYCLE
]);
const LEGACY_V1_CONFIG_KEYS = Object.freeze([
	"egress_consent",
	"enabled_candidates",
	"schema_version",
	"selection"
]);
function decisionRouterConfigPath(env = process.env) {
	const xdg = env.XDG_CONFIG_HOME;
	const home = env.HOME ?? "";
	const root = xdg ?? join(home, ".config");
	return join(root, "pantheon", "decision-router.json");
}
/** Fail-open read: a missing file is the default; an invalid one is reported, not guessed. */
function readDecisionRouterConfig(env = process.env) {
	let raw;
	try {
		raw = JSON.parse(readFileSync(decisionRouterConfigPath(env), "utf8"));
	} catch (error) {
		if (error?.code === "ENOENT") return {
			config: cloneDefault(),
			corrupt: false
		};
		return {
			config: cloneDefault(),
			corrupt: true
		};
	}
	if (isValidDecisionConfig(raw)) return {
		config: raw,
		corrupt: false
	};
	const migratedV2 = migrateV2DecisionConfig(raw);
	if (migratedV2 !== null) return {
		config: migratedV2,
		corrupt: false
	};
	const migratedV1 = migrateV1DecisionConfig(raw);
	if (migratedV1 !== null) return {
		config: migratedV1,
		corrupt: false
	};
	return {
		config: cloneDefault(),
		corrupt: true
	};
}
/**
* In-memory v1 → v3 upgrade mirroring `migrateLegacyUserConfig` in
* `scripts/install/decision-router-config.mjs`.
*/
function migrateV1DecisionConfig(raw) {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
	const record = raw;
	if (record.schema_version !== 1) return null;
	const keys = Object.keys(record).sort();
	if (keys.length !== LEGACY_V1_CONFIG_KEYS.length) return null;
	for (const key of LEGACY_V1_CONFIG_KEYS) if (!keys.includes(key)) return null;
	if (typeof record.egress_consent !== "boolean" || !Array.isArray(record.enabled_candidates)) return null;
	if (!isValidSelection(record.selection)) return null;
	const candidates = record.enabled_candidates;
	const selection = record.selection;
	const egressConsent = selection.mode === "local" ? false : record.egress_consent;
	const upgraded = {
		schema_version: 3,
		enabled: selection.mode !== "local" && egressConsent && candidates.length > 0,
		selection,
		egress_consent: egressConsent,
		enabled_candidates: candidates,
		routes: {}
	};
	return isValidDecisionConfig(upgraded) ? upgraded : null;
}
/**
* In-memory v2 → v3 upgrade mirroring the runtime's: the file on disk is
* rewritten only by the next explicit edit. Returns null for anything that is
* not a valid v2 config.
*/
function migrateV2DecisionConfig(raw) {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
	const record = raw;
	if (record.schema_version !== 2 || Object.hasOwn(record, "routes")) return null;
	const upgraded = {
		...record,
		schema_version: 3,
		routes: {}
	};
	if (!isValidDecisionConfig(upgraded)) return null;
	return upgraded.selection.mode === "local" ? {
		...upgraded,
		egress_consent: false
	} : upgraded;
}
function cloneDefault() {
	return {
		schema_version: DEFAULT_DECISION_CONFIG.schema_version,
		enabled: DEFAULT_DECISION_CONFIG.enabled,
		selection: { ...DEFAULT_DECISION_CONFIG.selection },
		egress_consent: DEFAULT_DECISION_CONFIG.egress_consent,
		enabled_candidates: [...DEFAULT_DECISION_CONFIG.enabled_candidates],
		routes: {}
	};
}
const MODEL_ID_PATTERN = /^[A-Za-z0-9~][A-Za-z0-9._/:~-]{0,159}$/;
/**
* Structural validator for decision/embedding model IDs served by OpenCode Go,
* OpenCode Zen (Console), or OpenRouter — mirrors canonical
* `isValidDecisionRouterModelId` in `scripts/install/decision-router-config.mjs`.
*/
function isValidDecisionRouterModelId(model) {
	if (typeof model !== "string") return false;
	if (model.length === 0 || model.length > 160 || model.trim() !== model) return false;
	if (model.includes("..") || model.includes("//")) return false;
	return MODEL_ID_PATTERN.test(model);
}
/** True when `{ provider, model }` targets a supported provider with a valid model ID. */
function isKnownDecisionRouterCandidate(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const entry = value;
	return typeof entry.provider === "string" && typeof entry.model === "string" && DECISION_KNOWN_PROVIDERS.includes(entry.provider) && isValidDecisionRouterModelId(entry.model);
}
function sameSelection(left, right) {
	if (left.mode !== right.mode) return false;
	if (left.mode !== "explicit") return true;
	return left.provider === right.provider && left.model === right.model;
}
/** The exact-key, exact-shape validation the runtime applies (fail-closed otherwise). */
function isValidDecisionConfig(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const record = value;
	const keys = Object.keys(record).sort();
	if (keys.length !== DECISION_CONFIG_KEYS.length) return false;
	for (const key of DECISION_CONFIG_KEYS) if (!keys.includes(key)) return false;
	if (record.schema_version !== 3) return false;
	if (typeof record.enabled !== "boolean") return false;
	if (typeof record.egress_consent !== "boolean") return false;
	if (!isValidSelection(record.selection)) return false;
	if (!Array.isArray(record.enabled_candidates)) return false;
	const seenCandidates = /* @__PURE__ */ new Set();
	for (const candidate of record.enabled_candidates) {
		if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) return false;
		const entry = candidate;
		if (Object.keys(entry).length !== 2) return false;
		if (!isKnownDecisionRouterCandidate(entry)) return false;
		const key = `${entry.provider}/${entry.model}`;
		if (seenCandidates.has(key)) return false;
		seenCandidates.add(key);
	}
	if (typeof record.routes !== "object" || record.routes === null || Array.isArray(record.routes)) return false;
	for (const [decisionType, routeSelection] of Object.entries(record.routes)) {
		if (!DECISION_TYPES.includes(decisionType)) return false;
		if (!isValidSelection(routeSelection)) return false;
	}
	return true;
}
function isValidSelection(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const selection = value;
	if (selection.mode === "local" || selection.mode === "auto") return Object.keys(selection).length === 1;
	if (selection.mode !== "explicit") return false;
	if (Object.keys(selection).length !== 3) return false;
	return isKnownDecisionRouterCandidate({
		provider: selection.provider,
		model: selection.model
	});
}
/** Stable serializer: exact keys in sorted order, 2-space, trailing newline. */
function serializeDecisionConfig(config) {
	const routes = {};
	for (const key of Object.keys(config.routes).sort()) {
		const entry = config.routes[key];
		if (!entry) continue;
		routes[key] = {
			mode: entry.mode,
			...entry.model !== void 0 ? { model: entry.model } : {},
			...entry.provider !== void 0 ? { provider: entry.provider } : {}
		};
	}
	const ordered = {
		egress_consent: config.egress_consent,
		enabled: config.enabled,
		enabled_candidates: config.enabled_candidates.map((candidate) => ({
			model: candidate.model,
			provider: candidate.provider
		})),
		routes,
		schema_version: config.schema_version,
		selection: {
			mode: config.selection.mode,
			...config.selection.model !== void 0 ? { model: config.selection.model } : {},
			...config.selection.provider !== void 0 ? { provider: config.selection.provider } : {}
		}
	};
	return `${JSON.stringify(ordered, null, 2)}\n`;
}
/**
* Enable/disable the router in a config copy. The guard mirrors the runtime's
* fail-close: with remote candidates or per-type routes and no egress consent,
* an enabled flag would be a lie — enabling requires consent, or a local-only
* selection. Never mutates `egress_consent` implicitly — consent is staged via
* its own row.
*/
function setDecisionEnabled(config, enabled) {
	if (enabled) {
		const hasRoutes = Object.keys(config.routes).length > 0;
		if (!(config.selection.mode === "local" && !hasRoutes) && (config.enabled_candidates.length > 0 || hasRoutes) && !config.egress_consent) return {
			ok: false,
			reason: "remote candidates need egress consent — toggle Egress consent in this tab, then enable"
		};
	}
	return {
		ok: true,
		config: {
			...config,
			enabled
		}
	};
}
/** Atomic-ish write mirroring the canonical writer's privacy posture (0600). */
function writeDecisionRouterConfig(config, env = process.env) {
	if (!isValidDecisionConfig(config)) throw new TypeError("Refusing to persist an invalid decision-router configuration");
	const path = decisionRouterConfigPath(env);
	mkdirSync(dirname(path), {
		recursive: true,
		mode: 448
	});
	const temp = `${path}.tui.tmp`;
	writeFileSync(temp, serializeDecisionConfig(config), { mode: 384 });
	renameSync(temp, path);
	chmodSync(path, 384);
}
const DECISION_SELECTION_CYCLE = Object.freeze([
	"local",
	"auto",
	"explicit"
]);
const DECISION_DRAFT_ORDER = Object.freeze({
	"decision.selection.mode": 1,
	"decision.selection.target": 2,
	"decision.consent": 3,
	"decision.enabled": 4
});
/**
* Order staged settings so `decision.selection.*` and `decision.consent` are
* always applied BEFORE `decision.enabled` (and selection updates before
* consent, so D9 consent revocation never undoes a consent granted in the same
* Ctrl+S save). Non-decision keys keep their original relative order.
*/
function orderDecisionDraft(draft) {
	const nonDecision = [];
	const decision = [];
	for (const entry of Object.entries(draft)) if (Object.hasOwn(DECISION_DRAFT_ORDER, entry[0]) || entry[0].startsWith("decision.route.")) decision.push(entry);
	else nonDecision.push(entry);
	const orderOf = (key) => key.startsWith("decision.route.") ? 2 : DECISION_DRAFT_ORDER[key] ?? 99;
	decision.sort((a, b) => orderOf(a[0]) - orderOf(b[0]));
	return Object.fromEntries([...nonDecision, ...decision]);
}
/** Stage a selection/consent row into a config copy; unknown or invalid rows are no-ops. */
function applyDecisionRow(config, id, value) {
	const next = {
		...config,
		selection: { ...config.selection },
		enabled_candidates: [...config.enabled_candidates],
		routes: { ...config.routes }
	};
	switch (id) {
		case "decision.selection.mode": {
			const mode = value;
			if (mode !== "local" && mode !== "auto" && mode !== "explicit") return config;
			if (mode === "local") {
				next.selection = { mode: "local" };
				next.enabled_candidates = [];
				if (Object.keys(next.routes).length === 0 || !sameSelection(next.selection, config.selection)) next.egress_consent = false;
				return next;
			}
			if (mode === "auto") {
				next.selection = { mode: "auto" };
				if (!sameSelection(next.selection, config.selection)) next.egress_consent = false;
				return next;
			}
			const fallbackProvider = DECISION_KNOWN_PROVIDERS[0] ?? "openrouter-jev";
			const fallbackModel = DECISION_KNOWN_MODELS[fallbackProvider] ?? "typesafe/jev-1.16";
			const existingExplicit = config.selection.mode === "explicit" && isKnownDecisionRouterCandidate(config.selection) ? {
				provider: config.selection.provider,
				model: config.selection.model
			} : void 0;
			const firstCandidate = config.enabled_candidates.find(isKnownDecisionRouterCandidate);
			const chosen = existingExplicit ?? firstCandidate ?? {
				provider: fallbackProvider,
				model: fallbackModel
			};
			next.selection = {
				mode: "explicit",
				provider: chosen.provider,
				model: chosen.model
			};
			if (!next.enabled_candidates.some((candidate) => candidate.provider === chosen.provider && candidate.model === chosen.model)) next.enabled_candidates = [{
				provider: chosen.provider,
				model: chosen.model
			}];
			if (!sameSelection(next.selection, config.selection)) next.egress_consent = false;
			return next;
		}
		case "decision.selection.target": {
			const separator = value.indexOf("/");
			if (separator <= 0) return config;
			const provider = value.slice(0, separator);
			const model = value.slice(separator + 1);
			if (!DECISION_KNOWN_PROVIDERS.includes(provider)) return config;
			if (!isValidDecisionRouterModelId(model)) return config;
			next.selection = {
				mode: "explicit",
				provider,
				model
			};
			next.enabled_candidates = [{
				provider,
				model
			}];
			if (!sameSelection(next.selection, config.selection)) next.egress_consent = false;
			return next;
		}
		case "decision.consent": {
			if (value !== "granted" && value !== "not granted") return config;
			const granted = value === "granted";
			if (granted && config.selection.mode === "local" && Object.keys(config.routes).length === 0) return config;
			next.egress_consent = granted;
			return next;
		}
		default:
			if (id.startsWith("decision.route.")) {
				const decisionType = id.slice(15);
				if (!DECISION_TYPES.includes(decisionType)) return config;
				const previous = config.routes[decisionType];
				if (value === "inherit" || value === "none" || value === "") {
					if (previous === void 0) return config;
					const nextRoutes = { ...config.routes };
					delete nextRoutes[decisionType];
					next.routes = nextRoutes;
					next.egress_consent = false;
					return next;
				}
				if (value === "local" || value === "auto") {
					const replacement = { mode: value };
					if (previous !== void 0 && sameSelection(previous, replacement)) return config;
					next.routes = {
						...config.routes,
						[decisionType]: replacement
					};
					next.egress_consent = false;
					return next;
				}
				const separator = value.indexOf("/");
				if (separator <= 0) return config;
				const provider = value.slice(0, separator);
				const model = value.slice(separator + 1);
				if (!DECISION_KNOWN_PROVIDERS.includes(provider)) return config;
				if (!isValidDecisionRouterModelId(model)) return config;
				const replacement = {
					mode: "explicit",
					provider,
					model
				};
				if (previous !== void 0 && sameSelection(previous, replacement)) return config;
				next.routes = {
					...config.routes,
					[decisionType]: replacement
				};
				next.egress_consent = false;
				return next;
			}
			return config;
	}
}
/** Provider ids as they appear in the host auth store / config providers. */
const PROVIDER_AUTH_NAMES = Object.freeze({
	"openrouter-jev": Object.freeze(["openrouter"]),
	"opencode-go-jev": Object.freeze(["opencode-go", "opencode"]),
	"opencode-console-jev": Object.freeze(["opencode-console", "opencode"])
});
/**
* TWO recognition forms (field feedback beta.6: keys registered via
* `opencode auth login` showed MISSING because only env vars were checked):
* env var set → 'env'; provider present in the host auth store → 'auth
* store'; provider entry in opencode.json providers → 'config'. Values are
* NEVER read — existence only.
*/
function credentialStatus(provider, env, authProviders, configProviders) {
	const credential = DECISION_PROVIDER_CREDENTIALS[provider];
	if (credential?.env !== void 0 && env[credential.env]) return "env";
	for (const name of PROVIDER_AUTH_NAMES[provider] ?? []) if (authProviders.has(name)) return "auth store";
	for (const name of PROVIDER_AUTH_NAMES[provider] ?? []) if (configProviders.has(name)) return "config";
	return "missing";
}
function buildDecisionTab(read, env = process.env, authProviders = /* @__PURE__ */ new Set(), configProviders = /* @__PURE__ */ new Set(), languagePref) {
	const isPt = languagePref === "pt-BR";
	const { config, corrupt } = read;
	const rows = [{
		id: "decision.enabled",
		name: isPt ? "Assistente Jev" : "Jev Assistant",
		value: config.enabled ? "enabled" : "disabled",
		...corrupt ? {} : { cycle: DECISION_ENABLED_CYCLE },
		note: corrupt ? isPt ? "config inválida — runtime fail-closes; repare via `decision-router setup-model`" : "config unreadable/invalid — runtime fail-closes; repair via `decision-router setup-model`" : isPt ? "aplica em tempo real — arbitragem de decisões relida a cada chamada" : "applies live — the runtime re-reads this on every gated call"
	}, {
		id: "decision.selection.mode",
		name: isPt ? "Modo de Operação" : "Operation Mode",
		value: config.selection.mode,
		...corrupt ? {} : { cycle: DECISION_SELECTION_CYCLE },
		note: isPt ? "local = no seu PC (grátis); auto/explícito = modelo nuvem (OpenRouter)" : "local routes on-device; auto/explicit pick a remote decision model"
	}];
	const explicitTarget = config.selection.provider ? `${config.selection.provider}/${config.selection.model ?? ""}` : DECISION_TARGET_CYCLE[0] ?? "openrouter-jev/typesafe/jev-1.16";
	const targetCycle = config.selection.provider && config.selection.model && DECISION_KNOWN_PROVIDERS.includes(config.selection.provider) && isValidDecisionRouterModelId(config.selection.model) && !DECISION_TARGET_CYCLE.includes(explicitTarget) ? [explicitTarget, ...DECISION_TARGET_CYCLE] : DECISION_TARGET_CYCLE;
	rows.push({
		id: "decision.selection.target",
		name: isPt ? "Modelo de Decisão" : "Decision Model",
		value: config.selection.mode === "local" ? config.selection.provider ? `${config.selection.provider}/${config.selection.model ?? ""}` : "local (on-device)" : explicitTarget,
		...corrupt ? {} : { cycle: targetCycle },
		note: isPt ? config.selection.mode === "local" ? "ciclar seleciona modelo remoto e ativa modo explícito" : "provedor/modelo ativo — define candidato para arbitragem" : config.selection.mode === "local" ? "cycle to select a remote model and activate explicit mode" : "provider/model — sets the candidate list"
	});
	if ((config.enabled_candidates?.length ?? 0) > 0) rows.push({
		id: "decision.candidates",
		name: isPt ? "Candidatos ativos" : "Candidates",
		value: String(config.enabled_candidates.length),
		note: config.egress_consent ? config.enabled_candidates.map((candidate) => `${candidate.provider}/${candidate.model}`).join(", ") : isPt ? "egress consent NÃO concedido — rotas remotas bloqueadas" : "egress consent NOT granted — remote routes fail closed"
	});
	rows.push({
		id: "decision.consent",
		name: isPt ? "Acesso à Nuvem" : "Cloud API Access",
		value: config.egress_consent ? "granted" : "not granted",
		...corrupt ? {} : { cycle: DECISION_CONSENT_CYCLE },
		note: isPt ? config.egress_consent ? "granted = rotas remotas podem consultar gateway de API (com teto de custo)" : "not granted = chamadas remotas bloqueadas; requer granted para nuvem" : config.egress_consent ? "granted = remote decision routes may call their gateway (budget-capped)" : "not granted = remote routes fail closed; grant to allow cloud calls"
	});
	const routeRows = DECISION_TYPES.map((decisionType) => {
		const route = config.routes?.[decisionType];
		const value = route === void 0 ? DECISION_ROUTE_NONE : route.mode === "explicit" ? `${route.provider ?? ""}/${route.model ?? ""}` : route.mode;
		const cycle = value !== "inherit" && !DECISION_ROUTE_CYCLE.includes(value) ? [value, ...DECISION_ROUTE_CYCLE] : DECISION_ROUTE_CYCLE;
		return {
			id: `decision.route.${decisionType}`,
			name: decisionType,
			value,
			...corrupt ? {} : { cycle },
			note: isPt ? "inherit = usa seleção global · alterar revoga egress consent (D9)" : "inherit = use global selection · changing revokes egress consent (D9)"
		};
	});
	return {
		id: "decision",
		title: isPt ? "Decisão" : "Decision",
		groups: [
			{
				title: isPt ? "Assistente de Decisão (Jev)" : "Decision Assistant (Jev)",
				rows
			},
			{
				title: isPt ? "Rotas por Tipo (schema v3)" : "Per-type Routes (schema v3)",
				rows: routeRows
			},
			{
				title: isPt ? "Credenciais (status apenas — valores nunca gravados na janela)" : "Credentials (status only — values never enter the window)",
				rows: DECISION_KNOWN_PROVIDERS.map((provider) => {
					const status = credentialStatus(provider, env, authProviders, configProviders);
					const credential = DECISION_PROVIDER_CREDENTIALS[provider] ?? { note: "" };
					return {
						id: `decision.key.${provider}`,
						name: provider,
						value: status === "missing" ? "MISSING" : status,
						note: isPt ? credential.notePt ?? credential.note : credential.note
					};
				})
			}
		]
	};
}
// src/update-notice.ts
/**
* Update notifier core (TUI-local copy — the bundle must stay self-contained,
* same precedent as cost-data.ts/model-pricing.ts).
*
* Pin + notify, never silent auto-update: one notice per newer version,
* TTL-cached, offline-safe, and a stable install is never advertised a beta
* (the update guard owns that crossing). docs/design/2.0-settings-and-install.md
*/
const UPDATE_CHECK_TTL_MS = 216e5;
const isBetaOrRc = (version) => /-(?:beta|rc)\.\d+$/.test(String(version).trim());
/** True when `latestVersion` is strictly newer and compatible with `currentVersion` channel. */
function isNewerUpdateAvailable(currentVersion, latestVersion) {
	const current = String(currentVersion).trim();
	const latest = String(latestVersion).trim();
	if (!current || !latest) return false;
	if (!isBetaOrRc(current) && isBetaOrRc(latest)) return false;
	return comparePantheonVersions(latest, current) > 0;
}
/** Package specifier matching the running release line (`@beta` on prereleases). */
function packageSpecForVersion(version) {
	return isBetaOrRc(version) ? "pantheon-opencode@beta" : "pantheon-opencode";
}
/** Format a bilingual toast title + message for a newly discovered update. */
function formatUpdateToast(currentVersion, latestVersion, isPt = false) {
	const spec = packageSpecForVersion(currentVersion);
	if (isPt) return {
		title: `Pantheon v${latestVersion} disponível`,
		message: `Atualize em /pantheon-settings (Atualizações) ou \`opencode plugin update ${spec}\``
	};
	return {
		title: `Pantheon v${latestVersion} available`,
		message: `Update in /pantheon-settings (Updates) or \`opencode plugin update ${spec}\``
	};
}
/** Compact persistent badge rendered in Home footer and Sidebar header when an update exists. */
function formatUpdateBadge(currentVersion, latestVersion, options = {}) {
	if (!latestVersion || !isNewerUpdateAvailable(currentVersion, latestVersion)) return null;
	const version = latestVersion.trim().replace(/^v/i, "");
	if (options.compact) return `↑ v${version} (/pantheon-settings)`;
	return options.isPt ? `↑ v${version} disponível · /pantheon-settings` : `↑ v${version} available · /pantheon-settings`;
}
/** Resolve cached newer version from persisted check state (no network call needed). */
function resolveCachedAvailableUpdate(currentVersion, state) {
	if (!state) return null;
	const candidate = state.lastKnownLatestVersion ?? state.lastNotifiedVersion;
	if (!candidate) return null;
	return isNewerUpdateAvailable(currentVersion, candidate) ? candidate : null;
}
/** Stamp `lastKnownLatestVersion` onto an `UpdateCheckState` without altering TTL/notice fields. */
function withKnownLatest(state, latestVersion) {
	if (!latestVersion) return state;
	return {
		...state,
		lastKnownLatestVersion: latestVersion
	};
}
let availableUpdateState = null;
const availableUpdateListeners = /* @__PURE__ */ new Set();
function getAvailableUpdateVersion() {
	return availableUpdateState;
}
function setAvailableUpdateVersion(version) {
	const normalized = version && version.trim() !== "" ? version.trim() : null;
	if (normalized === availableUpdateState) return;
	availableUpdateState = normalized;
	for (const listener of availableUpdateListeners) try {
		listener(availableUpdateState);
	} catch {}
}
function subscribeAvailableUpdate(listener) {
	availableUpdateListeners.add(listener);
	return () => {
		availableUpdateListeners.delete(listener);
	};
}
/** Semver-ish compare for X.Y.Z[-(beta|rc).N]; prereleases sort before their release. */
function comparePantheonVersions(left, right) {
	const parse = (version) => {
		const match = String(version).trim().match(/^(\d+)\.(\d+)\.(\d+)(?:-(beta|rc)\.(\d+))?$/);
		if (!match) return null;
		const [, major = "", minor = "", patch = "", stage = "", stageNum = ""] = match;
		const stageRank = stage === "beta" ? 1 : stage === "rc" ? 2 : 3;
		return {
			core: [
				+major,
				+minor,
				+patch
			],
			stageRank,
			stageNum: stage !== "" ? +stageNum : Number.POSITIVE_INFINITY
		};
	};
	const a = parse(left);
	const b = parse(right);
	if (!a || !b) return 0;
	const [aMajor, aMinor, aPatch] = a.core;
	const [bMajor, bMinor, bPatch] = b.core;
	if (aMajor !== bMajor) return aMajor - bMajor;
	if (aMinor !== bMinor) return aMinor - bMinor;
	if (aPatch !== bPatch) return aPatch - bPatch;
	if (a.stageRank !== b.stageRank) return a.stageRank - b.stageRank;
	return a.stageNum - b.stageNum;
}
function pickUpdateNotice(input) {
	const { currentVersion, latestVersion, state = {}, nowMs = Date.now(), isPt = false } = input;
	const ttlMs = input.ttlMs ?? 216e5;
	if (nowMs - (state.lastCheckMs ?? 0) < ttlMs) return null;
	if (state.lastNotifiedVersion === latestVersion) return null;
	if (!isNewerUpdateAvailable(currentVersion, latestVersion)) return null;
	return {
		version: latestVersion,
		message: formatUpdateToast(currentVersion, latestVersion, isPt).message
	};
}
/** The state to persist after a check (notified or not) for the TTL. */
function nextCheckState(previous, notice, nowMs) {
	const lastNotifiedVersion = notice?.version ?? previous.lastNotifiedVersion;
	return {
		lastCheckMs: nowMs,
		...lastNotifiedVersion !== void 0 ? { lastNotifiedVersion } : {}
	};
}
// src/doctor-state.ts
/**
* doctor-state.ts — the Doctor section of the settings window (read-only).
*
* TUI-local replica (the bundle must stay self-contained — the installed copy
* physically lacks the repo tree, so doctor.mjs itself is unreachable). Only
* the FILE-DERIVABLE checks are mirrored here; everything that spawns
* processes, reads the network, or writes (MCP smoke, python validators, git,
* venv pins, --fix quarantines) stays in the CLI and the section says so.
*
* The install-state path mirrors doctor's checkInstallVersionDrift
* (`<config>/opencode/.pantheon/install-state.json`); the Node floor is
* drift-pinned against scripts/node-engine-policy.mjs by
* tests/tui-doctor-state.test.mjs.
*/
/** Drift-pinned against scripts/node-engine-policy.mjs MIN_SUPPORTED_NODE_VERSION. */
const MIN_SUPPORTED_NODE_VERSION = "26.3.0";
function opencodePantheonDir(env = process.env) {
	const xdg = env.XDG_CONFIG_HOME;
	const home = env.HOME ?? "";
	const root = xdg ?? join(home, ".config");
	return join(root, "opencode", ".pantheon");
}
/**
* H2: the installed package version (install-state) vs the running one.
* Fail-open: a missing/unreadable state file means "unknown", not a failure —
* pre-2.0 installs may not have one.
*/
function classifyInstallVersion(runningVersion, env = process.env) {
	let installed = null;
	try {
		const path = join(opencodePantheonDir(env), "install-state.json");
		const raw = JSON.parse(readFileSync(path, "utf8"));
		if (typeof raw?.pantheon_version === "string" && raw.pantheon_version !== "") installed = raw.pantheon_version;
	} catch {
		installed = null;
	}
	if (installed === null) return {
		status: "unknown",
		installed: null
	};
	const compared = comparePantheonVersions(installed, runningVersion);
	if (compared === 0) return {
		status: "ok",
		installed
	};
	return {
		status: compared < 0 ? "older" : "newer",
		installed
	};
}
function isSupportedNodeFloor(version) {
	const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([^+]+))?(?:\+([\w.-]+))?$/.exec(String(version));
	const minimum = /^v?(\d+)\.(\d+)\.(\d+)/.exec(MIN_SUPPORTED_NODE_VERSION);
	if (!match || !minimum) return false;
	const [, major = "", minor = "", patch = "", prerelease = ""] = match;
	if (prerelease !== "") return false;
	const [, minMajor = "0", minMinor = "0", minPatch = "0"] = minimum;
	const currentParts = [
		+major,
		+minor,
		+patch
	];
	const minimumParts = [
		+minMajor,
		+minMinor,
		+minPatch
	];
	for (let index = 0; index < 3; index += 1) {
		const currentPart = currentParts[index] ?? 0;
		const minimumPart = minimumParts[index] ?? 0;
		if (currentPart !== minimumPart) return currentPart > minimumPart;
	}
	return true;
}
/** K: validate both overrides files against the window's registry. */
function classifyOverridesHealth(load) {
	if (load.corruptGlobal) return {
		status: "corrupt",
		unknownIds: []
	};
	const known = new Set(SETTINGS_BEHAVIORS.map((behavior) => behavior.id));
	const unknownIds = Object.keys({
		...load.global,
		...load.project
	}).filter((id) => !known.has(id));
	return {
		status: unknownIds.length > 0 ? "unknown-ids" : "clean",
		unknownIds
	};
}
function classifyDecisionConfigHealth(env = process.env) {
	if (!existsSync(join(env.XDG_CONFIG_HOME ?? join(env.HOME ?? "", ".config"), "pantheon", "decision-router.json"))) return { status: "absent" };
	return readDecisionRouterConfig(env).corrupt ? { status: "corrupt" } : { status: "ok" };
}
const FLAG_ENABLED = /* @__PURE__ */ new Set([
	"1",
	"true",
	"on",
	"yes"
]);
const DEFAULT_EMBEDDING_DIMENSIONS = 1536;
/**
* Read-only, secret-free summary of Semantic Memory opt-in env config.
* Matches `readMemoryEmbeddingConfig` in `src/pantheon/native-memory-tools.ts`,
* without ever reading or returning API key values.
*/
function classifySemanticMemoryConfig(env = process.env) {
	const flag = (env.PANTHEON_MEMORY_EMBEDDINGS ?? "").trim().toLowerCase();
	const consentRaw = (env.PANTHEON_MEMORY_EMBEDDINGS_CONSENT ?? "").trim().toLowerCase();
	const provider = (env.PANTHEON_MEMORY_EMBEDDINGS_PROVIDER ?? "openrouter").trim() === "opencode-go" ? "opencode-go" : "openrouter";
	const model = (env.PANTHEON_MEMORY_EMBEDDINGS_MODEL ?? "").trim() || (provider === "opencode-go" ? "qwen3-embedding-8b" : "qwen/qwen3-embedding-8b");
	const dimsRaw = Number((env.PANTHEON_MEMORY_EMBEDDINGS_DIMS ?? "").trim());
	const dimensions = Number.isInteger(dimsRaw) && dimsRaw > 0 ? dimsRaw : DEFAULT_EMBEDDING_DIMENSIONS;
	return {
		enabled: FLAG_ENABLED.has(flag),
		consent: FLAG_ENABLED.has(consentRaw),
		provider,
		model,
		dimensions
	};
}
function buildDoctorTab(input) {
	const env = input.env ?? process.env;
	const isPt = resolveLanguage(input.languagePref, env) === "pt-BR";
	const rows = [];
	const version = classifyInstallVersion(input.runningVersion, env);
	const hasRunningVersion = typeof input.runningVersion === "string" && input.runningVersion !== "" && input.runningVersion !== "unknown";
	rows.push({
		id: "doctor.version",
		name: isPt ? "Versão instalada" : "Install version",
		value: version.status === "ok" ? isPt ? `v${version.installed} — atual` : `v${version.installed} — matches` : version.status === "older" ? isPt ? `v${version.installed} antiga` : `v${version.installed} older` : version.status === "newer" ? isPt ? `v${version.installed} mais nova` : `v${version.installed} newer` : hasRunningVersion ? isPt ? `v${input.runningVersion} — atual` : `v${input.runningVersion} — current` : isPt ? "desconhecida" : "unknown",
		note: version.status === "older" ? isPt ? "atualize com `opencode plugin update pantheon-opencode`" : "refresh with `opencode plugin update pantheon-opencode`" : version.status === "unknown" ? isPt ? "instalação zero-init (sem install-state.json legado)" : "zero-init install (no legacy install-state.json)" : isPt ? "lido de <config>/opencode/.pantheon/install-state.json" : "read from <config>/opencode/.pantheon/install-state.json"
	});
	const nodeOk = isSupportedNodeFloor(input.nodeVersion);
	rows.push({
		id: "doctor.node",
		name: isPt ? "Runtime Node" : "Node runtime",
		value: input.nodeVersion.replace(/^v/, ""),
		note: nodeOk ? isPt ? `atende ao mínimo >= ${MIN_SUPPORTED_NODE_VERSION}` : `meets the >= ${MIN_SUPPORTED_NODE_VERSION} floor` : isPt ? `abaixo do mínimo >= ${MIN_SUPPORTED_NODE_VERSION} — ferramentas podem recusar` : `below the >= ${MIN_SUPPORTED_NODE_VERSION} floor — tooling may refuse`
	});
	const overrides = classifyOverridesHealth(input.load);
	rows.push({
		id: "doctor.overrides",
		name: isPt ? "Overrides" : "Overrides",
		value: overrides.status === "clean" ? isPt ? "válido" : "valid" : overrides.status === "corrupt" ? isPt ? "ilegível" : "unreadable" : isPt ? `${overrides.unknownIds.length} id(s) desconhecido(s)` : `${overrides.unknownIds.length} unknown id(s)`,
		note: overrides.status === "unknown-ids" ? isPt ? `${overrides.unknownIds.join(", ")} — inofensivo; revise em Configurações -> Atualizações -> Legado e Deriva ou <config>/opencode/pantheon-overrides.json` : `${overrides.unknownIds.join(", ")} — harmless; review in Settings -> Updates -> Legacy & Drift or <config>/opencode/pantheon-overrides.json` : overrides.status === "corrupt" ? isPt ? "gravações bloqueadas até reparar <config>/opencode/pantheon-overrides.json (Configurações -> Atualizações -> Legado e Deriva)" : "writes are refused until <config>/opencode/pantheon-overrides.json is repaired (Settings -> Updates -> Legacy & Drift)" : isPt ? "ambos os arquivos válidos perante o registro de comportamentos" : "both files parse against the behavior registry"
	});
	const decision = classifyDecisionConfigHealth(env);
	rows.push({
		id: "doctor.decision",
		name: isPt ? "Config de decisão" : "Decision config",
		value: decision.status === "ok" ? isPt ? "válido" : "valid" : decision.status === "corrupt" ? isPt ? "corrompido" : "corrupt" : isPt ? "ausente" : "absent",
		note: decision.status === "corrupt" ? isPt ? "runtime desativa por segurança · lido de <config>/pantheon/decision-router.json" : "runtime fail-closes to disabled · read from <config>/pantheon/decision-router.json" : isPt ? "lido de <config>/pantheon/decision-router.json" : "read from <config>/pantheon/decision-router.json"
	});
	const semantic = classifySemanticMemoryConfig(env);
	const memoryRows = [
		{
			id: "doctor.memory.enabled",
			name: isPt ? "Memória semântica" : "Semantic memory",
			value: semantic.enabled ? isPt ? "ativado" : "enabled" : isPt ? "desativado" : "disabled",
			note: isPt ? "opt-in via PANTHEON_MEMORY_EMBEDDINGS (somente leitura)" : "opt-in via PANTHEON_MEMORY_EMBEDDINGS (read-only)"
		},
		{
			id: "doctor.memory.consent",
			name: isPt ? "Consentimento" : "Consent",
			value: semantic.consent ? isPt ? "concedido" : "granted" : isPt ? "não concedido" : "not granted",
			note: isPt ? "PANTHEON_MEMORY_EMBEDDINGS_CONSENT (sem chaves expostas)" : "PANTHEON_MEMORY_EMBEDDINGS_CONSENT (no keys exposed)"
		},
		{
			id: "doctor.memory.provider",
			name: isPt ? "Provedor / modelo" : "Provider / model",
			value: `${semantic.provider}/${semantic.model}`,
			note: isPt ? "PANTHEON_MEMORY_EMBEDDINGS_PROVIDER & _MODEL" : "PANTHEON_MEMORY_EMBEDDINGS_PROVIDER & _MODEL"
		},
		{
			id: "doctor.memory.dims",
			name: isPt ? "Dimensões" : "Dimensions",
			value: String(semantic.dimensions),
			note: isPt ? "PANTHEON_MEMORY_EMBEDDINGS_DIMS" : "PANTHEON_MEMORY_EMBEDDINGS_DIMS"
		}
	];
	return {
		id: "doctor",
		title: isPt ? "Diagnóstico" : "Doctor",
		groups: [
			{
				title: isPt ? "Saúde (derivada de arquivos)" : "Health (file-derived)",
				rows
			},
			{
				title: isPt ? "Memória Semântica (opt-in, somente leitura)" : "Semantic Memory (opt-in, read-only)",
				rows: memoryRows
			},
			{ rows: [{
				id: "doctor.cli",
				name: isPt ? "Verificação completa" : "Full check",
				value: isPt ? "Configurações -> Atualizações -> Legado e Deriva" : "Settings -> Updates -> Legacy & Drift",
				note: isPt ? "Varre e limpa arquivos/MCPs obsoletos ou purga stores do Pantheon no app" : "Scan & clean obsolete files/MCPs or purge Pantheon stores in-app"
			}] }
		]
	};
}
// src/legacy-audit.ts
/**
* legacy-audit.ts — Self-contained Legacy & Drift Auditor for the TUI Settings panel.
*
* Scans global (~/.config/opencode) and workspace (<project>) scopes for:
*   - Dead V1 hooks/files (pantheon-hooks.*, tiers.json, fastembed_cache, .migration-checkpoint)
*   - Unmigrated legacy stores (memory.db, persistence/{global,project}.db, goals.json)
*   - Redundant copied canonical Pantheon assets shadowed by native plugin transforms
*   - Drifted copied TUI plugins (plugins/pantheon-tui version != running plugin version)
*   - Old configuration backup sidecars (opencode.json.bak*, active-preset.json.bak*)
*
* Always migrates unmigrated legacy context/memory/goals BEFORE deleting obsolete stores,
* and NEVER touches user-created custom agents or custom user skills.
*/
function createSqliteDb(dbPath, options) {
	const { DatabaseSync } = (typeof __require === "function" ? __require : createRequire(import.meta.url))("node:sqlite");
	return options ? new DatabaseSync(dbPath, options) : new DatabaseSync(dbPath);
}
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._:-]{1,128}$/;
const CANONICAL_AGENT_MD_FILES = Object.freeze([
	"aphrodite.md",
	"apollo.md",
	"athena.md",
	"brontes.md",
	"demeter.md",
	"hermes.md",
	"iris.md",
	"themis.md",
	"zeus.md"
]);
const OBSOLETE_AGENT_MD_FILES = Object.freeze([
	"artemis.md",
	"gaia.md",
	"hephaestus.md",
	"mnemosyne.md",
	"nyx.md",
	"prometheus.md",
	"talos.md"
]);
const CANONICAL_COMMAND_MD_FILES = Object.freeze([
	"pantheon.md",
	"pantheon-audit.md",
	"pantheon-deepwork.md",
	"pantheon-focus.md",
	"pantheon-forge.md",
	"pantheon-model.md",
	"pantheon-optimize.md",
	"pantheon-teamwork.md",
	"pantheon-vision.md"
]);
const OBSOLETE_COMMAND_MD_FILES = Object.freeze([]);
const CANONICAL_SKILL_IDS = Object.freeze([
	"agent-coordination",
	"agent-forge",
	"artifact-management",
	"auto-continue",
	"clonedeps",
	"code-review-checklist",
	"codemap",
	"context-compression",
	"council-agora",
	"fast-path-execution",
	"git-workflow-and-versioning",
	"incremental-implementation",
	"instruction-forge",
	"loop-engineering",
	"memory-bank",
	"prompt-refinery",
	"reflect",
	"security-hardening",
	"session-goal",
	"simplify",
	"spec-driven-development",
	"tdd-with-agents",
	"test-slicing",
	"verification-planning",
	"visual-review-pipeline",
	"worktrees"
]);
const LEGACY_INSTRUCTION_FILES = Object.freeze([
	"zeus-execution-rules.instructions.md",
	"zeus-orchestration.instructions.md",
	"zeus-workflow.instructions.md"
]);
const PANTHEON_LEGACY_MCP_NAMES = /* @__PURE__ */ new Set([
	"pantheon-resources",
	"pantheon-code-mode",
	"pantheon-memory",
	"pantheon-persistence",
	"pantheon-vision"
]);
const LEGACY_PYTHON_MCP_SCRIPTS = /* @__PURE__ */ new Set([
	"mcp_resources.py",
	"mcp_resources_server.py",
	"code_mode.py",
	"code_mode_server.py",
	"memory_mcp.py",
	"memory_mcp_server.py",
	"mcp_persistence.py",
	"mcp_persistence_server.py",
	"pantheon_vision.py",
	"pantheon_vision_server.py"
]);
const LEGACY_PYTHON_RUNTIME_SCRIPTS = Object.freeze([
	...LEGACY_PYTHON_MCP_SCRIPTS,
	"_pantheon_paths.py",
	"eval_store.py",
	"mcp_codemap_module.py",
	"themis_heuristic_scan.py",
	"scrub-secrets.py"
]);
function isPlainRecord(value) {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function stripJsonCommentsAndTrailingCommas(raw) {
	let out = "";
	let inString = false;
	let escaped = false;
	for (let i = 0; i < raw.length; i += 1) {
		const ch = raw[i];
		if (inString) {
			out += ch;
			if (escaped) escaped = false;
			else if (ch === "\\") escaped = true;
			else if (ch === "\"") inString = false;
			continue;
		}
		if (ch === "\"") {
			inString = true;
			out += ch;
			continue;
		}
		if (ch === "/" && raw[i + 1] === "/") {
			while (i < raw.length && raw[i] !== "\n") i += 1;
			if (i < raw.length) out += "\n";
			continue;
		}
		if (ch === "/" && raw[i + 1] === "*") {
			i += 2;
			while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i += 1;
			i += 1;
			continue;
		}
		out += ch;
	}
	return out.replace(/,\s*([}\]])/g, "$1");
}
function isPantheonMcpServer(name, entry) {
	if (PANTHEON_LEGACY_MCP_NAMES.has(name)) return true;
	if (!isPlainRecord(entry)) return false;
	return [
		"managed-by",
		"managedBy",
		"owner"
	].some((k) => typeof entry[k] === "string" && /^pantheon(?:-|$)/i.test(String(entry[k])));
}
function isLegacyOrBrokenPantheonMcp(name, entry, configDir) {
	if (!isPantheonMcpServer(name, entry) || !isPlainRecord(entry)) return {
		remove: false,
		isPython: false
	};
	const cmdList = Array.isArray(entry.command) ? entry.command.filter((x) => typeof x === "string") : typeof entry.command === "string" ? [entry.command] : [];
	const argList = Array.isArray(entry.args) ? entry.args.filter((x) => typeof x === "string") : [];
	const parts = [...cmdList, ...argList];
	const isPythonScript = parts.some((p) => LEGACY_PYTHON_MCP_SCRIPTS.has(basename(p.replaceAll("\\", "/"))));
	const exe = parts[0];
	const isPythonBin = typeof exe === "string" && /(?:^|[\\/])python(?:\d+(?:\.\d+)*)?(?:\.exe)?$/i.test(exe);
	const isVenvPath = parts.some((p) => /(?:^|[\\/])\.venv(?:[\\/]|$)/.test(p));
	const isPython = isPythonScript || isPythonBin || isVenvPath;
	const cwd = typeof entry.cwd === "string" && entry.cwd.trim() !== "" ? resolve(configDir, entry.cwd) : configDir;
	const hasMissingExe = typeof exe === "string" && (exe.includes("/") || exe.includes("\\")) && !existsSync(isAbsolute(exe) ? exe : resolve(cwd, exe));
	const hasMissingScript = parts.slice(1).some((p) => {
		if (!/\.(?:py|mjs|js|ts)$/i.test(p) || p.startsWith("-")) return false;
		return !existsSync(isAbsolute(p) ? p : resolve(cwd, p));
	});
	const isBrokenLocal = (entry.type === "local" || entry.type === "stdio" || entry.type === void 0) && (hasMissingExe || hasMissingScript);
	return {
		remove: isPython || isBrokenLocal,
		isPython
	};
}
const MIN_SUPPORTED_AUDIT_VERSION = [
	2,
	3,
	0
];
function isBelowMinAuditVersion(spec) {
	const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(spec ?? "").trim());
	if (!match) return false;
	const parts = [
		Number(match[1]),
		Number(match[2]),
		Number(match[3])
	];
	for (let i = 0; i < 3; i += 1) {
		const a = parts[i] ?? 0;
		const b = MIN_SUPPORTED_AUDIT_VERSION[i] ?? 0;
		if (a !== b) return a < b;
	}
	return false;
}
function stripAuditNegation(ref) {
	return ref.startsWith("!") ? ref.slice(1).trim() : ref.trim();
}
function parseAuditPantheonSpec(ref) {
	const norm = stripAuditNegation(ref).replaceAll("\\", "/");
	const pkgMatch = /^(pantheon-opencode(?:\/(plugin|tui))?)(?:@([^\s/]+))?$/i.exec(norm);
	if (pkgMatch) return {
		kind: "package",
		base: (pkgMatch[1] ?? "").toLowerCase(),
		spec: pkgMatch[3] ?? null
	};
	const tuiMatch = /^(pantheon-tui)(?:@([^\s/]+))?$/i.exec(norm);
	if (tuiMatch) return {
		kind: "legacy-tui",
		base: "pantheon-tui",
		spec: tuiMatch[2] ?? null
	};
	if (/^npx(?:\s+-y)?\s+pantheon-(?:tui|opencode)(?:@\S+)?$/i.test(norm) || /^npx:pantheon-(?:tui|opencode)(?:@\S+)?$/i.test(norm) || /(?:^|\/)\.npm\/_npx\/[^/]+\/node_modules\/pantheon-(?:tui|opencode)(?:\/|$)/i.test(norm)) return {
		kind: "npx",
		base: norm,
		spec: null
	};
	if (/^plugins\/pantheon-tui(?:\/.*)?$/i.test(norm) || /(?:^|\/)plugins\/pantheon-tui(?:\/dist\/tui\.(?:js|tsx))?$/i.test(norm)) return {
		kind: "copied-tui",
		base: norm,
		spec: null
	};
	return null;
}
function isStaleAuditSpec(spec) {
	if (!spec) return false;
	const normalized = spec.trim().toLowerCase();
	return normalized === "next" || isBelowMinAuditVersion(normalized);
}
function getAuditPluginRef(entry) {
	if (typeof entry === "string") return entry;
	if (isPlainRecord(entry) && typeof entry.package === "string") return entry.package;
	return null;
}
function isAuditPantheonPluginRef(ref) {
	if (!ref) return false;
	if (parseAuditPantheonSpec(ref)) return true;
	const norm = stripAuditNegation(ref).replaceAll("\\", "/");
	return /pantheon-hooks(?:\.(?:ts|js|mjs))?$/i.test(norm) || /(?:^|\/)src\/plugin\.ts$/i.test(norm) || /(?:^|\/)pantheon-opencode\/src\/plugin$/i.test(norm);
}
function classifyAuditPluginEntry(entry, configDir, singularKey, hasNpmNativePlugin, unpinnedBases, plannedReplacements) {
	const ref = getAuditPluginRef(entry);
	if (!ref || !isAuditPantheonPluginRef(ref)) return null;
	if (singularKey) return { action: "remove" };
	const norm = stripAuditNegation(ref).replaceAll("\\", "/");
	if (/pantheon-hooks(?:\.(?:ts|js|mjs))?$/i.test(norm)) return { action: "remove" };
	if (/(?:^|\/)src\/plugin\.ts$/i.test(norm)) return { action: "remove" };
	const parsed = parseAuditPantheonSpec(ref);
	if (parsed?.kind === "npx" || parsed?.kind === "legacy-tui" || parsed?.kind === "copied-tui") return { action: "remove" };
	if (parsed?.kind === "package") {
		if (isStaleAuditSpec(parsed.spec)) {
			const targetBase = parsed.base === "pantheon-opencode/tui" ? "pantheon-opencode/tui" : "pantheon-opencode";
			if (unpinnedBases.has(targetBase) || targetBase === "pantheon-opencode" && unpinnedBases.has("pantheon-opencode/plugin") || plannedReplacements.has(targetBase)) return { action: "remove" };
			plannedReplacements.add(targetBase);
			return {
				action: "replace",
				replacement: targetBase
			};
		}
		return null;
	}
	if (norm.startsWith("/") || norm.startsWith(".") || norm.includes("/")) {
		const targetPath = isAbsolute(ref) ? ref : resolve(configDir, ref);
		if (!existsSync(targetPath)) return { action: "remove" };
		if (norm.includes("/_npx/")) {
			if (hasNpmNativePlugin || unpinnedBases.has("pantheon-opencode") || unpinnedBases.has("pantheon-opencode/plugin") || plannedReplacements.has("pantheon-opencode")) return { action: "remove" };
			plannedReplacements.add("pantheon-opencode");
			return {
				action: "replace",
				replacement: "pantheon-opencode"
			};
		}
		if ((hasNpmNativePlugin || plannedReplacements.has("pantheon-opencode")) && norm.endsWith("/src/plugin")) return { action: "remove" };
	}
	return null;
}
function inspectAuditConfigFile(filePath, configDir) {
	if (!existsSync(filePath)) return null;
	try {
		const st = lstatSync(filePath);
		if (st.isSymbolicLink() || !st.isFile()) return null;
		const raw = readFileSync(filePath, "utf8");
		const parsed = JSON.parse(filePath.endsWith(".jsonc") ? stripJsonCommentsAndTrailingCommas(raw) : raw);
		if (!isPlainRecord(parsed)) return null;
		const legacyMcps = [];
		if (basename(filePath) !== "tui.json" && isPlainRecord(parsed.mcp)) {
			const servers = isPlainRecord(parsed.mcp.servers) ? parsed.mcp.servers : null;
			if (servers) {
				for (const [name, entry] of Object.entries(servers)) if (isLegacyOrBrokenPantheonMcp(name, entry, configDir).remove) legacyMcps.push({
					layout: "v2",
					name
				});
			}
			for (const [name, entry] of Object.entries(parsed.mcp)) {
				if (servers && name === "servers") continue;
				if (isLegacyOrBrokenPantheonMcp(name, entry, configDir).remove) legacyMcps.push({
					layout: "v1",
					name
				});
			}
		}
		const plural = Array.isArray(parsed.plugins) ? parsed.plugins : [];
		const unpinnedBases = /* @__PURE__ */ new Set();
		for (const entry of plural) {
			const parsedRef = parseAuditPantheonSpec(getAuditPluginRef(entry) ?? "");
			if (parsedRef?.kind === "package" && !isStaleAuditSpec(parsedRef.spec)) unpinnedBases.add(parsedRef.base);
		}
		const hasNpmNativePlugin = unpinnedBases.has("pantheon-opencode") || unpinnedBases.has("pantheon-opencode/plugin");
		const isTuiCfg = basename(filePath) === "tui.json" || basename(filePath) === "cli.json";
		const legacyPlugins = [];
		const plannedReplacements = /* @__PURE__ */ new Set();
		const classifyTui = (entry) => {
			const ref = getAuditPluginRef(entry);
			if (!ref) return null;
			const cleanRef = stripAuditNegation(ref);
			if (!isAuditPantheonPluginRef(cleanRef)) return null;
			const parsedRef = parseAuditPantheonSpec(cleanRef);
			if (parsedRef?.kind === "copied-tui" || parsedRef?.kind === "legacy-tui" || parsedRef?.kind === "npx") return { action: "remove" };
			if (parsedRef?.kind === "package" && isStaleAuditSpec(parsedRef.spec)) {
				if (hasNpmNativePlugin || unpinnedBases.has("pantheon-opencode/tui")) return { action: "remove" };
				return {
					action: "replace",
					replacement: "pantheon-opencode/tui"
				};
			}
			if (hasNpmNativePlugin || ref.startsWith("!") || !existsSync(resolve(configDir, cleanRef))) return { action: "remove" };
			return null;
		};
		if (Array.isArray(parsed.plugin)) parsed.plugin.forEach((entry, index) => {
			const verdict = isTuiCfg ? classifyTui(entry) : classifyAuditPluginEntry(entry, configDir, true, hasNpmNativePlugin, unpinnedBases, plannedReplacements);
			if (verdict) legacyPlugins.push({
				key: "plugin",
				index,
				...verdict
			});
		});
		if (Array.isArray(parsed.plugins)) parsed.plugins.forEach((entry, index) => {
			const verdict = isTuiCfg ? classifyTui(entry) : classifyAuditPluginEntry(entry, configDir, false, hasNpmNativePlugin, unpinnedBases, plannedReplacements);
			if (verdict) legacyPlugins.push({
				key: "plugins",
				index,
				...verdict
			});
		});
		return {
			filePath,
			raw,
			parsed,
			legacyMcps,
			legacyPlugins
		};
	} catch {
		return null;
	}
}
function cleanAuditConfigFile(filePath, configDir, backupScopeRoot) {
	const inspected = inspectAuditConfigFile(filePath, configDir);
	if (!inspected || inspected.legacyMcps.length === 0 && inspected.legacyPlugins.length === 0) return;
	const cfg = structuredClone(inspected.parsed);
	if (isPlainRecord(cfg.mcp)) {
		const mcpObj = cfg.mcp;
		for (const item of inspected.legacyMcps) if (item.layout === "v2" && isPlainRecord(mcpObj.servers)) delete mcpObj.servers[item.name];
		else if (item.layout === "v1") delete mcpObj[item.name];
		if (isPlainRecord(mcpObj.servers) && Object.keys(mcpObj.servers).length === 0) delete mcpObj.servers;
		if (Object.keys(mcpObj).length === 0) delete cfg.mcp;
	}
	for (const key of ["plugin", "plugins"]) {
		if (!Array.isArray(cfg[key])) continue;
		const actions = new Map(inspected.legacyPlugins.filter((p) => p.key === key).map((p) => [p.index, p]));
		if (actions.size === 0) continue;
		const updated = [];
		cfg[key].forEach((entry, i) => {
			const verdict = actions.get(i);
			if (!verdict) {
				updated.push(entry);
				return;
			}
			if (verdict.action === "replace" && verdict.replacement) updated.push(isPlainRecord(entry) ? {
				...entry,
				package: verdict.replacement
			} : verdict.replacement);
		});
		cfg[key] = updated;
		if (cfg[key].length === 0 && (key === "plugin" || basename(filePath) === "tui.json" || basename(filePath) === "cli.json")) delete cfg[key];
	}
	const next = `${JSON.stringify(cfg, null, 2)}\n`;
	if (next === inspected.raw) return;
	try {
		const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
		const bdir = join(backupScopeRoot, ".pantheon", "backups", `legacy-migration-${stamp}`);
		mkdirSync(bdir, {
			recursive: true,
			mode: 448
		});
		chmodSync(bdir, 448);
		const bfile = join(bdir, basename(filePath));
		writeFileSync(bfile, inspected.raw, {
			encoding: "utf8",
			mode: 384
		});
		chmodSync(bfile, 384);
	} catch {}
	if ((basename(filePath) === "tui.json" || basename(filePath) === "cli.json") && Object.keys(cfg).length === 0) {
		rmSync(filePath, { force: true });
		return;
	}
	const st = lstatSync(filePath);
	const tmpPath = `${filePath}.tmp-${process.pid}`;
	writeFileSync(tmpPath, next, {
		encoding: "utf8",
		mode: st.mode & 511
	});
	renameSync(tmpPath, filePath);
}
function resolveAuditCacheDir(env = process.env) {
	if (env.NODE_TEST_CONTEXT) return void 0;
	if (env.XDG_CACHE_HOME?.trim()) return join(resolve(env.XDG_CACHE_HOME.trim()), "opencode", "npm");
	const home = env.HOME?.trim();
	return home ? join(resolve(home), ".cache", "opencode", "npm") : void 0;
}
function readCachedPackageVersion(candidateDir) {
	for (const manifest of [join(candidateDir, "node_modules", "pantheon-opencode", "package.json"), join(candidateDir, "package.json")]) try {
		if (!existsSync(manifest)) continue;
		const parsed = JSON.parse(readFileSync(manifest, "utf8"));
		if (typeof parsed.version === "string" && parsed.version.trim() !== "") return parsed.version.trim();
	} catch {}
	return null;
}
function isUnderPath(parentDir, targetPath) {
	try {
		const parentReal = realpathSync(parentDir);
		const targetReal = realpathSync(targetPath);
		return targetReal === parentReal || targetReal.startsWith(`${parentReal}/`);
	} catch {
		return false;
	}
}
function collectCacheAudit(cacheNpmDir, options) {
	const items = [];
	if (!existsSync(cacheNpmDir) || cacheNpmDir === "/") return items;
	const activeBundlePath = options.activeBundlePath ?? "";
	const runningVersion = options.runningVersion ? String(options.runningVersion).trim() : "";
	const runningIsStable = runningVersion !== "" && !/-(?:beta|rc)\./i.test(runningVersion);
	const seen = /* @__PURE__ */ new Set();
	const pushCacheItem = (targetPath, reason) => {
		const resolved = resolve(targetPath);
		if (seen.has(resolved) || !existsSync(resolved)) return;
		if (activeBundlePath && isUnderPath(resolved, activeBundlePath)) return;
		seen.add(resolved);
		items.push({
			path: resolved,
			scope: "global",
			category: "drift",
			reason,
			bytes: measurePathBytes(resolved)
		});
	};
	let channelEntries = [];
	try {
		channelEntries = readdirSync(cacheNpmDir, { withFileTypes: true });
	} catch {
		return items;
	}
	for (const entry of channelEntries) {
		if (!entry.isDirectory()) continue;
		if (entry.name !== "pantheon-opencode" && !entry.name.startsWith("pantheon-opencode@")) continue;
		const channelDir = join(cacheNpmDir, entry.name);
		if (runningIsStable && entry.name === "pantheon-opencode@beta") {
			pushCacheItem(channelDir, "Stale @beta plugin cache coexisting with stable install");
			continue;
		}
		if (entry.name.startsWith("pantheon-opencode@")) {
			const spec = entry.name.slice(18).trim().toLowerCase();
			if (spec === "next" || isBelowMinAuditVersion(spec)) {
				pushCacheItem(channelDir, `Stale legacy plugin cache (${entry.name})`);
				continue;
			}
		}
		try {
			const revisions = readdirSync(channelDir, { withFileTypes: true }).filter((sub) => sub.isDirectory() && sub.name !== "node_modules" && !sub.name.startsWith(".")).map((sub) => {
				const full = join(channelDir, sub.name);
				let mtime = 0;
				try {
					mtime = statSync(full).mtimeMs;
				} catch {}
				return {
					path: full,
					mtime,
					active: Boolean(activeBundlePath && isUnderPath(full, activeBundlePath))
				};
			});
			if (revisions.length > 1) {
				revisions.sort((a, b) => Number(b.active) - Number(a.active) || b.mtime - a.mtime);
				for (const stale of revisions.slice(1)) {
					const ver = readCachedPackageVersion(stale.path);
					pushCacheItem(stale.path, ver ? `Stale cached Pantheon plugin revision (v${ver})` : "Stale cached Pantheon plugin revision");
				}
			}
		} catch {}
	}
	return items;
}
function resolveAuditGlobalDir(env = process.env) {
	if (env.PANTHEON_HOME?.trim()) return resolve(env.PANTHEON_HOME.trim());
	if (env.XDG_CONFIG_HOME?.trim()) return join(resolve(env.XDG_CONFIG_HOME.trim()), "opencode");
	if (env.NODE_TEST_CONTEXT) return void 0;
	const home = env.HOME?.trim();
	return home ? join(resolve(home), ".config", "opencode") : void 0;
}
function formatBytes(bytes) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / 1048576).toFixed(2)} MB`;
}
function toSafeSegment(raw, fallback = "default") {
	const str = String(raw ?? "").trim().replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 128);
	if (!str || str === "." || str === ".." || !SAFE_SEGMENT_RE.test(str)) return fallback;
	return str;
}
function measurePathBytes(targetPath, depth = 0) {
	if (depth > 8) return 0;
	try {
		const st = statSync(targetPath);
		if (st.isFile()) return st.size;
		if (!st.isDirectory()) return 0;
		let total = 0;
		for (const entry of readdirSync(targetPath, { withFileTypes: true })) total += measurePathBytes(join(targetPath, entry.name), depth + 1);
		return total;
	} catch {
		return 0;
	}
}
function samePath(a, b) {
	if (resolve(a) === resolve(b)) return true;
	if (!existsSync(a) || !existsSync(b)) return false;
	try {
		return realpathSync(a) === realpathSync(b);
	} catch {
		return false;
	}
}
function isConfinedWithin(rootDir, targetPath) {
	try {
		const realRoot = realpathSync(rootDir);
		const parentReal = realpathSync(dirname(targetPath));
		return parentReal === realRoot || parentReal.startsWith(`${realRoot}/`);
	} catch {
		return false;
	}
}
function countTableRows(db, tableName) {
	try {
		const row = db.prepare(`SELECT count(*) AS cnt FROM "${tableName.replace(/"/g, "\"\"")}"`).get();
		return Number(row?.cnt ?? 0);
	} catch {
		return 0;
	}
}
function tableExists(db, name) {
	try {
		const row = db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name = ?").get(name);
		return Boolean(row?.name);
	} catch {
		return false;
	}
}
function collectScopeAudit(scope, baseRoot, configRoot, options) {
	const items = [];
	const seen = /* @__PURE__ */ new Set();
	let unmigratedStores = 0;
	const addItem = (filePath, category, reason) => {
		const resolved = resolve(filePath);
		if (seen.has(resolved) || !existsSync(resolved)) return;
		seen.add(resolved);
		items.push({
			path: resolved,
			scope,
			category,
			reason,
			bytes: measurePathBytes(resolved)
		});
	};
	for (const hookName of [
		"pantheon-hooks.ts",
		"pantheon-hooks.js",
		"pantheon-hooks.mjs"
	]) addItem(join(configRoot, "plugins", hookName), "hooks", "Obsolete OpenCode V1 hook plugin");
	addItem(join(configRoot, "tiers.json"), "v1Obsolete", "Obsolete V1 model tiers registry");
	addItem(join(baseRoot, "tiers.json"), "v1Obsolete", "Obsolete V1 model tiers registry");
	const configCandidates = /* @__PURE__ */ new Set();
	for (const dir of [baseRoot, configRoot]) for (const fileName of [
		"opencode.json",
		"opencode.jsonc",
		"tui.json"
	]) configCandidates.add(resolve(join(dir, fileName)));
	let removedPythonMcpInConfig = false;
	for (const cfgPath of configCandidates) {
		const inspected = inspectAuditConfigFile(cfgPath, dirname(cfgPath));
		if (!inspected) continue;
		for (const mcp of inspected.legacyMcps) {
			removedPythonMcpInConfig = true;
			items.push({
				path: `${cfgPath}#legacy-mcp:${mcp.name}`,
				scope,
				category: "v1Obsolete",
				reason: `Legacy or broken MCP entry (${mcp.name}) in ${basename(cfgPath)}`,
				bytes: 0
			});
		}
		if (inspected.legacyPlugins.length > 0) items.push({
			path: `${cfgPath}#legacy-plugin`,
			scope,
			category: "hooks",
			reason: `Legacy or broken Pantheon plugin entry in ${basename(cfgPath)}`,
			bytes: 0
		});
	}
	if (!(existsSync(join(configRoot, "src", "mcp", "code_mode.py")) && existsSync(join(configRoot, "package.json"))) && existsSync(configRoot)) {
		const scriptsDir = join(configRoot, "scripts");
		const hasPyScripts = existsSync(scriptsDir) && LEGACY_PYTHON_RUNTIME_SCRIPTS.some((name) => existsSync(join(scriptsDir, name)));
		if (existsSync(scriptsDir)) for (const name of LEGACY_PYTHON_RUNTIME_SCRIPTS) addItem(join(scriptsDir, name), "v1Obsolete", "Obsolete legacy Python MCP script (replaced by native tools / Node MCP)");
		const reqVision = join(configRoot, "requirements-vision.txt");
		addItem(reqVision, "v1Obsolete", "Obsolete Python vision requirements file");
		const configVenv = join(configRoot, ".venv");
		if (existsSync(configVenv) && (hasPyScripts || existsSync(reqVision) || removedPythonMcpInConfig)) addItem(configVenv, "v1Obsolete", "Obsolete Python virtual environment for legacy MCPs");
	}
	const pantheonDir = join(baseRoot, ".pantheon");
	addItem(join(pantheonDir, "fastembed_cache"), "v1Obsolete", "Unused legacy fastembed cache");
	addItem(join(pantheonDir, ".fastembed"), "v1Obsolete", "Unused legacy fastembed cache");
	addItem(join(baseRoot, "fastembed_cache"), "v1Obsolete", "Unused legacy fastembed cache");
	addItem(join(pantheonDir, ".migration-checkpoint"), "v1Obsolete", "Stale migration checkpoint file");
	for (const bakDir of [configRoot, pantheonDir]) {
		if (!existsSync(bakDir)) continue;
		try {
			for (const name of readdirSync(bakDir)) if (name.startsWith("opencode.json.bak") || name.startsWith("active-preset.json.bak")) addItem(join(bakDir, name), "backup", "Old configuration backup sidecar");
		} catch {}
	}
	const legacyFlatMemDb = join(pantheonDir, "memory.db");
	if (existsSync(legacyFlatMemDb)) {
		unmigratedStores += 1;
		addItem(legacyFlatMemDb, "legacyStore", "Unmigrated flat .pantheon/memory.db");
	}
	const canonicalMemDb = join(pantheonDir, "memory", "memory.db");
	if (existsSync(canonicalMemDb)) try {
		const db = createSqliteDb(canonicalMemDb, { readOnly: true });
		const hasLegacyVec = [
			"memories_vec",
			"vec_memories",
			"memory_embeddings",
			"memory_vectors"
		].some((t) => tableExists(db, t));
		db.close();
		if (hasLegacyVec) {
			unmigratedStores += 1;
			items.push({
				path: `${canonicalMemDb}#legacy-vec`,
				scope,
				category: "legacyStore",
				reason: "Legacy vector tables pending cleanup in memory.db",
				bytes: 0
			});
		}
	} catch {}
	for (const dbName of ["global.db", "project.db"]) {
		const persDbPath = join(pantheonDir, "persistence", dbName);
		if (existsSync(persDbPath)) {
			unmigratedStores += 1;
			addItem(persDbPath, "legacyStore", `Unmigrated persistence/${dbName}`);
		}
	}
	const legacyGoalsJson = join(pantheonDir, "goals.json");
	if (existsSync(legacyGoalsJson)) {
		unmigratedStores += 1;
		addItem(legacyGoalsJson, "legacyStore", "Unmigrated legacy goals.json");
	}
	if (options.includeRedundantCopiedAssets !== false) {
		for (const agentFile of CANONICAL_AGENT_MD_FILES) {
			addItem(join(configRoot, "agents", agentFile), "redundantAsset", "Canonical Pantheon agent copy shadowed by native plugin transform");
			addItem(join(configRoot, "agent", agentFile), "redundantAsset", "Legacy singular agent copy shadowed by native plugin transform");
			addItem(join(configRoot, "prompts", agentFile), "redundantAsset", "Legacy prompt template copy provided in package");
		}
		for (const agentFile of OBSOLETE_AGENT_MD_FILES) {
			addItem(join(configRoot, "agents", agentFile), "v1Obsolete", "V1-only Pantheon agent removed from the roster");
			addItem(join(configRoot, "agent", agentFile), "v1Obsolete", "V1-only Pantheon agent removed from the roster");
			addItem(join(configRoot, "prompts", agentFile), "v1Obsolete", "V1-only Pantheon agent prompt removed from the roster");
		}
		for (const cmdFile of CANONICAL_COMMAND_MD_FILES) {
			addItem(join(configRoot, "commands", cmdFile), "redundantAsset", "Canonical Pantheon command copy shadowed by native plugin transform");
			addItem(join(configRoot, "command", cmdFile), "redundantAsset", "Legacy singular command directory copy");
		}
		for (const cmdFile of OBSOLETE_COMMAND_MD_FILES) {
			addItem(join(configRoot, "commands", cmdFile), "v1Obsolete", "Legacy Pantheon command removed from the server transform");
			addItem(join(configRoot, "command", cmdFile), "v1Obsolete", "Legacy Pantheon command removed from the server transform");
		}
		for (const instr of LEGACY_INSTRUCTION_FILES) addItem(join(configRoot, "instructions", instr), "redundantAsset", "Legacy instruction file superseded by AGENTS.global.md");
		if (!(existsSync(join(configRoot, "src", "mcp", "code_mode.py")) && existsSync(join(configRoot, "package.json")))) {
			const globalAgentsCopy = join(configRoot, "AGENTS.global.md");
			if (existsSync(globalAgentsCopy)) try {
				const st = lstatSync(globalAgentsCopy);
				if (!st.isSymbolicLink() && st.isFile() && /<!--\s*pantheon:generated:begin|Pantheon Agent System/i.test(readFileSync(globalAgentsCopy, "utf8"))) addItem(globalAgentsCopy, "redundantAsset", "Copied AGENTS.global.md superseded by native reference transform");
			} catch {}
			const agentsCopy = join(configRoot, "AGENTS.md");
			if (existsSync(agentsCopy)) try {
				const st = lstatSync(agentsCopy);
				if (!st.isSymbolicLink() && st.isFile()) {
					const content = readFileSync(agentsCopy, "utf8");
					if (/<!--\s*pantheon:generated:begin/i.test(content)) {
						const stripped = content.replace(/<!--\s*pantheon:generated:begin[\s\S]*?<!--\s*pantheon:generated:end[^\n]*-->\r?\n?/gi, "").trim();
						if (stripped === "") addItem(agentsCopy, "redundantAsset", "Copied global AGENTS.md superseded by native reference transform");
						else if (stripped !== content.trim()) items.push({
							path: `${agentsCopy}#pantheon-managed`,
							scope,
							category: "redundantAsset",
							reason: "Stale Pantheon managed region inside AGENTS.md",
							bytes: 0
						});
					}
				}
			} catch {}
		}
		for (const skillId of CANONICAL_SKILL_IDS) addItem(join(configRoot, "skills", skillId), "redundantAsset", "Bundled Pantheon skill directory provided natively by plugin");
		const tuiCopyDir = join(configRoot, "plugins", "pantheon-tui");
		if (existsSync(tuiCopyDir)) {
			let copiedVersion = "";
			try {
				copiedVersion = String(JSON.parse(readFileSync(join(tuiCopyDir, "package.json"), "utf8")).version ?? "");
			} catch {
				copiedVersion = "";
			}
			const runningVersion = options.runningVersion ? String(options.runningVersion) : "";
			const drifted = Boolean(runningVersion && copiedVersion && copiedVersion !== runningVersion);
			addItem(tuiCopyDir, drifted ? "drift" : "redundantAsset", drifted ? `Copied TUI plugin v${copiedVersion} drifts from v${runningVersion}` : "Copied TUI directory superseded by npm package export");
		}
		const routingPath = join(configRoot, "routing.yml");
		if (existsSync(routingPath)) try {
			if (/pantheon|zeus:|athena:|apollo:/i.test(readFileSync(routingPath, "utf8"))) addItem(routingPath, "redundantAsset", "Copied routing.yml superseded by bundled roster");
		} catch {}
		const isRepoRoot = existsSync(join(baseRoot, "package.json")) && existsSync(join(baseRoot, "src", "plugin.ts")) && existsSync(join(baseRoot, "src", "agents", "roster.json"));
		const statePaths = [join(configRoot, ".pantheon", "install-state.json")];
		if (!isRepoRoot) statePaths.push(join(pantheonDir, "install-state.json"));
		for (const statePath of statePaths) addItem(statePath, "redundantAsset", "Legacy CLI installer manifest");
		const codeModeDirs = [join(configRoot, ".pantheon", "code-mode")];
		if (!isRepoRoot && join(pantheonDir, "code-mode") !== codeModeDirs[0]) codeModeDirs.push(join(pantheonDir, "code-mode"));
		for (const cmDir of codeModeDirs) {
			if (!existsSync(cmDir)) continue;
			try {
				for (const entry of readdirSync(cmDir)) if (entry.endsWith(".py") || entry.endsWith(".sh") || entry === "manifest.json") addItem(join(cmDir, entry), "v1Obsolete", "Obsolete Python code-mode script (replaced by native tools)");
			} catch {}
		}
	}
	return {
		items,
		unmigratedStores
	};
}
function ensureCanonicalMemoryDb(dbPath) {
	mkdirSync(dirname(dbPath), { recursive: true });
	const db = createSqliteDb(dbPath);
	db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      namespace TEXT NOT NULL DEFAULT 'default',
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      importance REAL NOT NULL DEFAULT 0.5,
      created_at TEXT NOT NULL,
      expires_at TEXT,
      UNIQUE(namespace, key)
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
      key, value, namespace,
      content='memories',
      content_rowid='id'
    );
    CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
      INSERT INTO memories_fts(rowid, key, value, namespace) VALUES (new.id, new.key, new.value, new.namespace);
    END;
    CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, key, value, namespace) VALUES('delete', old.id, old.key, old.value, old.namespace);
    END;
    CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, key, value, namespace) VALUES('delete', old.id, old.key, old.value, old.namespace);
      INSERT INTO memories_fts(rowid, key, value, namespace) VALUES (new.id, new.key, new.value, new.namespace);
    END;
  `);
	return db;
}
function migrateScopeBeforeDelete(baseRoot) {
	const pantheonDir = join(baseRoot, ".pantheon");
	if (!existsSync(pantheonDir)) return 0;
	let migrated = 0;
	const nowIso = (/* @__PURE__ */ new Date()).toISOString();
	const flatMemDbPath = join(pantheonDir, "memory.db");
	const canonicalMemPath = join(pantheonDir, "memory", "memory.db");
	if (existsSync(flatMemDbPath)) try {
		const src = createSqliteDb(flatMemDbPath, { readOnly: true });
		const dst = ensureCanonicalMemoryDb(canonicalMemPath);
		if (tableExists(src, "memories")) {
			const rows = src.prepare("SELECT namespace, key, value, created_at FROM memories").all();
			const insert = dst.prepare("INSERT OR IGNORE INTO memories (namespace, key, value, importance, created_at) VALUES (?, ?, ?, ?, ?)");
			dst.exec("BEGIN IMMEDIATE");
			try {
				for (const r of rows) {
					insert.run(String(r.namespace ?? "default"), String(r.key ?? ""), String(r.value ?? ""), .5, String(r.created_at ?? nowIso));
					migrated += 1;
				}
				dst.exec("COMMIT");
			} catch (txErr) {
				try {
					dst.exec("ROLLBACK");
				} catch {}
				throw txErr;
			}
		}
		src.close();
		dst.close();
	} catch {}
	if (existsSync(canonicalMemPath)) try {
		const db = ensureCanonicalMemoryDb(canonicalMemPath);
		for (const trig of [
			"memories_vec_ai",
			"memories_vec_ad",
			"memories_vec_au"
		]) db.exec(`DROP TRIGGER IF EXISTS ${trig}`);
		for (const tbl of [
			"memories_vec",
			"vec_memories",
			"memory_embeddings",
			"memory_vectors"
		]) if (tableExists(db, tbl)) {
			db.exec(`DROP TABLE IF EXISTS ${tbl}`);
			migrated += 1;
		}
		db.close();
	} catch {}
	const persDir = join(pantheonDir, "persistence");
	for (const dbName of ["global.db", "project.db"]) {
		const dbPath = join(persDir, dbName);
		if (!existsSync(dbPath)) continue;
		try {
			const db = createSqliteDb(dbPath, { readOnly: true });
			for (const tbl of [
				"kv",
				"kv_store",
				"context",
				"checkpoints",
				"sessions"
			]) {
				if (!tableExists(db, tbl) || countTableRows(db, tbl) === 0) continue;
				const cols = db.prepare(`PRAGMA table_info(${tbl})`).all();
				const colNames = new Set(cols.map((c) => c.name));
				const keyCol = colNames.has("key") ? "key" : colNames.has("id") ? "id" : colNames.has("session_id") ? "session_id" : null;
				const valCol = colNames.has("value") ? "value" : colNames.has("data") ? "data" : colNames.has("content") ? "content" : null;
				if (!keyCol || !valCol) continue;
				const nsSelect = colNames.has("namespace") ? "namespace" : `'${tbl === "checkpoints" || tbl === "sessions" ? "checkpoints" : "default"}' AS namespace`;
				const rows = db.prepare(`SELECT ${nsSelect}, ${keyCol} AS k, ${valCol} AS v FROM ${tbl}`).all();
				for (const r of rows) {
					const ns = toSafeSegment(r.namespace, "default");
					const key = toSafeSegment(r.k, "");
					if (!key) continue;
					const targetDir = join(persDir, ns);
					const targetFile = join(targetDir, `${key}.json`);
					if (!existsSync(targetFile)) {
						mkdirSync(targetDir, { recursive: true });
						writeFileSync(targetFile, JSON.stringify({
							key,
							namespace: ns,
							value: String(r.v ?? ""),
							updated_at: nowIso
						}, null, 2), "utf8");
						migrated += 1;
					}
				}
			}
			db.close();
		} catch {}
	}
	const legacyGoalsPath = join(pantheonDir, "goals.json");
	if (existsSync(legacyGoalsPath)) try {
		const parsed = JSON.parse(readFileSync(legacyGoalsPath, "utf8"));
		const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" && Array.isArray(parsed.goals) ? parsed.goals ?? [] : [];
		const goalsDir = join(pantheonDir, "goals");
		for (const item of list) {
			if (!item || typeof item !== "object") continue;
			const rec = item;
			const safeId = toSafeSegment(rec.id ?? rec.goal_id, "");
			if (!safeId) continue;
			const target = join(goalsDir, `${safeId}.json`);
			if (!existsSync(target)) {
				mkdirSync(goalsDir, { recursive: true });
				writeFileSync(target, JSON.stringify({
					id: safeId,
					title: String(rec.title ?? rec.description ?? ""),
					criteria: Array.isArray(rec.criteria) ? rec.criteria.map(String) : [],
					status: String(rec.status ?? "active"),
					created_at: typeof rec.created_at === "string" ? rec.created_at : nowIso,
					updated_at: typeof rec.updated_at === "string" ? rec.updated_at : nowIso
				}, null, 2), "utf8");
				migrated += 1;
			}
		}
	} catch {}
	return migrated;
}
function scanLegacyArtifacts(options = {}) {
	const workspaceDir = options.workspaceDir ? resolve(options.workspaceDir) : void 0;
	const globalConfigDir = options.globalConfigDir ? resolve(options.globalConfigDir) : resolveAuditGlobalDir(options.env);
	const cacheNpmDir = options.cacheDir ? resolve(options.cacheDir) : resolveAuditCacheDir(options.env);
	const items = [];
	let unmigratedStores = 0;
	if (globalConfigDir && existsSync(globalConfigDir) && globalConfigDir !== "/") {
		const res = collectScopeAudit("global", globalConfigDir, globalConfigDir, options);
		items.push(...res.items);
		unmigratedStores += res.unmigratedStores;
	}
	if (cacheNpmDir && existsSync(cacheNpmDir) && cacheNpmDir !== "/") items.push(...collectCacheAudit(cacheNpmDir, options));
	if (workspaceDir && existsSync(workspaceDir) && workspaceDir !== "/" && (!globalConfigDir || !samePath(workspaceDir, globalConfigDir))) {
		const res = collectScopeAudit("project", workspaceDir, join(workspaceDir, ".opencode"), options);
		items.push(...res.items);
		unmigratedStores += res.unmigratedStores;
	}
	const byScope = {
		global: 0,
		project: 0
	};
	const byCategory = {};
	let totalBytes = 0;
	for (const item of items) {
		byScope[item.scope] = (byScope[item.scope] ?? 0) + 1;
		byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;
		totalBytes += item.bytes;
	}
	return {
		items,
		summary: {
			total: items.length,
			totalBytes,
			unmigratedStores,
			byScope,
			byCategory
		}
	};
}
function cleanLegacyArtifacts(options = {}) {
	const workspaceDir = options.workspaceDir ? resolve(options.workspaceDir) : void 0;
	const globalConfigDir = options.globalConfigDir ? resolve(options.globalConfigDir) : resolveAuditGlobalDir(options.env);
	const cacheNpmDir = options.cacheDir ? resolve(options.cacheDir) : resolveAuditCacheDir(options.env);
	const scopeFilter = options.scope && options.scope !== "all" ? options.scope : null;
	const scan = scanLegacyArtifacts(options);
	let migratedRecords = 0;
	if (scopeFilter !== "project" && globalConfigDir && existsSync(globalConfigDir) && globalConfigDir !== "/") migratedRecords += migrateScopeBeforeDelete(globalConfigDir);
	if (scopeFilter !== "global" && workspaceDir && existsSync(workspaceDir) && workspaceDir !== "/" && (!globalConfigDir || !samePath(workspaceDir, globalConfigDir))) migratedRecords += migrateScopeBeforeDelete(workspaceDir);
	const removed = [];
	const errors = [];
	let reclaimedBytes = 0;
	const cleanedConfigs = /* @__PURE__ */ new Set();
	for (const item of scan.items) {
		if (scopeFilter && item.scope !== scopeFilter) continue;
		if (item.path.endsWith("#legacy-vec")) {
			removed.push(item.path);
			continue;
		}
		if (item.path.endsWith("#pantheon-managed")) {
			const agentsPath = item.path.slice(0, -17);
			const scopeRoot = item.scope === "global" ? globalConfigDir : workspaceDir;
			if (!agentsPath || !scopeRoot || !isConfinedWithin(scopeRoot, agentsPath)) {
				errors.push({
					path: item.path,
					reason: "Path escapes target scope root"
				});
				continue;
			}
			try {
				if (existsSync(agentsPath)) {
					const stripped = readFileSync(agentsPath, "utf8").replace(/<!--\s*pantheon:generated:begin[\s\S]*?<!--\s*pantheon:generated:end[^\n]*-->\r?\n?/gi, "").trim();
					const st = lstatSync(agentsPath);
					const tmp = `${agentsPath}.tmp-${process.pid}`;
					writeFileSync(tmp, stripped === "" ? "" : `${stripped}\n`, {
						encoding: "utf8",
						mode: st.mode & 511
					});
					renameSync(tmp, agentsPath);
				}
				removed.push(item.path);
			} catch (err) {
				errors.push({
					path: item.path,
					reason: err instanceof Error ? err.message : String(err)
				});
			}
			continue;
		}
		if (item.path.includes("#legacy-mcp:") || item.path.endsWith("#legacy-plugin")) {
			const cfgPath = item.path.split("#")[0] ?? "";
			const scopeRoot = item.scope === "global" ? globalConfigDir : workspaceDir;
			if (!cfgPath || !scopeRoot || !isConfinedWithin(scopeRoot, cfgPath)) {
				errors.push({
					path: item.path,
					reason: "Path escapes target scope root"
				});
				continue;
			}
			try {
				if (!cleanedConfigs.has(cfgPath)) {
					cleanedConfigs.add(cfgPath);
					cleanAuditConfigFile(cfgPath, dirname(cfgPath), scopeRoot);
				}
				removed.push(item.path);
			} catch (err) {
				errors.push({
					path: item.path,
					reason: err instanceof Error ? err.message : String(err)
				});
			}
			continue;
		}
		const scopeRoot = item.scope === "global" ? globalConfigDir : workspaceDir;
		const confineRoot = item.scope === "global" && cacheNpmDir && isConfinedWithin(cacheNpmDir, item.path) ? cacheNpmDir : scopeRoot;
		if (!confineRoot || !isConfinedWithin(confineRoot, item.path)) {
			errors.push({
				path: item.path,
				reason: "Path escapes target scope root"
			});
			continue;
		}
		try {
			if (existsSync(item.path)) {
				rmSync(item.path, {
					recursive: true,
					force: true
				});
				removed.push(item.path);
				reclaimedBytes += item.bytes;
			}
			if (item.path.endsWith(".db")) for (const suffix of [
				"-wal",
				"-shm",
				"-journal"
			]) {
				const sidecar = `${item.path}${suffix}`;
				if (existsSync(sidecar) && isConfinedWithin(confineRoot, sidecar)) {
					const sidecarBytes = measurePathBytes(sidecar);
					rmSync(sidecar, { force: true });
					removed.push(sidecar);
					reclaimedBytes += sidecarBytes;
				}
			}
		} catch (err) {
			errors.push({
				path: item.path,
				reason: err instanceof Error ? err.message : String(err)
			});
		}
	}
	return {
		removed,
		reclaimedBytes,
		migratedRecords,
		errors
	};
}
function purgeAllPantheonData(options = {}) {
	const dryRun = options.dryRun === true;
	const workspaceDir = options.workspaceDir ? resolve(options.workspaceDir) : void 0;
	const globalConfigDir = options.globalConfigDir ? resolve(options.globalConfigDir) : resolveAuditGlobalDir(options.env);
	const scopeFilter = options.scope && options.scope !== "all" ? options.scope : null;
	const scan = scanLegacyArtifacts({
		...options,
		includeRedundantCopiedAssets: true
	});
	const removed = [];
	const errors = [];
	let reclaimedBytes = 0;
	if (!dryRun) {
		const cleanRes = cleanLegacyArtifacts({
			...options,
			includeRedundantCopiedAssets: true
		});
		removed.push(...cleanRes.removed);
		reclaimedBytes += cleanRes.reclaimedBytes;
		errors.push(...cleanRes.errors);
	}
	const purgeRoot = (rootDir, configRoot) => {
		if (!rootDir || rootDir === "/" || !existsSync(rootDir)) return;
		if (existsSync(join(rootDir, "src", "mcp", "code_mode.py")) && existsSync(join(rootDir, "package.json"))) return;
		for (const store of [join(rootDir, ".pantheon"), join(configRoot, ".pantheon")]) {
			if (!existsSync(store) || !isConfinedWithin(rootDir, store)) continue;
			const bytes = measurePathBytes(store);
			try {
				if (!dryRun) rmSync(store, {
					recursive: true,
					force: true
				});
				removed.push(store);
				reclaimedBytes += bytes;
			} catch (err) {
				errors.push({
					path: store,
					reason: err instanceof Error ? err.message : String(err)
				});
			}
		}
	};
	if (scopeFilter !== "project" && globalConfigDir) purgeRoot(globalConfigDir, globalConfigDir);
	if (scopeFilter !== "global" && workspaceDir && (!globalConfigDir || !samePath(workspaceDir, globalConfigDir))) purgeRoot(workspaceDir, join(workspaceDir, ".opencode"));
	if (dryRun) {
		for (const item of scan.items) removed.push(item.path);
		reclaimedBytes += scan.summary.totalBytes;
	}
	return {
		removed: [...new Set(removed)],
		reclaimedBytes,
		migratedRecords: 0,
		errors
	};
}
// src/preset-state.ts
/**
* preset-state.ts — the Model Preset section of the settings window.
*
* TUI-local replica (the bundle must stay self-contained). The preset NAMES
* mirror routing.yml's `presets:` and are drift-pinned by
* tests/tui-preset-state.test.mjs against `loadPresetDefs()`. The marker file
* shape mirrors scripts/install/model-picker.mjs's `buildActivePresetFile`
* (version 1), and the readers (`resolveActivePreset`, vision.ts candidates)
* only consult `.preset`, so the window writes `source: 'tui-settings'`.
*
* Scope note: the window writes the GLOBAL marker only
* (`<config-dir>/opencode/.pantheon/active-preset.json`). A project marker
* wins (it precedes the global path in every runtime candidate list), so it
* is displayed read-only. `none` DELETES the marker with a .bak backup — the
* same contract as the CLI's `set-tier none`.
*/
/** Mirrors routing.yml `presets:` — drift-pinned against loadPresetDefs(). */
const PRESET_NAMES = Object.freeze([
	"go-free",
	"go-fast",
	"go-premium",
	"go-hybrid",
	"anthropic",
	"openai"
]);
function globalActivePresetPath(env = process.env) {
	const xdg = env.XDG_CONFIG_HOME;
	const home = env.HOME ?? "";
	const root = xdg ?? join(home, ".config");
	return join(root, "opencode", ".pantheon", "active-preset.json");
}
function projectActivePresetPath(workspaceDir = process.cwd()) {
	return join(workspaceDir, ".pantheon", "active-preset.json");
}
/** Fail-open read: missing/corrupt marker = no active preset. */
function readActivePresetMarker(path) {
	try {
		const raw = JSON.parse(readFileSync(path, "utf8"));
		if (typeof raw?.preset !== "string" || raw.preset === "" || raw.preset === "none") return null;
		return {
			name: raw.preset,
			updatedAt: typeof raw.updated_at === "string" ? raw.updated_at : ""
		};
	} catch {
		return null;
	}
}
function writeMarkerAtomically(path, content) {
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.tui.tmp`;
	writeFileSync(temp, content);
	renameSync(temp, path);
}
/** Select a preset globally: .bak backup, atomic write, version-1 marker. */
function writeActivePreset(path, name, nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
	if (!PRESET_NAMES.includes(name)) throw new TypeError(`Refusing to persist unknown preset "${name}"`);
	backupMarker(path);
	writeMarkerAtomically(path, `${JSON.stringify({
		version: 1,
		preset: name,
		source: "tui-settings",
		updated_at: nowIso
	}, null, 2)}\n`);
}
/** Clear the global marker (the `none` contract): .bak backup, then remove. */
function clearActivePreset(path) {
	backupMarker(path);
	rmSync(path, { force: true });
}
function backupMarker(path) {
	if (!existsSync(path)) return;
	mkdirSync(dirname(path), { recursive: true });
	copyFileSync(path, `${path}.bak`);
}
const VISION_MODEL_OPTIONS = Object.freeze([
	"auto",
	"opencode-go/mimo-v2.6-flash",
	"google/gemini-2.5-flash",
	"openai/gpt-5-mini",
	"anthropic/claude-3-5-haiku",
	"opencode-go/mimo-v2.5"
]);
function visionConfigPaths(cwd = process.cwd(), env = process.env) {
	const home = env.HOME ?? "";
	const xdg = env.XDG_CONFIG_HOME ?? join(home, ".config");
	return [join(cwd, ".opencode", "opencode-vision.json"), join(xdg, "opencode", "opencode-vision.json")];
}
function readConfiguredVisionModel(cwd = process.cwd(), env = process.env) {
	for (const path of visionConfigPaths(cwd, env)) try {
		if (existsSync(path)) {
			const parsed = JSON.parse(readFileSync(path, "utf8"));
			if (typeof parsed?.visionModel === "string" && parsed.visionModel.trim()) return parsed.visionModel.trim();
		}
	} catch {}
	return "auto";
}
function writeConfiguredVisionModel(model, cwd = process.cwd(), env = process.env) {
	const home = env.HOME ?? "";
	const xdg = env.XDG_CONFIG_HOME ?? join(home, ".config");
	const projectDir = join(cwd, ".opencode");
	const targetPath = existsSync(projectDir) ? join(projectDir, "opencode-vision.json") : join(xdg, "opencode", "opencode-vision.json");
	let current = {};
	try {
		if (existsSync(targetPath)) current = JSON.parse(readFileSync(targetPath, "utf8"));
	} catch {
		current = {};
	}
	if (model === "auto" || !model.trim()) delete current.visionModel;
	else current.visionModel = model.trim();
	mkdirSync(dirname(targetPath), { recursive: true });
	const temp = `${targetPath}.tui.tmp`;
	writeFileSync(temp, `${JSON.stringify(current, null, 2)}\n`, "utf8");
	renameSync(temp, targetPath);
}
/**
* Per-agent model overrides (`overrides.agents[agent]` in active-preset.json)
* — the Settings-side parity surface for the `pantheon_model` tool and the
* (now deprecated) `/pantheon-model` slash front-end. Semantics mirror
* `src/pantheon/model-command.ts`: known agents only, `provider/model-id`
* refs, effort variants low|medium|high|max, project scope by default,
* global scope requires explicit confirm + separate global authorization,
* `.bak` backup + atomic write, and the file's other keys (e.g. `preset`)
* are preserved. The Settings cycler writes the PROJECT marker; arbitrary
* model ids and global scope stay with the `pantheon_model` tool.
*/
const AGENT_MODEL_IDS = Object.freeze([
	"zeus",
	"athena",
	"apollo",
	"brontes",
	"aphrodite",
	"demeter",
	"themis",
	"iris"
]);
/** Curated cycler ids for per-agent rows (the Vision row list minus 'auto'). */
const AGENT_MODEL_OPTIONS = Object.freeze(VISION_MODEL_OPTIONS.filter((model) => model !== "auto"));
const AGENT_MODEL_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:+-]*$/;
const AGENT_MODEL_VARIANTS = /* @__PURE__ */ new Set([
	"low",
	"medium",
	"high",
	"max"
]);
function assertKnownAgent(agent) {
	if (!AGENT_MODEL_IDS.includes(agent)) throw new TypeError(`Unknown Pantheon agent "${agent}" — use one of: ${AGENT_MODEL_IDS.join(", ")}`);
}
function assertGlobalAuthorized(options = {}) {
	if (options.scope !== "global") return;
	if (options.confirm !== true || options.authorizeGlobal !== true) throw new TypeError("global per-agent model changes require explicit confirmation and separate global authorization (confirm + authorizeGlobal)");
}
function isRecord$1(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readPresetFileObject(path) {
	if (!existsSync(path)) return {};
	let parsed;
	try {
		parsed = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		throw new TypeError("active-preset.json contains invalid JSON; file preserved");
	}
	if (!isRecord$1(parsed)) throw new TypeError("active-preset.json contains invalid JSON; file preserved");
	return parsed;
}
function agentOverridesRecord(root) {
	const overrides = isRecord$1(root.overrides) ? root.overrides : {};
	root.overrides = overrides;
	const agents = canonicalAgentRecord(isRecord$1(overrides.agents) ? overrides.agents : {});
	overrides.agents = agents;
	return agents;
}
/** Fail-open read of per-agent overrides; corrupt/missing file = none. */
function readAgentModelOverrides(path) {
	let root;
	try {
		root = readPresetFileObject(path);
	} catch {
		return {};
	}
	const agents = canonicalAgentRecord(isRecord$1(root.overrides) && isRecord$1(root.overrides.agents) ? root.overrides.agents : {});
	const out = {};
	for (const agent of AGENT_MODEL_IDS) {
		const entry = agents[agent];
		if (!isRecord$1(entry) || typeof entry.model !== "string") continue;
		if (!AGENT_MODEL_REF_RE.test(entry.model)) continue;
		const rawVariant = entry.variant ?? entry.reasoning_effort;
		const override = { model: entry.model };
		if (typeof rawVariant === "string" && AGENT_MODEL_VARIANTS.has(rawVariant)) override.variant = rawVariant;
		out[agent] = override;
	}
	return out;
}
/** Set (or replace) one per-agent override: .bak backup, atomic write. */
function writeAgentModelOverride(path, agent, model, options = {}) {
	assertKnownAgent(agent);
	assertGlobalAuthorized(options);
	if (!AGENT_MODEL_REF_RE.test(model)) throw new TypeError(`Invalid model ref "${model}" — use provider/model-id`);
	if (options.variant !== void 0 && !AGENT_MODEL_VARIANTS.has(options.variant)) throw new TypeError(`Invalid variant/effort "${options.variant}" — use low|medium|high|max`);
	const root = readPresetFileObject(path);
	const agents = agentOverridesRecord(root);
	const entry = { model };
	if (options.variant !== void 0) entry.variant = options.variant;
	agents[agent] = entry;
	backupMarker(path);
	writeMarkerAtomically(path, `${JSON.stringify(root, null, 2)}\n`);
}
/** Remove one per-agent override. Returns false (no write) when absent. */
function clearAgentModelOverride(path, agent, options = {}) {
	assertKnownAgent(agent);
	assertGlobalAuthorized(options);
	const root = readPresetFileObject(path);
	const agents = agentOverridesRecord(root);
	if (!Object.hasOwn(agents, agent)) return false;
	delete agents[agent];
	backupMarker(path);
	writeMarkerAtomically(path, `${JSON.stringify(root, null, 2)}\n`);
	return true;
}
/** The staged value 'none' means: delete the global marker (the CLI contract). */
const PRESET_NONE = "none";
const PRESET_CYCLE = Object.freeze([PRESET_NONE, ...PRESET_NAMES]);
function buildPresetTab(input, languagePref) {
	const isPt = languagePref === "pt-BR";
	const rows = [{
		id: "preset",
		name: isPt ? "Predefinição" : "Preset",
		value: input.globalName ?? "none",
		cycle: PRESET_CYCLE,
		note: isPt ? "marcador global · gravação atômica, backup .bak · none = padrão OpenCode" : "global marker · atomic write, .bak backup · none = opencode defaults"
	}];
	if (input.projectName !== null) {
		const projectPath = projectActivePresetPath(input.workspaceDir);
		rows.push({
			id: "preset.project",
			name: isPt ? "Projeto" : "Project",
			value: input.projectName,
			note: isPt ? `${projectPath} tem precedência sobre o global — somente leitura aqui` : `${projectPath} wins over the global marker — read-only here`
		});
	}
	if (input.visionModel !== void 0) rows.push({
		id: "preset.vision_model",
		name: isPt ? "Modelo de Visão" : "Vision Model",
		value: input.visionModel || "auto",
		cycle: VISION_MODEL_OPTIONS,
		note: isPt ? "modelo para inspeção de imagens (vision_describe) · salvo em opencode-vision.json" : "model for image inspection (vision_describe) · saved in opencode-vision.json"
	});
	const groups = [{
		title: isPt ? "Predefinição de modelo" : "Model preset",
		rows
	}];
	if (input.agentOverrides !== void 0) {
		const agentRows = AGENT_MODEL_IDS.map((agent) => {
			const override = input.agentOverrides?.[agent];
			const cycle = [.../* @__PURE__ */ new Set([
				PRESET_NONE,
				...override ? [override.model] : [],
				...AGENT_MODEL_OPTIONS
			])];
			return {
				id: `preset.agent.${agent}`,
				name: agent,
				value: override?.model ?? "none",
				cycle,
				note: override ? isPt ? `override de projeto · ${modelRefWithVariant(override.model, override.variant)}${override.variant ? ` · effort ${override.variant}` : ""} — none remove; global via ferramenta pantheon_model` : `project override · ${modelRefWithVariant(override.model, override.variant)}${override.variant ? ` · effort ${override.variant}` : ""} — none removes; global via the pantheon_model tool` : isPt ? "sem override — herda preset/modelo do chat; ciclar define override de projeto" : "no override — inherits preset/chat model; cycle sets a project override"
			};
		});
		groups.push({
			title: isPt ? "Modelos por agente" : "Per-agent models",
			rows: agentRows
		});
	}
	return {
		id: "preset",
		title: "Preset",
		groups
	};
}
const SCHEDULE_SOURCE_TEXT = Object.freeze({
	local: "local runner",
	host: "mirrored to host automation"
});
/**
* True when a persisted record carries a non-empty `hostAutomationId`
* (same predicate as the server's `isHostMirrored`, replicated locally).
*/
function isHostMirroredSchedule(record) {
	return typeof record.hostAutomationId === "string" && record.hostAutomationId.trim() !== "";
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function finiteNumber(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function isoText(ms) {
	return new Date(ms).toISOString();
}
/** Next-run display for one persisted record (see module header honesty rules). */
function scheduleNextRunDisplay(record) {
	if (isHostMirroredSchedule(record)) {
		if (record.enabled === false) return {
			text: "—",
			source: "none"
		};
		return {
			text: "scheduled by host",
			source: "host"
		};
	}
	const stored = finiteNumber(record.nextRunAt);
	if (stored !== void 0) return {
		text: isoText(stored),
		source: "stored"
	};
	const intervalMs = finiteNumber(record.intervalMs);
	const lastRunAt = finiteNumber(record.lastRunAt);
	if (intervalMs !== void 0 && intervalMs > 0 && lastRunAt !== void 0) return {
		text: isoText(lastRunAt + intervalMs),
		source: "derived-interval"
	};
	if (record.cron !== void 0 || intervalMs !== void 0 && intervalMs > 0) return {
		text: "next computed by runner",
		source: "runner"
	};
	return {
		text: "—",
		source: "none"
	};
}
function nonEmptyString(value) {
	return typeof value === "string" && value.trim() !== "" ? value : void 0;
}
function corruptLoad(error) {
	return {
		state: "corrupt",
		schedules: [],
		corruptCount: 1,
		overflowCount: 0,
		totalSchedules: 0,
		error
	};
}
function toEntry(record) {
	const cron = typeof record.cron === "string" && record.cron !== "" ? record.cron : void 0;
	const intervalMs = finiteNumber(record.intervalMs);
	const triggerEvents = [];
	if (typeof record.on === "string" && record.on !== "") triggerEvents.push(record.on);
	else if (Array.isArray(record.on)) {
		for (const value of record.on) if (typeof value === "string" && value !== "") triggerEvents.push(value);
	}
	const kind = cron !== void 0 ? "cron" : intervalMs !== void 0 ? "interval" : triggerEvents.length > 0 ? "event" : "unknown";
	const action = isRecord(record.action) ? record.action : void 0;
	const hostAutomationId = nonEmptyString(record.hostAutomationId);
	const hostAutomationHash = nonEmptyString(record.hostAutomationHash);
	const hostAutomationSyncedAt = finiteNumber(record.hostAutomationSyncedAt);
	const hostMirrored = hostAutomationId !== void 0;
	const source = hostMirrored ? "host" : "local";
	const enabled = record.enabled !== false;
	const next = scheduleNextRunDisplay({
		...enabled ? {} : { enabled: false },
		...cron !== void 0 ? { cron } : {},
		...intervalMs !== void 0 ? { intervalMs } : {},
		...hostAutomationId !== void 0 ? { hostAutomationId } : {},
		...finiteNumber(record.nextRunAt) !== void 0 ? { nextRunAt: finiteNumber(record.nextRunAt) } : {},
		...finiteNumber(record.lastRunAt) !== void 0 ? { lastRunAt: finiteNumber(record.lastRunAt) } : {}
	});
	const storedNext = finiteNumber(record.nextRunAt);
	return {
		id: String(record.id),
		kind,
		cron,
		intervalMs,
		timezone: typeof record.timezone === "string" && record.timezone !== "" ? record.timezone : void 0,
		triggerEvents,
		enabled,
		enabledText: !enabled ? "disabled" : hostMirrored ? "mirrored to host automation" : "enabled",
		hostMirrored,
		hostAutomationId,
		hostAutomationHash,
		hostAutomationSyncedAt,
		source,
		sourceText: SCHEDULE_SOURCE_TEXT[source],
		maxRunsPerWindow: finiteNumber(record.maxRunsPerWindow),
		windowMs: finiteNumber(record.windowMs),
		lastRunAt: finiteNumber(record.lastRunAt),
		runCount: finiteNumber(record.runCount),
		lastOutcome: typeof record.lastOutcome === "string" ? record.lastOutcome : void 0,
		nextRunAtText: !hostMirrored && storedNext !== void 0 ? isoText(storedNext) : void 0,
		nextRunText: next.text,
		nextRunSource: next.source,
		actionKind: typeof action?.kind === "string" ? action.kind : void 0
	};
}
/**
* Read `<workspaceDir>/.pantheon/schedules.json` (schema v1) read-only.
* Missing file = `empty`. Any shape violation (invalid JSON, non-object
* root, unsupported version, non-array schedules, entry without
* id/action) = `corrupt` fail-closed with an empty list. Never throws.
*/
function listSchedules(workspaceDir) {
	const filePath = join(workspaceDir, ".pantheon", "schedules.json");
	if (!workspaceDir || !existsSync(filePath)) return {
		state: "empty",
		schedules: [],
		corruptCount: 0,
		overflowCount: 0,
		totalSchedules: 0,
		error: void 0
	};
	let parsed;
	try {
		parsed = JSON.parse(readFileSync(filePath, "utf8"));
	} catch {
		return corruptLoad("schedules.json: invalid JSON");
	}
	if (!isRecord(parsed)) return corruptLoad("schedules.json: root is not an object");
	if (parsed.version !== 1) return corruptLoad(`schedules.json: unsupported schema version ${String(parsed.version)}`);
	if (!Array.isArray(parsed.schedules)) return corruptLoad("schedules.json: schedules is not an array");
	const entries = [];
	for (const entry of parsed.schedules) {
		if (!isRecord(entry)) return corruptLoad("schedules.json: schedule entry is not an object");
		if (typeof entry.id !== "string" || entry.id === "" || entry.action === void 0) return corruptLoad("schedules.json: schedule entry missing id/action");
		entries.push(toEntry(entry));
	}
	const listed = entries.slice(0, 50);
	return {
		state: listed.length > 0 ? "ok" : "empty",
		schedules: listed,
		corruptCount: 0,
		overflowCount: Math.max(0, entries.length - listed.length),
		totalSchedules: entries.length,
		error: void 0
	};
}
// src/update-status.ts
/**
* update-status.ts — the Updates section of the settings window.
*
* TUI-local; derives rows from the update-notice.ts primitives. The registry
* fetch and state persistence stay in the .tsx glue (host side) — this module
* only classifies the channel and builds rows from injected state, so the
* whole thing is testable without network.
*/
/** The running version's channel: a `-beta.N` suffix rides the beta dist-tag. */
function updateChannelFor(version) {
	return /-beta\.\d+$/.test(version) ? "beta" : "stable";
}
/** The npm dist-tag the registry check should query for the channel. */
function registryTagForChannel(channel) {
	return channel === "beta" ? "beta" : "latest";
}
function registryUrlForChannel(channel) {
	return `https://registry.npmjs.org/pantheon-opencode/${registryTagForChannel(channel)}`;
}
function formatAgo(ms, isPt = false) {
	if (ms < 6e4) return isPt ? "agora mesmo" : "just now";
	if (ms < 36e5) return isPt ? `há ${Math.floor(ms / 6e4)}m` : `${Math.floor(ms / 6e4)}m ago`;
	if (ms < 864e5) return isPt ? `há ${Math.floor(ms / 36e5)}h` : `${Math.floor(ms / 36e5)}h ago`;
	return isPt ? `há ${Math.floor(ms / 864e5)}d` : `${Math.floor(ms / 864e5)}d ago`;
}
function buildUpdatesTab(input) {
	const isPt = input.languagePref === "pt-BR";
	const nowMs = input.nowMs ?? Date.now();
	const channel = input.selectedChannel ?? updateChannelFor(input.currentVersion);
	const lastCheckMs = input.state.lastCheckMs;
	const latest = input.lastCheckedVersion ?? input.state.lastNotifiedVersion;
	const stable = (version) => !/-beta\.\d+$/.test(version);
	const newer = latest !== void 0 && comparePantheonVersions(latest, input.currentVersion) > 0 && !(stable(input.currentVersion) && !stable(latest));
	const rows = [{
		id: "update.channel",
		name: isPt ? "Canal" : "Channel",
		value: channel,
		cycle: ["stable", "beta"],
		note: isPt ? "stable segue npm `latest`; beta segue npm `beta`" : "stable tracks npm `latest`; beta tracks npm `beta`"
	}, {
		id: "update.check",
		name: isPt ? "Verificar agora" : "Check now",
		value: input.checking ? isPt ? "verificando…" : "checking…" : lastCheckMs ? isPt ? `verificado ${formatAgo(nowMs - lastCheckMs, true)}` : `last check ${formatAgo(nowMs - lastCheckMs, false)}` : isPt ? "nunca verificado" : "never checked",
		action: "update-check",
		note: isPt ? "enter consulta o registro npm para o canal ativo" : "enter probes the registry for the running channel"
	}];
	const pluginCommand = `opencode plugin update ${channel === "beta" ? "pantheon-opencode@beta" : "pantheon-opencode"}`;
	if (latest) {
		rows.push({
			id: "update.latest",
			name: isPt ? "Registro (npm)" : "Registry",
			value: newer ? `v${latest} ${isPt ? "disponível" : "available"}` : isPt ? "atualizado" : "up to date",
			...newer ? { action: "update-run" } : {},
			note: newer ? isPt ? `enter atualiza agora · ou rode \`${pluginCommand}\`` : `enter updates now · or run \`${pluginCommand}\`` : isPt ? "nenhuma versão mais recente compatível" : "no newer compatible version"
		});
		rows.push({
			id: "update.run",
			name: isPt ? "Atualizar plugin" : "Update plugin",
			value: input.updating ? isPt ? "atualizando…" : "updating…" : newer ? `${isPt ? "atualizar" : "update"} v${latest}` : isPt ? "reinstalar plugin" : "refresh plugin",
			action: "update-run",
			note: newer ? isPt ? `enter executa \`${pluginCommand}\` + reload` : `enter runs \`${pluginCommand}\` + reload` : isPt ? "enter força atualização do plugin instalado" : "enter refreshes the installed plugin"
		});
	}
	rows.push({
		id: "update.command",
		name: isPt ? "Comando no terminal" : "CLI Command",
		value: "opencode plugin update",
		note: isPt ? `rode \`${pluginCommand} && opencode reload\` (sem npx)` : `run \`${pluginCommand} && opencode reload\` (no npx)`
	});
	const audit = input.legacyAudit;
	const legacyRows = [
		{
			id: "legacy.status",
			name: isPt ? "Auditoria legada" : "Legacy & Drift",
			value: input.legacyScanning ? isPt ? "escaneando…" : "scanning…" : audit === void 0 || audit === null ? isPt ? "não escaneado" : "not scanned" : audit.total === 0 ? isPt ? "limpo (0 obsoletos)" : "clean (0 obsolete)" : isPt ? `${audit.total} item(ns) (${formatBytes(audit.totalBytes)})` : `${audit.total} item(s) (${formatBytes(audit.totalBytes)})`,
			note: input.legacyNotice ? input.legacyNotice : audit && audit.total > 0 ? isPt ? `global: ${audit.byScope.global} · projeto: ${audit.byScope.project}${audit.unmigratedStores > 0 ? ` · ${audit.unmigratedStores} store(s) p/ migrar` : ""}` : `global: ${audit.byScope.global} · project: ${audit.byScope.project}${audit.unmigratedStores > 0 ? ` · ${audit.unmigratedStores} store(s) to migrate` : ""}` : isPt ? "verifica caches npm antigos, hooks V1, bancos e cópias redundantes" : "checks stale npm caches, V1 hooks, unmigrated stores & copied files"
		},
		{
			id: "legacy.scan",
			name: isPt ? "Escanear obsoletos" : "Scan legacy & drift",
			value: input.legacyScanning ? isPt ? "escaneando…" : "scanning…" : isPt ? "escanear agora" : "scan global + project",
			action: "legacy-scan",
			note: isPt ? "enter verifica global, projeto e cache npm sem apagar nada" : "enter scans global, project & npm cache read-only"
		},
		{
			id: "legacy.clean",
			name: isPt ? "Migrar & limpar" : "Migrate & clean obsolete",
			value: input.legacyCleaning ? isPt ? "limpando…" : "cleaning…" : audit && audit.total > 0 ? isPt ? `limpar ${audit.total} (${formatBytes(audit.totalBytes)})` : `remove ${audit.total} (${formatBytes(audit.totalBytes)})` : isPt ? "nada a remover" : "nothing to remove",
			action: "legacy-clean",
			note: isPt ? "migra memória/contexto/goals antes; preserva agentes/skills custom" : "migrates memory/context/goals first · preserves custom agents/skills"
		},
		{
			id: "legacy.purge",
			name: isPt ? "Apagar dados (.pantheon)" : "Purge Pantheon data",
			value: input.confirmPurge ? isPt ? "CONFIRMAR: Enter apaga tudo" : "CONFIRM: Enter deletes stores" : isPt ? "resetar dados locais" : "reset local stores",
			action: "legacy-purge",
			note: input.confirmPurge ? isPt ? "pressione Enter de novo para apagar .pantheon (memória, goals, backups); mude de linha para cancelar" : "press Enter again to erase .pantheon (memory, goals, backups); move selection to cancel" : isPt ? "remove .pantheon/ (memória, goals, backups) + configs legadas; desinstale o plugin com `opencode plugin remove pantheon-opencode`" : "removes .pantheon/ (memory, goals, backups) + legacy configs; remove plugin via `opencode plugin remove pantheon-opencode`"
		}
	];
	return {
		id: "updates",
		title: isPt ? "Atualizações" : "Updates",
		groups: [{
			title: isPt ? "Atualizações do Plugin" : "Plugin Updates",
			rows
		}, {
			title: isPt ? "Legados, Drift & Limpeza" : "Legacy, Drift & Cleanup",
			rows: legacyRows
		}]
	};
}
/** Prefix of the "+N more" line appended when the bullet budget is exceeded. */
const WHATS_NEW_MORE_PREFIX = "… +";
const EMPTY_HIGHLIGHTS = {
	version: null,
	found: false,
	groups: [],
	totalItems: 0,
	truncated: false
};
/** Escape regex metacharacters so a version like 1.0.0 matches literally. */
function escapeRegExp(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/**
* Extract the body of a version section from changelog text — inline replica
* of scripts/changelog-extract.mjs `extractSection` (see that file for the
* full contract: `## [<version>] - YYYY-MM-DD`, leading `v` and the date
* optional, `## [Unreleased]` never matched).
*/
function extractSection(changelogText, version) {
	const normalized = String(version).trim().replace(/^v/i, "");
	if (!normalized || /^unreleased$/i.test(normalized)) return {
		found: false,
		body: null
	};
	const escaped = escapeRegExp(normalized);
	const match = new RegExp(`^##[ \\t]+\\[v?${escaped}\\](?:[ \\t]*-[ \\t]*\\d{4}-\\d{2}-\\d{2})?(?=[ \\t]|$)`, "m").exec(changelogText);
	if (!match) return {
		found: false,
		body: null
	};
	const newline = changelogText.indexOf("\n", match.index);
	const start = newline === -1 ? changelogText.length : newline + 1;
	const nextHeading = /^##[ \t]+\[/m.exec(changelogText.slice(start));
	const end = nextHeading ? start + nextHeading.index : changelogText.length;
	return {
		found: true,
		body: changelogText.slice(start, end).trim()
	};
}
/**
* Reduce one markdown line to plain text: links keep their label, emphasis
* and inline-code markers are dropped, HTML comment fragments are removed,
* and whitespace collapses. Deliberately simple — the input is our own
* CHANGELOG (lint-capped at 200 chars per bullet), not hostile input.
*/
function stripMarkdown(text) {
	return text.replace(/<!--[\s\S]*?-->/g, " ").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(\*\*|__)/g, "").replace(/`/g, "").replace(/\s+/g, " ").trim();
}
/** Strip the leading H3 marker (`### Added` → `Added`). */
function stripHeading(text) {
	return text.replace(/^#{1,6}[ \t]+/, "").trim();
}
/**
* Extract the curated summary block (`### 🆕 What's New` or `## 🆕 What's New`)
* from a section body: its bullets only, each truncated to
* WHATS_NEW_ITEM_MAX_CHARS, capped to WHATS_NEW_SUMMARY_MAX_ITEMS. Null when
* the section carries no summary block (the full-section fallback applies).
*/
function extractWhatsNewSummary(body) {
	const lines = body.split("\n");
	const start = lines.findIndex((line) => /^#{2,3}[ \t]+.*What'?s New/i.test(line.trim()));
	if (start === -1) return null;
	const items = [];
	for (const rawLine of lines.slice(start + 1)) {
		const line = rawLine.trim();
		if (line === "" || line.startsWith("<!--")) continue;
		if (/^#{1,6}[ \t]/.test(line)) break;
		if (!/^[-*][ \t]/.test(line)) continue;
		if (items.length >= 6) break;
		const content = stripMarkdown(line.replace(/^[-*][ \t]+/, ""));
		if (content === "") continue;
		items.push(content.length > 140 ? `${content.slice(0, 139)}…` : content);
	}
	return items.length > 0 ? items : null;
}
/**
* Extract the release highlights for `version`. When the section carries a
* curated `🆕 What's New` summary block, THE WINDOW SHOWS ONLY THAT (the
* full Added/Changed/Fixed walls are for the CHANGELOG readers, not the
* dialog); otherwise it falls back to the H3-group extraction bounded to
* WHATS_NEW_MAX_ITEMS bullets. A missing section, a bullet-less section or a
* blank changelog all return EMPTY_HIGHLIGHTS (no window).
*/
function extractHighlights(changelogText, version) {
	const { found, body } = extractSection(changelogText ?? "", version ?? "");
	if (!found || !body) return { ...EMPTY_HIGHLIGHTS };
	const summary = extractWhatsNewSummary(body);
	if (summary !== null) return {
		version: String(version).trim().replace(/^v/i, ""),
		found: true,
		groups: [{
			heading: null,
			items: summary
		}],
		totalItems: summary.length,
		truncated: false
	};
	const groups = [];
	let totalItems = 0;
	let truncated = false;
	for (const rawLine of body.split("\n")) {
		const line = rawLine.trim();
		if (line === "" || line.startsWith("<!--")) continue;
		if (/^#{1,6}[ \t]/.test(line)) {
			const heading = stripMarkdown(stripHeading(line));
			if (heading === "") continue;
			if (groups.at(-1)?.items.length === 0) groups.pop();
			groups.push({
				heading,
				items: []
			});
			continue;
		}
		if (totalItems >= 12) {
			if (/^[-*][ \t]/.test(line)) totalItems += 1;
			continue;
		}
		const isBullet = /^[-*][ \t]/.test(line);
		const continuation = (groups.at(-1)?.items.length ?? 0) > 0;
		if (!isBullet && !continuation) continue;
		const content = stripMarkdown(isBullet ? line.replace(/^[-*][ \t]+/, "") : line);
		if (content === "") continue;
		const bounded = content.length > 140 ? `${content.slice(0, 139)}…` : content;
		const group = groups.at(-1);
		if (group === void 0) groups.push({
			heading: null,
			items: [bounded]
		});
		else if (isBullet || group.items.length === 0) group.items.push(bounded);
		else group.items[group.items.length - 1] = `${group.items.at(-1)} ${bounded}`.trim();
		if (isBullet) totalItems += 1;
	}
	const kept = groups.filter((group) => group.items.length > 0);
	truncated = totalItems > 12;
	return {
		version: found ? String(version).trim().replace(/^v/i, "") : null,
		found,
		groups: kept,
		totalItems,
		truncated
	};
}
/** Window title — mirrors the sidebar's `Pantheon v<version>` convention. */
function whatsNewTitle(version) {
	return `O que há de novo — Pantheon v${String(version).trim().replace(/^v/i, "")}`;
}
/** Flat display lines for the window: group headings, `• ` bullets, `+N more`. */
function whatsNewLines(highlights) {
	const lines = [];
	for (const group of highlights.groups) {
		if (group.heading !== null) lines.push(group.heading);
		for (const item of group.items) lines.push(`• ${item}`);
	}
	if (highlights.truncated) {
		const hidden = Math.max(0, highlights.totalItems - 12);
		if (hidden > 0) lines.push(`${WHATS_NEW_MORE_PREFIX}${hidden} mais`);
	}
	return lines;
}
/**
* Candidate CHANGELOG.md locations for a bundle, first readable wins:
*   1. the plugin copy root (`<configDir>/plugins/pantheon-tui/CHANGELOG.md`,
*      shipped by both installers next to package.json);
*   2. the package root (dev checkout; also an npm-package install when the
*      bundle runs from `<pkg>/src/plugins/tui/dist/`).
*/
function changelogCandidates(bundlePath) {
	const dist = dirname(bundlePath);
	const copyRoot = dirname(dist);
	const packageRoot = dirname(dirname(dirname(copyRoot)));
	return [join(copyRoot, "CHANGELOG.md"), join(packageRoot, "CHANGELOG.md")];
}
/** Read the first existing candidate; null when none is readable (no window). */
async function readChangelogForBundle(bundleUrl) {
	try {
		const bundlePath = fileURLToPath(bundleUrl);
		for (const candidate of changelogCandidates(bundlePath)) try {
			return await readFile(candidate, "utf8");
		} catch {}
		return null;
	} catch {
		return null;
	}
}
/** The ambient build-time version, or null outside a tsdown build. */
function embeddedVersion() {
	return "2.11.1";
}
/**
* Resolve the running Pantheon version for the what's-new window: the plugin
* copy's own package.json first (the copy root two levels above the bundle,
* then the package root four levels above — the same legs as the V1 sidebar's
* detectVersion try 0a/0b), falling back to the tsdown build embed. Null when
* nothing resolves → no window (fail-open).
*/
async function resolveRunningVersion$1(bundleUrl, embedded = embeddedVersion()) {
	try {
		const bundlePath = fileURLToPath(bundleUrl);
		const dist = dirname(bundlePath);
		for (const root of [dirname(dist), dirname(dirname(dirname(dist)))]) try {
			const raw = await readFile(join(root, "package.json"), "utf8");
			const parsed = JSON.parse(raw);
			if (typeof parsed.version === "string" && parsed.version.trim() !== "") return parsed.version;
		} catch {}
	} catch {}
	return embedded;
}
// src/pantheon-settings.tsx
/** @jsxImportSource @opentui/solid */
/**
* pantheon-settings.tsx — the /pantheon-settings window (2.0.0-beta.4).
*
* A FULL-SCREEN settings window in the OpenCode Quota shape: a tab header,
* grouped setting rows with ←/→ value cyclers, a note column, and a
* save/reset footer. The surface is a ROUTER PAGE (`ui.router.register` +
* `navigate({type:'plugin'})`) — true full-screen, reachable from the home
* route AND sessions, no focus dance (binary-verified precedent: the host's
* own opencode.diffs plugin). Hosts without a router fall back to the old
* dialog with the same commands (fail-open).
*
* Edits stage into a DRAFT: ←/→ cycles a row's value, `ctrl+s` saves every
* staged row through the per-surface guards, `ctrl+r` resets the current
* tab, `esc`/`q` confirms before discarding. The disk never changes before
* save, and every refusal surfaces in the notice line — never silent.
*
* The keymap layer is registered ONCE at setup with `priority: 1` (the host
* resolves bind conflicts by priority then registration order — a stale
* dispatch-panel layer must never win while this window is open; field
* report beta.2: navigation "stopped working" was exactly that theft).
*/
const ROUTE_NAME = "pantheon-settings";
/** The input mode the page pushes while mounted (composer layers sleep). */
const ROUTE_MODE = "pantheon-settings";
/** Loose local shape of a host route (the real Route lives in the host typings). */
/**
* Strip a LIVE route object down to the plain shape the route store expects.
* `router.current()` returns the host's live data (reactive proxies, location
* objects with cycles) and the host's navigate deep-clones via JSON.stringify
* — passing the live object through throws "cyclic structures" and the
* window could never close (field report beta.5, root cause).
*/
function plainRoute(route) {
	if (route === void 0) return { type: "home" };
	if (route.type === "session" && "sessionID" in route && typeof route.sessionID === "string") return {
		type: "session",
		sessionID: route.sessionID
	};
	if (route.type === "plugin" && typeof route.name === "string") return {
		type: "plugin",
		name: route.name
	};
	return { type: "home" };
}
const [blocking, setBlocking] = createSignal(false);
/** True while a Pantheon settings surface (page or fallback dialog) is open. */
function pantheonSettingsBlocking() {
	return blocking();
}
let routerAvailable = false;
function resolveWorkspaceDir(context) {
	try {
		const dataLoc = context.data?.location;
		const def = dataLoc?.default?.();
		const candidate = (def ? dataLoc?.info?.(def) : void 0)?.directory ?? def?.directory ?? def?.worktree;
		if (typeof candidate === "string" && candidate.trim() !== "") return candidate;
	} catch {}
	return process.cwd();
}
function globalOverridesPath() {
	const xdgConfig = process.env.XDG_CONFIG_HOME ?? join(process.env.HOME ?? "", ".config");
	return join(xdgConfig, "opencode", "pantheon-overrides.json");
}
function projectOverridesPath(workspaceDir = process.cwd()) {
	return join(workspaceDir, ".pantheon", "overrides.json");
}
function readOneOverrides(path) {
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8"));
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {
			value: {},
			corrupt: true
		};
		return {
			value: parsed,
			corrupt: false
		};
	} catch (error) {
		return {
			value: {},
			corrupt: error?.code !== "ENOENT"
		};
	}
}
function readOverridesLoad(workspaceDir = process.cwd()) {
	const globalRead = readOneOverrides(globalOverridesPath());
	const projectRead = readOneOverrides(projectOverridesPath(workspaceDir));
	return {
		global: globalRead.value,
		project: projectRead.value,
		corruptGlobal: globalRead.corrupt
	};
}
function writeOverridesToDisk(load) {
	const target = globalOverridesPath();
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, serializeOverrides(load.global), "utf8");
}
function writeProjectOverridesToDisk(workspaceDir, overrides) {
	const target = projectOverridesPath(workspaceDir);
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, serializeOverrides(overrides), "utf8");
}
function userOpenCodeConfigPath() {
	const xdgConfig = process.env.XDG_CONFIG_HOME ?? join(process.env.HOME ?? "", ".config");
	return join(xdgConfig, "opencode", "opencode.json");
}
function decisionAuthStorePath() {
	const xdgData = process.env.XDG_DATA_HOME ?? join(process.env.HOME ?? "", ".local", "share");
	return join(xdgData, "opencode", "auth.json");
}
/** Provider ids registered in the host auth store (existence only — never values). */
function readAuthProviders() {
	const names = /* @__PURE__ */ new Set();
	try {
		const parsed = JSON.parse(readFileSync(decisionAuthStorePath(), "utf8"));
		for (const key of Object.keys(parsed)) names.add(key);
	} catch {}
	return names;
}
/** Provider ids present in opencode.json `providers` (the config copy the host reads). */
function readConfigProviders() {
	const names = /* @__PURE__ */ new Set();
	try {
		const parsed = JSON.parse(readFileSync(userOpenCodeConfigPath(), "utf8"));
		for (const key of Object.keys(parsed?.providers ?? {})) names.add(key);
	} catch {}
	return names;
}
function updateCheckStatePath() {
	const stateDir = process.env.XDG_STATE_HOME ?? join(process.env.HOME ?? "", ".local", "state");
	return join(stateDir, "pantheon", "update-check.json");
}
function readUpdateCheckState() {
	try {
		return JSON.parse(readFileSync(updateCheckStatePath(), "utf8"));
	} catch {
		return {};
	}
}
async function fetchLatestForChannel(channel) {
	try {
		const response = await fetch(registryUrlForChannel(channel), { signal: AbortSignal.timeout(5e3) });
		return String((await response.json())?.version ?? "") || null;
	} catch {
		return null;
	}
}
function persistUpdateCheckState(previous, latest) {
	try {
		const path = updateCheckStatePath();
		mkdirSync(join(path, ".."), { recursive: true });
		const next = withKnownLatest(nextCheckState(previous, latest ? {
			version: latest,
			message: ""
		} : null, Date.now()), latest);
		writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`);
	} catch {}
}
function resolveRunningVersion() {
	return "2.11.1";
}
const NAME_WIDTH = 24;
const VALUE_WIDTH = 32;
function SettingsWindow(props) {
	const isPt = () => resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
	let dims;
	try {
		dims = useTerminalDimensions();
	} catch {
		dims = void 0;
	}
	const termCols = () => {
		const w = dims?.()?.width;
		return typeof w === "number" && Number.isFinite(w) && w > 0 ? w : 100;
	};
	const nameWidth = () => {
		const cols = termCols();
		if (cols >= 150) return 38;
		if (cols >= 120) return 32;
		if (cols < 80) return 20;
		return NAME_WIDTH;
	};
	const valueWidth = () => {
		const cols = termCols();
		if (cols >= 150) return 44;
		if (cols >= 120) return 38;
		if (cols < 80) return 24;
		return VALUE_WIDTH;
	};
	let scrollboxRef;
	const rowRefs = /* @__PURE__ */ new Map();
	createEffect(() => {
		const id = props.selectedId();
		if (!id) return;
		const el = rowRefs.get(id);
		if (el && scrollboxRef) try {
			scrollboxRef.scrollChildIntoView?.(el);
		} catch {}
	});
	const accent = () => props.warn ?? (props.light ? "#5b46e5" : "#a896ff");
	const accentFg = () => props.light ? "#ffffff" : "#0b1020";
	const selectedBg = () => props.light ? "#e4e4e7" : "#262626";
	const selectedFg = () => props.light ? "#18181b" : "#ffffff";
	const selectedNoteFg = () => props.light ? "#475569" : "#e5e7eb";
	const buttonFg = () => props.light ? "#18181b" : "#ffffff";
	const tabDisplayTitle = (tabItem) => {
		const pt = isPt();
		switch (tabItem.id) {
			case "gates": return pt ? "Portões" : "Gates";
			case "decision": return pt ? "Roteamento Inteligente" : "Smart Routing";
			case "preset": return pt ? "Modelos" : "Models";
			case "tui": return pt ? "Visual (TUI)" : "Appearance (TUI)";
			case "autonomy": return pt ? "Autonomia" : "Autonomy";
			case "j1": return pt ? "Filtro de Risco (J1) — status" : "Risk Filter (J1) — status";
			case "updates": return pt ? "Atualizações" : "Updates";
			case "changelog": return pt ? "Novidades" : "What's New";
			case "doctor": return pt ? "Diagnóstico" : "Diagnostics";
			case "about": return pt ? "Sobre" : "About";
			default: return tabItem.title;
		}
	};
	const tabHelperSubtitle = (tabId) => {
		const pt = isPt();
		switch (tabId) {
			case "gates": return pt ? "Ative ou desative verificações automáticas do Pantheon neste projeto." : "Enable or disable automatic Pantheon safety checks for this project.";
			case "decision": return pt ? "Escolha se decisões difíceis rodam no seu PC (grátis) ou em modelos na nuvem." : "Choose whether tough routing calls run locally (free) or on cloud models.";
			case "j1": return pt ? "Apenas status — filtro de risco antes de ações destrutivas ou externas (definido via env, lido na inicialização; nada aqui altera)." : "Status only — risk check before destructive or external tool calls (configured via env, read at startup; nothing here changes it).";
			case "tui": return pt ? "Idioma, cores, barras e layout da barra lateral no terminal." : "Language, accent colors, gauges, and sidebar layout in the terminal.";
			case "autonomy": return pt ? "Limites mensais de gasto, orçamentos de decisão e agendamentos." : "Monthly spend limits, decision budgets, and schedules.";
			default: return;
		}
	};
	const formatValueDisplay = (val) => {
		if (val === "shadow") return isPt() ? "só registrar (shadow)" : "log only (shadow)";
		if (val === "warn") return isPt() ? "avisar" : "warn";
		if (val === "enforce") return isPt() ? "bloquear" : "block";
		if (!isPt()) return val;
		switch (val) {
			case "active": return "ativo";
			case "off (env unset)": return "desativado (env não definida)";
			case "enabled": return "ativado";
			case "disabled": return "desativado";
			case "granted": return "permitido";
			case "not granted": return "não permitido";
			case "explicit": return "explícito";
			case "auto": return "automático";
			case "local": return "local";
			case "autonomous": return "autônomo";
			case "arbitrated": return "arbitrado";
			case "human review": return "revisão humana";
			case "MISSING":
			case "missing": return "PENDENTE";
			case "auth store": return "login opencode";
			case "env": return "variável env";
			case "config": return "configuração";
			case "never checked": return "nunca verificado";
			case "up to date": return "atualizado";
			case "none": return "nenhum";
			case "inherit": return "herdar";
			default: return val;
		}
	};
	const tab = () => props.tabs()[props.page()] ?? props.tabs()[0] ?? EMPTY_TAB;
	return (() => {
		var _el$ = createElement("box"), _el$2 = createElement("box"), _el$3 = createElement("text"), _el$4 = createElement("b"), _el$6 = createElement("span"), _el$7 = createElement("box"), _el$8 = createElement("box"), _el$9 = createElement("box"), _el$0 = createElement("text"), _el$10 = createElement("box"), _el$11 = createElement("scrollbox");
		insertNode(_el$, _el$2);
		insertNode(_el$, _el$10);
		spread(_el$, mergeProps(() => props.boxRef !== void 0 ? { ref: props.boxRef } : {}, {
			"focusable": true,
			"flexDirection": "column",
			"width": "100%"
		}, () => props.isDialog ? { minWidth: 80 } : {}, () => props.height !== void 0 ? { height: props.height } : {
			flexGrow: 1,
			flexBasis: 0
		}, {
			"minHeight": 0,
			get border() {
				return !props.isDialog;
			}
		}, () => props.isDialog ? {} : { borderStyle: "rounded" }, {
			get borderColor() {
				return memo(() => !!props.isDialog)() ? void 0 : memo(() => !!props.hasKeyboard?.())() ? accent() : props.muted ?? "#52525b";
			},
			"paddingLeft": 1,
			"paddingRight": 1,
			"paddingTop": 0,
			"paddingBottom": 0
		}, () => props.onMouseDown !== void 0 ? { onMouseDown: props.onMouseDown } : {}), true);
		insertNode(_el$2, _el$3);
		insertNode(_el$2, _el$7);
		insertNode(_el$2, _el$8);
		insertNode(_el$2, _el$9);
		setProp(_el$2, "flexDirection", "row");
		setProp(_el$2, "flexWrap", "wrap");
		setProp(_el$2, "alignItems", "center");
		setProp(_el$2, "flexShrink", 0);
		setProp(_el$2, "marginBottom", 1);
		setProp(_el$2, "rowGap", 1);
		insertNode(_el$3, _el$4);
		insertNode(_el$3, _el$6);
		setProp(_el$3, "attributes", 1);
		setProp(_el$3, "wrapMode", "none");
		insertNode(_el$4, createTextNode(`Pantheon`));
		insert(_el$6, () => ` v${props.version}`);
		setProp(_el$7, "width", 2);
		setProp(_el$8, "flexDirection", "row");
		setProp(_el$8, "flexWrap", "wrap");
		setProp(_el$8, "flexGrow", 1);
		setProp(_el$8, "flexShrink", 1);
		setProp(_el$8, "minWidth", 0);
		setProp(_el$8, "columnGap", 1);
		setProp(_el$8, "rowGap", 1);
		insert(_el$8, createComponent(For, {
			get each() {
				return props.tabs();
			},
			children: (t, index) => {
				const isActive = () => index() === props.page();
				return (() => {
					var _el$27 = createElement("box"), _el$28 = createElement("text");
					insertNode(_el$27, _el$28);
					setProp(_el$27, "onMouseDown", () => props.onJumpTab?.(index()));
					setProp(_el$27, "paddingLeft", 1);
					setProp(_el$27, "paddingRight", 1);
					setProp(_el$27, "flexShrink", 0);
					setProp(_el$28, "wrapMode", "none");
					spread(_el$28, mergeProps({ get fg() {
						return memo(() => !!isActive())() ? accent() : props.muted;
					} }, () => isActive() ? { attributes: 1 } : {}), true);
					insert(_el$28, () => `${tabDisplayTitle(t)}${tabDirty(props.draft(), t) ? " ●" : ""}`);
					effect((_$p) => setProp(_el$27, "backgroundColor", isActive() ? selectedBg() : "transparent", _$p));
					return _el$27;
				})();
			}
		}));
		insertNode(_el$9, _el$0);
		setProp(_el$9, "onMouseDown", stopMouseEvent);
		setProp(_el$9, "onMouseUp", (event) => handleMouseClick(event, props.onClose));
		setProp(_el$9, "paddingLeft", 1);
		setProp(_el$9, "flexShrink", 0);
		insertNode(_el$0, createTextNode(`esc`));
		setProp(_el$0, "wrapMode", "none");
		insertNode(_el$10, _el$11);
		setProp(_el$10, "flexDirection", "column");
		setProp(_el$10, "flexGrow", 1);
		setProp(_el$10, "flexBasis", 0);
		setProp(_el$10, "minHeight", 0);
		setProp(_el$10, "overflow", "hidden");
		use((el) => {
			scrollboxRef = el;
		}, _el$11);
		setProp(_el$11, "flexGrow", 1);
		setProp(_el$11, "flexBasis", 0);
		setProp(_el$11, "minHeight", 0);
		spread(_el$11, mergeProps(() => props.maxHeight !== void 0 ? { maxHeight: props.maxHeight } : {}), true);
		insert(_el$11, createComponent(Show, {
			get when() {
				return tabHelperSubtitle(tab().id);
			},
			children: (hint) => (() => {
				var _el$29 = createElement("text");
				setProp(_el$29, "marginBottom", 1);
				insert(_el$29, hint);
				effect((_$p) => setProp(_el$29, "fg", props.muted, _$p));
				return _el$29;
			})()
		}), null);
		insert(_el$11, createComponent(For, {
			get each() {
				return tab().groups;
			},
			children: (group) => (() => {
				var _el$30 = createElement("box");
				setProp(_el$30, "flexDirection", "column");
				setProp(_el$30, "marginBottom", 1);
				insert(_el$30, createComponent(Show, {
					get when() {
						return group.title !== void 0;
					},
					get children() {
						var _el$31 = createElement("text");
						setProp(_el$31, "attributes", 1);
						insert(_el$31, () => group.title);
						effect((_$p) => setProp(_el$31, "fg", props.warn ?? props.fg, _$p));
						return _el$31;
					}
				}), null);
				insert(_el$30, createComponent(For, {
					get each() {
						return group.rows;
					},
					children: (row) => {
						const isSelected = () => row.id === props.selectedId();
						const display = () => props.draft()[row.id] ?? row.value;
						const staged = () => props.draft()[row.id] !== void 0;
						const gutter = () => isSelected() ? "▸ " : "  ";
						const decoLen = () => row.cycle !== void 0 ? 4 : row.action !== void 0 ? 4 : row.id.startsWith("autonomy.gradient.") ? 6 : 0;
						const colNameWidth = () => nameWidth();
						const colValueWidth = () => valueWidth();
						const coreBudget = () => colValueWidth() - decoLen() - (staged() ? 2 : 0);
						const valueCell = () => {
							const core = ellipsizeSettingsValue(formatValueDisplay(display()), coreBudget());
							return row.cycle !== void 0 ? `< ${core} >` : row.action !== void 0 ? `[ ${core} ]` : row.id.startsWith("autonomy.gradient.") ? `[ref] ${core}` : core;
						};
						const noteText = () => {
							const parts = [isSelected() ? settingsRowDetail(row, {
								displayValue: formatValueDisplay(display()),
								nameWidth: colNameWidth(),
								valueWidth: coreBudget()
							}) : void 0, row.note].filter((part) => part !== void 0 && part !== "");
							return parts.length > 0 ? parts.join(" · ") : void 0;
						};
						return (() => {
							var _el$32 = createElement("box"), _el$33 = createElement("box"), _el$34 = createElement("text"), _el$35 = createElement("box");
							insertNode(_el$32, _el$33);
							insertNode(_el$32, _el$35);
							use((el) => {
								if (el) rowRefs.set(row.id, el);
								else rowRefs.delete(row.id);
							}, _el$32);
							setProp(_el$32, "flexDirection", "row");
							setProp(_el$32, "onMouseDown", () => {
								props.onSelectRow?.(row.id);
							});
							insertNode(_el$33, _el$34);
							setProp(_el$33, "flexShrink", 0);
							setProp(_el$34, "wrapMode", "none");
							spread(_el$34, mergeProps({ get fg() {
								return memo(() => !!isSelected())() ? accent() : props.fg;
							} }, () => isSelected() ? { attributes: 1 } : {}), true);
							insert(_el$34, () => `${gutter()}${padCellsEnd(ellipsizeEnd(row.name, colNameWidth()), colNameWidth())}`);
							setProp(_el$35, "width", 2);
							setProp(_el$35, "flexShrink", 0);
							insert(_el$32, createComponent(Show, {
								get when() {
									return memo(() => row.value !== "")() && row.value !== void 0;
								},
								get children() {
									return [(() => {
										var _el$36 = createElement("box"), _el$37 = createElement("text");
										insertNode(_el$36, _el$37);
										setProp(_el$36, "flexShrink", 0);
										setProp(_el$36, "onMouseDown", () => {
											props.onSelectRow?.(row.id);
											props.onCycleValue?.(row.id, 1);
										});
										setProp(_el$37, "wrapMode", "none");
										spread(_el$37, mergeProps({ get fg() {
											return memo(() => !!isSelected())() ? selectedFg() : memo(() => !!staged())() ? accent() : props.muted;
										} }, () => isSelected() || staged() ? { attributes: 1 } : {}), true);
										insert(_el$37, () => padCellsEnd(`${valueCell()}${staged() ? " ●" : ""}`, colValueWidth()));
										effect((_$p) => setProp(_el$36, "width", colValueWidth(), _$p));
										return _el$36;
									})(), (() => {
										var _el$38 = createElement("box");
										setProp(_el$38, "width", 2);
										setProp(_el$38, "flexShrink", 0);
										return _el$38;
									})()];
								}
							}), null);
							insert(_el$32, createComponent(Show, {
								get when() {
									return noteText() !== void 0;
								},
								get children() {
									var _el$39 = createElement("box"), _el$40 = createElement("text");
									insertNode(_el$39, _el$40);
									setProp(_el$39, "flexGrow", 1);
									setProp(_el$39, "flexShrink", 1);
									insert(_el$40, noteText);
									effect((_$p) => setProp(_el$40, "fg", isSelected() ? selectedNoteFg() : props.muted, _$p));
									return _el$39;
								}
							}), null);
							effect((_p$) => {
								var _v$12 = isSelected() ? selectedBg() : "transparent", _v$13 = colNameWidth() + 2;
								_v$12 !== _p$.e && (_p$.e = setProp(_el$32, "backgroundColor", _v$12, _p$.e));
								_v$13 !== _p$.t && (_p$.t = setProp(_el$33, "width", _v$13, _p$.t));
								return _p$;
							}, {
								e: void 0,
								t: void 0
							});
							return _el$32;
						})();
					}
				}), null);
				return _el$30;
			})()
		}), null);
		insert(_el$, createComponent(Show, {
			get when() {
				return props.notice() !== void 0;
			},
			get children() {
				var _el$12 = createElement("text");
				insert(_el$12, (() => {
					var _c$ = memo(() => !!(props.notice()?.startsWith("[OK]") || props.notice()?.startsWith("saved") || props.notice()?.startsWith("salva") || props.notice()?.startsWith("salvo")));
					return () => _c$() ? props.notice() : `[WARN] ${props.notice()}`;
				})());
				effect((_$p) => setProp(_el$12, "fg", props.notice()?.startsWith("[OK]") || props.notice()?.startsWith("saved") || props.notice()?.startsWith("salva") || props.notice()?.startsWith("salvo") ? props.fg : props.warn ?? props.muted, _$p));
				return _el$12;
			}
		}), null);
		insert(_el$, createComponent(Show, {
			get when() {
				return props.confirmExit?.();
			},
			get fallback() {
				return (() => {
					var _el$41 = createElement("box"), _el$55 = createElement("text");
					insertNode(_el$41, _el$55);
					setProp(_el$41, "flexDirection", "column");
					insert(_el$41, createComponent(Show, {
						get when() {
							return draftDirty(props.draft());
						},
						get fallback() {
							return (() => {
								var _el$56 = createElement("box"), _el$57 = createElement("box"), _el$58 = createElement("text"), _el$59 = createElement("text"), _el$61 = createElement("box"), _el$62 = createElement("text"), _el$63 = createElement("text"), _el$65 = createElement("box"), _el$66 = createElement("text"), _el$67 = createElement("box"), _el$68 = createElement("text");
								insertNode(_el$56, _el$57);
								insertNode(_el$56, _el$59);
								insertNode(_el$56, _el$61);
								insertNode(_el$56, _el$63);
								insertNode(_el$56, _el$65);
								insertNode(_el$56, _el$67);
								insertNode(_el$56, _el$68);
								setProp(_el$56, "flexDirection", "row");
								setProp(_el$56, "flexWrap", "wrap");
								setProp(_el$56, "alignItems", "center");
								setProp(_el$56, "flexShrink", 0);
								setProp(_el$56, "rowGap", 1);
								insertNode(_el$57, _el$58);
								setProp(_el$57, "flexShrink", 0);
								setProp(_el$57, "onMouseDown", stopMouseEvent);
								setProp(_el$57, "onMouseUp", (event) => handleMouseClick(event, props.onClose));
								insert(_el$58, () => isPt() ? " Fechar " : " Close ");
								insertNode(_el$59, createTextNode(`  `));
								setProp(_el$59, "flexShrink", 0);
								insertNode(_el$61, _el$62);
								setProp(_el$61, "flexShrink", 0);
								setProp(_el$61, "onMouseDown", () => props.onResetPage?.());
								insert(_el$62, () => isPt() ? " Resetar aba " : " Reset page ");
								insertNode(_el$63, createTextNode(`  `));
								setProp(_el$63, "flexShrink", 0);
								insertNode(_el$65, _el$66);
								setProp(_el$65, "flexShrink", 0);
								setProp(_el$65, "onMouseDown", () => props.onStageDefaults?.());
								insert(_el$66, () => isPt() ? " Padrões " : " Defaults ");
								setProp(_el$67, "flexGrow", 1);
								setProp(_el$67, "minWidth", 1);
								setProp(_el$68, "flexShrink", 0);
								insert(_el$68, () => isPt() ? "sem alterações pendentes" : "no staged changes");
								effect((_p$) => {
									var _v$23 = selectedBg(), _v$24 = buttonFg(), _v$25 = props.muted, _v$26 = selectedBg(), _v$27 = buttonFg(), _v$28 = props.muted, _v$29 = selectedBg(), _v$30 = buttonFg(), _v$31 = props.muted;
									_v$23 !== _p$.e && (_p$.e = setProp(_el$57, "backgroundColor", _v$23, _p$.e));
									_v$24 !== _p$.t && (_p$.t = setProp(_el$58, "fg", _v$24, _p$.t));
									_v$25 !== _p$.a && (_p$.a = setProp(_el$59, "fg", _v$25, _p$.a));
									_v$26 !== _p$.o && (_p$.o = setProp(_el$61, "backgroundColor", _v$26, _p$.o));
									_v$27 !== _p$.i && (_p$.i = setProp(_el$62, "fg", _v$27, _p$.i));
									_v$28 !== _p$.n && (_p$.n = setProp(_el$63, "fg", _v$28, _p$.n));
									_v$29 !== _p$.s && (_p$.s = setProp(_el$65, "backgroundColor", _v$29, _p$.s));
									_v$30 !== _p$.h && (_p$.h = setProp(_el$66, "fg", _v$30, _p$.h));
									_v$31 !== _p$.r && (_p$.r = setProp(_el$68, "fg", _v$31, _p$.r));
									return _p$;
								}, {
									e: void 0,
									t: void 0,
									a: void 0,
									o: void 0,
									i: void 0,
									n: void 0,
									s: void 0,
									h: void 0,
									r: void 0
								});
								return _el$56;
							})();
						},
						get children() {
							var _el$42 = createElement("box"), _el$43 = createElement("box"), _el$44 = createElement("text"), _el$45 = createElement("text"), _el$47 = createElement("box"), _el$48 = createElement("text"), _el$49 = createElement("text"), _el$51 = createElement("box"), _el$52 = createElement("text"), _el$53 = createElement("box"), _el$54 = createElement("text");
							insertNode(_el$42, _el$43);
							insertNode(_el$42, _el$45);
							insertNode(_el$42, _el$47);
							insertNode(_el$42, _el$49);
							insertNode(_el$42, _el$51);
							insertNode(_el$42, _el$53);
							insertNode(_el$42, _el$54);
							setProp(_el$42, "flexDirection", "row");
							setProp(_el$42, "flexWrap", "wrap");
							setProp(_el$42, "alignItems", "center");
							setProp(_el$42, "flexShrink", 0);
							setProp(_el$42, "rowGap", 1);
							insertNode(_el$43, _el$44);
							setProp(_el$43, "flexShrink", 0);
							setProp(_el$43, "onMouseDown", () => props.onSave?.());
							insert(_el$44, () => isPt() ? " Salvar " : " Save ");
							insertNode(_el$45, createTextNode(`  `));
							setProp(_el$45, "flexShrink", 0);
							insertNode(_el$47, _el$48);
							setProp(_el$47, "flexShrink", 0);
							setProp(_el$47, "onMouseDown", () => props.onDiscard?.());
							insert(_el$48, () => isPt() ? " Descartar " : " Discard ");
							insertNode(_el$49, createTextNode(`  `));
							setProp(_el$49, "flexShrink", 0);
							insertNode(_el$51, _el$52);
							setProp(_el$51, "flexShrink", 0);
							setProp(_el$51, "onMouseDown", () => props.onResetPage?.());
							insert(_el$52, () => isPt() ? " Redefinir página " : " Reset page ");
							setProp(_el$53, "flexGrow", 1);
							setProp(_el$53, "minWidth", 1);
							setProp(_el$54, "flexShrink", 0);
							insert(_el$54, () => isPt() ? "alterações não salvas" : "unsaved changes");
							effect((_p$) => {
								var _v$14 = accent(), _v$15 = accentFg(), _v$16 = props.muted, _v$17 = selectedBg(), _v$18 = buttonFg(), _v$19 = props.muted, _v$20 = selectedBg(), _v$21 = buttonFg(), _v$22 = accent();
								_v$14 !== _p$.e && (_p$.e = setProp(_el$43, "backgroundColor", _v$14, _p$.e));
								_v$15 !== _p$.t && (_p$.t = setProp(_el$44, "fg", _v$15, _p$.t));
								_v$16 !== _p$.a && (_p$.a = setProp(_el$45, "fg", _v$16, _p$.a));
								_v$17 !== _p$.o && (_p$.o = setProp(_el$47, "backgroundColor", _v$17, _p$.o));
								_v$18 !== _p$.i && (_p$.i = setProp(_el$48, "fg", _v$18, _p$.i));
								_v$19 !== _p$.n && (_p$.n = setProp(_el$49, "fg", _v$19, _p$.n));
								_v$20 !== _p$.s && (_p$.s = setProp(_el$51, "backgroundColor", _v$20, _p$.s));
								_v$21 !== _p$.h && (_p$.h = setProp(_el$52, "fg", _v$21, _p$.h));
								_v$22 !== _p$.r && (_p$.r = setProp(_el$54, "fg", _v$22, _p$.r));
								return _p$;
							}, {
								e: void 0,
								t: void 0,
								a: void 0,
								o: void 0,
								i: void 0,
								n: void 0,
								s: void 0,
								h: void 0,
								r: void 0
							});
							return _el$42;
						}
					}), _el$55);
					insert(_el$55, () => {
						const currentRow = findRow(tab(), props.selectedId() ?? "");
						if (currentRow?.cycle !== void 0) return isPt() ? "clique ou ›/←/→ alterar · ↑↓ selecionar · tab próxima aba · ctrl+s salvar · ctrl+r redefinir · esc fechar" : "click or ›/←/→ change · ↑↓ select · tab next tab · ctrl+s save · ctrl+r reset page · esc close";
						if (currentRow?.action !== void 0) return isPt() ? "enter ou espaço executar · ↑↓ selecionar · tab próxima aba · ctrl+s salvar · ctrl+r redefinir · esc fechar" : "enter or space run action · ↑↓ select · tab next tab · ctrl+s save · ctrl+r reset page · esc close";
						return isPt() ? "[ref] política de referência (somente leitura) · ↑↓ selecionar · tab próxima aba · esc fechar" : "[ref] documented reference (read-only) · ↑↓ select · tab next tab · esc close";
					});
					effect((_$p) => setProp(_el$55, "fg", props.muted, _$p));
					return _el$41;
				})();
			},
			get children() {
				var _el$13 = createElement("box"), _el$14 = createElement("box"), _el$15 = createElement("text"), _el$16 = createElement("box"), _el$17 = createElement("text"), _el$18 = createElement("text"), _el$20 = createElement("box"), _el$21 = createElement("text"), _el$22 = createElement("text"), _el$24 = createElement("box"), _el$25 = createElement("text"), _el$26 = createElement("text");
				insertNode(_el$13, _el$14);
				insertNode(_el$13, _el$26);
				setProp(_el$13, "flexDirection", "column");
				insertNode(_el$14, _el$15);
				insertNode(_el$14, _el$16);
				insertNode(_el$14, _el$18);
				insertNode(_el$14, _el$20);
				insertNode(_el$14, _el$22);
				insertNode(_el$14, _el$24);
				setProp(_el$14, "flexDirection", "row");
				setProp(_el$15, "attributes", 1);
				insert(_el$15, () => isPt() ? "Deseja salvar as alterações?  " : "Keep your changes?  ");
				insertNode(_el$16, _el$17);
				setProp(_el$16, "onMouseDown", stopMouseEvent);
				setProp(_el$16, "onMouseUp", (event) => handleMouseClick(event, props.onSave));
				insert(_el$17, () => isPt() ? " Salvar " : " Save ");
				insertNode(_el$18, createTextNode(`  `));
				insertNode(_el$20, _el$21);
				setProp(_el$20, "onMouseDown", stopMouseEvent);
				setProp(_el$20, "onMouseUp", (event) => handleMouseClick(event, props.onDiscard));
				insert(_el$21, () => isPt() ? " Descartar " : " Discard ");
				insertNode(_el$22, createTextNode(`  `));
				insertNode(_el$24, _el$25);
				setProp(_el$24, "onMouseDown", stopMouseEvent);
				setProp(_el$24, "onMouseUp", (event) => handleMouseClick(event, props.onCancelExit));
				insert(_el$25, () => isPt() ? " Continuar editando " : " Keep editing ");
				insert(_el$26, () => isPt() ? "ctrl+s salvar · d descartar alterações · esc continuar editando" : "ctrl+s save · d discard the changes · esc keep editing");
				effect((_p$) => {
					var _v$ = accent(), _v$2 = accent(), _v$3 = accentFg(), _v$4 = props.muted, _v$5 = selectedBg(), _v$6 = buttonFg(), _v$7 = props.muted, _v$8 = selectedBg(), _v$9 = buttonFg(), _v$0 = props.muted;
					_v$ !== _p$.e && (_p$.e = setProp(_el$15, "fg", _v$, _p$.e));
					_v$2 !== _p$.t && (_p$.t = setProp(_el$16, "backgroundColor", _v$2, _p$.t));
					_v$3 !== _p$.a && (_p$.a = setProp(_el$17, "fg", _v$3, _p$.a));
					_v$4 !== _p$.o && (_p$.o = setProp(_el$18, "fg", _v$4, _p$.o));
					_v$5 !== _p$.i && (_p$.i = setProp(_el$20, "backgroundColor", _v$5, _p$.i));
					_v$6 !== _p$.n && (_p$.n = setProp(_el$21, "fg", _v$6, _p$.n));
					_v$7 !== _p$.s && (_p$.s = setProp(_el$22, "fg", _v$7, _p$.s));
					_v$8 !== _p$.h && (_p$.h = setProp(_el$24, "backgroundColor", _v$8, _p$.h));
					_v$9 !== _p$.r && (_p$.r = setProp(_el$25, "fg", _v$9, _p$.r));
					_v$0 !== _p$.d && (_p$.d = setProp(_el$26, "fg", _v$0, _p$.d));
					return _p$;
				}, {
					e: void 0,
					t: void 0,
					a: void 0,
					o: void 0,
					i: void 0,
					n: void 0,
					s: void 0,
					h: void 0,
					r: void 0,
					d: void 0
				});
				return _el$13;
			}
		}), null);
		effect((_p$) => {
			var _v$1 = props.fg, _v$10 = { fg: props.muted }, _v$11 = props.muted;
			_v$1 !== _p$.e && (_p$.e = setProp(_el$3, "fg", _v$1, _p$.e));
			_v$10 !== _p$.t && (_p$.t = setProp(_el$6, "style", _v$10, _p$.t));
			_v$11 !== _p$.a && (_p$.a = setProp(_el$0, "fg", _v$11, _p$.a));
			return _p$;
		}, {
			e: void 0,
			t: void 0,
			a: void 0
		});
		return _el$;
	})();
}
let pageApi;
let pendingInitialTabId;
function createWindowController(context, exit) {
	const currentVersion = resolveRunningVersion();
	const workspaceDir = resolveWorkspaceDir(context);
	const initialLoad = readOverridesLoad(workspaceDir);
	const [page, setPage] = createSignal(0);
	const [selected, setSelected] = createSignal(0);
	const [load, setLoad] = createSignal(initialLoad);
	const [overridesScope, setOverridesScope] = createSignal(Object.keys(initialLoad.project).length > 0 ? "project" : "global");
	const [decision, setDecision] = createSignal(readDecisionRouterConfig());
	const [budgets, setBudgets] = createSignal(readDecisionBudgets());
	const [presetTick, setPresetTick] = createSignal(0);
	const [selectedChannel, setSelectedChannel] = createSignal(updateChannelFor(currentVersion));
	const [lastChecked, setLastChecked] = createSignal(void 0);
	const [checking, setChecking] = createSignal(false);
	const [updating, setUpdating] = createSignal(false);
	const [legacyAudit, setLegacyAudit] = createSignal(null);
	const [legacyScanning, setLegacyScanning] = createSignal(false);
	const [legacyCleaning, setLegacyCleaning] = createSignal(false);
	const [legacyNotice, setLegacyNotice] = createSignal(void 0);
	const [confirmPurge, setConfirmPurge] = createSignal(false);
	const [changelogItems, setChangelogItems] = createSignal([]);
	const [draft, setDraft] = createSignal({});
	const [notice, setNotice] = createSignal(void 0);
	const [confirmExit, setConfirmExit] = createSignal(false);
	const activeBundlePath = (() => {
		try {
			return fileURLToPath(import.meta.url);
		} catch {
			return;
		}
	})();
	queueMicrotask(() => {
		try {
			const scan = scanLegacyArtifacts({
				workspaceDir,
				runningVersion: currentVersion,
				...activeBundlePath ? { activeBundlePath } : {}
			});
			setLegacyAudit(scan.summary);
		} catch {}
	});
	createEffect(() => {
		setTuiDraftPreview(draft());
	});
	readChangelogForBundle(import.meta.url).then((text) => {
		if (!text) return;
		const hl = extractHighlights(text, currentVersion);
		if (hl.found) {
			const items = [];
			for (const group of hl.groups) for (const item of group.items) {
				const colon = item.indexOf(": ");
				const emdash = item.indexOf("—");
				const sep = colon !== -1 ? colon : emdash;
				const title = sep !== -1 ? item.slice(0, sep).trim() : item;
				const detail = sep !== -1 ? item.slice(sep + (colon !== -1 ? 2 : 1)).trim() : item;
				items.push({
					title,
					detail,
					group: group.heading ?? void 0
				});
			}
			setChangelogItems(items);
		}
	});
	const presetInput = () => {
		presetTick();
		const projectPath = projectActivePresetPath(workspaceDir);
		return {
			globalName: readActivePresetMarker(globalActivePresetPath())?.name ?? null,
			projectName: readActivePresetMarker(projectPath)?.name ?? null,
			visionModel: readConfiguredVisionModel(workspaceDir),
			agentOverrides: readAgentModelOverrides(projectPath),
			workspaceDir
		};
	};
	const updatesInput = () => {
		const noticeMsg = legacyNotice();
		const input = {
			currentVersion,
			state: readUpdateCheckState(),
			selectedChannel: selectedChannel(),
			checking: checking(),
			updating: updating(),
			legacyAudit: legacyAudit(),
			legacyScanning: legacyScanning(),
			legacyCleaning: legacyCleaning(),
			confirmPurge: confirmPurge(),
			...noticeMsg !== void 0 ? { legacyNotice: noticeMsg } : {},
			nowMs: Date.now()
		};
		const seen = lastChecked();
		if (seen !== void 0) input.lastCheckedVersion = seen;
		return input;
	};
	const tabs = () => {
		const lang = resolveLanguage(tuiPrefs().layout?.language);
		const activeScope = draft()["gates.scope"] ?? overridesScope();
		return [
			buildGatesTab(load(), lang, activeScope),
			buildDecisionTab(decision(), process.env, readAuthProviders(), readConfigProviders(), lang),
			buildPresetTab(presetInput(), lang),
			buildTuiTab(tuiPrefs(), lang),
			buildAutonomyTab({
				budgets: budgets(),
				languagePref: lang,
				schedules: listSchedules(workspaceDir)
			}),
			buildJ1Tab(process.env, isBehaviorDisabled(mergedOverrides(load()), "gate-j1-risk-gate"), lang),
			buildUpdatesTab({
				...updatesInput(),
				languagePref: lang
			}),
			buildChangelogTab(currentVersion, changelogItems(), lang),
			buildDoctorTab({
				runningVersion: currentVersion,
				nodeVersion: process.versions.node,
				load: load(),
				languagePref: lang
			}),
			buildAboutTab(currentVersion, {
				nodeVersion: process.versions.node,
				platform: process.platform,
				preset: readActivePresetMarker(globalActivePresetPath())?.name ?? null,
				decisionEnabled: decision().config.enabled,
				j1Mode: j1ModeFromEnv(),
				languagePref: lang
			})
		];
	};
	if (pendingInitialTabId !== void 0) {
		const requestedTab = pendingInitialTabId;
		pendingInitialTabId = void 0;
		const targetIdx = tabs().findIndex((tab) => tab.id === requestedTab);
		if (targetIdx >= 0) setPage(targetIdx);
	}
	const rows = () => tabRows(tabs()[page()] ?? tabs()[0] ?? EMPTY_TAB);
	const move = (delta) => {
		if (confirmExit()) setConfirmExit(false);
		if (confirmPurge()) setConfirmPurge(false);
		const list = rows();
		if (list.length === 0) return;
		setSelected((current) => Math.min(Math.max(current + delta, 0), list.length - 1));
	};
	const step = (direction) => {
		if (confirmExit()) setConfirmExit(false);
		const row = rows()[selected()];
		if (row === void 0) return;
		setNotice(void 0);
		setDraft(stageValue(draft(), row, direction));
	};
	const checkUpdatesNow = (targetChannel = selectedChannel()) => {
		if (checking()) return;
		setChecking(true);
		setNotice(void 0);
		fetchLatestForChannel(targetChannel).then((latest) => {
			if (latest) {
				setLastChecked(latest);
				setAvailableUpdateVersion(isNewerUpdateAvailable(currentVersion, latest) ? latest : null);
				persistUpdateCheckState(readUpdateCheckState(), latest);
			}
		}).catch(() => {}).finally(() => setChecking(false));
	};
	const runUpdateNow = () => {
		if (updating()) return;
		const isPt = resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
		const pkgSpec = selectedChannel() === "beta" ? "pantheon-opencode@beta" : "pantheon-opencode";
		const finishSuccess = () => {
			setUpdating(false);
			setAvailableUpdateVersion(null);
			setNotice(isPt ? "[OK] plugin atualizado — reinicie o OpenCode para recarregar" : "[OK] plugin updated — restart OpenCode to reload");
			execFile("opencode", ["reload"], {
				cwd: workspaceDir,
				timeout: 15e3,
				windowsHide: true
			}, () => {});
			try {
				context.ui.toast?.show?.({
					variant: "info",
					message: isPt ? "Plugin Pantheon atualizado! Reinicie o OpenCode se o rodapé da TUI não atualizar." : "Pantheon plugin updated! Restart OpenCode if the TUI footer does not refresh."
				});
			} catch {}
		};
		setUpdating(true);
		setNotice(isPt ? `atualizando plugin (${pkgSpec})…` : `updating plugin (${pkgSpec})…`);
		execFile("opencode", [
			"plugin",
			"update",
			pkgSpec
		], {
			cwd: workspaceDir,
			timeout: 6e4,
			windowsHide: true
		}, (err) => {
			if (!err) {
				finishSuccess();
				return;
			}
			execFile("opencode", [
				"plugin",
				"add",
				pkgSpec
			], {
				cwd: workspaceDir,
				timeout: 6e4,
				windowsHide: true
			}, (addErr) => {
				if (!addErr) {
					finishSuccess();
					return;
				}
				execFile("npm", [
					"install",
					"-g",
					pkgSpec
				], {
					timeout: 6e4,
					windowsHide: true
				}, (npmErr) => {
					setUpdating(false);
					if (npmErr) {
						setNotice(isPt ? `execute no terminal: opencode plugin update ${pkgSpec}` : `run in terminal: opencode plugin update ${pkgSpec}`);
						try {
							context.ui.toast?.show?.({
								variant: "warning",
								message: isPt ? `Atualização requer permissão no terminal: execute \`opencode plugin update ${pkgSpec}\`` : `Update requires terminal permissions: run \`opencode plugin update ${pkgSpec}\``
							});
						} catch {}
					} else {
						setAvailableUpdateVersion(null);
						setNotice(isPt ? "[OK] atualização concluída — reinicie o OpenCode para recarregar o plugin" : "[OK] update complete — restart OpenCode to reload the plugin");
						try {
							context.ui.toast?.show?.({
								variant: "info",
								message: isPt ? "Pantheon atualizado com sucesso!" : "Pantheon updated successfully!"
							});
						} catch {}
					}
				});
			});
		});
	};
	const scanLegacyNow = () => {
		if (legacyScanning() || legacyCleaning()) return;
		setLegacyScanning(true);
		setLegacyNotice(void 0);
		try {
			const scan = scanLegacyArtifacts({
				workspaceDir,
				runningVersion: currentVersion,
				...activeBundlePath ? { activeBundlePath } : {}
			});
			setLegacyAudit(scan.summary);
			const isPt = resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
			setNotice(scan.summary.total === 0 ? isPt ? "[OK] nenhum arquivo legado ou obsoleto encontrado" : "[OK] no legacy or obsolete files detected" : isPt ? `${scan.summary.total} arquivo(s) legado(s)/obsoleto(s) (${formatBytes(scan.summary.totalBytes)})` : `found ${scan.summary.total} legacy/obsolete file(s) (${formatBytes(scan.summary.totalBytes)})`);
		} catch {
			setNotice("legacy scan failed");
		} finally {
			setLegacyScanning(false);
		}
	};
	const cleanLegacyNow = () => {
		if (legacyCleaning() || legacyScanning()) return;
		setLegacyCleaning(true);
		const isPt = resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
		try {
			const auditOpts = {
				workspaceDir,
				runningVersion: currentVersion,
				...activeBundlePath ? { activeBundlePath } : {}
			};
			const res = cleanLegacyArtifacts(auditOpts);
			const after = scanLegacyArtifacts(auditOpts);
			setLegacyAudit(after.summary);
			setLoad(readOverridesLoad(workspaceDir));
			const summaryMsg = isPt ? `limpos ${res.removed.length} item(ns) (${formatBytes(res.reclaimedBytes)}), ${res.migratedRecords} registro(s) migrado(s)` : `removed ${res.removed.length} item(s) (${formatBytes(res.reclaimedBytes)}), ${res.migratedRecords} record(s) migrated`;
			setLegacyNotice(summaryMsg);
			setNotice(`[OK] ${summaryMsg}`);
			try {
				context.ui.toast?.show?.({
					variant: res.errors.length > 0 ? "warning" : "info",
					message: summaryMsg
				});
			} catch {}
		} catch {
			setNotice(isPt ? "falha ao limpar arquivos legados" : "legacy cleanup failed");
		} finally {
			setLegacyCleaning(false);
		}
	};
	const purgeLegacyNow = () => {
		if (legacyCleaning() || legacyScanning()) return;
		const isPt = resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
		if (!confirmPurge()) {
			setConfirmPurge(true);
			setNotice(isPt ? "⚠️ Confirmação armada: pressione Enter de novo em \"Apagar dados (.pantheon)\" para confirmar" : "⚠️ Armed: press Enter again on \"Purge Pantheon data\" to erase local .pantheon stores");
			return;
		}
		setConfirmPurge(false);
		setLegacyCleaning(true);
		try {
			const auditOpts = {
				workspaceDir,
				runningVersion: currentVersion,
				...activeBundlePath ? { activeBundlePath } : {}
			};
			const res = purgeAllPantheonData(auditOpts);
			const after = scanLegacyArtifacts(auditOpts);
			setLegacyAudit(after.summary);
			setLoad(readOverridesLoad(workspaceDir));
			const msg = isPt ? `purgados ${res.removed.length} item(ns) (${formatBytes(res.reclaimedBytes)}) — use \`opencode plugin remove pantheon-opencode\` para desinstalar` : `purged ${res.removed.length} item(s) (${formatBytes(res.reclaimedBytes)}) — run \`opencode plugin remove pantheon-opencode\` to uninstall`;
			setLegacyNotice(msg);
			setNotice(`[OK] ${msg}`);
			try {
				context.ui.toast?.show?.({
					variant: res.errors.length > 0 ? "warning" : "info",
					message: msg
				});
			} catch {}
		} catch {
			setNotice(isPt ? "falha ao apagar dados do Pantheon" : "Pantheon data purge failed");
		} finally {
			setLegacyCleaning(false);
		}
	};
	const dispatchWrite = (id, value) => {
		if (id === "update.channel") {
			if (value === "stable" || value === "beta") {
				setSelectedChannel(value);
				checkUpdatesNow(value);
				return { ok: true };
			}
			return {
				ok: false,
				reason: "unknown channel"
			};
		}
		if (id === "gates.scope") {
			if (value === "global" || value === "project") {
				setOverridesScope(value);
				return { ok: true };
			}
			return {
				ok: false,
				reason: "unknown scope"
			};
		}
		if (id.startsWith("gate.")) {
			const behaviorId = id.slice(5);
			if ((draft()["gates.scope"] ?? overridesScope()) === "project") {
				const nextProject = setOverrideState(load().project, behaviorId, value === "disabled" ? "disabled" : "enabled");
				if (nextProject === load().project) return { ok: true };
				try {
					writeProjectOverridesToDisk(workspaceDir, nextProject);
					setLoad({
						...load(),
						project: nextProject
					});
					return { ok: true };
				} catch {
					return {
						ok: false,
						reason: "project overrides disk write failed"
					};
				}
			}
			if (!canWriteOverrides(load())) return {
				ok: false,
				reason: resolveLanguage(tuiPrefs().layout?.language) === "pt-BR" ? "arquivo de overrides ilegível — revise em Configurações -> Atualizações -> Legado e Deriva" : "overrides file unreadable — review in Settings -> Updates -> Legacy & Drift"
			};
			const nextGlobal = setOverrideState(load().global, behaviorId, value === "disabled" ? "disabled" : "enabled");
			if (nextGlobal === load().global) return { ok: true };
			try {
				writeOverridesToDisk({
					...load(),
					global: nextGlobal
				});
				setLoad({
					...load(),
					global: nextGlobal
				});
				return { ok: true };
			} catch {
				return {
					ok: false,
					reason: "overrides disk write failed"
				};
			}
		}
		if (id === "decision.enabled") {
			const current = decision();
			if (current.corrupt) return {
				ok: false,
				reason: "decision-router.json unreadable — repair via `decision-router setup-model`"
			};
			const guarded = setDecisionEnabled(current.config, value === "enabled");
			if (!guarded.ok) return {
				ok: false,
				reason: guarded.reason
			};
			try {
				writeDecisionRouterConfig(guarded.config);
				setDecision({
					config: guarded.config,
					corrupt: false
				});
				return { ok: true };
			} catch {
				return {
					ok: false,
					reason: "decision-router disk write failed"
				};
			}
		}
		if (id === "decision.selection.mode" || id === "decision.selection.target" || id === "decision.consent" || id.startsWith("decision.route.")) {
			const current = decision();
			if (current.corrupt) return {
				ok: false,
				reason: "decision-router.json unreadable — repair via `decision-router setup-model`"
			};
			if (id === "decision.consent" && value === "granted" && current.config.selection.mode === "local" && Object.keys(current.config.routes).length === 0) return {
				ok: false,
				reason: "local mode cannot grant egress consent — select a remote mode or model first"
			};
			const staged = applyDecisionRow(current.config, id, value);
			if (staged === current.config) return {
				ok: false,
				reason: "unknown or invalid value"
			};
			try {
				writeDecisionRouterConfig(staged);
				setDecision({
					config: staged,
					corrupt: false
				});
				return { ok: true };
			} catch {
				return {
					ok: false,
					reason: "decision-router disk write failed"
				};
			}
		}
		if (id === "preset") try {
			if (value === "none") clearActivePreset(globalActivePresetPath());
			else writeActivePreset(globalActivePresetPath(), value);
			setPresetTick((tick) => tick + 1);
			return { ok: true };
		} catch (error) {
			return {
				ok: false,
				reason: error instanceof Error ? error.message : "preset marker write failed"
			};
		}
		if (id.startsWith("preset.agent.")) {
			const agent = id.slice(13);
			try {
				const path = projectActivePresetPath(workspaceDir);
				if (value === "none") clearAgentModelOverride(path, agent);
				else writeAgentModelOverride(path, agent, value);
				setPresetTick((tick) => tick + 1);
				return { ok: true };
			} catch (error) {
				return {
					ok: false,
					reason: error instanceof Error ? error.message : "per-agent model write failed"
				};
			}
		}
		if (id === "preset.vision_model") try {
			writeConfiguredVisionModel(value, workspaceDir);
			setPresetTick((tick) => tick + 1);
			return { ok: true };
		} catch (error) {
			return {
				ok: false,
				reason: error instanceof Error ? error.message : "vision model config write failed"
			};
		}
		if (id === "autonomy.budget.monthly" || id === "autonomy.budget.perDecision") {
			const parsed = parseUsd(value);
			if (parsed === null) return {
				ok: false,
				reason: "invalid USD value"
			};
			const next = { ...budgets() };
			if (id === "autonomy.budget.monthly") next.monthlyUsd = parsed;
			else next.perDecisionUsd = parsed;
			const written = writeDecisionBudgets(next);
			if (!written.ok) return {
				ok: false,
				reason: written.reason
			};
			setBudgets(next);
			return { ok: true };
		}
		if (id.startsWith("tui.")) try {
			mutateTuiPrefs((prefsDraft) => applyTuiRow(prefsDraft, id, value)).then(() => setNotice(void 0)).catch(() => setNotice("tui prefs: persist failed — the change is active for this session only"));
			return { ok: true };
		} catch {
			return {
				ok: false,
				reason: "tui prefs storage unavailable"
			};
		}
		return {
			ok: false,
			reason: "unknown staged row"
		};
	};
	const save = () => {
		const isPt = resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
		if (!draftDirty(draft())) {
			setNotice(isPt ? "nada pendente — ←/→ altera um valor primeiro" : "nothing staged — ←/→ stages a change first");
			return;
		}
		const writer = dispatchWrite;
		const { applied, failed } = applyDraft(orderDecisionDraft(draft()), writer);
		if (applied.length > 0) {
			setDraft(settledDraft(draft(), applied));
			setLoad(readOverridesLoad(workspaceDir));
			setDecision(readDecisionRouterConfig());
			setBudgets(readDecisionBudgets());
			setPresetTick((tick) => tick + 1);
		}
		if (failed.length > 0) setNotice(`${failed.map((f) => `${f.id}: ${f.reason}`).join(" · ")} — ${isPt ? "alterações mantidas" : "staged changes kept"}`);
		else {
			setNotice(isPt ? `[OK] ${applied.length} ${applied.length === 1 ? "alteração salva" : "alterações salvas"}` : `[OK] saved ${applied.length} change${applied.length === 1 ? "" : "s"}`);
			if (confirmExit()) exit();
		}
	};
	const resetPage = () => {
		if (confirmExit()) setConfirmExit(false);
		const tab = tabs()[page()];
		if (tab === void 0) return;
		setDraft(resetTab(draft(), tab));
		setNotice(void 0);
	};
	const stageDefaultsPage = () => {
		if (confirmExit()) setConfirmExit(false);
		const tab = tabs()[page()];
		if (tab === void 0) return;
		setNotice(void 0);
		setDraft(stageDefaults(draft(), tab));
	};
	const nextTab = () => {
		if (confirmExit()) setConfirmExit(false);
		setPage((current) => (current + 1) % tabs().length);
		setSelected(0);
	};
	const close = () => {
		const isPt = resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
		const staged = draftCount(draft());
		if (staged > 0 && !confirmExit()) {
			setConfirmExit(true);
			return;
		}
		if (staged > 0) {
			clearTuiDraftPreview();
			setDraft({});
			try {
				context.ui.toast?.show?.({
					variant: "info",
					message: isPt ? `configurações: ${staged} ${staged === 1 ? "alteração descartada" : "alterações descartadas"}` : `settings: ${staged} staged change${staged === 1 ? "" : "s"} discarded`
				});
			} catch {}
		}
		exit();
	};
	const discard = () => {
		const isPt = resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
		const staged = draftCount(draft());
		clearTuiDraftPreview();
		setDraft({});
		setConfirmExit(false);
		if (staged > 0) try {
			context.ui.toast?.show?.({
				variant: "info",
				message: isPt ? `configurações: ${staged} ${staged === 1 ? "alteração descartada" : "alterações descartadas"}` : `settings: ${staged} staged change${staged === 1 ? "" : "s"} discarded`
			});
		} catch {}
		exit();
	};
	const cancelExit = () => {
		setConfirmExit(false);
	};
	const selectedId = () => rows()[selected()]?.id;
	const selectById = (id) => {
		if (confirmExit()) setConfirmExit(false);
		const index = rows().findIndex((r) => r.id === id);
		if (index !== -1) setSelected(index);
	};
	const cycleRowById = (id, direction) => {
		if (confirmExit()) setConfirmExit(false);
		const list = rows();
		const index = list.findIndex((r) => r.id === id);
		if (index !== -1) {
			setSelected(index);
			const row = list[index];
			if (row?.action === "update-check") checkUpdatesNow();
			else if (row?.action === "update-run") runUpdateNow();
			else if (row?.action === "legacy-scan") {
				setConfirmPurge(false);
				scanLegacyNow();
			} else if (row?.action === "legacy-clean") {
				setConfirmPurge(false);
				cleanLegacyNow();
			} else if (row?.action === "legacy-purge") purgeLegacyNow();
			else if (row) {
				setNotice(void 0);
				setDraft(stageValue(draft(), row, direction));
			}
		}
	};
	return {
		tabs,
		page,
		selectedId,
		draft,
		notice,
		confirmExit: () => confirmExit(),
		api: {
			move,
			step,
			selectById,
			cycleRowById,
			actuate: () => {
				if (confirmExit()) setConfirmExit(false);
				const row = rows()[selected()];
				if (row?.action === "update-check") checkUpdatesNow();
				else if (row?.action === "update-run") runUpdateNow();
				else if (row?.action === "legacy-scan") {
					setConfirmPurge(false);
					scanLegacyNow();
				} else if (row?.action === "legacy-clean") {
					setConfirmPurge(false);
					cleanLegacyNow();
				} else if (row?.action === "legacy-purge") purgeLegacyNow();
				else step(1);
			},
			nextTab,
			prevTab: () => {
				if (confirmExit()) setConfirmExit(false);
				const count = tabs().length;
				if (count > 0) {
					setPage((current) => (current - 1 + count) % count);
					setSelected(0);
				}
			},
			jumpTab: (index) => {
				if (confirmExit()) setConfirmExit(false);
				if (index >= 0 && index < tabs().length) {
					setPage(index);
					setSelected(0);
				}
			},
			save,
			resetPage,
			stageDefaults: stageDefaultsPage,
			close,
			discard,
			cancelExit,
			confirmExit: () => confirmExit()
		},
		cleanup: () => {
			clearTuiDraftPreview();
			pageApi = void 0;
			setBlocking(false);
		}
	};
}
function SettingsPage(props) {
	const returnRoute = props.data?.returnRoute;
	const context = props.context;
	const controller = createWindowController(context, () => navigateBack(context, returnRoute !== void 0 ? { returnRoute } : {}));
	const theme = context.theme?.text ?? {};
	const light = () => resolveThemeIsLight$1(tuiPrefs().theme?.mode, context.themeMode === "light");
	const warn = () => {
		const pref = tuiPrefs().theme?.accent;
		if (pref && pref !== "host" && pref !== "pantheon") return resolveAccentColor(pref, context.theme);
		const hostWarn = context.theme?.text?.feedback?.warning?.base;
		if (pref === "host" && hostWarn) return hostWarn;
		return light() ? "#5b46e5" : "#a896ff";
	};
	try {
		const popMode = context.keymap?.mode?.push?.(ROUTE_MODE);
		if (popMode !== void 0) onCleanup(() => popMode());
	} catch {}
	onCleanup(controller.cleanup);
	setBlocking(true);
	pageApi = controller.api;
	const window = () => createComponent(SettingsWindow, {
		get version() {
			return resolveRunningVersion();
		},
		get tabs() {
			return controller.tabs;
		},
		get page() {
			return controller.page;
		},
		get selectedId() {
			return controller.selectedId;
		},
		get draft() {
			return controller.draft;
		},
		get notice() {
			return controller.notice;
		},
		get confirmExit() {
			return controller.confirmExit;
		},
		get fg() {
			return theme.base;
		},
		get muted() {
			return theme.muted;
		},
		get warn() {
			return warn();
		},
		get light() {
			return light();
		},
		onJumpTab: (idx) => controller.api.jumpTab(idx),
		onSelectRow: (id) => controller.api.selectById?.(id),
		onCycleValue: (id, dir) => controller.api.cycleRowById?.(id, dir),
		onSave: () => controller.api.save(),
		onResetPage: () => controller.api.resetPage(),
		onStageDefaults: () => controller.api.stageDefaults(),
		onClose: () => controller.api.close(),
		onDiscard: () => controller.api.discard?.(),
		onCancelExit: () => controller.api.cancelExit?.()
	});
	const sidebar = () => props.renderSidebar ? props.renderSidebar(context) : null;
	return createComponent(Show, {
		get when() {
			return sidebar();
		},
		get fallback() {
			return window();
		},
		get children() {
			var _el$69 = createElement("box"), _el$70 = createElement("box"), _el$71 = createElement("box");
			insertNode(_el$69, _el$70);
			insertNode(_el$69, _el$71);
			setProp(_el$69, "flexDirection", "row");
			setProp(_el$69, "flexGrow", 1);
			setProp(_el$69, "flexBasis", 0);
			setProp(_el$69, "minHeight", 0);
			setProp(_el$69, "width", "100%");
			setProp(_el$70, "flexDirection", "column");
			setProp(_el$70, "flexGrow", 1);
			setProp(_el$70, "flexBasis", 0);
			setProp(_el$70, "minHeight", 0);
			setProp(_el$70, "minWidth", 0);
			insert(_el$70, window);
			setProp(_el$71, "width", 32);
			setProp(_el$71, "flexShrink", 0);
			setProp(_el$71, "border", true);
			setProp(_el$71, "borderStyle", "single");
			insert(_el$71, sidebar);
			effect((_$p) => setProp(_el$71, "borderColor", theme.muted ?? "#333333", _$p));
			return _el$69;
		}
	});
}
function navigateBack(context, data) {
	try {
		context.ui.router.navigate(data?.returnRoute ?? { type: "home" });
	} catch {}
}
const [dialogOpen, setDialogOpen] = createSignal(false);
let dialogDismiss = () => {};
function openSettingsDialog(context) {
	const controller = createWindowController(context, () => dialogDismiss());
	const theme = context.theme?.text ?? {};
	const light = () => resolveThemeIsLight$1(tuiPrefs().theme?.mode, context.themeMode === "light");
	const warn = () => {
		const pref = tuiPrefs().theme?.accent;
		if (pref && pref !== "host" && pref !== "pantheon") return resolveAccentColor(pref, context.theme);
		const hostWarn = context.theme?.text?.feedback?.warning?.base;
		if (pref === "host" && hostWarn) return hostWarn;
		return light() ? "#5b46e5" : "#a896ff";
	};
	controller.cleanup = () => {
		pageApi = void 0;
		setBlocking(false);
		setDialogOpen(false);
	};
	const close = () => {
		controller.cleanup();
	};
	dialogDismiss = () => {
		try {
			context.ui.dialog.clear();
		} catch {}
		close();
	};
	setBlocking(true);
	setDialogOpen(true);
	pageApi = controller.api;
	const rendererHeight = () => context.renderer?.height ?? 30;
	const maxHeight = () => Math.min(28, Math.max(14, Math.floor(rendererHeight() * .78)));
	try {
		context.ui.dialog.show(() => createComponent(SettingsWindow, {
			get version() {
				return resolveRunningVersion();
			},
			get tabs() {
				return controller.tabs;
			},
			get page() {
				return controller.page;
			},
			get selectedId() {
				return controller.selectedId;
			},
			get draft() {
				return controller.draft;
			},
			get notice() {
				return controller.notice;
			},
			get confirmExit() {
				return controller.confirmExit;
			},
			get fg() {
				return theme.base;
			},
			get muted() {
				return theme.muted;
			},
			get warn() {
				return warn();
			},
			get light() {
				return light();
			},
			isDialog: true,
			get maxHeight() {
				return maxHeight();
			},
			onJumpTab: (idx) => controller.api.jumpTab(idx),
			onSelectRow: (id) => controller.api.selectById?.(id),
			onCycleValue: (id, dir) => controller.api.cycleRowById?.(id, dir),
			onSave: () => controller.api.save(),
			onResetPage: () => controller.api.resetPage(),
			onStageDefaults: () => controller.api.stageDefaults(),
			onClose: () => controller.api.close(),
			onDiscard: () => controller.api.discard?.(),
			onCancelExit: () => controller.api.cancelExit?.()
		}), close);
		context.ui.dialog.set({
			size: "large",
			centered: true
		});
	} catch {}
}
const [settingsOpen, setSettingsOpen] = createSignal(false);
const [activeSessionId, setActiveSessionId] = createSignal();
function routeSessionID(context) {
	try {
		const route = context?.ui?.router?.current?.();
		return route?.type === "session" ? route?.sessionID : void 0;
	} catch {
		return;
	}
}
function closePantheonSettings() {
	if (pageApi) {
		pageApi.close();
		if (pageApi.confirmExit?.()) return;
	}
	setSettingsOpen(false);
	setBlocking(false);
}
function PantheonSettingsSlot(props) {
	onMount(() => {
		setActiveSessionId(props.sessionID);
	});
	onCleanup(() => {
		if (activeSessionId() === props.sessionID) setActiveSessionId(void 0);
	});
	return createComponent(Show, {
		get when() {
			return memo(() => !!settingsOpen())() && (activeSessionId() === props.sessionID || !activeSessionId());
		},
		get children() {
			return createComponent(InSessionSettingsWindow, {
				get context() {
					return props.context;
				},
				get sessionID() {
					return props.sessionID;
				}
			});
		}
	});
}
function InSessionSettingsWindow(props) {
	let windowBox;
	const context = props.context;
	const initialRoom = () => Math.max(14, (context.renderer?.height ?? 30) - 10);
	const [roomHeight, setRoomHeight] = createSignal(initialRoom());
	const [hasKeyboard, setHasKeyboard] = createSignal(false);
	function measureRoom() {
		const box = windowBox;
		if (!box || box.isDestroyed) return;
		let child = box;
		for (let parent = box.parent; parent; child = parent, parent = parent.parent) {
			const siblings = parent.getChildren?.() ?? [];
			const messages = siblings[0];
			if (messages === child || !messages?.getChildren?.().some((item) => "scrollChildIntoView" in item)) continue;
			const otherRows = siblings.filter((item) => item !== child && item !== messages).reduce((total, item) => total + (item.height ?? 0), 0);
			const room = Math.max(12, (parent.height ?? 24) - 1 - otherRows - ((child.height ?? 0) - (box.height ?? 0)));
			if (room !== roomHeight()) queueMicrotask(() => setRoomHeight(room));
			return;
		}
	}
	onMount(() => {
		try {
			context.renderer?.root?.on?.("layout-changed", measureRoom);
			context.renderer?.on?.("resize", measureRoom);
			onCleanup(() => {
				try {
					context.renderer?.root?.off?.("layout-changed", measureRoom);
					context.renderer?.off?.("resize", measureRoom);
				} catch {}
			});
		} catch {}
		measureRoom();
		setTimeout(() => {
			try {
				windowBox?.focus?.();
			} catch {}
		}, 50);
	});
	try {
		const popMode = context.keymap?.mode?.push?.(ROUTE_MODE);
		if (popMode !== void 0) onCleanup(() => popMode());
	} catch {}
	const controller = createWindowController(context, () => {
		setSettingsOpen(false);
		setBlocking(false);
	});
	onCleanup(controller.cleanup);
	pageApi = controller.api;
	const theme = context.theme?.text ?? {};
	const light = () => resolveThemeIsLight$1(tuiPrefs().theme?.mode, context.themeMode === "light");
	const warn = () => {
		const pref = tuiPrefs().theme?.accent;
		if (pref && pref !== "host" && pref !== "pantheon") return resolveAccentColor(pref, context.theme);
		const hostWarn = context.theme?.text?.feedback?.warning?.base;
		if (pref === "host" && hostWarn) return hostWarn;
		return light() ? "#5b46e5" : "#a896ff";
	};
	return createComponent(SettingsWindow, {
		boxRef: (el) => {
			windowBox = el;
			if (el) {
				el.on?.("focused", () => setHasKeyboard(true));
				el.on?.("blurred", () => setHasKeyboard(false));
			}
		},
		get height() {
			return roomHeight();
		},
		get version() {
			return resolveRunningVersion();
		},
		get tabs() {
			return controller.tabs;
		},
		get page() {
			return controller.page;
		},
		get selectedId() {
			return controller.selectedId;
		},
		get draft() {
			return controller.draft;
		},
		get notice() {
			return controller.notice;
		},
		get confirmExit() {
			return controller.confirmExit;
		},
		get fg() {
			return theme.base;
		},
		get muted() {
			return theme.muted;
		},
		get warn() {
			return warn();
		},
		get light() {
			return light();
		},
		hasKeyboard,
		onJumpTab: (idx) => controller.api.jumpTab(idx),
		onSelectRow: (id) => controller.api.selectById?.(id),
		onCycleValue: (id, dir) => controller.api.cycleRowById?.(id, dir),
		onSave: () => controller.api.save(),
		onResetPage: () => controller.api.resetPage(),
		onStageDefaults: () => controller.api.stageDefaults(),
		onClose: () => closePantheonSettings(),
		onDiscard: () => controller.api.discard?.(),
		onCancelExit: () => controller.api.cancelExit?.(),
		onMouseDown: () => {
			try {
				windowBox?.focus?.();
			} catch {}
		}
	});
}
let registeredSidebarRenderer;
function setupPantheonSettings(context, options) {
	registeredSidebarRenderer = options?.renderSidebar;
	try {
		context.ui.router?.register?.({
			name: ROUTE_NAME,
			render: ({ data }) => createComponent(SettingsPage, mergeProps({
				context,
				data
			}, registeredSidebarRenderer ? { renderSidebar: registeredSidebarRenderer } : {}))
		});
		routerAvailable = true;
	} catch {
		routerAvailable = false;
	}
	const routeGated = () => {
		try {
			const route = context.ui?.router?.current?.();
			return route?.type === "plugin" && route.name === "pantheon-settings";
		} catch {
			return false;
		}
	};
	const commands = [
		{
			id: "pantheon.settings.close",
			title: "Close settings",
			bind: "escape,q",
			run: () => {
				if (pageApi === void 0) {
					closePantheonSettings();
					return;
				}
				if (pageApi.confirmExit?.()) {
					pageApi.cancelExit?.();
					return;
				}
				closePantheonSettings();
			}
		},
		{
			id: "pantheon.settings.discard",
			title: "Discard staged changes and exit",
			bind: "d",
			run: () => {
				if (pageApi?.confirmExit?.()) {
					pageApi.discard?.();
					return;
				}
			}
		},
		{
			id: "pantheon.settings.down",
			title: "Select next row",
			bind: "down,j",
			run: () => {
				pageApi?.move(1);
			}
		},
		{
			id: "pantheon.settings.up",
			title: "Select previous row",
			bind: "up,k",
			run: () => {
				pageApi?.move(-1);
			}
		},
		{
			id: "pantheon.settings.cycle.next",
			title: "Stage the next value",
			bind: "right,l",
			run: () => {
				pageApi?.step(1);
			}
		},
		{
			id: "pantheon.settings.cycle.prev",
			title: "Stage the previous value",
			bind: "left,h",
			run: () => {
				pageApi?.step(-1);
			}
		},
		{
			id: "pantheon.settings.actuate",
			title: "Apply / act on the row",
			bind: "enter,space",
			run: () => {
				pageApi?.actuate();
			}
		},
		{
			id: "pantheon.settings.next.tab",
			title: "Next settings tab",
			bind: "tab,]",
			run: () => {
				pageApi?.nextTab();
			}
		},
		{
			id: "pantheon.settings.prev.tab",
			title: "Previous settings tab",
			bind: "shift+tab,[",
			run: () => {
				pageApi?.prevTab?.();
			}
		},
		{
			id: "pantheon.settings.save",
			title: "Save staged changes",
			bind: "ctrl+s",
			run: () => {
				pageApi?.save();
			}
		},
		{
			id: "pantheon.settings.reset.page",
			title: "Reset this tab",
			bind: "ctrl+r",
			run: () => {
				pageApi?.resetPage();
			}
		},
		{
			id: "pantheon.settings.defaults",
			title: "Stage defaults for this tab",
			bind: "ctrl+d",
			run: () => {
				pageApi?.stageDefaults();
			}
		},
		...Array.from({ length: 9 }, (_, index) => ({
			id: `pantheon.settings.tab.${index + 1}`,
			title: `Jump to tab ${index + 1}`,
			bind: String(index + 1),
			run: () => {
				pageApi?.jumpTab(index);
			}
		})),
		{
			id: "pantheon.settings.tab.10",
			title: "Jump to tab 10 (About)",
			bind: "0",
			run: () => {
				pageApi?.jumpTab(9);
			}
		}
	];
	try {
		context.keymap.layer(() => ({
			mode: ROUTE_MODE,
			priority: 1,
			enabled: () => routeGated() || settingsOpen(),
			commands
		}));
	} catch {}
	try {
		context.keymap.layer(() => ({
			mode: "global",
			priority: 1,
			enabled: () => dialogOpen() || settingsOpen(),
			commands
		}));
	} catch {}
}
async function openPantheonSettings(context, options = {}) {
	if (options.initialTab) pendingInitialTabId = options.initialTab;
	const sessionID = context?.sessionID ?? routeSessionID(context) ?? activeSessionId();
	try {
		const viewMode = tuiPrefs().layout?.settingsView ?? "docked";
		if (viewMode !== "dialog" && (viewMode === "fullscreen" || !sessionID) && routerAvailable && context.ui?.router?.navigate) {
			let returnRoute;
			try {
				const current = context.ui.router.current();
				if (!(current.type === "plugin" && current.name === "pantheon-settings")) returnRoute = plainRoute(current);
			} catch {
				returnRoute = void 0;
			}
			context.ui.router.navigate({
				type: "plugin",
				name: ROUTE_NAME,
				...returnRoute !== void 0 ? { data: { returnRoute } } : {}
			});
			return;
		}
		if (viewMode === "dialog") {
			openSettingsDialog(context);
			return;
		}
	} catch {}
	if (!sessionID) {
		openSettingsDialog(context);
		return;
	}
	if (settingsOpen()) {
		if (options.initialTab && pageApi) {
			const targetIdx = [
				"gates",
				"decision",
				"preset",
				"tui",
				"autonomy",
				"j1",
				"updates",
				"changelog",
				"doctor",
				"about"
			].indexOf(options.initialTab);
			if (targetIdx >= 0) {
				pendingInitialTabId = void 0;
				pageApi.jumpTab(targetIdx);
				return;
			}
		}
		closePantheonSettings();
		return;
	}
	setSettingsOpen(true);
	setBlocking(true);
}
// src/todo-state.ts
function summarizeTodos(items) {
	let done = 0;
	let inProgress = 0;
	let pending = 0;
	let cancelled = 0;
	for (const item of items) if (item.status === "completed") done += 1;
	else if (item.status === "in_progress") inProgress += 1;
	else if (item.status === "pending") pending += 1;
	else cancelled += 1;
	const live = items.length - cancelled;
	return {
		total: items.length,
		done,
		inProgress,
		pending,
		cancelled,
		percent: live > 0 ? Math.round(done / live * 100) : 0,
		allDone: live > 0 && done === live
	};
}
function formatTodoProgressBar(percent, width = 12) {
	const cells = Math.max(1, Math.floor(width));
	const filled = Math.round((Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0) / 100 * cells);
	return `${"▰".repeat(filled)}${"▱".repeat(cells - filled)}`;
}
function filterTodos(items, filter) {
	if (filter === "open") return items.filter((i) => i.status === "in_progress" || i.status === "pending");
	if (filter === "done") return items.filter((i) => i.status === "completed" || i.status === "cancelled");
	return [...items];
}
function nextTodoFilter(filter) {
	return filter === "all" ? "open" : filter === "open" ? "done" : "all";
}
const MARKERS = {
	in_progress: "▸",
	pending: "○",
	completed: "✓",
	cancelled: "✕"
};
const ORDER = [
	"in_progress",
	"pending",
	"completed",
	"cancelled"
];
function wrapWords(text, width) {
	const words = text.trim().split(/\s+/).filter(Boolean);
	const lines = [];
	let current = "";
	for (const raw of words) {
		let word = raw;
		while ([...word].length > width) {
			if (current) {
				lines.push(current);
				current = "";
			}
			lines.push([...word].slice(0, width).join(""));
			word = [...word].slice(width).join("");
		}
		if (!current) current = word;
		else if ([...current].length + 1 + [...word].length <= width) current = `${current} ${word}`;
		else {
			lines.push(current);
			current = word;
		}
	}
	if (current) lines.push(current);
	return lines.length > 0 ? lines : [""];
}
/** Rows grouped live → open → closed, each wrapped to `width` cells with a
*  marker on the first line and a hanging indent below. Pure. */
function formatTodoPanelRows(items, width = 60) {
	const inner = Math.max(8, Math.floor(width) - 2);
	return items.map((item, index) => ({
		item,
		index
	})).sort((a, b) => ORDER.indexOf(a.item.status) - ORDER.indexOf(b.item.status) || a.index - b.index).map(({ item, index }) => ({
		status: item.status,
		index,
		lines: wrapWords(item.content, inner).map((line, i) => `${i === 0 ? MARKERS[item.status] : " "} ${line}`)
	}));
}
/** Window of `size` rows that always contains `selected`, scrolling smoothly. */
function todoListWindow(selected, total, size) {
	const span = Math.max(1, Math.floor(size));
	const count = Math.max(0, Math.floor(total));
	if (count <= span) return {
		start: 0,
		end: count
	};
	const clamped = Math.min(Math.max(0, Math.floor(selected)), count - 1);
	const start = Math.min(Math.max(0, clamped - Math.floor(span / 2)), count - span);
	return {
		start,
		end: start + span
	};
}
// src/todo.tsx
const PANEL_WIDTH = 72;
const ROW_WINDOW = 9;
const REFRESH_MS = 1e3;
const FILTERS = [
	"all",
	"open",
	"done"
];
function todoPanelWidthForColumns(columns) {
	if (typeof columns !== "number" || !Number.isFinite(columns)) return PANEL_WIDTH;
	return Math.max(44, Math.min(92, Math.floor(columns) - 24));
}
function todoRowWindowForRows(rows) {
	if (typeof rows !== "number" || !Number.isFinite(rows)) return ROW_WINDOW;
	return Math.max(6, Math.min(20, Math.floor(rows) - 16));
}
function TodoDialogHost(props) {
	let dims;
	try {
		dims = useTerminalDimensions();
	} catch {
		dims = void 0;
	}
	createEffect(() => props.onWidth(todoPanelWidthForColumns(dims?.().width)));
	createEffect(() => props.onRowWindow(todoRowWindowForRows(dims?.().height)));
	return props.children;
}
function filterLabel(filter, isPt) {
	if (filter === "all") return isPt ? "Todos" : "All";
	if (filter === "open") return isPt ? "Abertos" : "Open";
	return isPt ? "Feitos" : "Done";
}
function TodoDialogContent(props) {
	const accent = props.accent ?? (props.light ? "#5b46e5" : "#a896ff");
	const accentFg = props.accentFg ?? (props.light ? "#ffffff" : "#0b1020");
	const selectedBg = props.selectedBg ?? (props.light ? "#e4e4e7" : "#262626");
	const panelWidth = () => props.panelWidth ?? PANEL_WIDTH;
	const rowWindow = () => props.rowWindow ?? ROW_WINDOW;
	const summary = createMemo(() => summarizeTodos(props.items()));
	const rows = createMemo(() => formatTodoPanelRows(filterTodos(props.items(), props.filter()), panelWidth()));
	const win = createMemo(() => todoListWindow(props.selected(), rows().length, rowWindow()));
	const toneFor = (status) => status === "in_progress" ? props.info ?? (props.light ? "#1d4ed8" : "#38bdf8") : status === "completed" ? props.success ?? (props.light ? "#047857" : "#49d9ab") : status === "pending" ? props.fg : props.muted;
	const rule = () => "─".repeat(panelWidth());
	return (() => {
		var _el$ = createElement("box"), _el$2 = createElement("box"), _el$3 = createElement("box"), _el$4 = createElement("box"), _el$5 = createElement("text"), _el$6 = createElement("text"), _el$7 = createElement("text"), _el$8 = createElement("box"), _el$9 = createElement("text"), _el$1 = createElement("box"), _el$10 = createElement("text"), _el$11 = createElement("scrollbox"), _el$14 = createElement("text"), _el$15 = createElement("text");
		insertNode(_el$, _el$2);
		insertNode(_el$, _el$1);
		insertNode(_el$, _el$10);
		insertNode(_el$, _el$11);
		insertNode(_el$, _el$14);
		insertNode(_el$, _el$15);
		setProp(_el$, "flexDirection", "column");
		setProp(_el$, "borderStyle", "rounded");
		setProp(_el$, "borderColor", accent);
		setProp(_el$, "paddingLeft", 2);
		setProp(_el$, "paddingRight", 2);
		setProp(_el$, "paddingTop", 1);
		setProp(_el$, "paddingBottom", 1);
		insertNode(_el$2, _el$3);
		insertNode(_el$2, _el$8);
		setProp(_el$2, "flexDirection", "row");
		setProp(_el$2, "justifyContent", "space-between");
		insertNode(_el$3, _el$4);
		insertNode(_el$3, _el$6);
		insertNode(_el$3, _el$7);
		setProp(_el$3, "flexDirection", "row");
		insertNode(_el$4, _el$5);
		setProp(_el$4, "backgroundColor", accent);
		setProp(_el$4, "paddingLeft", 1);
		setProp(_el$4, "paddingRight", 1);
		setProp(_el$4, "marginRight", 1);
		setProp(_el$5, "fg", accentFg);
		setProp(_el$5, "attributes", 1);
		insert(_el$5, () => props.isPt ? "TAREFAS" : "TASKS");
		setProp(_el$6, "attributes", 1);
		insert(_el$6, () => `${summary().done}/${summary().total}`);
		insert(_el$7, () => `  ${formatTodoProgressBar(summary().percent, 16)} ${summary().percent}%`);
		insertNode(_el$8, _el$9);
		setProp(_el$8, "onMouseDown", stopMouseEvent);
		setProp(_el$8, "onMouseUp", (event) => handleMouseClick(event, () => props.onClose()));
		insertNode(_el$9, createTextNode(`[ Esc / Q ]`));
		setProp(_el$1, "flexDirection", "row");
		setProp(_el$1, "marginTop", 1);
		setProp(_el$1, "gap", 1);
		insert(_el$1, createComponent(For, {
			each: FILTERS,
			children: (filter) => {
				const active = () => props.filter() === filter;
				const count = () => filter === "all" ? summary().total : filter === "open" ? summary().inProgress + summary().pending : summary().done + summary().cancelled;
				return (() => {
					var _el$16 = createElement("box"), _el$17 = createElement("text");
					insertNode(_el$16, _el$17);
					setProp(_el$16, "paddingLeft", 1);
					setProp(_el$16, "paddingRight", 1);
					setProp(_el$16, "onMouseDown", stopMouseEvent);
					setProp(_el$16, "onMouseUp", (event) => handleMouseClick(event, () => props.onFilter(filter)));
					setProp(_el$17, "wrapMode", "none");
					spread(_el$17, mergeProps({ get fg() {
						return memo(() => !!active())() ? accent : props.muted;
					} }, () => active() ? { attributes: 1 } : {}), true);
					insert(_el$17, () => `${filterLabel(filter, props.isPt)} ${count()}`);
					effect((_$p) => setProp(_el$16, "backgroundColor", active() ? selectedBg : void 0, _$p));
					return _el$16;
				})();
			}
		}));
		setProp(_el$10, "marginTop", 1);
		insert(_el$10, rule);
		setProp(_el$11, "flexDirection", "column");
		setProp(_el$11, "marginTop", 1);
		insert(_el$11, createComponent(Show, {
			get when() {
				return rows().length > 0;
			},
			get fallback() {
				return (() => {
					var _el$18 = createElement("text");
					insert(_el$18, (() => {
						var _c$ = memo(() => props.items().length === 0);
						return () => _c$() ? props.isPt ? "Nenhuma tarefa ainda — o agente cria a lista com todowrite." : "No tasks yet — the agent creates the list with todowrite." : props.isPt ? "Nenhuma tarefa neste filtro." : "No tasks in this filter.";
					})());
					effect((_$p) => setProp(_el$18, "fg", props.muted, _$p));
					return _el$18;
				})();
			},
			get children() {
				return [
					createComponent(Show, {
						get when() {
							return win().start > 0;
						},
						get children() {
							var _el$12 = createElement("text");
							insert(_el$12, () => `  ↑ ${win().start} ${props.isPt ? "acima" : "more"}`);
							effect((_$p) => setProp(_el$12, "fg", props.muted, _$p));
							return _el$12;
						}
					}),
					createComponent(For, {
						get each() {
							return rows().slice(win().start, win().end);
						},
						children: (row, local) => {
							const idx = () => win().start + local();
							const sel = () => idx() === props.selected();
							return (() => {
								var _el$19 = createElement("box");
								setProp(_el$19, "flexDirection", "column");
								setProp(_el$19, "onMouseDown", stopMouseEvent);
								setProp(_el$19, "onMouseUp", (event) => handleMouseClick(event, () => props.onSelect(idx())));
								insert(_el$19, createComponent(For, {
									get each() {
										return row.lines;
									},
									children: (line) => (() => {
										var _el$20 = createElement("text");
										setProp(_el$20, "wrapMode", "none");
										spread(_el$20, mergeProps({ get fg() {
											return toneFor(row.status);
										} }, () => row.status === "in_progress" || sel() ? { attributes: 1 } : {}), true);
										insert(_el$20, () => `${sel() ? "▌" : " "}${line}`);
										return _el$20;
									})()
								}));
								effect((_$p) => setProp(_el$19, "backgroundColor", sel() ? selectedBg : void 0, _$p));
								return _el$19;
							})();
						}
					}),
					createComponent(Show, {
						get when() {
							return win().end < rows().length;
						},
						get children() {
							var _el$13 = createElement("text");
							insert(_el$13, () => `  ↓ ${rows().length - win().end} ${props.isPt ? "abaixo" : "more"}`);
							effect((_$p) => setProp(_el$13, "fg", props.muted, _$p));
							return _el$13;
						}
					})
				];
			}
		}));
		setProp(_el$14, "marginTop", 1);
		insert(_el$14, rule);
		setProp(_el$15, "wrapMode", "none");
		insert(_el$15, () => props.isPt ? "↑/↓ mover · f/tab filtro · atualiza ao vivo · esc fechar" : "↑/↓ move · f/tab filter · live updates · esc close");
		effect((_p$) => {
			var _v$ = props.fg, _v$2 = summary().allDone ? props.success ?? (props.light ? "#047857" : "#49d9ab") : accent, _v$3 = props.muted, _v$4 = props.muted, _v$5 = rowWindow(), _v$6 = rowWindow() + 2, _v$7 = props.muted, _v$8 = props.muted;
			_v$ !== _p$.e && (_p$.e = setProp(_el$6, "fg", _v$, _p$.e));
			_v$2 !== _p$.t && (_p$.t = setProp(_el$7, "fg", _v$2, _p$.t));
			_v$3 !== _p$.a && (_p$.a = setProp(_el$9, "fg", _v$3, _p$.a));
			_v$4 !== _p$.o && (_p$.o = setProp(_el$10, "fg", _v$4, _p$.o));
			_v$5 !== _p$.i && (_p$.i = setProp(_el$11, "minHeight", _v$5, _p$.i));
			_v$6 !== _p$.n && (_p$.n = setProp(_el$11, "maxHeight", _v$6, _p$.n));
			_v$7 !== _p$.s && (_p$.s = setProp(_el$14, "fg", _v$7, _p$.s));
			_v$8 !== _p$.h && (_p$.h = setProp(_el$15, "fg", _v$8, _p$.h));
			return _p$;
		}, {
			e: void 0,
			t: void 0,
			a: void 0,
			o: void 0,
			i: void 0,
			n: void 0,
			s: void 0,
			h: void 0
		});
		return _el$;
	})();
}
function openTodoDialog(context, readItems) {
	const isPt = resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
	const [open, setOpen] = createSignal(false);
	const [items, setItems] = createSignal(readItems());
	const [filter, setFilter] = createSignal("all");
	const [selected, setSelected] = createSignal(0);
	const [panelWidth, setPanelWidth] = createSignal(PANEL_WIDTH);
	const [rowWindow, setRowWindow] = createSignal(ROW_WINDOW);
	let dismiss = () => {};
	const visibleCount = () => filterTodos(items(), filter()).length;
	const applyFilter = (next) => {
		setFilter(next);
		setSelected(0);
	};
	let disposeLayer;
	const cleanupLayer = () => {
		try {
			disposeLayer?.();
		} catch {}
		disposeLayer = void 0;
	};
	try {
		const registered = context.keymap.layer(() => ({
			mode: "global",
			priority: 1,
			enabled: () => open(),
			commands: [
				{
					id: "pantheon.todo.close",
					title: "Close todo panel",
					bind: "escape,q",
					run: () => {
						if (!open()) return false;
						dismiss();
					}
				},
				{
					id: "pantheon.todo.up",
					title: "Previous todo",
					bind: "up,k",
					run: () => {
						if (!open()) return false;
						setSelected((cur) => Math.max(0, cur - 1));
					}
				},
				{
					id: "pantheon.todo.down",
					title: "Next todo",
					bind: "down,j",
					run: () => {
						if (!open()) return false;
						setSelected((cur) => Math.min(Math.max(0, visibleCount() - 1), cur + 1));
					}
				},
				{
					id: "pantheon.todo.filter",
					title: "Cycle todo filter",
					bind: "f,tab",
					run: () => {
						if (!open()) return false;
						applyFilter(nextTodoFilter(filter()));
					}
				}
			]
		}));
		if (typeof registered === "function") disposeLayer = registered;
		else if (typeof registered?.dispose === "function") disposeLayer = () => registered.dispose();
	} catch {}
	const close = () => {
		setOpen(false);
		cleanupLayer();
	};
	dismiss = () => {
		try {
			context.ui.dialog.clear();
		} catch {}
		close();
	};
	setOpen(true);
	try {
		const theme = context.theme?.text ?? {};
		const feedback = theme?.feedback ?? {};
		const light = resolveThemeIsLight(tuiPrefs().theme?.mode, context.themeMode === "light");
		context.ui.dialog.show(() => {
			onMount(() => {
				const timer = setInterval(() => {
					try {
						setItems(readItems());
						setSelected((cur) => Math.min(cur, Math.max(0, visibleCount() - 1)));
					} catch {}
				}, REFRESH_MS);
				onCleanup(() => {
					clearInterval(timer);
					cleanupLayer();
				});
			});
			return createComponent(TodoDialogHost, {
				onWidth: setPanelWidth,
				onRowWindow: setRowWindow,
				get children() {
					return createComponent(TodoDialogContent, {
						items,
						filter,
						selected,
						isPt,
						light,
						get panelWidth() {
							return panelWidth();
						},
						get rowWindow() {
							return rowWindow();
						},
						get fg() {
							return theme.base;
						},
						get muted() {
							return theme.muted;
						},
						accent: light ? "#5b46e5" : "#a896ff",
						accentFg: light ? "#ffffff" : "#0b1020",
						get success() {
							return light ? "#047857" : feedback?.success?.base ?? "#49d9ab";
						},
						get info() {
							return light ? "#1d4ed8" : feedback?.info?.base;
						},
						selectedBg: light ? "#e4e4e7" : "#262626",
						onSelect: (idx) => setSelected(idx),
						onFilter: applyFilter,
						onClose: dismiss
					});
				}
			});
		}, close);
		context.ui.dialog.set({
			size: "large",
			centered: true
		});
	} catch {
		close();
	}
}
// src/whats-new-state.ts
/**
* whats-new-state.ts — last-seen version for the one-time "What's new" window.
*
* The TUI shows a dismissable release-highlights dialog once per Pantheon
* version. Whether a version was already seen is persisted next to the other
* opencode-level Pantheon state: `<configDir>/.pantheon/whats-new.json`, the
* same directory that already holds `install-state.json` (scripts/install/
* state.mjs) and the active-preset file the sidebar reads. There is no
* established persistent TUI KV store (the host `api.kv` is per-process), so
* the plugin owns one small JSON file with the atomic-write discipline used
* across the repo (unique tmp + rename, mirrors scripts/install/verify.mjs).
*
* Fail-open everywhere: a missing or corrupt file reads as "never seen" (the
* window may show), a failed write is silent (the window may show again) —
* neither can ever block TUI startup.
*/
/** State file name, kept next to `install-state.json` in `<configDir>/.pantheon/`. */
const WHATS_NEW_STATE_FILENAME = "whats-new.json";
/** Parse a state file body; null when unreadable as the expected shape. */
function parseWhatsNewState(raw) {
	try {
		const parsed = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
		const record = parsed;
		const seen = record.seenVersion;
		if (typeof seen !== "string" && seen !== null) return null;
		return {
			seenVersion: seen,
			updatedAt: String(record.updatedAt ?? "")
		};
	} catch {
		return null;
	}
}
/** Read the persisted state; null when missing or corrupt (never throws). */
async function readWhatsNewState(statePath) {
	try {
		return parseWhatsNewState(await readFile(statePath, "utf8"));
	} catch {
		return null;
	}
}
/**
* Whether the one-time window should show for `version`: any version change
* since the last dismissal (including downgrades). A falsy version — the
* resolver failed — never shows.
*/
async function shouldShowWhatsNew(version, statePath) {
	if (typeof version !== "string" || version.trim() === "") return false;
	return (await readWhatsNewState(statePath))?.seenVersion !== version;
}
/**
* Persist `version` as seen (atomic tmp + rename, 0o600). Never throws: a
* failed write leaves the state untouched and the window may show again —
* the same fail-open contract as the rest of the plugin.
*/
async function markSeenWhatsNew(version, statePath) {
	if (typeof version !== "string" || version.trim() === "") return false;
	const previous = await readWhatsNewState(statePath);
	const next = {
		seenVersion: version,
		updatedAt: (/* @__PURE__ */ new Date()).toISOString()
	};
	const tmpPath = `${statePath}.tmp-${process.pid}`;
	try {
		await mkdir(dirname(statePath), { recursive: true });
		await writeFile(tmpPath, `${JSON.stringify({
			...previous,
			...next
		}, null, 2)}\n`, {
			encoding: "utf8",
			mode: 384
		});
		await rename(tmpPath, statePath);
		return true;
	} catch {
		try {
			await unlink(tmpPath);
		} catch {}
		return false;
	}
}
/** `stat`-based existence probe (async I/O discipline). */
async function pathExists(path) {
	try {
		await stat(path);
		return true;
	} catch {
		return false;
	}
}
/**
* Default state path: `<configDir>/.pantheon/whats-new.json`, resolving the
* OpenCode config directory
* (`$XDG_CONFIG_HOME/opencode` → `~/.opencode`), defaulting to the XDG
* location `init` creates when neither exists yet.
*/
async function defaultWhatsNewStatePath(env = process.env, home = homedir()) {
	const xdgConfig = env.XDG_CONFIG_HOME || join(home, ".config");
	const primary = join(xdgConfig, "opencode");
	if (await pathExists(primary)) return join(primary, ".pantheon", WHATS_NEW_STATE_FILENAME);
	const legacy = join(home, ".opencode");
	if (await pathExists(legacy)) return join(legacy, ".pantheon", WHATS_NEW_STATE_FILENAME);
	return join(primary, ".pantheon", WHATS_NEW_STATE_FILENAME);
}
// src/whats-new-open.ts
/**
* whats-new-open.ts — the show-once decision for the "What's new" window.
*
* Plain data in, plain data out: the entrypoints (index.tsx / index-v2.tsx)
* resolve the running version and the shipped CHANGELOG.md, then hand this
* module a `show` callback that renders the view data through the host's
* dialog API. Keeping the decision JSX-free makes the whole one-time flow
* testable offline (node strips the types natively) — the Solid glue lives in
* whats-new.tsx.
*
* Contract (pinned by tests/tui-whats-new.test.mjs):
*   - shows at most once per version: dismissal marks the version seen;
*   - nothing to show (no version, missing CHANGELOG, empty section) → no
*     window AND no pin — the next start may still show it;
*   - never throws on its own inputs; I/O failures inside the state module
*     are fail-open there.
*/
/** Muted footer hint teaching the dismiss bind. */
const WHATS_NEW_CLOSE_HINT = "esc/q close";
/** Hint variant when the highlights span more than one page. */
const WHATS_NEW_PAGES_HINT = "esc/q close · n next · p back";
/** Hard-wrap one display line into rows of at most `width` columns (>= 10). */
function wrapWhatsNewLine(line, width) {
	const bounded = Number.isInteger(width) && width > 10 ? width : 76;
	const text = String(line);
	if (text.length <= bounded) return [text];
	const rows = [];
	let rest = text;
	while (rest.length > bounded) {
		rows.push(rest.slice(0, bounded));
		rest = rest.slice(bounded);
	}
	if (rest.length > 0) rows.push(rest);
	return rows;
}
/** Slice display lines into fixed-size pages (>= 1 page, empty-safe). */
function paginateWhatsNewLines(lines, pageSize = 14) {
	const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 14;
	if (lines.length === 0) return [[]];
	const pages = [];
	for (let i = 0; i < lines.length; i += size) pages.push(lines.slice(i, i + size));
	return pages;
}
/**
* Open the one-time window when the version changed and highlights exist.
* Returns true when the window was shown; the caller's `onClose` callback
* (both host-initiated and local close binds) must funnel into marking seen.
*/
async function openWhatsNew(input) {
	const { version, statePath, changelogText, show, force = false } = input;
	if (typeof version !== "string" || version.trim() === "") return false;
	if (!force && !await shouldShowWhatsNew(version, statePath)) return false;
	const lines = whatsNewLines(changelogText ? extractHighlights(changelogText, version) : { ...EMPTY_HIGHLIGHTS });
	if (lines.length === 0) return false;
	const pages = paginateWhatsNewLines(lines);
	const data = {
		version,
		title: whatsNewTitle(version),
		lines,
		pages,
		hint: pages.length > 1 ? WHATS_NEW_PAGES_HINT : WHATS_NEW_CLOSE_HINT
	};
	show(() => data, () => {
		markSeenWhatsNew(version, statePath);
	});
	return true;
}
// src/whats-new.tsx
const WHATS_NEW_WIDTH = 72;
function whatsNewWidthForColumns(columns) {
	if (typeof columns !== "number" || !Number.isFinite(columns)) return WHATS_NEW_WIDTH;
	return Math.max(44, Math.min(WHATS_NEW_WIDTH, Math.floor(columns) - 16));
}
function WhatsNewHost(props) {
	let dims;
	try {
		dims = useTerminalDimensions();
	} catch {
		dims = void 0;
	}
	createEffect(() => props.onWidth(whatsNewWidthForColumns(dims?.().width)));
	return props.children;
}
/** Window body: title, rule, the current page (wrapped), footer action bar with OK button. */
function WhatsNewContent(props) {
	const isPt = () => props.isPt ?? resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
	const panelWidth = () => props.panelWidth ?? WHATS_NEW_WIDTH;
	const light = () => props.light === true;
	const badgeBg = () => props.warn ?? (light() ? "#b45309" : "#fba970");
	const badgeFg = () => light() ? "#ffffff" : "#000000";
	const buttonBg = () => light() ? "#e4e4e7" : "#262626";
	const buttonFg = () => light() ? "#18181b" : "#ffffff";
	const rows = () => {
		const current = props.data.pages[Math.min(props.page(), props.pageCount() - 1)] ?? [];
		const wrapped = [];
		for (const line of current) wrapped.push(...wrapWhatsNewLine(line, panelWidth()));
		return wrapped;
	};
	return (() => {
		var _el$ = createElement("box"), _el$2 = createElement("box"), _el$3 = createElement("box"), _el$4 = createElement("box"), _el$5 = createElement("text"), _el$6 = createElement("text"), _el$7 = createElement("box"), _el$8 = createElement("text"), _el$0 = createElement("box"), _el$1 = createElement("text"), _el$10 = createElement("box"), _el$11 = createElement("box"), _el$12 = createElement("text"), _el$13 = createElement("box"), _el$14 = createElement("box"), _el$20 = createElement("text"), _el$21 = createElement("box"), _el$22 = createElement("text");
		insertNode(_el$, _el$2);
		insertNode(_el$, _el$0);
		insertNode(_el$, _el$10);
		insertNode(_el$, _el$11);
		insertNode(_el$, _el$13);
		setProp(_el$, "flexDirection", "column");
		setProp(_el$, "borderStyle", "rounded");
		setProp(_el$, "paddingLeft", 2);
		setProp(_el$, "paddingRight", 2);
		setProp(_el$, "paddingTop", 1);
		setProp(_el$, "paddingBottom", 1);
		insertNode(_el$2, _el$3);
		insertNode(_el$2, _el$7);
		setProp(_el$2, "flexDirection", "row");
		setProp(_el$2, "alignItems", "center");
		setProp(_el$2, "justifyContent", "space-between");
		insertNode(_el$3, _el$4);
		insertNode(_el$3, _el$6);
		setProp(_el$3, "flexDirection", "row");
		setProp(_el$3, "alignItems", "center");
		insertNode(_el$4, _el$5);
		setProp(_el$4, "paddingLeft", 1);
		setProp(_el$4, "paddingRight", 1);
		setProp(_el$4, "marginRight", 1);
		setProp(_el$4, "flexShrink", 0);
		setProp(_el$5, "attributes", 1);
		setProp(_el$5, "wrapMode", "none");
		insert(_el$5, () => isPt() ? "NOVIDADES" : "WHAT'S NEW");
		setProp(_el$6, "attributes", 1);
		setProp(_el$6, "wrapMode", "none");
		insert(_el$6, () => props.data.title);
		insertNode(_el$7, _el$8);
		setProp(_el$7, "flexShrink", 0);
		setProp(_el$7, "onMouseDown", stopMouseEvent);
		setProp(_el$7, "onMouseUp", (event) => handleMouseClick(event, props.onClose));
		insertNode(_el$8, createTextNode(`[ Esc / Q ]`));
		setProp(_el$8, "wrapMode", "none");
		insertNode(_el$0, _el$1);
		setProp(_el$0, "flexDirection", "row");
		setProp(_el$0, "height", 1);
		setProp(_el$0, "marginTop", 1);
		setProp(_el$0, "marginBottom", 1);
		insert(_el$1, () => "─".repeat(panelWidth()));
		setProp(_el$10, "flexDirection", "column");
		setProp(_el$10, "minHeight", 8);
		insert(_el$10, createComponent(For, {
			get each() {
				return rows();
			},
			children: (line) => {
				const isBullet = line.startsWith("• ");
				return (() => {
					var _el$23 = createElement("text");
					spread(_el$23, mergeProps({ get fg() {
						return isBullet ? props.fg : props.muted;
					} }, isBullet ? { attributes: 1 } : {}), true);
					insert(_el$23, line);
					return _el$23;
				})();
			}
		}));
		insertNode(_el$11, _el$12);
		setProp(_el$11, "flexDirection", "row");
		setProp(_el$11, "height", 1);
		setProp(_el$11, "marginTop", 1);
		insert(_el$12, () => "─".repeat(panelWidth()));
		insertNode(_el$13, _el$14);
		insertNode(_el$13, _el$21);
		setProp(_el$13, "flexDirection", "row");
		setProp(_el$13, "alignItems", "center");
		setProp(_el$13, "justifyContent", "space-between");
		setProp(_el$13, "marginTop", 1);
		insertNode(_el$14, _el$20);
		setProp(_el$14, "flexDirection", "row");
		setProp(_el$14, "alignItems", "center");
		insert(_el$14, createComponent(Show, {
			get when() {
				return props.pageCount() > 1;
			},
			get children() {
				return [
					(() => {
						var _el$15 = createElement("box"), _el$16 = createElement("text");
						insertNode(_el$15, _el$16);
						setProp(_el$15, "paddingLeft", 1);
						setProp(_el$15, "paddingRight", 1);
						setProp(_el$15, "marginRight", 1);
						setProp(_el$15, "onMouseDown", stopMouseEvent);
						setProp(_el$15, "onMouseUp", (event) => handleMouseClick(event, props.onPrev));
						insert(_el$16, () => isPt() ? "‹ Anterior" : "‹ Prev");
						effect((_p$) => {
							var _v$ = buttonBg(), _v$2 = buttonFg();
							_v$ !== _p$.e && (_p$.e = setProp(_el$15, "backgroundColor", _v$, _p$.e));
							_v$2 !== _p$.t && (_p$.t = setProp(_el$16, "fg", _v$2, _p$.t));
							return _p$;
						}, {
							e: void 0,
							t: void 0
						});
						return _el$15;
					})(),
					(() => {
						var _el$17 = createElement("text");
						setProp(_el$17, "marginRight", 1);
						insert(_el$17, () => `${props.page() + 1} / ${props.pageCount()}`);
						effect((_$p) => setProp(_el$17, "fg", props.muted, _$p));
						return _el$17;
					})(),
					(() => {
						var _el$18 = createElement("box"), _el$19 = createElement("text");
						insertNode(_el$18, _el$19);
						setProp(_el$18, "paddingLeft", 1);
						setProp(_el$18, "paddingRight", 1);
						setProp(_el$18, "marginRight", 1);
						setProp(_el$18, "onMouseDown", stopMouseEvent);
						setProp(_el$18, "onMouseUp", (event) => handleMouseClick(event, props.onNext));
						insert(_el$19, () => isPt() ? "Próxima ›" : "Next ›");
						effect((_p$) => {
							var _v$3 = buttonBg(), _v$4 = buttonFg();
							_v$3 !== _p$.e && (_p$.e = setProp(_el$18, "backgroundColor", _v$3, _p$.e));
							_v$4 !== _p$.t && (_p$.t = setProp(_el$19, "fg", _v$4, _p$.t));
							return _p$;
						}, {
							e: void 0,
							t: void 0
						});
						return _el$18;
					})()
				];
			}
		}), _el$20);
		insert(_el$20, () => isPt() ? "Enter / Esc / Q fechar" : "Enter / Esc / Q close");
		insertNode(_el$21, _el$22);
		setProp(_el$21, "paddingLeft", 2);
		setProp(_el$21, "paddingRight", 2);
		setProp(_el$21, "onMouseDown", stopMouseEvent);
		setProp(_el$21, "onMouseUp", (event) => handleMouseClick(event, props.onClose));
		setProp(_el$22, "attributes", 1);
		insert(_el$22, () => isPt() ? "OK, Entendido" : "OK, Got it");
		effect((_p$) => {
			var _v$5 = badgeBg(), _v$6 = badgeBg(), _v$7 = badgeFg(), _v$8 = props.fg, _v$9 = props.muted, _v$0 = props.muted, _v$1 = props.muted, _v$10 = props.muted, _v$11 = badgeBg(), _v$12 = badgeFg();
			_v$5 !== _p$.e && (_p$.e = setProp(_el$, "borderColor", _v$5, _p$.e));
			_v$6 !== _p$.t && (_p$.t = setProp(_el$4, "backgroundColor", _v$6, _p$.t));
			_v$7 !== _p$.a && (_p$.a = setProp(_el$5, "fg", _v$7, _p$.a));
			_v$8 !== _p$.o && (_p$.o = setProp(_el$6, "fg", _v$8, _p$.o));
			_v$9 !== _p$.i && (_p$.i = setProp(_el$8, "fg", _v$9, _p$.i));
			_v$0 !== _p$.n && (_p$.n = setProp(_el$1, "fg", _v$0, _p$.n));
			_v$1 !== _p$.s && (_p$.s = setProp(_el$12, "fg", _v$1, _p$.s));
			_v$10 !== _p$.h && (_p$.h = setProp(_el$20, "fg", _v$10, _p$.h));
			_v$11 !== _p$.r && (_p$.r = setProp(_el$21, "backgroundColor", _v$11, _p$.r));
			_v$12 !== _p$.d && (_p$.d = setProp(_el$22, "fg", _v$12, _p$.d));
			return _p$;
		}, {
			e: void 0,
			t: void 0,
			a: void 0,
			o: void 0,
			i: void 0,
			n: void 0,
			s: void 0,
			h: void 0,
			r: void 0,
			d: void 0
		});
		return _el$;
	})();
}
/**
* Entry glue: resolve version + shipped CHANGELOG.md, then show the window
* through the host dialog stack once (or on demand when `options.force` is set).
* Never throws.
*/
async function maybeShowWhatsNew(context, options = {}) {
	try {
		const version = await resolveRunningVersion$1(import.meta.url);
		if (!version) return;
		const statePath = await defaultWhatsNewStatePath();
		const changelogText = await readChangelogForBundle(import.meta.url);
		const [open, setOpen] = createSignal(false);
		const [page, setPage] = createSignal(0);
		const [panelWidth, setPanelWidth] = createSignal(WHATS_NEW_WIDTH);
		let viewData;
		const pageCount = () => Math.max(1, Math.ceil(viewData?.pages.length ?? 1));
		let dismiss = () => {};
		let disposeLayer;
		const cleanupLayer = () => {
			try {
				disposeLayer?.();
			} catch {}
			disposeLayer = void 0;
		};
		try {
			const registered = context.keymap.layer(() => ({
				mode: "global",
				enabled: () => open(),
				commands: [
					{
						id: "pantheon.whats-new.confirm",
						title: "Confirm and close what is new",
						bind: "enter,space",
						run: () => {
							if (!open()) return false;
							dismiss();
						}
					},
					{
						id: "pantheon.whats-new.close",
						title: "Close what is new",
						bind: "escape,q",
						run: () => {
							if (!open()) return false;
							dismiss();
						}
					},
					{
						id: "pantheon.whats-new.next",
						title: "Próxima página",
						bind: "n,right",
						run: () => {
							if (!open()) return false;
							setPage((current) => Math.min(current + 1, pageCount() - 1));
						}
					},
					{
						id: "pantheon.whats-new.prev",
						title: "Página anterior",
						bind: "p,left",
						run: () => {
							if (!open()) return false;
							setPage((current) => Math.max(current - 1, 0));
						}
					}
				]
			}));
			if (typeof registered === "function") disposeLayer = registered;
			else if (typeof registered?.dispose === "function") disposeLayer = () => registered.dispose();
		} catch {}
		await openWhatsNew({
			version,
			statePath,
			changelogText,
			force: options.force === true,
			show: (render, onClose) => {
				const close = () => {
					setOpen(false);
					cleanupLayer();
					onClose();
				};
				dismiss = () => {
					try {
						context.ui.dialog.clear();
					} catch {}
					close();
				};
				viewData = render();
				setPage(0);
				setOpen(true);
				try {
					const theme = context.theme?.text ?? {};
					const light = resolveThemeIsLight(tuiPrefs().theme?.mode, context.themeMode === "light");
					const warn = theme?.feedback?.warning?.base ?? (light ? "#b45309" : "#fba970");
					context.ui.dialog.show(() => {
						onCleanup(() => cleanupLayer());
						return createComponent(WhatsNewHost, {
							onWidth: setPanelWidth,
							get children() {
								return createComponent(WhatsNewContent, {
									data: viewData,
									page,
									pageCount,
									light,
									get panelWidth() {
										return panelWidth();
									},
									get fg() {
										return theme.base;
									},
									get muted() {
										return theme.muted;
									},
									warn,
									onClose: dismiss,
									onNext: () => setPage((current) => Math.min(current + 1, pageCount() - 1)),
									onPrev: () => setPage((current) => Math.max(current - 1, 0))
								});
							}
						});
					}, close);
					context.ui.dialog.set({
						size: "large",
						centered: true
					});
				} catch {
					cleanupLayer();
				}
			}
		});
	} catch {}
}
// src/index.tsx
/** @jsxImportSource @opentui/solid */
/** True when `NO_COLOR` is set (non-empty), `TERM=dumb`, or `PANTHEON_ASCII=1`. */
function isNoColorEnv(env = process.env) {
	if (typeof env.NO_COLOR === "string" && env.NO_COLOR.length > 0) return true;
	if (env.TERM === "dumb") return true;
	if (env.PANTHEON_ASCII === "1") return true;
	return false;
}
const ASCII_GLYPH_MAP = {
	"▸": ">",
	"◈": "*",
	"✦": "*",
	"↑": "^",
	"↓": "v",
	"█": "#",
	"▓": "#",
	"▒": "=",
	"░": "-",
	"•": "-",
	"─": "-"
};
/** Map Unicode status glyphs / meter bars to ASCII equivalents in NO_COLOR/ASCII mode (#605). */
function formatStatusGlyph(text, ascii) {
	if (!ascii) return text;
	let out = "";
	for (const ch of text) out += ASCII_GLYPH_MAP[ch] ?? ch;
	return out;
}
/** Compact single-line update badge clamped to `maxCells` so it never wraps awkwardly. */
function formatSidebarUpdateBadge(currentVersion, availableVersion, isPt, maxCells = 28, ascii = false) {
	const raw = formatUpdateBadge(currentVersion, availableVersion, {
		isPt,
		compact: true
	});
	if (!raw) return null;
	return clipToCellWidth(formatStatusGlyph(raw, ascii), maxCells);
}
/** Single-line active plan label clamped to `maxCells` so it never wraps a trailing glyph. */
function formatSidebarActivePlan(title, isPt, maxCells = 28, ascii = false) {
	const prefix = formatStatusGlyph(isPt ? "▸ Plano: " : "▸ Plan: ", ascii);
	return `${prefix}${clipToCellWidth(title, Math.max(1, maxCells - cellWidth(prefix)))}`;
}
/** Concise command hints that fit gracefully on narrow 50-col terminals (#605). */
function formatHomeCommandHints(isPt, columns) {
	if (typeof columns === "number" && Number.isFinite(columns) && columns < 80) return isPt ? "/cockpit · /artifacts · /todo · /settings" : "/cockpit · /artifacts · /todo · /settings";
	return isPt ? "Atalhos: /pantheon-cockpit (Equipe) · /pantheon-artifacts (Docs & Planos) · /pantheon-todo (Tarefas) · /pantheon-settings" : "Commands: /pantheon-cockpit (Team) · /pantheon-artifacts (Docs & Plans) · /pantheon-todo (Tasks) · /pantheon-settings";
}
/** Localized PromptFooter status line with optional ASCII glyph fallback. */
function formatPromptFooterText(presetName, runningCount, isPt, ascii = false) {
	const marker = formatStatusGlyph("▸", ascii);
	const spark = formatStatusGlyph("✦", ascii);
	return `${marker}${presetName ?? "default"} · ${spark}${runningCount} ${isPt ? runningCount === 1 ? "ativo" : "ativos" : "active"}`;
}
const SINGLETON = Symbol.for("pantheon.tui.v2.loaded");
function resolveSiblingCoreVersion() {
	try {
		const candidates = [
			new URL("../../package.json", import.meta.url),
			new URL("../../../package.json", import.meta.url),
			new URL("../../../../package.json", import.meta.url)
		];
		for (const candidate of candidates) try {
			const parsed = JSON.parse(readFileSync(candidate, "utf8"));
			if (parsed.name === "pantheon-opencode" && typeof parsed.version === "string") {
				const trimmed = parsed.version.trim();
				if (trimmed) return trimmed;
			}
		} catch {}
	} catch {}
}
/** How often the sidebar re-reads .pantheon/active-preset.json so
*  `set-tier` changes made while opencode is open show up within ~30s. */
const PRESET_REFRESH_MS = 3e4;
/** Running-row spinner cadence. */
const SPINNER_INTERVAL_MS = 80;
/** Bounded warm-up: sync at most this many sessions at plugin load. */
const WARMUP_SESSION_LIMIT = 24;
/** Sidebar body shown while the host has not published a session yet. */
const SIDEBAR_WAITING_LABEL = "Waiting for session…";
/** Delegate-completion toast title. */
const TOAST_TITLE = "Pantheon";
/** Marker before the preset label (fixed header, home status, prompt footer).
*  `▸` U+25B8 is one cell; the previous bolt (U+26A1) carries
*  Emoji_Presentation and is measured as two cells, which misaligned the line. */
const PRESET_MARKER = "▸";
/** Git ahead / behind arrows (U+2191 / U+2193), one cell each — the glyphs the
*  reference sidebars use for `↑ahead ↓behind`. */
const GIT_ARROW_UP = "↑";
const GIT_ARROW_DOWN = "↓";
/** One event name the host publishes on `data.on` — the OpenCode V2 union. */
/** V2 events that refresh the sidebar. V1 also listened to `session.updated`,
*  but that name is absent from the OpenCode V2 event union (verified against
*  `@opencode/client`'s `OpenCodeEvent`), so the valid events that carry the
*  same state changes are used instead: `session.renamed` /
*  `session.metadata.updated` / `session.moved` (the mutations `session.updated`
*  used to stand for) and `session.idle` (a child finishing). `satisfies` keeps
*  the literals while making a name outside the union a type error (surfaced by
*  `tsc -p tsconfig.build.json`), and the sidebar test asserts the same names
*  against the installed union at runtime. */
const SIDEBAR_REFRESH_EVENTS = [
	"session.created",
	"session.renamed",
	"session.metadata.updated",
	"session.moved",
	"session.idle",
	"session.status",
	"session.deleted",
	"session.execution.started",
	"session.execution.succeeded",
	"session.execution.failed",
	"session.execution.interrupted",
	"session.message.content.updated",
	"session.tool.input.started",
	"session.tool.called",
	"session.tool.success",
	"session.tool.failed",
	"session.step.ended",
	"session.usage.updated",
	"session.permissions"
];
/** One `overrides.agents[<agent>]` entry from active-preset.json. */
/** The override map the CLI wrote into active-preset.json. */
/** A preset plus the explicit overrides stored next to it. */
function emptyOverrides() {
	return { agents: {} };
}
/** Keep only well-formed per-agent overrides: unknown keys are ignored and a
*  non-string model/variant is dropped instead of leaking into the render. */
function parsePresetOverrides(value) {
	const overrides = emptyOverrides();
	if (!value || typeof value !== "object") return overrides;
	const agents = value.agents;
	if (!agents || typeof agents !== "object") return overrides;
	for (const [agent, entry] of Object.entries(canonicalAgentRecord(agents))) {
		if (agent === "" || !entry || typeof entry !== "object") continue;
		const model = entry.model;
		const variant = entry.variant;
		const override = {};
		if (typeof model === "string" && model !== "") override.model = model;
		if (typeof variant === "string" && variant !== "") override.variant = variant;
		if (override.model !== void 0 || override.variant !== void 0) overrides.agents[agent] = override;
	}
	return overrides;
}
/** Read .pantheon/active-preset.json — first existing candidate wins; malformed
*  JSON or a `preset` that is missing, empty or "none" → null (no fall-through
*  to lower candidates). The explicit per-agent overrides stored in the same
*  file come along so the sidebar can mark them with `*`. */
async function readActivePresetDetail(cwd) {
	const xdgConfig = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
	const candidates = [
		join(cwd, ".pantheon", "active-preset.json"),
		join(xdgConfig, "opencode", ".pantheon", "active-preset.json"),
		join(homedir(), ".opencode", ".pantheon", "active-preset.json")
	];
	for (const candidate of candidates) {
		let raw;
		try {
			raw = await readFile(candidate, "utf8");
		} catch {
			continue;
		}
		try {
			const parsed = JSON.parse(raw);
			const name = parsed && typeof parsed === "object" ? parsed.preset : void 0;
			if (typeof name !== "string" || name.length === 0 || name === "none") return null;
			return {
				info: {
					name,
					source: "file"
				},
				overrides: parsePresetOverrides(parsed.overrides)
			};
		} catch {
			return null;
		}
	}
	return null;
}
/** Env leg of resolution: PANTHEON_MODEL_PRESET set and !== 'none' wins. */
function presetFromEnv(env) {
	const name = env.PANTHEON_MODEL_PRESET;
	if (name !== void 0 && name !== "" && name !== "none") return {
		name,
		source: "env"
	};
	return {
		name: null,
		source: null
	};
}
/** Resolve the active preset plus its per-agent overrides: env > file > default.
*  An env-selected preset has no file overrides by construction. */
async function resolveActivePresetForTui(env, cwd) {
	const envPreset = presetFromEnv(env);
	if (envPreset.source === "env") return {
		info: envPreset,
		overrides: emptyOverrides()
	};
	return await readActivePresetDetail(cwd) ?? {
		info: {
			name: null,
			source: null
		},
		overrides: emptyOverrides()
	};
}
/** `SessionInfo.id` is always a `ses…` handle. Guarded so a placeholder or a
*  foreign id never reaches the status/navigate APIs. */
function isValidSessionID(id) {
	return typeof id === "string" && id.startsWith("ses");
}
function numberOrNull(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}
/** Model reference shapes the host publishes: `ModelRef` objects, bare ids, or
*  `provider/model` strings. Returns the id part, never throws. */
function modelRefID(ref) {
	if (typeof ref === "string") return ref === "" ? null : ref;
	if (ref && typeof ref === "object") {
		const id = ref.id;
		if (typeof id === "string" && id !== "") return id;
	}
	return null;
}
/** Short display id: the segment after the last `/` (`opencode-go/kimi-k3` →
*  `kimi-k3`), truncated so a long id never wraps the sidebar. */
function shortModelID(ref, max = 24) {
	const id = modelRefID(ref);
	if (id === null) return null;
	const segment = id.slice(id.lastIndexOf("/") + 1);
	if (segment === "") return null;
	return segment.length > max ? `${segment.slice(0, Math.max(1, max - 1))}…` : segment;
}
/** `providerID` of a model reference, trimmed; null when absent/blank. Derived
*  only from what the host already published — never a lookup table. */
function providerIDFromRef(ref) {
	if (ref === null || typeof ref !== "object") return null;
	const providerID = ref.providerID;
	return typeof providerID === "string" && providerID.trim() !== "" ? providerID.trim() : null;
}
/** Provider for a bare-string model reference: match its id (or bare segment)
*  in the host model list. Null when the list cannot answer. */
function providerIDFromModels(models, ref) {
	if (!Array.isArray(models)) return null;
	const id = modelRefID(ref);
	if (id === null) return null;
	const segment = id.slice(id.lastIndexOf("/") + 1);
	for (const model of models) {
		if (!model || typeof model !== "object") continue;
		const modelID = typeof model.modelID === "string" ? model.modelID : "";
		const rowID = typeof model.id === "string" ? model.id : "";
		if (modelID !== id && rowID !== id && modelID !== segment && rowID !== segment) continue;
		const providerID = providerIDFromRef(model);
		if (providerID !== null) return providerID;
	}
	return null;
}
/** Resolve `model.limit.context` for a model reference. Match order: the
*  provider-qualified id, then the bare id (the host's `id`/`modelID` fields).
*  Absent/ambiguous models degrade to null so the gauge is simply omitted. */
function resolveContextLimit(models, ref) {
	const id = modelRefID(ref);
	if (id === null) return null;
	const providerID = ref && typeof ref === "object" ? ref.providerID : void 0;
	const segment = id.slice(id.lastIndexOf("/") + 1);
	const matches = models.filter((model) => {
		if (!model || typeof model !== "object") return false;
		const modelID = typeof model.modelID === "string" ? model.modelID : "";
		const rowID = typeof model.id === "string" ? model.id : "";
		if (!(modelID === id || rowID === id || modelID === segment || rowID === segment)) return false;
		if (typeof providerID !== "string" || providerID === "") return true;
		return model.providerID === providerID;
	});
	const candidates = matches.length > 0 ? matches : models.filter((model) => {
		const modelID = typeof model?.modelID === "string" ? model.modelID : "";
		const rowID = typeof model?.id === "string" ? model.id : "";
		return modelID === segment || rowID === segment;
	});
	for (const model of candidates) {
		const limit = model?.limit?.context;
		if (typeof limit === "number" && Number.isFinite(limit) && limit > 0) return limit;
	}
	return null;
}
function asRecord(value) {
	return typeof value === "object" && value !== null ? value : void 0;
}
function modelID(ref) {
	const record = asRecord(ref);
	const id = typeof ref === "string" ? ref : record?.id ?? record?.modelID;
	return typeof id === "string" && id.trim() !== "" ? id : null;
}
function messageModelRef(message) {
	return message.model ?? message;
}
function modelProvider(ref, models) {
	const direct = asRecord(ref)?.providerID;
	if (typeof direct === "string" && direct.trim() !== "") return direct.trim();
	const id = modelID(ref);
	if (id === null) return null;
	const segment = id.slice(id.lastIndexOf("/") + 1);
	const providers = /* @__PURE__ */ new Set();
	for (const candidate of models) {
		const item = asRecord(candidate);
		if (!item) continue;
		if (item.id !== id && item.modelID !== id && item.id !== segment && item.modelID !== segment) continue;
		if (typeof item.providerID === "string" && item.providerID.trim() !== "") providers.add(item.providerID.trim());
	}
	const explicitProvider = id.includes("/") ? id.slice(0, id.indexOf("/")) : null;
	if (explicitProvider && providers.has(explicitProvider)) return explicitProvider;
	return providers.size === 1 ? [...providers][0] ?? null : null;
}
function modelIdentity(ref, models) {
	const id = modelID(ref);
	if (id === null) return null;
	const providerID = modelProvider(ref, models);
	const segment = id.slice(id.lastIndexOf("/") + 1);
	return {
		key: `${providerID ?? ""}\u0000${id}`,
		id,
		providerID,
		label: segment || id
	};
}
function tokenCount(message) {
	const tokens = asRecord(message.tokens);
	if (!tokens) return null;
	const cache = asRecord(tokens.cache);
	const reported = [
		tokens.input,
		tokens.output,
		tokens.reasoning,
		cache?.read,
		cache?.write
	].filter((value) => typeof value === "number" && Number.isFinite(value) && value >= 0);
	return reported.length === 0 ? null : reported.reduce((sum, value) => sum + value, 0);
}
function contextLimit(ref, models) {
	const id = modelID(ref);
	if (id === null) return null;
	const providerID = modelProvider(ref, models);
	if (providerID === null) return null;
	const segment = id.slice(id.lastIndexOf("/") + 1);
	const matches = models.filter((value) => {
		const model = asRecord(value);
		if (!model) return false;
		return (model.id === id || model.modelID === id || model.id === segment || model.modelID === segment) && model.providerID === providerID;
	});
	const limits = /* @__PURE__ */ new Set();
	for (const candidate of matches) {
		const limit = asRecord(asRecord(candidate)?.limit)?.context;
		if (typeof limit === "number" && Number.isFinite(limit) && limit > 0) limits.add(limit);
	}
	return limits.size === 1 ? [...limits][0] ?? null : null;
}
function liveTranscriptWindow(messages, revertMessageID) {
	let end = messages.length;
	if (revertMessageID) {
		const boundary = messages.findIndex((message) => asRecord(message)?.id === revertMessageID);
		if (boundary >= 0) end = boundary;
	}
	let start = 0;
	for (let index = end - 1; index >= 0; index -= 1) if (asRecord(messages[index])?.type === "compaction") {
		start = index + 1;
		break;
	}
	return {
		start,
		end
	};
}
function latestContext(messages, modelRef, models, revertMessageID) {
	const target = modelIdentity(modelRef, models);
	if (target === null || target.providerID === null) return null;
	const limit = contextLimit(modelRef, models);
	if (limit === null || limit <= 0) return null;
	const { start, end } = liveTranscriptWindow(messages, revertMessageID);
	for (let index = end - 1; index >= start; index -= 1) {
		const message = asRecord(messages[index]);
		if (message?.type !== "assistant") continue;
		const identity = modelIdentity(messageModelRef(message), models);
		if (identity?.id !== target.id || identity.providerID !== target.providerID) continue;
		const tokens = tokenCount(message);
		if (tokens === null || tokens <= 0) continue;
		return {
			tokens,
			percent: Math.round(tokens / limit * 100),
			limit
		};
	}
	return null;
}
/** Snapshot for one exact model identity in the bounded active transcript. */
function resolveModelContextSnapshot(messages, modelRef, models, revertMessageID) {
	return latestContext(messages.slice(-400), modelRef, models, revertMessageID);
}
/** Select the pinned chat model before transcript or configured-agent fallbacks. */
function resolveActiveModelRef(sessionModel, activeMessages, fallbackModel = null) {
	if (modelID(sessionModel) !== null) return sessionModel;
	const firstMessage = Math.max(0, activeMessages.length - 400);
	for (let index = activeMessages.length - 1; index >= firstMessage; index -= 1) {
		const message = asRecord(activeMessages[index]);
		if (message?.type !== "assistant") continue;
		const ref = messageModelRef(message);
		if (modelID(ref) !== null) return ref;
	}
	return modelID(fallbackModel) === null ? null : fallbackModel;
}
/** Native token total: input + output + reasoning + cache read + cache write. */
function messageTokensTotal(tokens) {
	const cacheRead = numberOrNull(tokens?.cache?.read) ?? 0;
	const cacheWrite = numberOrNull(tokens?.cache?.write) ?? 0;
	return (numberOrNull(tokens?.input) ?? 0) + (numberOrNull(tokens?.output) ?? 0) + (numberOrNull(tokens?.reasoning) ?? 0) + cacheRead + cacheWrite;
}
/** The part of a transcript that still counts: everything before the revert
*  boundary (when a revert is active), then after the last compaction. Both
*  derived numbers that read "the last assistant with usage" — the context
*  gauge and the cache hit rate — share this window, so a reverted-away or
*  compacted-away message can never feed either one. Pure. */
function transcriptWindow(messages, revertMessageID) {
	let end = messages.length;
	if (typeof revertMessageID === "string" && revertMessageID !== "") {
		const boundary = messages.findIndex((message) => message?.id === revertMessageID);
		if (boundary >= 0) end = boundary;
	}
	let start = 0;
	for (let index = end - 1; index >= 0; index--) if (messages[index]?.type === "compaction") {
		start = index + 1;
		break;
	}
	return {
		start,
		end
	};
}
/** Context usage for a message list. Scope: the live window (see
*  `transcriptWindow`). The last assistant message carrying `tokens` in that
*  window wins. Null when there is no limit or no such message — the caller
*  then omits the block. */
function computeContextUsage(messages, contextLimit, revertMessageID) {
	const limit = numberOrNull(contextLimit);
	if (limit === null || limit <= 0) return null;
	if (!Array.isArray(messages) || messages.length === 0) return null;
	const { start, end } = transcriptWindow(messages, revertMessageID);
	for (let index = end - 1; index >= start; index--) {
		const message = messages[index];
		if (message?.type !== "assistant" || !message.tokens) continue;
		const tokens = messageTokensTotal(message.tokens);
		if (!Number.isFinite(tokens) || tokens <= 0) continue;
		return {
			tokens,
			percent: Math.round(tokens / limit * 100),
			limit
		};
	}
	return null;
}
/** Color for one gauge stage. Filled cells and the percent value both come from
*  this one call, so the bar and its number can never disagree. `theme` is the
*  host's resolved theme (loosely typed at runtime); a missing token falls back
*  to the theme's base text instead of an unstyled cell. Pure. */
function contextProgressColor(stage, theme) {
	return theme?.text?.feedback?.[stage]?.base ?? theme?.text?.base;
}
/** The muted extra line under the gauge: `cache 92% · 42.3 tok/s`. Either half
*  may be missing (no cache read, no measurable turn); no data at all yields
*  null so no empty line is rendered. The speed keeps the host's own one
*  decimal and `tok/s` label. Pure. */
function contextPerformanceLine(performance) {
	if (!performance) return null;
	const parts = [];
	const cacheHit = numberOrNull(performance.cacheHit);
	if (cacheHit !== null) parts.push(`cache ${Math.round(cacheHit)}%`);
	const tokensPerSecond = numberOrNull(performance.tokensPerSecond);
	if (tokensPerSecond !== null) parts.push(`${tokensPerSecond.toFixed(1)} tok/s`);
	return parts.length === 0 ? null : parts.join(SPEND_LINE_SEPARATOR);
}
/** Cache hit rate of one message: `cache.read / (input + cache.read)` as a
*  percentage. The denominator must be > 0, otherwise the ratio is meaningless
*  (a message that only wrote to the cache has no input to hit). Null when the
*  numbers are absent. Pure. */
function cacheHitPercent(tokens) {
	return cacheHitRate(tokens);
}
/** The message the cache hit rate comes from: the last assistant of the live
*  window (see `transcriptWindow`) that actually carries `tokens`. Later
*  messages without usage — a streaming placeholder that the host publishes
*  before any step completes, a step that reports no usage — are skipped
*  instead of blanking a ratio the previous message already measured. Null
*  when nothing in the window has usage. Pure. */
function lastAssistantWithTokens(messages, revertMessageID) {
	if (!Array.isArray(messages) || messages.length === 0) return null;
	const { start, end } = transcriptWindow(messages, revertMessageID);
	for (let index = end - 1; index >= start; index--) {
		const message = messages[index];
		if (message?.type !== "assistant" || !message.tokens) continue;
		return message;
	}
	return null;
}
/** Tokens per second of the current turn. Mirrors the host's
*  `turnTokensPerSecond` (anomalyco/opencode v2.0.30,
*  `packages/tui/src/routes/session/rows.ts`) so the sidebar and the native
*  session footer can never disagree: the numerator is `output + reasoning`
*  summed over every assistant step of the turn and the denominator is the
*  summed active streaming time `max(0, time.streamed - time.created)`, so the
*  division happens once, after aggregating — each step weighs by its own
*  duration instead of each step voting equally. `completed` is never used; a
*  turn with a step that has no `time.streamed` has no measurable speed. The
*  turn starts after the last `user` message; with no user message only the
*  last assistant step counts (degraded: there is no boundary to group by).
*  Pure and fail-open. */
function turnTokensPerSecond(messages, position) {
	if (!Array.isArray(messages) || messages.length === 0) return null;
	let anchor = -1;
	if (typeof position === "number" && Number.isInteger(position) && position >= 0 && position < messages.length) anchor = position;
	else for (let index = messages.length - 1; index >= 0; index--) if (messages[index]?.type === "assistant") {
		anchor = index;
		break;
	}
	if (anchor === -1 || messages[anchor]?.type !== "assistant") return null;
	let start = -1;
	for (let index = anchor - 1; index >= 0; index--) if (messages[index]?.type === "user") {
		start = index;
		break;
	}
	const steps = start === -1 ? [messages[anchor]] : messages.slice(start + 1, anchor + 1).filter((item) => item?.type === "assistant");
	if (steps.length === 0) return null;
	let output = 0;
	let duration = 0;
	for (const step of steps) {
		output += (numberOrNull(step?.tokens?.output) ?? 0) + (numberOrNull(step?.tokens?.reasoning) ?? 0);
		const created = numberOrNull(step?.time?.created);
		const streamed = numberOrNull(step?.time?.streamed);
		if (created === null || streamed === null) return null;
		duration += Math.max(0, streamed - created);
	}
	if (output <= 0 || duration <= 0) return null;
	const rate = output / (duration / 1e3);
	return Number.isFinite(rate) && rate > 0 ? rate : null;
}
/** Last-message telemetry the Context block renders in muted text. Both halves
*  are optional; the block renders no line when neither is available. */
/** One rendered context row. `lead` and `tail` carry the gauge bar when the row
*  has one (`lead` is toned with the value, `tail` is muted), so the 12 cells
*  stay contiguous while the empty half still reads as background. */
/** The `Context` block's data rows; null rows are not rendered. */
/** Rows for the `Context` block:
*  `<tokens> tokens` / `▰▰▰▰▰▱▱▱▱▱▱▱ <percent>% of <window>` /
*  `$<spent> spent`. The percentage row carries the only semantic tone, the
*  gauge bar (12 cells) and is omitted entirely when the percentage is
*  unavailable (never `undefined%`). A block with neither tokens nor cost
*  yields null. `gaugeStyle` (the TUI tab's pref) picks the percent-row
*  shape: `both` (default), `bar`, `percent`, or `off` (row omitted). Pure. */
function contextBlockRows(usage, cost, gaugeStyle = "both", barOptions) {
	const spentValue = formatSpent(cost);
	const spent = spentValue === null ? null : {
		lead: null,
		value: spentValue,
		tail: null,
		suffix: " spent in session",
		tone: null
	};
	if (usage === null) return spent === null ? null : {
		tokens: null,
		percent: null,
		spent
	};
	const tokensValue = formatTokenCount(usage.tokens);
	const tokens = tokensValue === null ? null : {
		lead: null,
		value: tokensValue,
		tail: null,
		suffix: " tokens",
		tone: null
	};
	const percentValue = numberOrNull(usage.percent);
	const window = formatContextWindow(usage.limit);
	const bar = contextBar(percentValue, barOptions ?? 12);
	let percent = null;
	if (gaugeStyle !== "off" && bar !== null && percentValue !== null) {
		const suffix = window === null ? null : ` of ${window}`;
		const tone = contextUsageTone(percentValue);
		if (gaugeStyle === "bar") percent = {
			lead: bar.filled,
			value: "",
			tail: bar.empty,
			suffix,
			tone
		};
		else if (gaugeStyle === "percent") percent = {
			lead: null,
			value: ` ${Math.round(percentValue)}%`,
			tail: null,
			suffix: null,
			tone
		};
		else percent = {
			lead: bar.filled,
			value: ` ${Math.round(percentValue)}%`,
			tail: bar.empty,
			suffix,
			tone
		};
	}
	if (tokens === null && percent === null && spent === null) return null;
	return {
		tokens,
		percent,
		spent
	};
}
/** Custo do último turno do assistente e do turno anterior. Pure. */
function latestTurnCost(messages) {
	if (!Array.isArray(messages) || messages.length === 0) return null;
	let current = null;
	let previous = null;
	let anchor = -1;
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index];
		if (message?.type !== "assistant") continue;
		const cost = numberOrNull(message.cost);
		if (cost !== null && cost >= 0) {
			current = cost;
			anchor = index;
			break;
		}
	}
	if (current === null || anchor === -1) return null;
	for (let index = anchor - 1; index >= 0; index--) {
		const message = messages[index];
		if (message?.type !== "assistant") continue;
		const cost = numberOrNull(message.cost);
		if (cost !== null && cost >= 0) {
			previous = cost;
			break;
		}
	}
	return {
		current,
		previous
	};
}
function formatTurnCostUSD(cost) {
	const value = numberOrNull(cost);
	if (value === null || value < 0) return null;
	if (value === 0) return "$0.00";
	if (value >= 1) return `$${value.toFixed(2)}`;
	if (value >= .1) return `$${value.toFixed(2)}`;
	const val3 = value.toFixed(3);
	if (val3.endsWith("0") && value >= .01) return `$${value.toFixed(2)}`;
	return `$${val3}`;
}
function formatTurnCostLine(summary) {
	if (!summary || summary.current === null || summary.current < 0) return null;
	const curr = formatTurnCostUSD(summary.current);
	if (!curr) return null;
	if (summary.previous !== null && summary.previous >= 0) {
		const prev = formatTurnCostUSD(summary.previous);
		if (prev) return `Turn: ${curr} (prev: ${prev})`;
	}
	return `Turn: ${curr}`;
}
/** Extrai desdobramento de tokens (input, output, reasoning/thinking). Pure. */
function extractTokenAnatomy(tokens) {
	if (!tokens || typeof tokens !== "object") return null;
	const input = Math.max(0, numberOrNull(tokens.input) ?? 0);
	const output = Math.max(0, numberOrNull(tokens.output) ?? 0);
	const reasoning = Math.max(0, numberOrNull(tokens.reasoning) ?? numberOrNull(tokens.thinking) ?? 0);
	if (input === 0 && output === 0 && reasoning === 0) return null;
	return {
		input,
		output,
		reasoning
	};
}
function formatTokenAnatomyLine(anatomy) {
	if (!anatomy) return null;
	const parts = [];
	if (anatomy.input > 0) parts.push(`↑${formatContextWindow(anatomy.input)}`);
	if (anatomy.output > 0) parts.push(`↓${formatContextWindow(anatomy.output)}`);
	if (anatomy.reasoning > 0) parts.push(`✦${formatContextWindow(anatomy.reasoning)} think`);
	return parts.length === 0 ? null : parts.join(" ");
}
function formatTokenAnatomySplit(anatomy) {
	if (!anatomy) return null;
	const inOutParts = [];
	if (anatomy.input > 0) inOutParts.push(`↑${formatContextWindow(anatomy.input)}`);
	if (anatomy.output > 0) inOutParts.push(`↓${formatContextWindow(anatomy.output)}`);
	const inOut = inOutParts.length > 0 ? inOutParts.join(" · ") : null;
	const think = anatomy.reasoning > 0 ? `✦ ${formatContextWindow(anatomy.reasoning)} think` : null;
	if (!inOut && !think) return null;
	return {
		inOut,
		think
	};
}
const TOOL_DOMAIN_ORDER = [
	"mem",
	"ctx",
	"code",
	"edit",
	"read",
	"shell",
	"agent",
	"mcp"
];
function normalizeToolName(part) {
	return (typeof part?.name === "string" ? part.name : typeof part?.tool === "string" ? part.tool : "").trim();
}
/** Extrai chamadas `tools.<nome>(...)` de dentro do Code Mode (`execute` / `search`)
*  para revelar a tool real do Pantheon/OpenCode usada. Pure. */
function resolveEffectiveToolNames(part) {
	const outer = normalizeToolName(part);
	if (outer === "") return [];
	if (outer.toLowerCase() === "execute") {
		const code = part?.state?.input?.code;
		if (typeof code === "string" && code !== "") {
			const inner = [];
			for (const match of code.matchAll(/\btools\.([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*)\s*\(/g)) if (match[1]) inner.push(match[1].replaceAll(".", "_"));
			if (inner.length > 0) return inner;
		}
	}
	return [outer];
}
function extractToolFilePaths(part) {
	const found = [];
	const input = part?.state?.input && typeof part.state.input === "object" ? part.state.input : null;
	if (!input) return found;
	for (const candidate of [
		input.file,
		input.path,
		input.filePath,
		input.target
	]) {
		const base = fileBasename(candidate);
		if (base && !found.includes(base)) found.push(base);
	}
	if (typeof input.code === "string" && input.code !== "") for (const match of input.code.matchAll(/\b(?:file|path|filePath|target)\s*:\s*["']([^"']+)["']/g)) {
		const base = fileBasename(match[1]);
		if (base && !found.includes(base)) found.push(base);
	}
	return found;
}
function isToolFailureState(state) {
	return state?.status === "error" || state?.status === "failed" || state?.error !== void 0 || typeof state?.exitCode === "number" && state.exitCode !== 0;
}
function isToolActiveState(state) {
	return state?.status === "running" || state?.status === "pending" || state?.status === "streaming";
}
/** Classifica uma tool (nativa, OpenCode ou MCP externa) em domínio curto e
*  verbo de 3–4 caracteres para Sidebar/Dispatch. Pure. */
function classifyToolPart(rawName) {
	const name = typeof rawName === "string" ? rawName.trim().toLowerCase() : "";
	if (name === "") return {
		domain: "agent",
		verb: "tool"
	};
	if (name === "question") return {
		domain: "agent",
		verb: "ask"
	};
	if (name.startsWith("memory_")) return {
		domain: "mem",
		verb: "mem"
	};
	if (name.startsWith("context_") || name.startsWith("goal_") || name === "pantheon_step_ledger" || name === "todowrite" || name === "todoread") return {
		domain: "ctx",
		verb: name.startsWith("todo") ? "todo" : "ctx"
	};
	if (name.startsWith("code_")) return {
		domain: "code",
		verb: "code"
	};
	if (name === "hashline_edit" || name === "edit" || name === "edit_file" || name === "write" || name === "write_file" || name === "patch") return {
		domain: "edit",
		verb: "edit"
	};
	if (name === "read" || name === "read_file" || name === "glob" || name === "grep" || name === "list") return {
		domain: "read",
		verb: "read"
	};
	if (name === "shell" || name === "bash" || name === "run_command" || name === "execute") return {
		domain: "shell",
		verb: name === "execute" ? "exec" : "bash"
	};
	if (name === "pantheon_deepwork") return {
		domain: "agent",
		verb: "plan"
	};
	if (name === "subagent" || name.startsWith("pantheon_") || name === "vision" || name === "webfetch" || name === "websearch" || name === "search") return {
		domain: "agent",
		verb: name.startsWith("web") ? "web" : "agnt"
	};
	if (name.includes("_") && !name.startsWith("pantheon_")) return {
		domain: "mcp",
		verb: "mcp"
	};
	return {
		domain: "agent",
		verb: "tool"
	};
}
/** Resume chamadas de ferramentas por domínio nativo + tool em execução. Pure. */
function summarizeToolDomains(messages) {
	const byDomain = {};
	if (!Array.isArray(messages)) return {
		total: 0,
		failures: 0,
		byDomain,
		activeTool: null
	};
	let total = 0;
	let failures = 0;
	let activeTool = null;
	for (const message of messages) {
		if (message?.type !== "assistant" || !Array.isArray(message.content)) continue;
		for (const part of message.content) {
			if (part?.type !== "tool") continue;
			total++;
			const state = part.state;
			if (isToolFailureState(state)) failures++;
			const effectiveNames = resolveEffectiveToolNames(part);
			for (const toolName of effectiveNames) {
				const { domain } = classifyToolPart(toolName);
				byDomain[domain] = (byDomain[domain] ?? 0) + 1;
			}
			if (isToolActiveState(state) && effectiveNames.length > 0) activeTool = effectiveNames[effectiveNames.length - 1] ?? null;
		}
	}
	return {
		total,
		failures,
		byDomain,
		activeTool
	};
}
/** Conta chamadas de ferramentas e eventuais falhas/erros. Pure. */
function countToolCalls(messages) {
	const { total, failures } = summarizeToolDomains(messages);
	return {
		total,
		failures
	};
}
/** Formata a quebra compacta por domínio (`mem:2 ctx:1 code:1 · ✦ memory_search`)
*  para caber na largura da sidebar. Retorna null sem dados. Pure. */
function formatToolDomainLine(summary, max = 28) {
	if (!summary) return null;
	const chunks = [];
	for (const domain of TOOL_DOMAIN_ORDER) {
		const count = summary.byDomain?.[domain] ?? 0;
		if (count > 0) chunks.push(`${domain}:${count}`);
	}
	const active = typeof summary.activeTool === "string" && summary.activeTool.trim() !== "" ? `\u2726 ${summary.activeTool.trim()}` : null;
	if (chunks.length === 0 && !active) return null;
	const joined = chunks.join(" ");
	const raw = active ? joined ? `${joined} \u00B7 ${active}` : active : joined;
	if (cellWidth(raw) <= max) return raw;
	if (active) {
		const activeFit = truncateLabel(active, max);
		const remaining = max - cellWidth(activeFit) - 3;
		if (remaining >= 5 && joined !== "") return `${truncateLabel(joined, remaining)} \u00B7 ${activeFit}`;
		return activeFit;
	}
	return truncateLabel(raw, max);
}
function formatToolCallLine(summary, locale = "en") {
	if (!summary || summary.total === 0) return null;
	const resolved = locale === "auto" ? resolveLanguage("auto") : locale;
	const isPt = resolved === "pt-BR" || resolved === "pt";
	if (summary.failures > 0) {
		const errText = isPt ? summary.failures === 1 ? "1 falha" : `${summary.failures} falhas` : `${summary.failures} err`;
		return `${isPt ? "ações" : "tools"}: ${summary.total} (${errText})`;
	}
	if (isPt) return `ações: ${summary.total}`;
	return `tools: ${summary.total} (0 err)`;
}
/** Extrai contagem de compactações e estimativa de tokens podados. Pure. */
function extractCompactionInfo(messages) {
	if (!Array.isArray(messages) || messages.length === 0) return {
		count: 0,
		prunedTokens: 0
	};
	let count = 0;
	let prunedTokens = 0;
	for (let i = 0; i < messages.length; i++) {
		const msg = messages[i];
		if (msg?.type === "compaction") {
			count++;
			const directPruned = numberOrNull(msg?.pruned) ?? numberOrNull(msg?.tokens?.pruned) ?? numberOrNull(msg?.data?.pruned);
			if (directPruned !== null && directPruned > 0) prunedTokens += directPruned;
			else {
				let beforeSum = 0;
				for (let j = 0; j < i; j++) {
					const prev = messages[j];
					if (prev?.type === "assistant" && prev?.tokens) beforeSum += messageTokensTotal(prev.tokens);
				}
				if (beforeSum > 0) prunedTokens = Math.max(prunedTokens, beforeSum);
			}
		}
	}
	return {
		count,
		prunedTokens
	};
}
/** Conta quantas vezes a sessão sofreu compactação nativa. Pure. */
function countSessionCompactions(messages) {
	if (!Array.isArray(messages)) return 0;
	let count = 0;
	for (const message of messages) if (message?.type === "compaction") count++;
	return count;
}
function formatCompactionBadge(info) {
	if (typeof info === "number") {
		if (info <= 0) return null;
		return `${info}x compact`;
	}
	if (!info || info.count <= 0) return null;
	if (info.prunedTokens > 0) return `${info.count}x compact (-${formatContextWindow(info.prunedTokens)})`;
	return `${info.count}x compact`;
}
/** Conta mensagens do usuário para mensurar turnos da sessão. Pure. */
function countUserTurns(messages) {
	if (!Array.isArray(messages)) return 0;
	let count = 0;
	for (const message of messages) if (message?.type === "user") count++;
	return count;
}
function formatTurnsBadge(count, locale = "en") {
	if (count <= 0) return null;
	const resolved = locale === "auto" ? resolveLanguage("auto") : locale;
	if (resolved === "pt-BR" || resolved === "pt") return count === 1 ? "↻ 1 turno" : `↻ ${count} turnos`;
	return `↻ ${count} turn${count === 1 ? "" : "s"}`;
}
/**
* Only `enforce` protects anything. `warn` is reserved and behaves as `shadow`, which only records.
* This is the configuration: the TUI cannot see whether the host offers the Decisions API.
*/
function resolveGateStatus(env = process.env, isPt = false, disabledByOverride = false) {
	const mode = disabledByOverride ? "off" : j1ModeFromEnv(env);
	if (mode === "enforce") return isPt ? "✓ Segurança: configurada para bloquear" : "✓ Safety: set to block";
	if (mode === "off") return isPt ? "○ Segurança: desligada" : "○ Safety: off";
	return isPt ? "◌ Segurança: só registra" : "◌ Safety: log only";
}
/** Column widths for one model row (labels are muted, numbers right-aligned). */
const MODEL_USAGE_MODEL_WIDTH = 12;
const MODEL_USAGE_TOKEN_WIDTH = 6;
const MODEL_USAGE_COST_WIDTH = 8;
/** Session events arrive in bursts; model rows are recomputed at most once
*  per window (same cadence as the git-count revalidation). */
const MODEL_USAGE_DEBOUNCE_MS = 400;
/** Real usage for one model, summed across the assistant messages that used it. */
/** Totals per model from assistant messages: sums `cost` and `tokens`, drops
*  models whose real cost is 0/absent, and orders by cost (then tokens, then
*  name). `providerID` participates in the key so two providers exposing the
*  same bare id are not merged. Pure. */
function collectModelUsage(messages) {
	if (!Array.isArray(messages)) return [];
	const totals = /* @__PURE__ */ new Map();
	for (const message of messages) {
		if (message?.type !== "assistant") continue;
		const id = modelRefID(message.model);
		const model = shortModelID(message.model, 12);
		if (id === null || model === null) continue;
		const key = `${typeof message.model?.providerID === "string" ? message.model.providerID : ""}\u0000${id}`;
		const tokensTotal = message.tokens ? messageTokensTotal(message.tokens) : 0;
		const cost = numberOrNull(message.cost) ?? 0;
		const current = totals.get(key);
		if (current) {
			current.tokens += Math.max(0, tokensTotal);
			current.cost += Math.max(0, cost);
		} else totals.set(key, {
			model,
			tokens: Math.max(0, tokensTotal),
			cost: Math.max(0, cost)
		});
	}
	return [...totals.values()].filter((row) => row.cost > 0).sort((a, b) => b.cost - a.cost || b.tokens - a.tokens || a.model.localeCompare(b.model));
}
/** Visible rows plus the aggregate of the models that did not fit. Pure. */
/** Cap the model list at `maxVisible`; the rest is aggregated (still real
*  totals) for the `… +N` line. Pure. */
function ceilingModelUsage(rows, maxVisible = 3) {
	const limit = Math.max(0, maxVisible);
	const visible = rows.slice(0, limit);
	const rest = rows.slice(visible.length);
	return {
		visible,
		hidden: rest.length,
		hiddenCost: rest.reduce((sum, row) => sum + row.cost, 0),
		hiddenTokens: rest.reduce((sum, row) => sum + row.tokens, 0)
	};
}
/** Compact tokens for a model row (`80,000` → `80K`); `0` stays explicit. Pure. */
function formatUsageTokens(tokens) {
	const value = numberOrNull(tokens);
	if (value === null || value <= 0) return "0";
	return formatContextWindow(value) ?? String(Math.round(value));
}
/** Real per-model cost with adaptive precision: cents for `>= $0.01`, up to
*  four decimals below that (a real `$0.0031` must not render as `$0.00`), and
*  an explicit `< $0.0001` for the remainder. Pure. */
function formatUsageCost(cost) {
	const value = numberOrNull(cost);
	if (value === null || value < 0) return null;
	if (value === 0) return "$0.00";
	if (value >= .01) return `$${value.toFixed(2)}`;
	if (value >= 1e-4) return `$${value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")}`;
	return "<$0.0001";
}
/** One formatted model row: truncated label + compact tokens + real cost. */
/** Format the visible model rows for rendering. Labels are already short ids
*  (12 chars); the second truncation only guards host drift. Pure. */
function modelUsageRows(rows) {
	return rows.map((row) => ({
		model: truncateLabel(row.model, 12),
		tokens: formatUsageTokens(row.tokens),
		cost: formatUsageCost(row.cost) ?? "$0.00"
	}));
}
/** Exact single-line text of a model row, with numbers right-aligned. Pure. */
function modelUsageRowText(row) {
	return `${row.model.padEnd(12)}  ${row.tokens.padStart(6)}  ${row.cost.padStart(8)}`;
}
/** Wrap on grapheme boundaries, measuring terminal cells rather than code units.
*  (Body moved verbatim from the removed quota module's `quotaTextLines`.) */
function wrapTextLines(text, width, indent) {
	const max = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0;
	if (max < 1) return [];
	const padding = " ".repeat(Math.min(Math.max(0, indent), Math.max(0, max - 2)));
	const lines = [];
	let line = padding;
	const segmenter = new Intl.Segmenter();
	for (const word of text.trim().split(/\s+/)) {
		if (!word) continue;
		if (line.trim() && cellWidth(line) + 1 + cellWidth(word) > max) {
			lines.push(line.trimEnd());
			line = padding;
		}
		if (line.trim()) line += " ";
		for (const { segment } of segmenter.segment(word)) {
			const glyphWidth = cellWidth(segment);
			if (glyphWidth > max) continue;
			if (cellWidth(line) + glyphWidth > max) {
				if (line.trim()) lines.push(line.trimEnd());
				line = glyphWidth + cellWidth(padding) <= max ? padding : "";
			}
			line += segment;
		}
	}
	if (line.trim()) lines.push(line.trimEnd());
	return lines;
}
/** Wrap sidebar text by terminal cells, preserving the complete values. */
function sidebarTextLines(value) {
	return wrapTextLines(value, 28, 0);
}
/** Align a monetary value when it fits, otherwise preserve it on a new line. */
function sidebarMoneyLines(label, value) {
	const gap = 28 - cellWidth(label) - cellWidth(value);
	return gap >= 1 ? [`${label}${" ".repeat(gap)}${value}`] : [...sidebarTextLines(label), ...sidebarTextLines(value)];
}
/** Keep the existing OpenCode periods together when possible. */
function contextSpendLines(value) {
	const match = /^(.*\S)\s+(<?\$\S+)$/.exec(value);
	return match?.[1] && match[2] && cellWidth(value) <= 28 ? sidebarMoneyLines(match[1], match[2]) : sidebarTextLines(value);
}
/** Keep ordinary rows aligned; give oversized values their own lines. */
function modelUsageRowLines(row) {
	const single = modelUsageRowText(row);
	if (cellWidth(single) <= 28) return [single];
	return [
		...sidebarTextLines(row.model),
		...sidebarTextLines(`Tokens ${row.tokens}`),
		...sidebarTextLines(`USD ${row.cost}`)
	];
}
/** Muted aggregate line for the models beyond the cap (`… +2  $0.03`). Null
*  when every model fits. Pure. */
function hiddenModelUsageText(hidden, hiddenCost) {
	if (!Number.isFinite(hidden) || hidden <= 0) return null;
	const cost = formatUsageCost(hiddenCost);
	return cost === null ? `… +${hidden}` : `… +${hidden}  ${cost}`;
}
/** Bucket for a session the host published without an agent id. */
const UNKNOWN_AGENT = "?";
/** Agent key of a session or message: the trimmed id when it is a non-empty
*  string, else the `?` bucket — never `undefined`. Pure. */
function agentKey(value) {
	if (typeof value !== "string") return "?";
	const text = value.trim();
	return text === "" ? "?" : text;
}
/** One rendered todo row. `priority` is carried by the tool but not rendered:
*  the reference block uses a single marker column. */
/** Rows rendered before the `… +N` line. */
const TODO_VISIBLE_CEILING = 6;
/** Content width before the ellipsis — the block has ~30-34 usable columns. */
const TODO_TEXT_WIDTH = 28;
/** Modern single-glyph row markers (`▸` in progress, `○` pending, `✓` completed, `✕` cancelled). */
const TODO_MARKERS = {
	in_progress: "▸",
	pending: "○",
	completed: "✓",
	cancelled: "✕"
};
/** Group order: live work first, then open, then closed. */
const TODO_STATUS_ORDER = [
	"in_progress",
	"pending",
	"completed",
	"cancelled"
];
/** Narrow a loose `status` value to the tool's four states. */
function isTodoStatus(value) {
	return value === "in_progress" || value === "pending" || value === "completed" || value === "cancelled";
}
function parseJsonValue(raw) {
	if (typeof raw !== "string") return raw;
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
}
function extractTodoArray(payload) {
	const parsed = parseJsonValue(payload);
	if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
		const rec = parsed;
		if (Array.isArray(rec.todos)) return rec.todos;
		if (rec.output !== void 0) {
			const nested = extractTodoArray(rec.output);
			if (nested !== null) return nested;
		}
	}
	return null;
}
/** The newest `todowrite` input the host recorded in a code-mode part's
*  `metadata.toolCalls` (the V2 host lists each inner tool call there). */
function extractTodoArrayFromToolCalls(metadata) {
	const calls = metadata?.toolCalls;
	if (!Array.isArray(calls)) return null;
	for (let index = calls.length - 1; index >= 0; index--) {
		const call = calls[index];
		if (call?.tool !== "todowrite" || call.status === "error") continue;
		const todos = call.input?.todos;
		if (Array.isArray(todos)) return todos;
	}
	return null;
}
function extractTodoArrayFromCode(code) {
	if (typeof code !== "string" || code === "") return null;
	const callRe = /\btools\.todowrite\s*\(/g;
	let lastFound = null;
	for (const match of code.matchAll(callRe)) {
		const startIdx = (match.index ?? 0) + match[0].length;
		const openBrace = code.indexOf("{", startIdx);
		if (openBrace < 0) continue;
		let depth = 0;
		let quote = null;
		let escaped = false;
		let endBrace = -1;
		for (let i = openBrace; i < code.length; i += 1) {
			const ch = code[i];
			if (escaped) {
				escaped = false;
				continue;
			}
			if (quote !== null) {
				if (ch === "\\") escaped = true;
				else if (ch === quote) quote = null;
				continue;
			}
			if (ch === "\"" || ch === "'" || ch === "`") {
				quote = ch;
				continue;
			}
			if (ch === "{") depth += 1;
			else if (ch === "}") {
				depth -= 1;
				if (depth === 0) {
					endBrace = i;
					break;
				}
			}
		}
		if (endBrace < 0) continue;
		const snippet = code.slice(openBrace, endBrace + 1);
		const direct = parseJsonValue(snippet);
		if (direct && typeof direct === "object" && Array.isArray(direct.todos)) {
			lastFound = direct.todos;
			continue;
		}
		const normalized = parseJsonValue(snippet.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, "$1\"$2\":").replace(/,(\s*[}\]])/g, "$1"));
		if (normalized && typeof normalized === "object" && Array.isArray(normalized.todos)) lastFound = normalized.todos;
	}
	return lastFound;
}
/** Items from a `todowrite` `input` payload. A missing/malformed `input`,
*  absent `todos`, an unknown `status` or an empty/missing `content` drops the
*  entry instead of throwing; a list with nothing readable yields `[]`. Pure. */
function parseTodoItems(input) {
	const raw = extractTodoArray(input);
	if (!Array.isArray(raw)) return [];
	const items = [];
	for (const entry of raw) {
		const content = entry?.content;
		const status = entry?.status;
		if (typeof content !== "string" || content.trim() === "") continue;
		if (!isTodoStatus(status)) continue;
		items.push({
			content: content.trim(),
			status
		});
	}
	return items;
}
/** Newest completed `todowrite` in a transcript. The tool replaces the list
*  wholesale, so the last write wins; a write with `todos: []` returns null
*  (the block disappears rather than showing the previous list) and a
*  not-yet-completed write is ignored. Null when the transcript carries no
*  such part, so the block never renders a guess. Pure. */
function latestTodoItems(messages) {
	if (!Array.isArray(messages)) return null;
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index];
		if (message?.type !== "assistant" || !Array.isArray(message.content)) continue;
		const parts = message.content;
		for (let position = parts.length - 1; position >= 0; position--) {
			const part = parts[position];
			if (part?.type !== "tool") continue;
			if (part?.state?.status !== "completed") continue;
			const toolName = normalizeToolName(part).toLowerCase();
			if (toolName === "todowrite") {
				const items = parseTodoItems(part.state.input);
				return items.length === 0 ? null : items;
			}
			if (toolName === "execute" && resolveEffectiveToolNames(part).includes("todowrite")) {
				const rawTodos = extractTodoArray(part.state.output) ?? extractTodoArrayFromToolCalls(part.state.metadata) ?? extractTodoArray(toolContentText(part.state.content)) ?? extractTodoArrayFromCode(part.state.input?.code);
				if (rawTodos !== null) {
					const items = parseTodoItems({ todos: rawTodos });
					return items.length === 0 ? null : items;
				}
			}
		}
	}
	return null;
}
/** Stable group order (in_progress → pending → completed → cancelled); within a
*  group the transcript order is preserved. Pure. */
function orderTodoItems(items) {
	return [...items].sort((a, b) => TODO_STATUS_ORDER.indexOf(a.status) - TODO_STATUS_ORDER.indexOf(b.status));
}
/** Row color channel: `accent` for live work, `muted` for closed items, base
*  for pending. Kept separate from the theme so it is testable. Pure. */
/** Tone for one status — no rainbow, a single accent. Pure. */
function todoTone(status) {
	if (status === "in_progress") return "accent";
	if (status === "completed" || status === "cancelled") return "muted";
	return "base";
}
/** Exact rendered text of one row: `[•] <content truncated to 28>`. Pure. */
function todoRowText(item) {
	return `${TODO_MARKERS[item.status]} ${truncateLabel(item.content, 28)}`;
}
/** Ordered rows capped for the sidebar, plus how many did not fit. Pure. */
/** Order then cap the list at `maxVisible`. Pure. */
function ceilingTodoItems(items, maxVisible = 6) {
	const ordered = orderTodoItems(items);
	const visible = ordered.slice(0, Math.max(0, maxVisible));
	return {
		visible,
		hidden: Math.max(0, ordered.length - visible.length)
	};
}
/** Overflow line (`… +3`); null when every item fits. Pure. */
function hiddenTodoText(hidden) {
	if (!Number.isFinite(hidden) || hidden <= 0) return null;
	return `… +${Math.round(hidden)}`;
}
/** Narrow a `VcsFileStatus["status"]` value read off a loose payload. */
function isGitChangeStatus(value) {
	return value === "added" || value === "modified" || value === "deleted";
}
/** Files per status from a `VcsFileStatus[]` payload. Unknown statuses and
*  malformed entries are ignored. Pure. */
function countGitChanges(files) {
	const counts = {
		added: 0,
		modified: 0,
		deleted: 0
	};
	if (!Array.isArray(files)) return counts;
	for (const entry of files) {
		const status = entry?.status;
		if (isGitChangeStatus(status)) counts[status] += 1;
	}
	return counts;
}
/** `+1 ±2 −3` for the file counts; each zero term is omitted, and an empty
*  change set returns null so the row is not rendered at all. Pure. */
function formatGitChanges(files) {
	const { added, modified, deleted } = countGitChanges(files);
	const parts = [];
	if (added > 0) parts.push(`+${added}`);
	if (modified > 0) parts.push(`±${modified}`);
	if (deleted > 0) parts.push(`\u2212${deleted}`);
	return parts.length === 0 ? null : parts.join(" ");
}
/** Wall-clock ceiling for one git call. A stuck git (index lock, network
*  filesystem) is killed instead of holding the row forever. */
const GIT_CLI_TIMEOUT_MS = 2e3;
/** Session events arrive in bursts; a git probe is scheduled at most once per
*  window instead of once per event. */
const GIT_CLI_DEBOUNCE_MS = 1e3;
/** Minimum spacing between two probe starts. Five seconds keeps a chatty event
*  stream from spawning a git process per step while staying fresh enough to
*  show a file appearing mid-turn. */
const GIT_CLI_MIN_INTERVAL_MS = 5e3;
/** Stdout ceiling for one git call. `status --porcelain=v1 -uall` lists every
*  untracked file, so a large worktree easily passes the 1 MB `execFile`
*  default — which would reject and silently hand the row back to the
*  `vcs.status` fallback. 4 MB is far above a realistic porcelain listing. */
const GIT_CLI_MAX_BUFFER = 4194304;
/** One `execFile` call: `(file, args, options) → { stdout }`. Injectable so the
*  parsing/gating logic is testable without spawning processes. */
/** Default runner: the promisified `node:child_process.execFile`. A non-zero
*  exit (no repository, no upstream) rejects and the caller decides. */
const defaultGitExec = (file, args, options) => new Promise((resolve, reject) => {
	execFile(file, [...args], {
		cwd: options.cwd,
		timeout: options.timeout,
		windowsHide: options.windowsHide,
		maxBuffer: options.maxBuffer
	}, (error, stdout) => {
		if (error) reject(error);
		else resolve({ stdout: typeof stdout === "string" ? stdout : String(stdout ?? "") });
	});
});
/** Files per status from `git status --porcelain=v1 -uall`, including the two
*  columns the protocol cannot report. Each line starts with `XY` (index and
*  worktree state); a rename prints `R  old -> new`, and `??` / `!!` are
*  untracked / ignored. Precedence per file: deleted > added > modified, so
*  `AM` counts once as added and `AD` once as deleted. Renames, copies and
*  unmerged entries count as modified. Pure. */
/** Parse porcelain v1 output into file counts. Empty/malformed output yields
*  zero counts (a clean tree), never a throw. Pure. */
function parseGitStatusPorcelain(output) {
	const counts = {
		added: 0,
		modified: 0,
		deleted: 0,
		untracked: 0
	};
	if (typeof output !== "string" || output === "") return counts;
	for (const line of output.split("\n")) {
		if (line.length < 2) continue;
		const index = line[0];
		const worktree = line[1];
		if (index === "!" && worktree === "!") continue;
		if (index === "?" && worktree === "?") {
			counts.untracked += 1;
			continue;
		}
		if (index === " " && worktree === " ") continue;
		if (index === "D" || worktree === "D") counts.deleted += 1;
		else if (index === "A" || worktree === "A") counts.added += 1;
		else counts.modified += 1;
	}
	return counts;
}
/** `git rev-list --count --left-right @{upstream}...HEAD` prints two numbers:
*  commits only on the upstream (behind) then commits only on HEAD (ahead).
*  Null when the output is not that pair — e.g. the command failed because the
*  branch has no upstream, in which case the arrows are simply omitted. Pure. */
function parseGitAheadBehind(output) {
	if (typeof output !== "string") return null;
	const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(output);
	if (match === null) return null;
	const behind = Number(match[1]);
	const ahead = Number(match[2]);
	if (!Number.isFinite(ahead) || !Number.isFinite(behind)) return null;
	return {
		ahead,
		behind
	};
}
/** One git observation: file counts plus the upstream distance (either arrow
*  may be unknown when the branch has no upstream). */
/** One probe: `git status --porcelain=v1 -uall` for the counts, then
*  `git rev-list --count --left-right @{upstream}...HEAD` for the arrows (a
*  failure there only drops the arrows). A status failure rejects — the caller
*  then falls back to `client.vcs.status`. */
async function readGitSnapshot(directory, exec = defaultGitExec) {
	const options = {
		cwd: directory,
		timeout: GIT_CLI_TIMEOUT_MS,
		windowsHide: true,
		maxBuffer: GIT_CLI_MAX_BUFFER
	};
	const changes = parseGitStatusPorcelain((await exec("git", [
		"status",
		"--porcelain=v1",
		"-uall"
	], options))?.stdout);
	let ahead = null;
	let behind = null;
	try {
		const parsed = parseGitAheadBehind((await exec("git", [
			"rev-list",
			"--count",
			"--left-right",
			"@{upstream}...HEAD"
		], options))?.stdout);
		if (parsed !== null) {
			ahead = parsed.ahead;
			behind = parsed.behind;
		}
	} catch {}
	return {
		changes,
		ahead,
		behind
	};
}
/** Rendered git row: `+1 ±2 −1 ?2 ↑3 ↓1`, zero terms omitted. Null when the
*  tree is clean and in sync, so the block keeps only its branch line. Pure. */
function formatGitSnapshot(snapshot) {
	if (!snapshot?.changes) return null;
	const { added, modified, deleted, untracked } = snapshot.changes;
	const parts = [];
	if (added > 0) parts.push(`+${added}`);
	if (modified > 0) parts.push(`±${modified}`);
	if (deleted > 0) parts.push(`\u2212${deleted}`);
	if (untracked > 0) parts.push(`?${untracked}`);
	if ((snapshot.ahead ?? 0) > 0) parts.push(`↑${snapshot.ahead}`);
	if ((snapshot.behind ?? 0) > 0) parts.push(`↓${snapshot.behind}`);
	return parts.length === 0 ? null : parts.join(" ");
}
/** Whether a new probe may start. An in-flight probe always wins (no queue), and
*  the previous start must be older than the cooldown. Pure. */
function gitProbeAllowed(state, cooldownMs = GIT_CLI_MIN_INTERVAL_MS) {
	if (state.inFlight) return false;
	if (state.lastRunAt === null) return true;
	const elapsed = state.now - state.lastRunAt;
	return !Number.isFinite(elapsed) || elapsed >= cooldownMs;
}
/** Spend window labels, in render order. */
const SPEND_TODAY_LABEL = "hoje";
const SPEND_30D_LABEL = "30d";
/** Separator between the two windows on the Context footer line. */
const SPEND_LINE_SEPARATOR = " · ";
/** `30d` window: 30 × 24 h, measured back from "now". */
const SPEND_30D_MS = 2592e6;
/** Probe window: one hour, narrow enough that a unit mix-up cannot line up. */
const SPEND_PROBE_WINDOW_MS = 36e5;
/** The echoed `range` may be rounded server-side; 120 s absorbs that. */
const SPEND_PROBE_TOLERANCE_MS = 12e4;
/** Session events arrive in bursts — same 400 ms window as the other blocks. */
const SPEND_REFRESH_DEBOUNCE_MS = 400;
/** Spend per window in USD. Either side may be unknown (kept `null`). */
/** `from`/`to` unit accepted by the route. `SessionStatsInput` declares both as
*  bare `number` and does not say which unit, so it is measured once per
*  process (`ms` unless the server echoes seconds) instead of guessed. */
/** Resolved unit for this process; `null` until the mount probe answers. */
let spendUnit = null;
/** In-flight probe, so two refreshes cannot each burn the 2-call budget. */
let spendProbe = null;
/** Test-only: forget the process-wide unit resolution. Never called at runtime. */
function resetSpendUnit() {
	spendUnit = null;
	spendProbe = null;
}
/** Resolved unit (`ms` / `s` / `unavailable`) or null while still unknown. */
function resolvedSpendUnit() {
	return spendUnit;
}
/** Local midnight for `now`: `new Date()` with the clock fields zeroed in the
*  current timezone (DST-safe, unlike subtracting hours). Pure. */
function startOfLocalDay(now) {
	const date = new Date(now);
	date.setHours(0, 0, 0, 0);
	return date.getTime();
}
/** The two windows the block shows: `hoje` (local midnight → now) and `30d`
*  (now − 30 days → now). Pure. */
function spendWindows(now) {
	return {
		today: {
			from: startOfLocalDay(now),
			to: now
		},
		thirtyDays: {
			from: now - SPEND_30D_MS,
			to: now
		}
	};
}
/** USD with two decimals (`$0.42`), four for a positive sub-cent amount
*  (`$0.0031`), and `<$0.0001` when even four decimals would read `$0.0000`.
*  `0` prints `$0.00`. Null for a missing/negative/non-finite value. Pure. */
function formatSpendUSD(cost) {
	const value = numberOrNull(cost);
	if (value === null || value < 0) return null;
	if (value === 0) return "$0.00";
	if (value >= .01) return `$${value.toFixed(2)}`;
	const cents = value.toFixed(2);
	if (cents !== "0.00") return `$${cents}`;
	const cents4 = value.toFixed(4);
	return cents4 === "0.0000" ? "<$0.0001" : `$${cents4}`;
}
/** `cost` off a `SessionStatsInfo` (`MoneyUSD` = number) or null when the
*  payload is malformed/negative, so a bad value never reaches a row. Pure. */
function statsCost(result) {
	const cost = numberOrNull(result?.cost);
	return cost !== null && cost >= 0 ? cost : null;
}
/** True when the server echoed the window we sent, within 120 s. `scale` is how
*  many milliseconds one unit of the sent window is worth (`1` for `ms`, `1000`
*  for `s`). The echo is accepted either as the same numbers we sent (the route
*  keeps the caller's unit) or converted to millisecond epoch (`DateTime.Utc`),
*  so the probe pins the unit without assuming which of the two it gets. Pure. */
function statsRangeMatches(range, sent, scale) {
	const from = numberOrNull(range?.from);
	const to = numberOrNull(range?.to);
	if (from === null || to === null) return false;
	const tolerance = SPEND_PROBE_TOLERANCE_MS / scale;
	const sameUnit = Math.abs(from - sent.from) <= tolerance && Math.abs(to - sent.to) <= tolerance;
	const asMilliseconds = Math.abs(from - sent.from * scale) <= 12e4 && Math.abs(to - sent.to * scale) <= 12e4;
	return sameUnit || asMilliseconds;
}
/** The `Context` block's last line: OpenCode stats source and both spend windows
*  on one muted row (`OpenCode · hoje $0.42 · 30d $9.80`). A window without a
*  usable amount is omitted, and no usable window at all yields null so the
*  line (and not the block) is dropped. Pure. */
function contextSpendLine(totals) {
	if (totals === null) return null;
	const parts = [];
	const today = formatSpendUSD(totals.today);
	if (today !== null) parts.push(`${SPEND_TODAY_LABEL} ${today}`);
	const thirtyDays = formatSpendUSD(totals.thirtyDays);
	if (thirtyDays !== null) parts.push(`30d ${thirtyDays}`);
	return parts.length === 0 ? null : `OpenCode${SPEND_LINE_SEPARATOR}${parts.join(SPEND_LINE_SEPARATOR)}`;
}
/** Grapheme iterator: a cut never splits a surrogate pair, a combining mark
*  from its base or a ZWJ emoji sequence, so truncation stays cell-exact. */
/** Clamp a free-form label to `max` terminal cells without wrapping. The width
*  is measured in display cells, never in UTF-16 code units: a CJK or emoji
*  label used to overflow the column it was cut for (`計画の移行` is 5 code
*  units but 10 cells, `🚀` is 2 units and 2 cells). Pure. */
function truncateLabel(value, max = 28) {
	const text = value.trim();
	const budget = Math.max(1, Math.floor(numberOrNull(max) ?? 1));
	if (cellWidth(text) <= budget) return text;
	const ellipsis = "…";
	const room = budget - cellWidth(ellipsis);
	let cut = "";
	let used = 0;
	for (const { segment } of GRAPHEMES.segment(text)) {
		const width = cellWidth(segment);
		if (used + width > room) break;
		cut += segment;
		used += width;
	}
	return `${cut.replace(/\s+$/, "")}${ellipsis}`;
}
/** Right-pad `value` with spaces to exactly `cells` display columns (a wider
*  value is truncated first). `padEnd` counts code units, so it under-pads a
*  CJK/emoji cell and the next column drifts. Pure. */
function padCell(value, cells) {
	const width = Math.max(0, Math.floor(numberOrNull(cells) ?? 0));
	if (width === 0) return "";
	const text = truncateLabel(value, width);
	return `${text}${" ".repeat(Math.max(0, width - cellWidth(text)))}`;
}
/** Columns the fixed header may use before it would wrap the sidebar. */
const HEADER_MAX_WIDTH = 28;
/** Preset row of the fixed header: `▸ <preset> · <provider>`. The provider is
*  cut first when the row overflows, so the preset name is never the casualty;
*  a missing provider leaves the preset alone (no `unknown` placeholder). */
function presetHeaderLine(presetName, providerID) {
	const base = `▸ ${presetName.trim() === "" ? "default" : presetName.trim()}`;
	const provider = providerID === null ? "" : providerID.trim();
	if (provider === "") return truncateLabel(base, HEADER_MAX_WIDTH);
	const room = HEADER_MAX_WIDTH - `${base} · `.length;
	if (room < 2) return truncateLabel(base, HEADER_MAX_WIDTH);
	return `${base} · ${truncateLabel(provider, room)}`;
}
/** One classification plus the evidence that produced it. */
/** Bracketed description prefix → short label (`[council]` → `coun`). */
const DISPATCH_PREFIX_KINDS = [
	["council", "coun"],
	["discovery", "disc"],
	["ephemeral", "eph"],
	["hotfix", "eph"],
	["plan", "plan"],
	["review", "revw"],
	["swarm", "swm"]
];
/** Agent → kind, consulted only when the description declares no prefix.
*  `council` is deliberately absent — see the section comment. */
const DISPATCH_AGENT_KINDS = {
	apollo: "disc",
	athena: "plan",
	themis: "revw"
};
/** Kind declared by a leading `[prefix]` on the description: case-insensitive
*  and tolerant of spaces inside the brackets. Null when none is declared. */
function dispatchKindFromPrefix(description) {
	if (typeof description !== "string") return null;
	const match = /^\s*\[\s*([a-z]+)\s*\]/i.exec(description);
	if (match === null) return null;
	const token = (match[1] ?? "").toLowerCase();
	for (const [word, kind] of DISPATCH_PREFIX_KINDS) if (word === token) return kind;
	return null;
}
/** Kind implied by the child's agent, null for an agent that implies none. */
function dispatchKindFromAgent(agent) {
	if (typeof agent !== "string") return null;
	return DISPATCH_AGENT_KINDS[agent.trim().toLowerCase()] ?? null;
}
/** Classify one dispatch. The description prefix always wins over the agent;
*  otherwise the agent decides, and anything else is `oth` (a real dispatch we
*  simply cannot name). A missing call is the only `unavailable` outcome. Pure. */
function classifyDispatchKind(call) {
	if (call === null || call === void 0) return {
		kind: null,
		origin: "unavailable"
	};
	const fromPrefix = dispatchKindFromPrefix(call.description);
	if (fromPrefix !== null) return {
		kind: fromPrefix,
		origin: "prefix"
	};
	return {
		kind: dispatchKindFromAgent(call.agent) ?? "oth",
		origin: "agent"
	};
}
/** A `subagent` tool call the parent made, as its own transcript records it. */
/** Host tool that spawns a child (V2 name; it is not `task`). */
const SUBAGENT_TOOL = "subagent";
/** The tool result also names its child: `<subagent sessionID="ses_…" …>`. */
const SUBAGENT_SESSION_PATTERN = /sessionID="([^"]+)"/;
/** Text of a tool `content` payload, joined; tolerant of the string form. */
function toolContentText(content) {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const chunks = [];
	for (const part of content) {
		const text = part?.text;
		if (typeof text === "string") chunks.push(text);
	}
	return chunks.join("\n");
}
/** Child session id of one `subagent` call: the exact `metadata.sessionID`
*  first, then an `output`/`result` id, then the `<subagent sessionID="…">` tag
*  in the result text. Null when the call has not produced a child yet. */
function subagentSessionID(state) {
	const direct = [
		state?.metadata?.sessionID,
		state?.output?.sessionID,
		state?.result?.sessionID
	];
	for (const candidate of direct) if (typeof candidate === "string" && candidate !== "") return candidate;
	return SUBAGENT_SESSION_PATTERN.exec(toolContentText(state?.content))?.[1] ?? null;
}
/** Correlate the parent transcript's `subagent` calls with the children they
*  spawned: child session id → `{ agent, description, background }`. One pass
*  over the list the sidebar already holds — no request, no `message.sync` on
*  the child. `streaming`/`pending` states carry their input as *partial JSON
*  text*, so they are skipped rather than parsed. Fail-open: a malformed part
*  contributes nothing. Pure. */
function collectSubagentCalls(messages) {
	const calls = /* @__PURE__ */ new Map();
	if (!Array.isArray(messages)) return calls;
	for (const message of messages) {
		if (message?.type !== "assistant" || !Array.isArray(message.content)) continue;
		for (const part of message.content) {
			if (part?.type !== "tool" || part?.name !== SUBAGENT_TOOL) continue;
			const state = part.state;
			if (state === null || typeof state !== "object") continue;
			if (state.status === "streaming" || state.status === "pending") continue;
			const sessionID = subagentSessionID(state);
			if (!isValidSessionID(sessionID)) continue;
			const input = state.input !== null && typeof state.input === "object" ? state.input : {};
			const agent = typeof input.agent === "string" ? input.agent : "";
			const description = typeof input.description === "string" ? input.description : "";
			calls.set(sessionID, {
				sessionID,
				agent,
				description,
				background: input.background === true
			});
		}
	}
	return calls;
}
/** Atividade em tempo real extraída das mensagens em cache de um subagente. */
function fileBasename(raw) {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (trimmed === "") return null;
	const parts = trimmed.replaceAll("\\", "/").split("/").filter(Boolean);
	return parts.length > 0 ? parts[parts.length - 1] ?? null : null;
}
/** Extrai atividade ao vivo, alertas de bloqueio e histórico recente de um filho
*  a partir de suas mensagens em cache. Pure, fail-open. */
function extractChildActivity(messages, status, hostAttention) {
	let activeTool = null;
	let activeVerb = null;
	let latestTool = null;
	let latestVerb = null;
	let attention = hostAttention?.permission ? "permission" : hostAttention?.question ? "question" : status === "error" || status === "failed" ? "error" : null;
	const recentTools = [];
	const filesTouched = [];
	let lastSnippet = null;
	if (Array.isArray(messages)) for (const message of messages) {
		if (message?.type !== "assistant" || !Array.isArray(message.content)) continue;
		for (const part of message.content) {
			if (part?.type === "text" && typeof part.text === "string") {
				const clean = part.text.replace(/\s+/g, " ").trim();
				if (clean !== "") lastSnippet = clean;
				continue;
			}
			if (part?.type !== "tool") continue;
			const effectiveNames = resolveEffectiveToolNames(part);
			if (effectiveNames.length === 0) continue;
			const name = effectiveNames[effectiveNames.length - 1] ?? "";
			const state = part.state;
			const { verb } = classifyToolPart(name);
			latestTool = name;
			latestVerb = verb;
			for (const toolName of effectiveNames) {
				const existingIdx = recentTools.indexOf(toolName);
				if (existingIdx !== -1) recentTools.splice(existingIdx, 1);
				recentTools.unshift(toolName);
				if (recentTools.length > 4) recentTools.pop();
			}
			for (const base of extractToolFilePaths(part)) if (!filesTouched.includes(base)) {
				filesTouched.unshift(base);
				if (filesTouched.length > 3) filesTouched.pop();
			}
			if (isToolActiveState(state)) {
				activeTool = name;
				activeVerb = verb;
				if (name.toLowerCase() === "question") attention = "question";
			} else if (attention === null && isToolFailureState(state) && (status === "error" || status === "failed" || status === "retry")) attention = "error";
		}
	}
	if (attention === "question" || attention === "permission") activeVerb = "ask";
	else if (attention === "error") activeVerb = "err";
	else if (activeVerb === null && (status === "running" || status === "busy")) {
		activeVerb = latestVerb;
		activeTool = latestTool;
	}
	if (activeVerb === null && activeTool === null && attention === null && recentTools.length === 0 && filesTouched.length === 0 && lastSnippet === null) return null;
	return {
		activeVerb,
		activeTool,
		attention,
		recentTools,
		filesTouched,
		lastSnippet
	};
}
/** Grace window for a child that has not started yet. V2's `session.status()`
*  returns `idle` both for "created but not started" and for "finished", so an
*  idle/unknown/absent child whose own last activity (`time.updated`, falling
*  back to `time.created`) is this recent still reads as running — otherwise a
*  just-spawned child renders a premature ✓. Trade-off (V1 parity: it had the
*  same window for its absent statuses): a child that finished within the window
*  and reports no `outcome` reads as running until the window closes, at which
*  point it turns terminal and its completion toast fires. A child that reports
*  a terminal `outcome` is never held back by the window. */
const DELEGATION_CHILD_STATUS_GRACE_MS = 6e4;
/** One delegated child job as the sidebar renders it. */
/** Map the host's live session status to a display state. V2 exposes only
*  `"idle" | "running"` through the TUI context (the client union adds `retry`
*  and `busy`); `error`/`failed` are handled defensively for host drift.
*  `idle`, `retry` and unknown/absent statuses are terminal only once the
*  child's own activity is older than the grace window — within it the child
*  reads as running (see `DELEGATION_CHILD_STATUS_GRACE_MS`). An interruption is
*  not part of this union: it arrives as a terminal `outcome`. Pure. */
function delegationStateFromStatus(status, time, now = Date.now(), graceMs = DELEGATION_CHILD_STATUS_GRACE_MS) {
	switch (status) {
		case "running":
		case "busy": return "running";
		case "error":
		case "failed": return "failed";
		default: {
			const lastActivity = Math.max(time?.updated ?? 0, time?.created ?? 0);
			if (lastActivity > 0 && now - lastActivity < graceMs) return "running";
			return "completed";
		}
	}
}
/** Map a V2 child `outcome` to a display state. `interrupted` (user abort,
*  shutdown, superseded, inactivity) is distinct from both success and failure,
*  so an aborted child never renders the ✓ of a completed one. Returns null for
*  an absent/unrecognised outcome so the live status decides. Pure. */
function delegationStateFromOutcome(outcome) {
	switch (outcome) {
		case "succeeded": return "completed";
		case "failed": return "failed";
		case "interrupted": return "interrupted";
		default: return null;
	}
}
/** Build a delegation row from a child session + its live status, plus the
*  `subagent` call that spawned it (when the parent transcript had one). A
*  terminal `outcome` wins when present (the only V2 primitive that surfaces a
*  delegation failure/interruption once the status is back to idle); otherwise
*  the live status decides, with the absent/idle grace window applied. The
*  `call` only ever *adds* the purpose and the background flag — an absent one
*  leaves the row fully renderable. Pure. */
function toDelegationView(child, status, now = Date.now(), call) {
	const id = typeof child?.id === "string" ? child.id : "";
	const title = typeof child?.title === "string" && child.title !== "" ? child.title : "";
	const agent = typeof child?.agent === "string" && child.agent !== "" ? child.agent : "";
	const label = title !== "" ? title : agent !== "" ? agent : id.slice(0, 8);
	const state = delegationStateFromOutcome(child?.outcome) ?? delegationStateFromStatus(status, child?.time, now);
	const classification = classifyDispatchKind(call);
	return {
		id,
		label,
		state,
		startedAt: numberOrNull(child?.time?.created),
		updatedAt: numberOrNull(child?.time?.updated),
		agent: agent !== "" ? agent : null,
		model: shortModelID(child?.model),
		cost: numberOrNull(child?.cost),
		kind: classification.kind,
		kindOrigin: classification.origin,
		background: call?.background === true
	};
}
const SPINNER_FRAMES = [
	"⠋",
	"⠙",
	"⠹",
	"⠸",
	"⠼",
	"⠴",
	"⠦",
	"⠧",
	"⠇",
	"⠏"
];
/** Spinner glyph for a frame counter (incremented every ~80ms while any job is
*  running). Pure. */
function spinnerFrame(frame) {
	const index = Math.abs(Math.floor(frame)) % SPINNER_FRAMES.length;
	return SPINNER_FRAMES[index] ?? SPINNER_FRAMES[0];
}
/** Shared order: live work first, then most recent activity. One comparator for
*  every consumer of the dispatch tree (sidebar block and panel list), so the
*  two views can never disagree about which child comes first. Pure. */
function compareDelegations(a, b) {
	const activeA = a.state === "running" ? 1 : 0;
	const activeB = b.state === "running" ? 1 : 0;
	if (activeA !== activeB) return activeB - activeA;
	return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
}
/** Token totals published on `SessionInfo.tokens`, one entry per counter. */
/** One child of the dispatch tree: the delegation row plus the fields only the
*  panel's detail view needs (`SessionInfo.title`/`parentID`/`tokens` and the
*  spawning call's description). */
/** Optional inputs of `collectDispatch`: a fixed clock (tests/render ticks) and
*  an already-computed `agent` map, so a caller that walked the parent
*  transcript anyway never pays for a second walk. */
/** `message.list` of one session, degrades to an empty list. The host's list is
*  a cached directory read, not a request. */
function readSessionMessages(context, sessionID) {
	try {
		const result = context?.data?.session?.message?.list?.(sessionID);
		return Array.isArray(result) ? result : [];
	} catch {
		return [];
	}
}
/** Token counters of a child, null when the host published none of them. Pure. */
function dispatchTokens(tokens) {
	if (tokens === null || typeof tokens !== "object") return null;
	const source = tokens;
	const cache = source.cache !== null && typeof source.cache === "object" ? source.cache : {};
	const totals = {
		input: numberOrNull(source.input),
		output: numberOrNull(source.output),
		reasoning: numberOrNull(source.reasoning),
		cacheRead: numberOrNull(cache.read),
		cacheWrite: numberOrNull(cache.write)
	};
	return [
		totals.input,
		totals.output,
		totals.reasoning,
		totals.cacheRead,
		totals.cacheWrite
	].every((value) => value === null) ? null : totals;
}
/** One child `SessionInfo` + its live status → `DispatchEntry`. The call only
*  ever adds the kind and the description; an absent one leaves the entry fully
*  renderable. Pure. */
function toDispatchEntry(child, status, now = Date.now(), call, activity) {
	const title = typeof child?.title === "string" && child.title !== "" ? child.title : null;
	const parentID = typeof child?.parentID === "string" && child.parentID !== "" ? child.parentID : null;
	const description = typeof call?.description === "string" && call.description !== "" ? call.description : null;
	const baseView = toDelegationView(child, status, now, call);
	return {
		view: activity ? {
			...baseView,
			activity
		} : baseView,
		title,
		description,
		parentID,
		tokens: dispatchTokens(child?.tokens)
	};
}
/** The delegation tree of `sessionID` — every child `session.family` returns,
*  root excluded, each enriched from `session.get`/`session.status` and the
*  parent's `subagent` calls. Empty when the family API is unavailable or the
*  session id is not a real handle (never falls back to the root). Ordered by
*  the shared `compareDelegations`, so callers render the same list in the same
*  order. A family that repeats an id yields one row per child: the id is
*  deduplicated before the walk, so a duplicate can never double a row or its
*  cost. */
function collectDispatch(context, sessionID, options = {}) {
	if (!isValidSessionID(sessionID)) return [];
	let family = [];
	try {
		const result = context?.data?.session?.family?.(sessionID);
		if (Array.isArray(result)) family = result;
	} catch {
		return [];
	}
	const now = numberOrNull(options.now) ?? Date.now();
	const calls = options.calls ?? collectSubagentCalls(readSessionMessages(context, sessionID));
	const entries = [];
	const seen = /* @__PURE__ */ new Set();
	for (const childID of family) {
		if (childID === sessionID || !isValidSessionID(childID)) continue;
		if (seen.has(childID)) continue;
		seen.add(childID);
		let child;
		try {
			child = context.data.session.get(childID);
		} catch {
			continue;
		}
		if (!child) continue;
		const status = sessionStatusOf(context, childID);
		let hasPerm = false;
		let hasQuest = false;
		try {
			const perms = context?.data?.session?.permission?.(childID);
			if (Array.isArray(perms) && perms.length > 0) hasPerm = true;
		} catch {}
		try {
			const quests = context?.data?.session?.question?.(childID);
			if (Array.isArray(quests) && quests.length > 0) hasQuest = true;
		} catch {}
		let activity = options.activities?.get(childID) ?? null;
		if (activity === null && options.includeChildActivity === true) activity = extractChildActivity(readSessionMessages(context, childID), status, {
			permission: hasPerm,
			question: hasQuest
		});
		else if (hasPerm || hasQuest) activity = extractChildActivity(void 0, status, {
			permission: hasPerm,
			question: hasQuest
		}) ?? activity;
		entries.push(toDispatchEntry(child, status, now, calls.get(childID) ?? null, activity));
	}
	return entries.sort((a, b) => compareDelegations(a.view, b.view));
}
/** Agent handle from a child title like `Fix login (@brontes subagent)`. */
function agentFromChildTitle(title) {
	if (!title) return null;
	const mention = /@([a-zA-Z0-9_-]+)/.exec(title);
	return mention?.[1] ? mention[1].toLowerCase() : null;
}
/** Cockpit Swarm rows from the same collector the sidebar and Dispatch panel
*  use, including the task description, live activity and attention flags. */
function collectCockpitChildren(context, sessionID) {
	const now = Date.now();
	return collectDispatch(context, sessionID, {
		now,
		includeChildActivity: true
	}).map((entry) => {
		const view = entry.view;
		const t = entry.tokens;
		const tokens = (t?.input ?? 0) + (t?.output ?? 0) + (t?.reasoning ?? 0) + (t?.cacheRead ?? 0);
		const startedAt = view.startedAt ?? now;
		const activity = view.activity ?? null;
		return {
			id: view.id,
			...entry.parentID ? { parentID: entry.parentID } : {},
			agent: view.agent ?? agentFromChildTitle(entry.title) ?? "subagent",
			kind: view.kind ?? (view.background ? "background" : "task"),
			status: view.state,
			cost: view.cost ?? 0,
			startedAt,
			updatedAt: view.updatedAt ?? startedAt,
			tokens,
			...view.model ? { model: view.model } : {},
			...entry.description || entry.title ? { description: entry.description ?? entry.title ?? void 0 } : {},
			...activity ? { activity: {
				...activity.activeVerb ? { verb: activity.activeVerb } : {},
				...activity.activeTool ? { tool: activity.activeTool } : {},
				files: activity.filesTouched
			} } : {},
			...activity?.attention ? { attention: activity.attention } : {},
			...view.background ? { background: true } : {}
		};
	});
}
/** Cockpit header/gauge telemetry via the V2 accessors the sidebar uses. */
function collectCockpitTelemetry(context, sessionID) {
	if (!isValidSessionID(sessionID)) return {
		contextTokens: 0,
		contextWindow: 0
	};
	let session;
	try {
		session = context?.data?.session?.get?.(sessionID);
	} catch {
		session = void 0;
	}
	const list = readSessionMessages(context, sessionID).slice(-400);
	const ref = resolveActiveModelRef(session?.model, list, null);
	let models = [];
	try {
		const result = context?.data?.location?.model?.list?.(resolveLocation(context));
		if (Array.isArray(result)) models = result;
	} catch {}
	const usage = ref === null ? null : resolveModelContextSnapshot(list, ref, models, session?.revert?.messageID);
	const title = typeof session?.title === "string" ? session.title : void 0;
	const modelName = shortModelID(ref) ?? void 0;
	const sessionCost = typeof session?.cost === "number" ? session.cost : void 0;
	return {
		...title ? { title } : {},
		...modelName ? { modelName } : {},
		contextTokens: usage?.tokens ?? 0,
		contextWindow: usage?.limit ?? 0,
		...sessionCost !== void 0 ? { sessionCost } : {}
	};
}
/** Enrich pre-collected dispatch entries with live child activity from cached
*  child transcripts (used by the full-width dispatch panel). */
function enrichDispatchEntries(context, entries) {
	return entries.map((entry) => {
		if (entry.view.activity) return entry;
		const activity = extractChildActivity(readSessionMessages(context, entry.view.id), sessionStatusOf(context, entry.view.id));
		return activity ? {
			...entry,
			view: {
				...entry.view,
				activity
			}
		} : entry;
	});
}
/** Sidebar blocks in render order. Spacing is derived from this list instead of
*  from the view, so a hidden block can never leave an empty gap behind.
*  Note: The custom Todo block was removed from the sidebar composition because
*  OpenCode 2.x natively renders the Todo panel when `todowrite` is used. */
/** One rendered block: its key, and whether a blank line precedes it. */
/** Header glyph per block — one codepoint each, rendered muted before the bold
*  label. The fixed header (version/preset/session) takes none.
*  Measured as one terminal cell by the host (`@opentui/core` counts
*  `emoji-regex` matches as two): ▤ U+25A4 (EAW=A), ◆ U+25C6 (A),
*  ▣ U+25A3 (A), ◈ U+25C8 (A). `⌁` U+2301 (the old Dispatch glyph) was
*  replaced by the host's own Notice glyph. */
const BLOCK_ICONS = {
	context: "▤",
	git: "◆",
	todo: "▣",
	dispatch: "◈"
};
/** Tag every block that has content with its spacer: never before the first
*  (the view puts a single blank line after the fixed header instead), one
*  blank line before every later block. A repeated key collapses instead of
*  stacking spacers, so an absent optional block can never leave a double gap.
*  Pure. */
function withBlockSpacers(keys) {
	const seen = /* @__PURE__ */ new Set();
	const blocks = [];
	for (const key of keys) {
		if (seen.has(key)) continue;
		seen.add(key);
		blocks.push({
			key,
			spacer: blocks.length > 0
		});
	}
	return blocks;
}
/** Live children rendered one row each; the rest collapse into `… +N rodando`. */
const DISPATCH_RUNNING_CEILING = 3;
/** Agent rollup rows rendered before the `… +K  $<soma>` line. */
const DISPATCH_AGENT_CEILING = 3;
/** Hard cap on the block's rendered rows, header included. The sidebar is
*  short; live work is served first, then the finished rollup. */
const DISPATCH_MAX_LINES = 8;
/** Marker of the aggregated "finished" section. */
const DISPATCH_DONE_MARKER = "✓";
/** Column width of the agent (or of its title/id fallback). */
const DISPATCH_AGENT_WIDTH = 12;
/** Narrowest agent column a row may fall back to before the cost is kept whole
*  and the label truncates further. */
const DISPATCH_MIN_AGENT_WIDTH = 8;
/** Column width of the short model id — the model is dropped before the agent
*  or the cost so a row always fits. */
const DISPATCH_MODEL_WIDTH = 7;
/** Column width of the per-dispatch cost (`$0.04`; a sub-cent cost widens it). */
const DISPATCH_COST_WIDTH = 5;
/** Column width of the duration (`12.7s` / `1m04s` / `820ms`). */
const DISPATCH_DURATION_WIDTH = 5;
/** Column width of the `×<count>` cell of an agent rollup row. */
const DISPATCH_COUNT_WIDTH = 3;
/** Column width of an agent rollup cost (`$0.0051` still fits). */
const DISPATCH_GROUP_COST_WIDTH = 7;
/** Hard column budget for one row — a Dispatch line never wraps:
*  marker(2) + agent(12) + model(7) + cost(5) + duration(5) + 3 spaces = 34.
*  The kind suffix (`·disc`, `·disc~`) is wider evidence than the model, so a
*  classified row spends the model's columns first: marker(2) + agent(≤12) +
*  suffix(≤6) + cost(5) + duration(5) + 2 spaces ≤ 32, still inside 34. */
const DISPATCH_MAX_WIDTH = 34;
/** Middle dot used between a label and its kind (`apollo·disc`). */
const DISPATCH_KIND_SEPARATOR = "·";
/** Background marker: the parent asked the child to run in the background. */
const DISPATCH_BACKGROUND_MARKER = "~";
/** Kind suffix glued to a row's label: `·disc`, `·disc~` for a background run,
*  and empty when the child could not be classified (the row then reads exactly
*  as before). Pure. */
function dispatchKindSuffix(kind, background) {
	if (kind === null || kind === void 0) return "";
	const text = `${DISPATCH_KIND_SEPARATOR}${kind}`;
	return background === true ? `${text}${DISPATCH_BACKGROUND_MARKER}` : text;
}
/** Header summary: `2 rodando · $3.49`. The live count is omitted when nothing
*  runs, and the total spend is always printed (the header only renders while
*  the tree has children, so `$0.00` is a real answer). Pure. */
function dispatchHeaderSummary(running, cost) {
	const parts = [];
	const live = numberOrNull(running) ?? 0;
	if (live > 0) parts.push(`${Math.round(live)} rodando`);
	const formatted = formatSpendUSD(numberOrNull(cost) ?? 0);
	if (formatted !== null) parts.push(formatted);
	return parts.length === 0 ? null : parts.join(SPEND_LINE_SEPARATOR);
}
/** Compact duration without an internal space: `820` → `820ms`, `12_400` →
*  `12.4s`, `64_000` → `1m04s`, `3_780_000` → `1h03m`, `172_800_000` → `2d`.
*  An absent or negative value renders an em dash, never `NaN`s. Pure. */
function formatDispatchDuration(ms) {
	const value = numberOrNull(ms);
	if (value === null || value < 0) return "—";
	if (value < 1e3) return `${Math.round(value)}ms`;
	const seconds = value / 1e3;
	if (seconds < 59.95) return `${seconds.toFixed(1)}s`;
	const total = Math.round(seconds);
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor(total % 3600 / 60);
	if (hours >= 24) return `${Math.floor(hours / 24)}d`;
	if (hours > 0) return `${hours}h${String(minutes).padStart(2, "0")}m`;
	return `${minutes}m${String(total % 60).padStart(2, "0")}s`;
}
/** Elapsed label for one row: a live child measures `now - created`, a finished
*  one freezes at `updated - created` (em dash when a timestamp is missing).
*  Pure. */
function dispatchElapsed(view, now = Date.now()) {
	if (view.startedAt === null) return "—";
	if (view.state === "running") return formatDispatchDuration(now - view.startedAt);
	if (view.updatedAt === null) return "—";
	return formatDispatchDuration(view.updatedAt - view.startedAt);
}
/** Name column: the agent when the host published one, else the child title,
*  else the short id — never `undefined`. Truncated to the column width. Pure. */
function dispatchAgentText(view, max = 12) {
	const agent = typeof view.agent === "string" ? view.agent.trim() : "";
	const label = typeof view.label === "string" ? view.label.trim() : "";
	const id = typeof view.id === "string" ? view.id.trim() : "";
	const name = agent !== "" ? agent : label !== "" ? label : id;
	return name === "" ? "—" : truncateLabel(name, max);
}
/** Model column, empty when the host published none. Pure. */
function dispatchModelText(view) {
	const model = typeof view.model === "string" ? view.model.trim() : "";
	return model === "" ? "" : truncateLabel(model, 7);
}
/** Cost column: the child's real `SessionInfo.cost` with two decimals (up to
*  four below a cent, so `$0.0031` never collapses to `$0.00`), `$0.00` for a
*  zero cost, and an em dash when the host published no numeric cost. Pure. */
function formatDispatchCost(cost) {
	return formatUsageCost(cost) ?? "—";
}
/** Total spend of every child (live + finished), `0` when none published a
*  numeric cost. Pure. */
function dispatchTotalCost(views) {
	let total = 0;
	for (const view of views ?? []) {
		const cost = numberOrNull(view?.cost);
		if (cost !== null && cost >= 0) total += cost;
	}
	return total;
}
function effectiveChildPresentation(view, frame = 0) {
	const act = view.activity;
	const attention = act?.attention ?? null;
	const tone = attention === "error" ? "error" : attention === "question" || attention === "permission" ? "warning" : "success";
	const marker = attention === "error" ? "! " : attention === "question" || attention === "permission" ? "? " : `${spinnerFrame(frame)} `;
	let suffix = dispatchKindSuffix(view.kind, view.background);
	if (attention === "question" || attention === "permission") suffix = `${DISPATCH_KIND_SEPARATOR}ask${view.background === true ? DISPATCH_BACKGROUND_MARKER : ""}`;
	else if (attention === "error") suffix = `${DISPATCH_KIND_SEPARATOR}err${view.background === true ? DISPATCH_BACKGROUND_MARKER : ""}`;
	else if ((view.kind === null || view.kind === "oth") && act?.activeVerb) suffix = `${DISPATCH_KIND_SEPARATOR}${act.activeVerb}${view.background === true ? DISPATCH_BACKGROUND_MARKER : ""}`;
	return {
		marker,
		suffix,
		tone
	};
}
/** One live child: `⠸ <agent 12>·<kind> <custo> <duração>`, with the model as a
*  fourth column only when the row still fits and the child is unclassified —
*  the kind is the stronger evidence at this width, so it takes the model's
*  columns. The kind rides glued to the label (never a column of its own) and
*  disappears with the label's truncation; then the agent column shrinks (never
*  below `DISPATCH_MIN_AGENT_WIDTH`); the cost is always present — `$0.00` for a
*  zero cost, an em dash for a missing one. Pure. */
function runningChildRowText(view, now = Date.now(), frame = 0, max = 34) {
	const { marker, suffix } = effectiveChildPresentation(view, frame);
	const duration = dispatchElapsed(view, now).padStart(5);
	const cost = formatDispatchCost(view.cost).padStart(5);
	const model = dispatchModelText(view);
	const limit = Math.max(1, max);
	const row = (agentWidth, withModel, withSuffix = true) => {
		const kind = withSuffix ? suffix : "";
		const name = dispatchAgentText(view, agentWidth);
		const cell = kind === "" ? name.padEnd(agentWidth) : `${name}${kind}`;
		const tail = withModel ? `${model.padEnd(7)} ${cost} ${duration}` : `${cost} ${duration}`;
		return `${marker}${cell} ${tail}`;
	};
	if (model !== "" && suffix === "") {
		const withModel = row(12, true);
		if (withModel.length <= limit) return withModel;
	}
	const full = row(12, false);
	if (full.length <= limit) return full;
	for (let width = 11; width >= 8; width -= 1) {
		const narrowed = row(width, false);
		if (narrowed.length <= limit) return narrowed;
	}
	if (suffix !== "") return row(8, false, false);
	return row(8, false);
}
/** Sessions and spend attributed to one agent in the finished section. `kind`
*  is only set when every finished session of the group agrees on it — a mixed
*  group carries no single purpose, so the row omits it rather than picking one.
*  `background` follows the same rule (all of them background). */
/** Rollup of the finished children by agent: `×count` sessions and the summed
*  `SessionInfo.cost`. Failed and interrupted children are included (they are
*  finished); running ones are not. The group's kind survives only when the
*  whole group agrees, so an aggregate row never claims a purpose it cannot
*  prove. Ordered by cost, then count, then name. Pure. */
function collectChildAgentUsage(views) {
	const totals = /* @__PURE__ */ new Map();
	for (const view of views ?? []) {
		if (!view || view.state === "running") continue;
		const agent = agentKey(view.agent);
		const current = totals.get(agent) ?? {
			agent,
			count: 0,
			cost: 0,
			kinds: /* @__PURE__ */ new Set(),
			background: true
		};
		current.count += 1;
		current.kinds.add(view.kind ?? null);
		if (view.background !== true) current.background = false;
		const cost = numberOrNull(view.cost);
		if (cost !== null && cost >= 0) current.cost += cost;
		totals.set(agent, current);
	}
	return [...totals.values()].map((entry) => {
		const shared = entry.kinds.size === 1 ? [...entry.kinds][0] ?? null : null;
		return {
			agent: entry.agent,
			count: entry.count,
			cost: entry.cost,
			kind: shared,
			background: entry.background
		};
	}).sort((a, b) => b.cost - a.cost || b.count - a.count || a.agent.localeCompare(b.agent));
}
/** One agent rollup row: `<agent 12> ×<count 3>·<kind> <custo 7>`. The kind is
*  glued to the count (the row's only label) and omitted for a mixed group; the
*  agent column shrinks (never below the minimum) before the cost, which is
*  what the row is for. Pure. */
function childAgentRowText(row, max = 34) {
	const suffix = dispatchKindSuffix(row?.kind, row?.background);
	const count = `\u00D7${String(Math.max(0, Math.round(numberOrNull(row?.count) ?? 0))).padStart(3)}`;
	const cost = formatDispatchCost(row?.cost).padStart(7);
	const limit = Math.max(1, max);
	const text = (agentWidth, withSuffix = true) => {
		const kind = withSuffix ? suffix : "";
		return `${truncateLabel(agentKey(row?.agent), agentWidth).padEnd(agentWidth)} ${count}${kind} ${cost}`;
	};
	const full = text(12);
	if (full.length <= limit) return full;
	for (let width = 11; width >= 8; width -= 1) {
		const narrowed = text(width);
		if (narrowed.length <= limit) return narrowed;
	}
	if (suffix !== "") return text(8, false);
	return text(8);
}
/** The `… +K  $<soma>` line for agents beyond the rollup cap. Null when every
*  agent fits. Pure. */
function hiddenChildAgentsText(hidden, hiddenCost) {
	const count = numberOrNull(hidden) ?? 0;
	if (count <= 0) return null;
	const cost = formatSpendUSD(numberOrNull(hiddenCost) ?? 0);
	return cost === null ? `\u2026 +${Math.round(count)}` : `\u2026 +${Math.round(count)}  ${cost}`;
}
/** Summary of the finished section: `✓ 70 · $3.40 · 9 agentes`. `· $<soma>` is
*  omitted when nothing was spent and `· 1 agente` when a single agent owns
*  every finished child; `✓ <total>` always prints. Null when nothing finished.
*  Pure. */
function completedSummaryText(completed, cost, agents) {
	const total = numberOrNull(completed) ?? 0;
	if (total <= 0) return null;
	const parts = [`✓ ${Math.round(total)}`];
	const spend = numberOrNull(cost) ?? 0;
	if (spend > 0) {
		const formatted = formatSpendUSD(spend);
		if (formatted !== null) parts.push(formatted);
	}
	const groups = Math.round(numberOrNull(agents) ?? 0);
	if (groups > 1) parts.push(`${groups} agentes`);
	return parts.join(SPEND_LINE_SEPARATOR);
}
/** The `· <F> falhas` suffix of the finished summary, null when nothing failed.
*  Pure. */
function failedSuffixText(failures) {
	const count = numberOrNull(failures) ?? 0;
	if (count <= 0) return null;
	const rounded = Math.round(count);
	return `${rounded} ${rounded === 1 ? "falha" : "falhas"}`;
}
/** One rendered live row: its text, attention tone and session id. */
/** Everything the `Dispatch` block renders, already joined and capped. */
/** Newest activity first, so the live rows that just moved lead the section.
*  Pure. */
function lastActivity(view) {
	return Math.max(numberOrNull(view?.updatedAt) ?? 0, numberOrNull(view?.startedAt) ?? 0);
}
/** Build the whole block from the child set. Null when there is no child, so
*  the block (and its spacer) never renders empty. Live work is capped at
*  `DISPATCH_RUNNING_CEILING` and the finished rollup at
*  `DISPATCH_AGENT_CEILING`, with the rollup giving up rows first to keep the
*  block inside `DISPATCH_MAX_LINES`. Pure. */
function buildDispatchBlock(views, now = Date.now(), frame = 0, max = 34) {
	const list = Array.isArray(views) ? views.filter((view) => view && typeof view.id === "string") : [];
	if (list.length === 0) return null;
	const running = list.filter((view) => view.state === "running").sort((a, b) => lastActivity(b) - lastActivity(a));
	const finished = list.filter((view) => view.state !== "running");
	const groups = collectChildAgentUsage(finished);
	const finishedCost = groups.reduce((sum, group) => sum + group.cost, 0);
	const failures = finished.filter((view) => view.state === "failed").length;
	const totalCost = dispatchTotalCost(list);
	const runningSlots = Math.min(3, running.length);
	const runningHidden = running.length - runningSlots;
	const runningLines = running.map((view) => ({
		id: view.id,
		text: runningChildRowText(view, now, frame, max),
		tone: effectiveChildPresentation(view, frame).tone
	}));
	const summary = completedSummaryText(finished.length, finishedCost, groups.length);
	const runningRows = runningSlots + (runningHidden > 0 ? 1 : 0);
	const room = Math.max(0, 7 - runningRows - (summary === null ? 0 : 1));
	const wanted = Math.min(3, groups.length);
	const agentSlots = groups.length > wanted ? Math.min(wanted, Math.max(0, room - 1)) : Math.min(wanted, room);
	const visibleAgents = groups.slice(0, agentSlots);
	const hiddenAgents = groups.slice(agentSlots);
	return {
		runningCount: running.length,
		completedCount: finished.length,
		agentCount: groups.length,
		failures,
		totalCost,
		running: runningLines.slice(0, runningSlots),
		runningHidden,
		summary,
		agents: visibleAgents,
		agentsHidden: hiddenAgents.length,
		agentsHiddenCost: hiddenAgents.reduce((sum, group) => sum + group.cost, 0)
	};
}
/** Panel content name, registered by the `session.panel` claim and passed to
*  `ui.panel.open`. */
const DISPATCH_PANEL_NAME = "pantheon.dispatch";
/** Toast shown when `ui.panel.open` refuses (no session route is active). The
*  panel only exists inside a session, so there is no alternative route. */
const DISPATCH_PANEL_TOAST = "Open a session to view Dispatch";
/** Panel title marker — the same glyph the sidebar block header uses. */
const DISPATCH_PANEL_HEADER_MARKER = "◈";
/** Selected-row gutter marker (`▸`, one cell). */
const DISPATCH_PANEL_SELECTION_MARKER = "▸";
/** Cells the selection gutter occupies before a row's own text. */
const DISPATCH_PANEL_SELECTION_GUTTER = 2;
/** Column of the horizontal rule under the header. */
const DISPATCH_PANEL_RULE_CHAR = "─";
/** Em dash for any datum the host did not publish. */
const DISPATCH_PANEL_DASH = "—";
/** Body of an empty panel (the claim still renders, the list is just empty). */
const DISPATCH_PANEL_EMPTY_TEXT = "No delegated sessions";
/** Width at or above which the list and the detail sit side by side. */
const DISPATCH_PANEL_WIDE_MIN_WIDTH = 72;
/** Rows the viewport holds; pageup/pagedown move by exactly this many rows. */
const DISPATCH_PANEL_PAGE_SIZE = 10;
/** Panel row columns: marker(2) + agent(12) + kind(4) + cost(≥7) + duration(8).
*  The cost column is at least this wide; a sub-cent cost widens it per row. */
const DISPATCH_PANEL_AGENT_WIDTH = 12;
const DISPATCH_PANEL_MIN_AGENT_WIDTH = 6;
const DISPATCH_PANEL_KIND_WIDTH = 4;
const DISPATCH_PANEL_COST_WIDTH = 7;
const DISPATCH_PANEL_DURATION_WIDTH = 8;
/** Title column budget (`◈ Dispatch — <sessão>`). */
const DISPATCH_PANEL_TITLE_WIDTH = 44;
/** Badge appended to the title while the host presents the panel full screen. */
const DISPATCH_PANEL_FULLSCREEN_BADGE = "[fullscreen]";
/** Columns a row spends before the agent cell, cost column excluded
*  (2 marker + 1 + 4 kind + 1 + 8 duration). The cost is measured per row
*  because `<$0.0001` is one cell wider than `DISPATCH_PANEL_COST_WIDTH`. */
const DISPATCH_PANEL_ROW_FIXED_WIDTH = 16;
/** Human labels of a kind's evidence, as the detail line prints them. */
const DISPATCH_KIND_ORIGIN_LABELS = {
	prefix: "prefixo",
	agent: "agente",
	unavailable: "indisponível"
};
/** Entries in row order: live work first, then most recent activity — the same
*  comparator the sidebar block uses. Pure. */
function orderDispatchEntries(entries) {
	return [...entries].sort((a, b) => compareDelegations(a.view, b.view));
}
/** `◈ Dispatch — <sessão>`, with the session title truncated (never wrapped),
*  plus the `[fullscreen]` badge while the host presents the panel full screen.
*  An absent title leaves the marker and the name alone. Pure. */
function dispatchPanelTitle(sessionTitle, max = 44, presentation) {
	const base = `◈ Dispatch`;
	const badge = presentation === "fullscreen" ? ` ${DISPATCH_PANEL_FULLSCREEN_BADGE}` : "";
	const title = typeof sessionTitle === "string" ? sessionTitle.trim() : "";
	if (title === "") return `${base}${badge}`;
	return `${base} — ${truncateLabel(title, Math.max(4, max))}${badge}`;
}
/** Header counters: `2 rodando · 70 concluídos · 1 falha · $3.59`. A zero
*  counter is omitted (never `0 rodando`); the total spend is printed whenever
*  the tree has a child, because `$0.00` is then a real answer. Null for an
*  empty tree, so the header renders no counter line at all. Pure. */
function dispatchPanelHeader(entries) {
	const list = Array.isArray(entries) ? entries.filter((entry) => entry?.view) : [];
	if (list.length === 0) return null;
	let running = 0;
	let completed = 0;
	let failed = 0;
	for (const entry of list) switch (entry.view.state) {
		case "running":
			running += 1;
			break;
		case "completed":
			completed += 1;
			break;
		case "failed": failed += 1;
	}
	const parts = [];
	if (running > 0) parts.push(`${running} rodando`);
	if (completed > 0) parts.push(`${completed} ${completed === 1 ? "concluído" : "concluídos"}`);
	if (failed > 0) parts.push(`${failed} ${failed === 1 ? "falha" : "falhas"}`);
	const cost = formatSpendUSD(dispatchTotalCost(list.map((entry) => entry.view)));
	if (cost !== null) parts.push(cost);
	return parts.length === 0 ? null : parts.join(SPEND_LINE_SEPARATOR);
}
/** Horizontal rule under the header, clamped to the panel's own width. Pure. */
function dispatchPanelRule(width, max = 200) {
	const columns = Math.max(0, Math.min(max, Math.floor(numberOrNull(width) ?? 0)));
	return "─".repeat(columns);
}
/** Row marker: animated spinner while running, `✓` done, `✗` failed, `○`
*  cancelled/interrupted, `?` for a state the host never publishes. Every glyph
*  is one cell wide and `?` is the only fallback, so an unknown state is visible
*  instead of silently rendering as success. Pure. */
function dispatchPanelMarker(state, frame = 0) {
	switch (state) {
		case "running": return `${spinnerFrame(frame)} `;
		case "completed": return "✓ ";
		case "failed": return "✗ ";
		case "interrupted": return "○ ";
		default: return "? ";
	}
}
/** One padded, truncated cell: an absent/blank value becomes the em dash, and
*  the value is cut to the cell's own width (never to the line's length, so one
*  long cell cannot squeeze its neighbours out of alignment). Pure. */
function dispatchPanelCell(value, width) {
	const cells = Math.max(1, Math.floor(numberOrNull(width) ?? 1));
	const text = typeof value === "string" ? value.trim() : "";
	return padCell(text === "" ? "—" : text, cells);
}
/** One list row: `⠋ brontes       plan   $0.09  14m34s`. The agent cell absorbs
*  the width difference (down to `DISPATCH_PANEL_MIN_AGENT_WIDTH`), so a narrow
*  panel truncates the label rather than the numbers; the cost column grows by
*  itself for a sub-cent value so the row never spends more than its budget.
*  Pure. */
function dispatchPanelRowText(entry, options = {}) {
	const view = entry?.view;
	if (!view) return "";
	const now = numberOrNull(options.now) ?? Date.now();
	const frame = numberOrNull(options.frame) ?? 0;
	const width = Math.floor(numberOrNull(options.max) ?? 35);
	const costText = formatDispatchCost(view.cost);
	const costWidth = Math.max(7, cellWidth(costText));
	const agentWidth = Math.max(6, Math.min(12, width - (DISPATCH_PANEL_ROW_FIXED_WIDTH + costWidth)));
	return `${view.activity?.attention === "error" ? "! " : view.activity?.attention === "question" || view.activity?.attention === "permission" ? "? " : dispatchPanelMarker(view.state, frame)}${dispatchPanelCell(dispatchAgentText(view, 12), agentWidth)} ${dispatchPanelCell(view.activity?.attention === "question" || view.activity?.attention === "permission" ? "ask" : view.activity?.attention === "error" ? "err" : (view.kind === null || view.kind === "oth") && view.activity?.activeVerb ? view.activity.activeVerb : view.kind, 4)} ${costText.padStart(costWidth)}${truncateLabel(dispatchElapsed(view, now), 8).padStart(8)}`;
}
/** `ses_ab12cd`, short enough for a detail line. Full id when it already fits. */
function shortSessionID(id, max = 10) {
	const text = typeof id === "string" ? id.trim() : "";
	if (text === "") return "—";
	return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}\u2026`;
}
/** Token counters of one child on a single line (`in 1.2K · out 430 · r 120 ·
*  cache 8K/1K`), or `tokens —` when the host published none. Pure. */
function dispatchTokenLine(tokens) {
	if (!tokens) return `tokens —`;
	const value = (token) => token === null ? "—" : formatContextWindow(token) ?? String(token);
	return [
		`in ${value(tokens.input)}`,
		`out ${value(tokens.output)}`,
		`r ${value(tokens.reasoning)}`,
		`cache ${value(tokens.cacheRead)}/${value(tokens.cacheWrite)}`
	].join(SPEND_LINE_SEPARATOR);
}
/** Detail lines of the selected child: heading (title, else the spawning
*  description, else the row label), short id + model, token counters, and the
*  kind plus its evidence and the parent id. Two to four lines; `expanded:
*  false` keeps only the heading. Every missing datum prints `—`. Pure. */
function dispatchPanelDetail(entry, options = {}) {
	if (!entry?.view) return ["—"];
	const max = Math.max(8, Math.floor(numberOrNull(options.max) ?? 60));
	const view = entry.view;
	const lines = [truncateLabel(entry.title ?? entry.description ?? (typeof view.label === "string" && view.label !== "" ? view.label : null) ?? view.id, max)];
	if (options.expanded === false) return lines;
	lines.push(truncateLabel(`${shortSessionID(view.id)}${SPEND_LINE_SEPARATOR}${view.model ?? "—"}`, max));
	lines.push(truncateLabel(dispatchTokenLine(entry.tokens), max));
	const origin = DISPATCH_KIND_ORIGIN_LABELS[view.kindOrigin] ?? DISPATCH_KIND_ORIGIN_LABELS.unavailable;
	lines.push(truncateLabel(`kind ${view.kind ?? "—"} (${origin})${SPEND_LINE_SEPARATOR}parent ${entry.parentID ?? "—"}`, max));
	const activity = view.activity;
	if (activity) {
		if (activity.attention === "question") lines.push(truncateLabel("status ? aguardando resposta do usuário", max));
		else if (activity.attention === "permission") lines.push(truncateLabel("status ? aguardando permissão", max));
		else if (activity.attention === "error") lines.push(truncateLabel("status ! erro na execução", max));
		else if (activity.activeTool) lines.push(truncateLabel(`status \u2726 ${activity.activeTool}`, max));
		const toolsText = activity.recentTools.length > 0 ? activity.recentTools.join(", ") : "";
		const filesText = activity.filesTouched.length > 0 ? activity.filesTouched.join(", ") : "";
		if (toolsText || filesText) {
			const joined = [toolsText, filesText].filter(Boolean).join(SPEND_LINE_SEPARATOR);
			lines.push(truncateLabel(`tools ${joined}`, max));
		}
		if (activity.lastSnippet) lines.push(truncateLabel(`\u21B3 ${activity.lastSnippet}`, max));
	}
	return lines;
}
/** Panel geometry for its input width: wide (≥72) puts the detail in a second
*  column, narrow stacks it under the list. `rowWidth` is what a list row may
*  spend after the selection gutter. Pure. */
function dispatchPanelLayout(width) {
	const columns = Math.max(20, Math.floor(numberOrNull(width) ?? 0));
	if (columns >= 72) {
		const listWidth = Math.max(40, Math.min(64, columns - 26));
		return {
			mode: "wide",
			listWidth,
			detailWidth: Math.max(24, columns - listWidth - 2),
			rowWidth: listWidth - 2
		};
	}
	return {
		mode: "narrow",
		listWidth: columns,
		detailWidth: columns,
		rowWidth: columns - 2
	};
}
/** Viewport of the list: the page holding the selection, scrolled so the
*  selected row stays visible with its predecessors. Bounded, so a 71-child
*  tree renders ten rows, never all of them. Pure. */
function dispatchPanelWindow(total, selectedIndex, pageSize = 10) {
	const count = Math.max(0, Math.floor(numberOrNull(total) ?? 0));
	const size = Math.max(1, Math.floor(numberOrNull(pageSize) ?? 10));
	if (count === 0) return {
		start: 0,
		end: 0,
		size
	};
	const index = Math.min(count - 1, Math.max(0, Math.floor(numberOrNull(selectedIndex) ?? 0)));
	const start = Math.min(Math.max(0, index - size + 1), Math.max(0, count - size));
	return {
		start,
		end: Math.min(count, start + size),
		size
	};
}
/** `1-10 de 71` while the list is longer than one page; null when everything
*  fits (and for an empty list), so the footer never pads itself. Pure. */
function dispatchPanelRangeText(start, end, total) {
	const count = Math.max(0, Math.floor(numberOrNull(total) ?? 0));
	const first = Math.max(0, Math.floor(numberOrNull(start) ?? 0));
	const last = Math.min(count, Math.floor(numberOrNull(end) ?? 0));
	if (count === 0 || first === 0 && last >= count) return null;
	return `${first + 1}-${last} de ${count}`;
}
/** One rendered list row, selection resolved by the view against the model's
*  selected id. */
/** Every entry as a row, ordered by the shared comparator. Pure. */
function dispatchPanelRows(entries, options = {}) {
	return orderDispatchEntries(Array.isArray(entries) ? entries.filter((entry) => entry?.view && typeof entry.view.id === "string") : []).map((entry) => ({
		id: entry.view.id,
		state: entry.view.state,
		text: dispatchPanelRowText(entry, options)
	}));
}
/** Panel action, one per command. */
/** One namespaced command: stable id, explicit binding, and the action it runs. */
/** The panel's whole keymap, in table order. `bind` is explicit for every
*  command (no auto-binding), and every id is namespaced, so a `k`/`q`/`f`
*  binding can never collide with the host's own keys. */
const DISPATCH_PANEL_COMMANDS = [
	{
		action: "up",
		id: "pantheon.dispatch.up",
		title: "Dispatch: select previous",
		bind: "k,up"
	},
	{
		action: "down",
		id: "pantheon.dispatch.down",
		title: "Dispatch: select next",
		bind: "j,down"
	},
	{
		action: "home",
		id: "pantheon.dispatch.home",
		title: "Dispatch: first",
		bind: "home"
	},
	{
		action: "end",
		id: "pantheon.dispatch.end",
		title: "Dispatch: last",
		bind: "end"
	},
	{
		action: "pageup",
		id: "pantheon.dispatch.pageup",
		title: "Dispatch: page up",
		bind: "pageup"
	},
	{
		action: "pagedown",
		id: "pantheon.dispatch.pagedown",
		title: "Dispatch: page down",
		bind: "pagedown"
	},
	{
		action: "toggle",
		id: "pantheon.dispatch.toggle",
		title: "Dispatch: expand detail",
		bind: "enter"
	},
	{
		action: "fullscreen",
		id: "pantheon.dispatch.fullscreen",
		title: "Dispatch: fullscreen",
		bind: "f"
	},
	{
		action: "close",
		id: "pantheon.dispatch.close",
		title: "Dispatch: close",
		bind: "escape,q"
	}
];
/** Run one action against the model and the host-owned panel input. Kept apart
*  from the keymap so the whole command surface is testable without a renderer.
*/
function performDispatchPanelAction(action, model, panel) {
	switch (action) {
		case "up":
			model.move(-1);
			return;
		case "down":
			model.move(1);
			return;
		case "home":
			model.first();
			return;
		case "end":
			model.last();
			return;
		case "pageup":
			model.pageUp();
			return;
		case "pagedown":
			model.pageDown();
			return;
		case "toggle":
			model.toggle();
			return;
		case "fullscreen":
			panel.toggleFullscreen();
			return;
		case "close":
			panel.close();
			return;
		default: return;
	}
}
/** Footer: the keys the host reports for each command (`keymap.shortcuts`) with
*  an em dash whenever a command has no binding, so the hint can never advertise
*  a key that does nothing. Pure. */
function dispatchPanelFooter(shortcutsOf) {
	const keys = (id) => {
		let list = [];
		try {
			const result = shortcutsOf(id);
			list = Array.isArray(result) ? result : [];
		} catch {
			list = [];
		}
		const text = list.map((key) => String(key ?? "").trim()).filter((key) => key !== "").join("/");
		return text === "" ? "—" : text;
	};
	return [
		`${keys("pantheon.dispatch.up")} ${keys("pantheon.dispatch.down")} move`,
		`${keys("pantheon.dispatch.toggle")} detail`,
		`${keys("pantheon.dispatch.fullscreen")} fullscreen`,
		`${keys("pantheon.dispatch.close")} close`
	].join(SPEND_LINE_SEPARATOR);
}
/** The subset of `PanelInput` the model reads, so tests can drive it with a
*  plain object. */
/** `keymap.shortcuts` of one command; empty when the keymap is unavailable. */
function keymapShortcuts(context, id) {
	try {
		const list = context?.keymap?.shortcuts?.(id);
		return Array.isArray(list) ? list : [];
	} catch {
		return [];
	}
}
/** Open the panel from the command palette / slash command. `ui.panel.open`
*  only accepts a `session` route, so a refusal (no session open) is answered
*  with a toast — never a fallback route, never a silent no-op. Returns whether
*  the panel opened. */
function openDispatchPanel(context) {
	let opened = false;
	try {
		opened = context?.ui?.panel?.open?.(DISPATCH_PANEL_NAME) === true;
	} catch {
		opened = false;
	}
	if (opened) return true;
	try {
		context?.ui?.toast?.show?.({
			message: DISPATCH_PANEL_TOAST,
			variant: "warning"
		});
	} catch {}
	return false;
}
/** Reactive state the panel view renders. Selection is held by session id, so
*  it survives list updates; the index is derived (and falls back to the first
*  row when the selected child disappears). */
/** Model behind the panel. Mounted only while the panel claim renders (the
*  `Show` in `session.panel`), so the 80 ms tick it arms exists exactly while
*  the panel is open; it also stops on `isOpen()` going false and on dispose.
*  It performs no `message.sync`, writes no `session.metadata` and makes no
*  request: `collectDispatch` reads only host-cached state. */
function createDispatchPanelModel(context, panel) {
	const [revision, setRevision] = createSignal(0);
	const [frame, setFrame] = createSignal(0);
	const [expanded, setExpanded] = createSignal(true);
	const [selectedID, setSelectedID] = createSignal(null);
	const isOpen = () => panel().name === DISPATCH_PANEL_NAME;
	const activeSessionID = () => {
		const id = panel().sessionID;
		return isValidSessionID(id) ? id : "";
	};
	const entries = createMemo(() => {
		revision();
		if (!isOpen()) return [];
		return enrichDispatchEntries(context, collectDispatch(context, activeSessionID()));
	});
	const layout = createMemo(() => dispatchPanelLayout(panel().width));
	const rows = createMemo(() => {
		const mode = layout();
		return dispatchPanelRows(entries(), {
			now: Date.now(),
			frame: frame(),
			max: mode.rowWidth
		});
	});
	const selectedIndex = createMemo(() => {
		const list = rows();
		if (list.length === 0) return 0;
		const id = selectedID();
		if (id === null) return 0;
		const index = list.findIndex((row) => row.id === id);
		return index === -1 ? 0 : index;
	});
	const selectedIDAccessor = createMemo(() => rows()[selectedIndex()]?.id ?? null);
	const selectedEntry = createMemo(() => entries()[selectedIndex()] ?? null);
	const session = createMemo(() => {
		revision();
		const id = activeSessionID();
		if (id === "") return void 0;
		try {
			return context.data.session.get(id);
		} catch {
			return;
		}
	});
	const title = createMemo(() => dispatchPanelTitle(session()?.title, 44, panel().presentation));
	const header = createMemo(() => dispatchPanelHeader(entries()));
	const detail = createMemo(() => dispatchPanelDetail(selectedEntry(), {
		expanded: expanded(),
		max: layout().detailWidth
	}));
	const visible = createMemo(() => {
		const list = rows();
		const window = dispatchPanelWindow(list.length, selectedIndex());
		return {
			start: window.start,
			rows: list.slice(window.start, window.end)
		};
	});
	const hasRunning = createMemo(() => rows().some((row) => row.state === "running"));
	const footer = createMemo(() => {
		const list = rows();
		const window = dispatchPanelWindow(list.length, selectedIndex());
		const range = dispatchPanelRangeText(window.start, window.end, list.length);
		const hints = dispatchPanelFooter((id) => keymapShortcuts(context, id));
		return range === null ? hints : `${range}${SPEND_LINE_SEPARATOR}${hints}`;
	});
	const select = (index) => {
		const list = rows();
		if (list.length === 0) return;
		const clamped = Math.min(list.length - 1, Math.max(0, Math.round(index)));
		setSelectedID(list[clamped]?.id ?? null);
	};
	onMount(() => {
		onCleanup(subscribeSidebarRefresh(context, () => setRevision((value) => value + 1)));
	});
	createEffect(() => {
		if (!isOpen() || !hasRunning()) return;
		const spinner = setInterval(() => setFrame((value) => value + 1), SPINNER_INTERVAL_MS);
		onCleanup(() => clearInterval(spinner));
	});
	return {
		entries,
		rows,
		title,
		header,
		detail,
		layout,
		visible,
		selectedID: selectedIDAccessor,
		selectedIndex,
		expanded,
		hasRunning,
		frame,
		footer,
		move: (delta) => select(selectedIndex() + (numberOrNull(delta) ?? 0)),
		first: () => select(0),
		last: () => select(rows().length - 1),
		pageUp: () => select(selectedIndex() - 10),
		pageDown: () => select(selectedIndex() + 10),
		toggle: () => setExpanded((value) => !value)
	};
}
/** Session ids to eagerly sync at load (deduped, bounded). Pure. */
function collectWarmupTargets(sessions, limit = WARMUP_SESSION_LIMIT) {
	const ids = [];
	for (const session of sessions) {
		if (!isValidSessionID(session?.id) || ids.includes(session.id)) continue;
		ids.push(session.id);
		if (ids.length >= limit) break;
	}
	return ids;
}
/** Body a sidebar instance renders when the host has not published a real
*  session id yet. OpenCode V2 scopes the `sidebar.content` slot to a session
*  (`SlotMap["sidebar.content"] = { sessionID: string }`), so before the first
*  prompt the slot may not mount at all — see the `home.footer.status`
*  contribution for the pre-prompt degradation. Pure. */
function sidebarPlaceholder(sessionID) {
	return isValidSessionID(sessionID) ? null : SIDEBAR_WAITING_LABEL;
}
/** Navigate to a session through the V2 router. Fail-open: an absent router or
*  a removed session must never break the sidebar. Returns whether a valid
*  navigation was dispatched. Pure. */
function navigateToSession(router, sessionID) {
	if (typeof router?.navigate !== "function" || !isValidSessionID(sessionID)) return false;
	try {
		router.navigate({
			type: "session",
			sessionID
		});
		return true;
	} catch {
		return false;
	}
}
/** Diff two delegation observations: entries that were `running` and are no
*  longer running count as completions, fired once per transition. Returns the
*  next snapshot so callers can keep a single tracker. First observation never
*  reports a completion (no toast spam on mount). Pure. */
function detectDelegationCompletions(previous, current) {
	const snapshot = /* @__PURE__ */ new Map();
	const completed = [];
	for (const entry of current) {
		snapshot.set(entry.id, entry.state);
		if (previous.get(entry.id) === "running" && entry.state !== "running") completed.push(entry);
	}
	return {
		completed,
		snapshot
	};
}
function resolveLocation(context) {
	try {
		return context?.location ?? context?.data?.location?.default();
	} catch {
		return;
	}
}
function resolveSidebarCwd(context) {
	const location = resolveLocation(context);
	if (location && typeof location.directory === "string" && location.directory !== "") return location.directory;
	return process.cwd();
}
function sessionStatusOf(context, sessionID) {
	try {
		const status = context?.data?.session?.status?.(sessionID);
		return typeof status === "string" ? status : void 0;
	} catch {
		return;
	}
}
/** Subscribe `refresh` to every V2 event that can change sidebar state. Returns
*  a disposer that releases exactly the subscriptions the host handed out. The
*  event names come from the V2 union; the cast turns an unknown name into a
*  compile error instead of a silent no-op subscription. */
function subscribeSidebarRefresh(context, refresh) {
	const stop = [];
	const data = context?.data;
	if (typeof data?.on === "function") for (const type of SIDEBAR_REFRESH_EVENTS) try {
		const unsubscribe = data.on(type, refresh);
		if (typeof unsubscribe === "function") stop.push(unsubscribe);
	} catch {}
	return () => {
		for (const unsubscribe of stop) if (typeof unsubscribe === "function") unsubscribe();
	};
}
/** Reactive signal tracking whether a newer Pantheon version is available on the active channel. */
function useAvailableUpdate(currentVersion) {
	const [latest, setLatest] = createSignal((() => {
		const candidate = getAvailableUpdateVersion();
		return candidate && isNewerUpdateAvailable(currentVersion, candidate) ? candidate : null;
	})());
	onMount(() => {
		const sync = (candidate) => {
			setLatest(candidate && isNewerUpdateAvailable(currentVersion, candidate) ? candidate : null);
		};
		sync(getAvailableUpdateVersion());
		onCleanup(subscribeAvailableUpdate(sync));
	});
	return latest;
}
function updateCheckStateFile() {
	const stateDir = process.env.XDG_STATE_HOME ?? join(process.env.HOME ?? "", ".local", "state");
	const statePath = join(stateDir, "pantheon", "update-check.json");
	const readState = () => {
		try {
			return JSON.parse(readFileSync(statePath, "utf8"));
		} catch {
			return {};
		}
	};
	return {
		statePath,
		readState
	};
}
/** One update check per boot + periodic TTL interval: hydrates cached badge
*  immediately, queries the registry at most once per TTL, announces once per
*  version via toast, and keeps the persistent Home/Sidebar badge updated. */
async function checkForPantheonUpdate(context) {
	const { statePath, readState } = updateCheckStateFile();
	const currentVersion = "2.11.1";
	const initialState = readState();
	setAvailableUpdateVersion(resolveCachedAvailableUpdate(currentVersion, initialState));
	const nowMs = Date.now();
	if (nowMs - (initialState.lastCheckMs ?? 0) < 216e5) return;
	const persist = (notice, latest) => {
		mkdirSync(join(statePath, ".."), { recursive: true });
		const next = withKnownLatest(nextCheckState(readState(), notice, nowMs), latest);
		writeFileSync(statePath, `${JSON.stringify(next, null, 2)}\n`);
	};
	const response = await fetch(registryUrlForChannel(updateChannelFor(currentVersion)), { signal: AbortSignal.timeout(5e3) });
	const latest = String((await response.json())?.version ?? "");
	if (!latest) return;
	setAvailableUpdateVersion(isNewerUpdateAvailable(currentVersion, latest) ? latest : null);
	const isPt = resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
	const notice = pickUpdateNotice({
		currentVersion,
		latestVersion: latest,
		state: readState(),
		nowMs,
		isPt
	});
	persist(notice, latest);
	if (!notice) return;
	const toast = formatUpdateToast(currentVersion, latest, isPt);
	context?.ui?.toast?.show?.({
		title: toast.title,
		message: toast.message,
		variant: "info"
	});
}
/** Populate the cached data at load so the sidebar has content before the first
*  prompt (Known Issue guard). Fire-and-forget: a missing API or a failed sync
*  degrades silently and the sidebar still renders its static header. */
function warmUpSidebarData(context, location) {
	try {
		Promise.resolve(context?.data?.location?.vcs?.sync?.(location)).catch(() => {});
	} catch {}
	let listed = [];
	try {
		const result = context?.data?.session?.list?.();
		if (Array.isArray(result)) listed = result;
	} catch {}
	for (const id of collectWarmupTargets(listed)) try {
		Promise.resolve(context?.data?.session?.sync?.(id)).catch(() => {});
	} catch {}
}
function showDelegationToast(context, done) {
	const variant = done.state === "failed" ? "error" : done.state === "interrupted" ? "warning" : "success";
	const verb = done.state === "failed" ? "falhou" : done.state === "interrupted" ? "interrompida" : "concluída";
	try {
		context?.ui?.toast?.show?.({
			title: TOAST_TITLE,
			message: `${done.label} ${verb}`,
			variant,
			sessionID: done.id
		});
	} catch {}
}
/** Active preset signal with mount + 30s refresh. Shared by the sidebar and the
*  home-screen status contribution. */
function useActivePreset(context) {
	const [preset, setPreset] = createSignal(presetFromEnv(process.env));
	const [overrides, setOverrides] = createSignal(emptyOverrides());
	onMount(() => {
		const cwd = resolveSidebarCwd(context);
		let cancelled = false;
		const refresh = async () => {
			try {
				const detail = await resolveActivePresetForTui(process.env, cwd);
				if (!cancelled) {
					setPreset(detail.info);
					setOverrides(detail.overrides);
				}
			} catch {}
		};
		refresh();
		const timer = setInterval(() => void refresh(), PRESET_REFRESH_MS);
		onCleanup(() => {
			cancelled = true;
			clearInterval(timer);
		});
	});
	const effectivePreset = () => {
		const preview = tuiDraftPreview();
		if (preview && "preset" in preview) {
			const stagedName = preview.preset;
			return {
				...preset(),
				name: stagedName === "none" ? null : stagedName
			};
		}
		return preset();
	};
	return {
		preset: effectivePreset,
		overrides
	};
}
/** Debounce for the git file-count revalidation. `vcs.status` is an HTTP call;
*  session events arrive in bursts, so the row is refreshed at most once per
*  window instead of on every event. */
const GIT_CHANGES_DEBOUNCE_MS = 400;
/** `context.client.vcs.status(input?, requestOptions?)` →
*  `Promise<{ data: VcsFileStatus[] }>` (`GET /api/vcs/status`). Returns the
*  callable or null when the host does not expose it, so callers degrade to
*  the branch-only row instead of throwing. */
function vcsStatusCall(context) {
	const status = context?.client?.vcs?.status;
	return typeof status === "function" ? status.bind(context.client.vcs) : null;
}
/** `context.client.session.stats(input?, requestOptions?)` →
*  `Promise<SessionStatsInfo>` (`GET /api/experimental/session/stats`), served
*  by the local process. Returns the callable or null when the host does not
*  expose it, so the Context spend line simply does not render. */
function statsCall(context) {
	const stats = context?.client?.session?.stats;
	return typeof stats === "function" ? stats.bind(context.client.session) : null;
}
/** Local IANA zone for the stats call (`America/Sao_Paulo`); omitted when the
*  runtime cannot resolve one. */
function localTimezone() {
	try {
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		return typeof zone === "string" && zone !== "" ? zone : void 0;
	} catch {
		return;
	}
}
/** Fields every stats call sends. `tools: 'none'` skips the tool aggregation
*  the block never renders; `project` is omitted (no cheap id in hand) rather
*  than guessed. */
function statsInput() {
	const timezone = localTimezone();
	return timezone === void 0 ? { tools: "none" } : {
		tools: "none",
		timezone
	};
}
/** Convert a millisecond instant to the unit the route accepted. */
function spendInstant(ms, unit) {
	return unit === "s" ? Math.floor(ms / 1e3) : ms;
}
/** Measure the `from`/`to` unit once: millisecond epoch first, then a single
*  seconds attempt. Bounded to two calls and never throws; anything the route
*  rejects (mismatch, throw, malformed echo) ends as `unavailable`, which hides
*  the block for the rest of the process instead of retrying forever. */
async function probeSpendUnit(call) {
	const now = Date.now();
	const fromMs = now - SPEND_PROBE_WINDOW_MS;
	const attempts = [{
		sent: {
			from: fromMs,
			to: now
		},
		scale: 1,
		unit: "ms"
	}, {
		sent: {
			from: Math.floor(fromMs / 1e3),
			to: Math.floor(now / 1e3)
		},
		scale: 1e3,
		unit: "s"
	}];
	for (const attempt of attempts) try {
		if (statsRangeMatches((await call({
			...statsInput(),
			...attempt.sent
		}))?.range, attempt.sent, attempt.scale)) return attempt.unit;
	} catch {}
	return "unavailable";
}
/** Resolve (and cache) the unit for this process. Concurrent callers share one
*  probe, so a burst of refreshes cannot spend more than two calls on it. */
function ensureSpendUnit(call) {
	if (spendUnit !== null) return Promise.resolve(spendUnit);
	if (spendProbe === null) spendProbe = probeSpendUnit(call).then((unit) => {
		spendUnit = unit;
		spendProbe = null;
		return unit;
	}, () => {
		spendUnit = "unavailable";
		spendProbe = null;
		return "unavailable";
	});
	return spendProbe;
}
/** Reactive state the sidebar view renders. Accessors keep the view reactive
*  while the model itself stays free of JSX, so its effects are exercisable
*  without a TUI renderer. */
/** Reactive wiring behind the sidebar: refresh subscription, warm syncs, the
*  running-only spinner and the completion-toast effect. `context` stays loosely
*  typed (the host API only exists at runtime) but the refresh event names are
*  narrowed to the V2 union at the subscription site. */
function createSidebarModel(context, sessionID, gitExec = defaultGitExec) {
	const [revision, setRevision] = createSignal(0);
	const [metricsRevision, setMetricsRevision] = createSignal(0);
	const [frame, setFrame] = createSignal(0);
	const location = resolveLocation(context);
	const activePreset = useActivePreset(context);
	const preset = activePreset.preset;
	const presetOverrides = activePreset.overrides;
	let observedStates = /* @__PURE__ */ new Map();
	let metricsDebounce;
	const scheduleMetrics = () => {
		if (metricsDebounce !== void 0) clearTimeout(metricsDebounce);
		metricsDebounce = setTimeout(() => {
			metricsDebounce = void 0;
			setMetricsRevision((value) => value + 1);
		}, 400);
	};
	const refresh = () => {
		setRevision((value) => value + 1);
		scheduleMetrics();
	};
	const activeSessionID = () => {
		const id = sessionID();
		return isValidSessionID(id) ? id : "";
	};
	const session = createMemo(() => {
		revision();
		const id = activeSessionID();
		if (id === "") return void 0;
		try {
			return context.data.session.get(id);
		} catch {
			return;
		}
	});
	const branch = createMemo(() => {
		revision();
		try {
			return context.data.location.vcs.info(location)?.branch?.current ?? null;
		} catch {
			return null;
		}
	});
	const [gitChangesRead, setGitChangesRead] = createSignal({
		session: activeSessionID(),
		text: null
	});
	const [gitCliRead, setGitCliRead] = createSignal({
		session: activeSessionID(),
		snapshot: null
	});
	const gitChanges = createMemo(() => {
		const read = gitChangesRead();
		return read.session === activeSessionID() ? read.text : null;
	});
	const gitCli = createMemo(() => {
		const read = gitCliRead();
		return read.session === activeSessionID() ? read.snapshot : null;
	});
	let gitRequest = 0;
	let gitDebounce;
	let gitProbeDebounce;
	let gitProbeSessionID = activeSessionID();
	let gitProbeStartedAt = null;
	let gitProbeInFlight = false;
	let disposed = false;
	const loadGitChanges = async () => {
		const status = vcsStatusCall(context);
		if (status === null) return;
		const session = activeSessionID();
		const request = ++gitRequest;
		try {
			const result = await status({ location: { directory: resolveSidebarCwd(context) } });
			if (request !== gitRequest || session !== activeSessionID()) return;
			const files = Array.isArray(result?.data) ? result.data : Array.isArray(result) ? result : [];
			setGitChangesRead({
				session,
				text: formatGitChanges(files)
			});
		} catch {}
	};
	const runGitProbe = async () => {
		const session = activeSessionID();
		if (session !== gitProbeSessionID) {
			gitProbeSessionID = session;
			gitProbeStartedAt = null;
			gitProbeInFlight = false;
		}
		if (!gitProbeAllowed({
			now: Date.now(),
			lastRunAt: gitProbeStartedAt,
			inFlight: gitProbeInFlight
		})) return;
		gitProbeInFlight = true;
		gitProbeStartedAt = Date.now();
		try {
			const snapshot = await readGitSnapshot(resolveSidebarCwd(context), gitExec);
			if (!disposed && session === activeSessionID()) setGitCliRead({
				session,
				snapshot
			});
		} catch {} finally {
			if (session === gitProbeSessionID) gitProbeInFlight = false;
		}
	};
	const scheduleGitChanges = () => {
		if (vcsStatusCall(context) === null) return;
		if (gitCli() !== null) return;
		if (gitDebounce !== void 0) clearTimeout(gitDebounce);
		gitDebounce = setTimeout(() => {
			gitDebounce = void 0;
			loadGitChanges();
		}, 400);
	};
	const scheduleGitProbe = () => {
		if (gitProbeDebounce !== void 0) clearTimeout(gitProbeDebounce);
		gitProbeDebounce = setTimeout(() => {
			gitProbeDebounce = void 0;
			runGitProbe();
		}, GIT_CLI_DEBOUNCE_MS);
	};
	const gitLine = createMemo(() => {
		const snapshot = gitCli();
		if (snapshot !== null) return formatGitSnapshot(snapshot);
		return gitChanges();
	});
	createEffect(on(activeSessionID, (id) => {
		if (disposed || id === "") return;
		runGitProbe();
		loadGitChanges();
	}, { defer: true }));
	const [spend, setSpend] = createSignal(null);
	const [statsTelemetry, setStatsTelemetry] = createSignal(null);
	let spendTotals = {
		today: null,
		thirtyDays: null
	};
	let spendRequest = 0;
	let spendDebounce;
	const loadSpend = async () => {
		const stats = statsCall(context);
		if (stats === null) return;
		try {
			const unit = await ensureSpendUnit(stats);
			if (unit === "unavailable") return;
			const request = ++spendRequest;
			const windows = spendWindows(Date.now());
			const settled = await Promise.allSettled([stats({
				...statsInput(),
				from: spendInstant(windows.today.from, unit),
				to: spendInstant(windows.today.to, unit)
			}), stats({
				...statsInput(),
				from: spendInstant(windows.thirtyDays.from, unit),
				to: spendInstant(windows.thirtyDays.to, unit)
			})]);
			if (request !== spendRequest) return;
			const next = { ...spendTotals };
			for (const [index, key] of ["today", "thirtyDays"].entries()) {
				const result = settled[index];
				if (result === void 0 || result.status !== "fulfilled") continue;
				const parsed = normalizeSessionStats(result.value);
				if (key === "today" && (parsed.cacheHit !== null || parsed.subagentSpend !== null || parsed.subagentCount !== null)) setStatsTelemetry(parsed);
				const cost = parsed.cost ?? statsCost(result.value);
				if (cost === null) continue;
				next[key] = cost;
			}
			spendTotals = next;
			setSpend(next);
		} catch {}
	};
	const scheduleSpend = () => {
		if (statsCall(context) === null) return;
		if (spendDebounce !== void 0) clearTimeout(spendDebounce);
		spendDebounce = setTimeout(() => {
			spendDebounce = void 0;
			loadSpend();
		}, 400);
	};
	const messages = createMemo(() => {
		revision();
		const id = activeSessionID();
		if (id === "") return [];
		try {
			const result = context.data.session.message?.list?.(id);
			return Array.isArray(result) ? result : [];
		} catch {
			return [];
		}
	});
	const familySessionIDs = createMemo(() => {
		revision();
		const id = activeSessionID();
		if (id === "") return [];
		const ids = [id];
		try {
			const result = context.data.session.family?.(id);
			if (Array.isArray(result)) for (const childID of result) {
				if (!isValidSessionID(childID) || ids.includes(childID)) continue;
				ids.push(childID);
				if (ids.length >= 8) break;
			}
		} catch {}
		return ids;
	});
	const transcript = createMemo(() => {
		metricsRevision();
		const rootID = activeSessionID();
		const collected = [];
		let todo = [];
		const activities = /* @__PURE__ */ new Map();
		for (const id of familySessionIDs()) {
			let list = [];
			try {
				const result = context.data.session.message?.list?.(id);
				if (Array.isArray(result)) list = result;
			} catch {}
			collected.push(...list.slice(-400));
			if (id === rootID) todo = latestTodoItems(list) ?? [];
			else {
				const activity = extractChildActivity(list, sessionStatusOf(context, id));
				if (activity) activities.set(id, activity);
			}
		}
		return {
			messages: collected,
			todo,
			activities
		};
	});
	const usageMessages = createMemo(() => transcript().messages);
	const todo = createMemo(() => ceilingTodoItems(transcript().todo, 6));
	const todoAll = createMemo(() => transcript().todo);
	const messageCostTotal = createMemo(() => {
		let total = 0;
		for (const message of usageMessages()) {
			if (message?.type !== "assistant") continue;
			const cost = numberOrNull(message.cost);
			if (cost !== null && cost > 0) total += cost;
		}
		return total;
	});
	const cost = createMemo(() => {
		revision();
		const ids = familySessionIDs();
		if (ids.length === 0) return null;
		let total = 0;
		let found = false;
		for (const id of ids) {
			let value;
			try {
				value = context.data.session.cost?.(id);
			} catch {
				value = void 0;
			}
			let resolved = numberOrNull(value);
			if (resolved === null) try {
				resolved = numberOrNull(context.data.session.get(id)?.cost);
			} catch {
				resolved = null;
			}
			if (resolved !== null && resolved >= 0) {
				total += resolved;
				found = true;
			}
		}
		if (found) return Math.max(total, messageCostTotal());
		const fallback = messageCostTotal();
		return fallback > 0 ? fallback : null;
	});
	const subagentSpend = createMemo(() => {
		revision();
		const id = activeSessionID();
		if (id === "") return null;
		const root = session();
		const children = [];
		for (const childID of familySessionIDs()) {
			if (childID === id) continue;
			try {
				const child = context.data.session.get?.(childID);
				if (child) children.push(child);
			} catch {}
		}
		let familyTotal;
		try {
			familyTotal = context.data.session.cost?.(id);
		} catch {
			familyTotal = void 0;
		}
		return computeSubagentSpend({
			rootID: id,
			rootCost: root?.cost,
			children,
			familyTotal,
			statsSubagentSpend: statsTelemetry()?.subagentSpend
		});
	});
	const jobs = createMemo(() => {
		revision();
		const id = activeSessionID();
		if (id === "") return null;
		return readRunningJobs(context, id);
	});
	const modelUsage = createMemo(() => {
		metricsRevision();
		return ceilingModelUsage(collectModelUsage(usageMessages()), 3);
	});
	const modelRefs = createMemo(() => {
		revision();
		const current = session();
		const agent = typeof current?.agent === "string" && current.agent !== "" ? current.agent : "";
		let agentRef;
		if (agent !== "") try {
			const agents = context.data.location?.agent?.list?.(location);
			if (Array.isArray(agents)) agentRef = agents.find((entry) => entry?.id === agent)?.model;
		} catch {}
		const override = agent === "" ? void 0 : presetOverrides().agents[agent]?.model;
		return {
			agent,
			sessionRef: current?.model,
			agentRef,
			override: typeof override === "string" && override !== "" ? override : null
		};
	});
	const agentModel = createMemo(() => {
		const { agent, sessionRef, agentRef, override } = modelRefs();
		const model = shortModelID(override) ?? shortModelID(sessionRef) ?? shortModelID(agentRef);
		if (model === null) return null;
		return {
			agent,
			model,
			overridden: override !== null
		};
	});
	const provider = createMemo(() => {
		revision();
		const fromSession = providerIDFromRef(session()?.model);
		if (fromSession !== null) return fromSession;
		const list = messages();
		for (let index = list.length - 1; index >= 0; index -= 1) {
			const message = list[index];
			if (message?.type !== "assistant") continue;
			const fromMessage = providerIDFromRef(message.model);
			if (fromMessage !== null) return fromMessage;
		}
		const { agentRef } = modelRefs();
		const fromAgent = providerIDFromRef(agentRef);
		if (fromAgent !== null) return fromAgent;
		try {
			return providerIDFromModels(context.data.location?.model?.list?.(location), agentRef);
		} catch {
			return null;
		}
	});
	const contextUsage = createMemo(() => {
		const list = messages().slice(-400);
		if (list.length === 0) return null;
		const refs = modelRefs();
		const ref = resolveActiveModelRef(refs.sessionRef, list, refs.agentRef);
		if (ref === null) return null;
		let models = [];
		try {
			const result = context.data.location?.model?.list?.(location);
			if (Array.isArray(result)) models = result;
		} catch {}
		return resolveModelContextSnapshot(list, ref, models, session()?.revert?.messageID);
	});
	const cachePerformance = createMemo(() => {
		const message = lastAssistantWithTokens(messages(), session()?.revert?.messageID);
		return (message === null ? null : cacheHitPercent(message.tokens)) ?? statsTelemetry()?.cacheHit ?? null;
	});
	const turnPerformance = createMemo(() => {
		const list = messages();
		let anchor = -1;
		for (let index = list.length - 1; index >= 0; index--) if (list[index]?.type === "assistant") {
			anchor = index;
			break;
		}
		return anchor === -1 ? null : turnTokensPerSecond(list, anchor);
	});
	const performance = createMemo(() => {
		const cacheHit = cachePerformance();
		const tokensPerSecond = turnPerformance();
		if (cacheHit === null && tokensPerSecond === null) return null;
		return {
			cacheHit,
			tokensPerSecond
		};
	});
	const subagentCalls = createMemo(() => collectSubagentCalls(messages()));
	const dispatchEntries = createMemo(() => {
		revision();
		const id = activeSessionID();
		if (id === "") return [];
		return collectDispatch(context, id, {
			now: Date.now(),
			calls: subagentCalls(),
			activities: transcript().activities
		});
	});
	/** What the sidebar block renders: the collector's rows, nothing else. */
	const allDelegations = createMemo(() => dispatchEntries().map((entry) => entry.view));
	const hasRunning = createMemo(() => allDelegations().some((view) => view.state === "running"));
	const dispatch = createMemo(() => {
		frame();
		return buildDispatchBlock(allDelegations(), Date.now(), frame());
	});
	const turnCost = createMemo(() => latestTurnCost(messages()));
	const turnCostLine = createMemo(() => formatTurnCostLine(turnCost()));
	const tokenAnatomy = createMemo(() => {
		const message = lastAssistantWithTokens(messages(), session()?.revert?.messageID);
		return message === null ? null : extractTokenAnatomy(message.tokens);
	});
	const tokenAnatomyLine = createMemo(() => formatTokenAnatomyLine(tokenAnatomy()));
	const tokenAnatomySplit = createMemo(() => formatTokenAnatomySplit(tokenAnatomy()));
	const toolCalls = createMemo(() => summarizeToolDomains(messages()));
	const toolCallsLine = createMemo(() => formatToolCallLine(toolCalls(), resolveLanguage(tuiPrefs().layout.language)));
	const toolCallsDetailLine = createMemo(() => formatToolDomainLine(toolCalls(), 28));
	const compactions = createMemo(() => extractCompactionInfo(messages()));
	const compactionBadge = createMemo(() => {
		const badge = formatCompactionBadge(compactions());
		if (badge) return badge;
		return "compact";
	});
	const userTurns = createMemo(() => countUserTurns(messages()));
	const turnsBadge = createMemo(() => formatTurnsBadge(userTurns(), resolveLanguage(tuiPrefs().layout.language)));
	const performanceSplit = createMemo(() => {
		const perf = performance();
		if (!perf) return null;
		let cacheText = null;
		if (perf.cacheHit !== null) cacheText = `Cache: ${Math.round(perf.cacheHit)}%`;
		const speedText = perf.tokensPerSecond !== null ? `Speed: ${perf.tokensPerSecond.toFixed(0)} t/s` : null;
		if (!cacheText && !speedText) return null;
		return {
			cache: cacheText,
			speed: speedText
		};
	});
	const contextRatioLine = createMemo(() => {
		const usage = contextUsage();
		if (!usage) return null;
		return `${formatTokenCount(usage.tokens)} / ${formatContextWindow(usage.limit)}`;
	});
	const overrides = readOverridesLoad();
	const gateStatus = createMemo(() => resolveGateStatus(process.env, resolveLanguage(tuiPrefs().layout?.language) === "pt-BR", isBehaviorDisabled(mergedOverrides(overrides), "gate-j1-risk-gate")));
	const isPinned = createMemo(() => isSessionPinned(activeSessionID()));
	const blocks = createMemo(() => {
		const prefs = tuiPrefs();
		const present = [];
		if (prefs.sidebar.blocks.context && (contextBlockRows(contextUsage(), cost(), prefs.sidebar.context.gauge) !== null || prefs.sidebar.context.localSpend && contextSpendLine(spend()) !== null || prefs.sidebar.context.spent && formatSubagentSpendLine(subagentSpend()) !== null || prefs.sidebar.context.turnCost && turnCostLine() !== null || prefs.sidebar.context.tokenAnatomy && tokenAnatomyLine() !== null)) present.push("context");
		if (prefs.sidebar.blocks.git && (branch() !== null || gitLine() !== null)) present.push("git");
		if (prefs.sidebar.blocks.todo && todo().visible.length > 0) present.push("todo");
		if (prefs.sidebar.blocks.dispatch && (dispatch() !== null || (jobs()?.count ?? 0) > 0)) present.push("dispatch");
		return withBlockSpacers(present);
	});
	onMount(() => {
		const unsubscribeAll = subscribeSidebarRefresh(context, () => {
			refresh();
			scheduleGitChanges();
			scheduleGitProbe();
			scheduleSpend();
		});
		const id = activeSessionID();
		if (id !== "") {
			try {
				Promise.resolve(context.data.session.sync(id)).then(refresh);
			} catch {}
			try {
				Promise.resolve(context.data.session.message?.sync?.(id)).then(refresh);
			} catch {}
		}
		try {
			Promise.resolve(context.data.location.vcs.sync(location)).then(refresh);
		} catch {}
		loadGitChanges();
		runGitProbe();
		loadSpend();
		createEffect(() => {
			if (!hasRunning()) return;
			const spinner = setInterval(() => setFrame((value) => value + 1), SPINNER_INTERVAL_MS);
			onCleanup(() => clearInterval(spinner));
		});
		onCleanup(() => {
			disposed = true;
			if (gitDebounce !== void 0) clearTimeout(gitDebounce);
			if (gitProbeDebounce !== void 0) clearTimeout(gitProbeDebounce);
			if (spendDebounce !== void 0) clearTimeout(spendDebounce);
			if (metricsDebounce !== void 0) clearTimeout(metricsDebounce);
		});
		onCleanup(unsubscribeAll);
	});
	let observedSessionID = activeSessionID();
	createEffect(() => {
		const id = activeSessionID();
		const views = allDelegations();
		if (id !== observedSessionID) {
			observedSessionID = id;
			observedStates = /* @__PURE__ */ new Map();
		}
		if (id === "") {
			observedStates = /* @__PURE__ */ new Map();
			return;
		}
		const { completed, snapshot } = detectDelegationCompletions(observedStates, views.map((view) => ({
			id: view.id,
			label: view.label,
			state: view.state
		})));
		observedStates = snapshot;
		for (const done of completed) showDelegationToast(context, done);
	});
	return {
		activeSessionID,
		session,
		branch,
		gitChanges,
		gitLine,
		gitCli,
		performance,
		dispatch,
		blocks,
		hasRunning,
		frame,
		preset,
		provider,
		presetOverrides,
		cost,
		modelUsage,
		todo,
		todoAll,
		spend,
		subagentSpend,
		jobs,
		contextUsage,
		agentModel,
		turnCost,
		turnCostLine,
		tokenAnatomyLine,
		toolCallsLine,
		toolCallsDetailLine,
		compactionBadge,
		turnsBadge,
		tokenAnatomySplit,
		performanceSplit,
		contextRatioLine,
		gateStatus,
		isPinned
	};
}
/** One `Context` row: an optional toned lead segment (the gauge's filled
*  cells), the value, the muted gauge tail (empty cells) and the muted unit
*  suffix (`tokens` / `of 200K` / `spent`). */
function ContextRowView(props) {
	const displaySuffix = () => {
		const s = props.row.suffix;
		if (!s) return s;
		if (!props.isPt) return s;
		if (s.startsWith(" of ")) return s.replace(/^ of /, " de ");
		return s;
	};
	const fullWidth = () => cellWidth(`${props.row.lead ?? ""}${props.row.tail ?? ""}${props.row.value}${displaySuffix() ?? ""}`);
	return createComponent(Show, {
		get when() {
			return props.row.suffix !== " spent in session";
		},
		get fallback() {
			return (() => {
				var _el$3 = createElement("box");
				setProp(_el$3, "flexDirection", "column");
				insert(_el$3, createComponent(For, {
					get each() {
						return sidebarMoneyLines(props.isPt ? "gasto na sessão" : "spent in session", props.row.value);
					},
					children: (line) => (() => {
						var _el$4 = createElement("text");
						insert(_el$4, line);
						effect((_$p) => setProp(_el$4, "fg", props.fg, _$p));
						return _el$4;
					})()
				}));
				return _el$3;
			})();
		},
		get children() {
			return createComponent(Show, {
				get when() {
					return fullWidth() <= 28;
				},
				get fallback() {
					return (() => {
						var _el$5 = createElement("box");
						setProp(_el$5, "flexDirection", "column");
						insert(_el$5, createComponent(For, {
							get each() {
								return sidebarTextLines(`${props.row.value.trim()}${displaySuffix() ?? ""}`);
							},
							children: (line) => (() => {
								var _el$6 = createElement("text");
								insert(_el$6, line);
								effect((_$p) => setProp(_el$6, "fg", props.fg, _$p));
								return _el$6;
							})()
						}));
						return _el$5;
					})();
				},
				get children() {
					var _el$ = createElement("box"), _el$2 = createElement("text");
					insertNode(_el$, _el$2);
					setProp(_el$, "flexDirection", "row");
					insert(_el$, createComponent(Show, {
						get when() {
							return props.row.lead;
						},
						children: (lead) => (() => {
							var _el$7 = createElement("text");
							insert(_el$7, lead);
							effect((_$p) => setProp(_el$7, "fg", props.fg, _$p));
							return _el$7;
						})()
					}), _el$2);
					insert(_el$, createComponent(Show, {
						get when() {
							return props.row.tail;
						},
						children: (tail) => (() => {
							var _el$8 = createElement("text");
							insert(_el$8, tail);
							effect((_$p) => setProp(_el$8, "fg", props.muted, _$p));
							return _el$8;
						})()
					}), _el$2);
					insert(_el$2, () => props.row.value);
					insert(_el$, createComponent(Show, {
						get when() {
							return displaySuffix();
						},
						children: (suffix) => (() => {
							var _el$9 = createElement("text");
							insert(_el$9, suffix);
							effect((_$p) => setProp(_el$9, "fg", props.muted, _$p));
							return _el$9;
						})()
					}), null);
					effect((_$p) => setProp(_el$2, "fg", props.fg, _$p));
					return _el$;
				}
			});
		}
	});
}
/** Block title: a muted single-width glyph, then the bold label. The fixed
*  header at the top of the sidebar deliberately renders no icon. `summary` is
*  the muted tail some blocks carry (`· 2 rodando · $0.47`), so the header
*  stays one line. */
/** A sidebar row that does something when clicked. Every non-obvious sidebar
*  element goes through this so nothing on screen is dead text. */
function Clickable(props) {
	return (() => {
		var _el$0 = createElement("box");
		setProp(_el$0, "flexDirection", "column");
		setProp(_el$0, "flexShrink", 0);
		setProp(_el$0, "onMouseDown", stopMouseEvent);
		setProp(_el$0, "onMouseUp", (event) => handleMouseClick(event, props.onClick));
		insert(_el$0, () => props.children);
		return _el$0;
	})();
}
function BlockHeader(props) {
	return (() => {
		var _el$1 = createElement("box"), _el$10 = createElement("box"), _el$11 = createElement("text"), _el$12 = createElement("text");
		insertNode(_el$1, _el$10);
		setProp(_el$1, "flexDirection", "row");
		setProp(_el$1, "justifyContent", "space-between");
		setProp(_el$1, "width", "100%");
		insertNode(_el$10, _el$11);
		insertNode(_el$10, _el$12);
		setProp(_el$10, "flexDirection", "row");
		insert(_el$11, () => `${props.icon} `);
		setProp(_el$12, "attributes", 1);
		insert(_el$12, () => props.label);
		insert(_el$10, createComponent(Show, {
			get when() {
				return props.summary;
			},
			children: (summary) => (() => {
				var _el$13 = createElement("text");
				insert(_el$13, () => `${SPEND_LINE_SEPARATOR}${summary()}`);
				effect((_$p) => setProp(_el$13, "fg", props.muted, _$p));
				return _el$13;
			})()
		}), null);
		insert(_el$1, createComponent(Show, {
			get when() {
				return props.right;
			},
			get children() {
				return props.right;
			}
		}), null);
		effect((_p$) => {
			var _v$ = props.iconFg ?? props.muted, _v$2 = props.fg;
			_v$ !== _p$.e && (_p$.e = setProp(_el$11, "fg", _v$, _p$.e));
			_v$2 !== _p$.t && (_p$.t = setProp(_el$12, "fg", _v$2, _p$.t));
			return _p$;
		}, {
			e: void 0,
			t: void 0
		});
		return _el$1;
	})();
}
function Sidebar(props) {
	const text = () => props.context.theme?.text?.base ?? "#ffffff";
	const muted = () => props.context.theme?.text?.muted ?? "#888888";
	return createComponent(ErrorBoundary, {
		fallback: (err) => (() => {
			var _el$14 = createElement("box"), _el$15 = createElement("text"), _el$16 = createElement("text");
			insertNode(_el$14, _el$15);
			insertNode(_el$14, _el$16);
			setProp(_el$14, "flexDirection", "column");
			setProp(_el$14, "paddingLeft", 1);
			setProp(_el$14, "paddingRight", 1);
			setProp(_el$15, "attributes", 1);
			insert(_el$15, `Pantheon v2.11.1`);
			insert(_el$16, () => `Erro no painel: ${err?.message ?? "desconhecido"}`);
			effect((_p$) => {
				var _v$3 = text(), _v$4 = muted();
				_v$3 !== _p$.e && (_p$.e = setProp(_el$15, "fg", _v$3, _p$.e));
				_v$4 !== _p$.t && (_p$.t = setProp(_el$16, "fg", _v$4, _p$.t));
				return _p$;
			}, {
				e: void 0,
				t: void 0
			});
			return _el$14;
		})(),
		get children() {
			return createComponent(SidebarInner, props);
		}
	});
}
function SidebarInner(props) {
	const { context } = props;
	const model = createSidebarModel(context, () => props.sessionID);
	const text = () => context.theme.text?.base;
	const muted = () => context.theme.text?.muted ?? text();
	const isLight = () => resolveThemeIsLight(tuiPrefs().theme?.mode, context.themeMode === "light");
	const noColor = isNoColorEnv();
	const successHex = () => isLight() ? "#047857" : "#49d9ab";
	const olympusHex = () => isLight() ? "#5b46e5" : "#a896ff";
	const accent = () => {
		const pref = tuiDraftPreview()?.theme?.accent ?? tuiPrefs().theme?.accent;
		if (pref && pref !== "host" && pref !== "pantheon") return resolveAccentColor(pref, context.theme);
		const hostWarn = context.theme?.text?.feedback?.warning?.base;
		if (pref === "host" && hostWarn) return hostWarn;
		return olympusHex();
	};
	const tone = (value) => context.theme?.text?.feedback?.[value]?.base ?? text();
	const open = (sessionID) => () => navigateToSession(context.ui?.router, sessionID);
	const block = (key) => model.blocks().find((entry) => entry.key === key);
	const spacer = (key) => block(key)?.spacer === true;
	const usageHidden = () => hiddenModelUsageText(model.modelUsage().hidden, model.modelUsage().hiddenCost);
	const contextRows = () => {
		const prefs = tuiPrefs();
		const barCells = prefs.sidebar.context.barWidth === "compact" ? 8 : prefs.sidebar.context.barWidth === "wide" ? 16 : prefs.sidebar.context.barWidth === "full" ? 20 : 12;
		const rows = contextBlockRows(model.contextUsage(), model.cost(), prefs.sidebar.context.gauge, {
			shape: prefs.sidebar.context.barShape,
			cells: barCells,
			evenMark: prefs.sidebar.context.evenMark
		});
		if (rows === null) return null;
		return {
			tokens: prefs.sidebar.context.tokens ? rows.tokens : null,
			percent: rows.percent,
			spent: prefs.sidebar.context.spent ? rows.spent : null
		};
	};
	const spendLine = () => tuiPrefs().sidebar.context.localSpend ? contextSpendLine(model.spend()) : null;
	const usageRows = () => tuiPrefs().sidebar.context.modelUsage ? modelUsageRows(model.modelUsage().visible) : [];
	const gaugeFg = (row) => contextProgressColor(row.tone ?? "warning", context.theme);
	const dispatchView = () => model.dispatch();
	const jobsView = () => model.jobs();
	const dispatchSummary = () => {
		const view = dispatchView();
		return view === null ? null : dispatchHeaderSummary(view.runningCount, view.totalCost);
	};
	const failedSuffix = () => failedSuffixText(dispatchView()?.failures);
	const header = () => tuiPrefs().sidebar.header;
	const availableUpdate = useAvailableUpdate("2.11.1");
	const isPt = () => resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
	const subagentSpendLine = () => tuiPrefs().sidebar.context.spent ? formatSubagentSpendLine(model.subagentSpend(), isPt()) : null;
	const updateBadge = () => formatSidebarUpdateBadge("2.11.1", availableUpdate(), isPt(), 28, noColor);
	const artifacts = useWorkspaceArtifacts(context);
	const activePlan = () => artifacts().find((entry) => entry.kind === "plan");
	return (() => {
		var _el$17 = createElement("box"), _el$18 = createElement("box"), _el$20 = createElement("box");
		insertNode(_el$17, _el$18);
		setProp(_el$17, "flexDirection", "column");
		setProp(_el$17, "width", "100%");
		setProp(_el$17, "paddingLeft", 1);
		setProp(_el$17, "paddingRight", 1);
		insertNode(_el$18, _el$20);
		setProp(_el$18, "flexDirection", "row");
		setProp(_el$18, "justifyContent", "space-between");
		insert(_el$18, createComponent(Show, {
			get when() {
				return header().version;
			},
			get children() {
				return createComponent(Clickable, {
					onClick: () => openPantheonCockpit(context, resolveSidebarCwd(context)),
					get children() {
						var _el$19 = createElement("text");
						setProp(_el$19, "attributes", 1);
						insert(_el$19, `Pantheon v2.11.1 ›`);
						effect((_$p) => setProp(_el$19, "fg", text(), _$p));
						return _el$19;
					}
				});
			}
		}), _el$20);
		setProp(_el$20, "flexDirection", "row");
		insert(_el$20, createComponent(Show, {
			get when() {
				return model.turnsBadge();
			},
			children: (turns) => (() => {
				var _el$41 = createElement("text");
				insert(_el$41, turns);
				effect((_$p) => setProp(_el$41, "fg", muted(), _$p));
				return _el$41;
			})()
		}), null);
		insert(_el$20, createComponent(Show, {
			get when() {
				return model.isPinned();
			},
			get children() {
				var _el$21 = createElement("text");
				insert(_el$21, () => isPt() ? " 📌 fixada" : " 📌 pinned");
				effect((_$p) => setProp(_el$21, "fg", accent(), _$p));
				return _el$21;
			}
		}), null);
		insert(_el$17, createComponent(Show, {
			get when() {
				return memo(() => !!header().version)() && updateBadge();
			},
			children: (badge) => (() => {
				var _el$42 = createElement("box"), _el$43 = createElement("text");
				insertNode(_el$42, _el$43);
				setProp(_el$42, "onMouseDown", stopMouseEvent);
				setProp(_el$42, "onMouseUp", (event) => handleMouseClick(event, () => {
					openPantheonSettings(context, { initialTab: "updates" });
				}));
				setProp(_el$43, "wrapMode", "none");
				insert(_el$43, badge);
				effect((_$p) => setProp(_el$43, "fg", accent(), _$p));
				return _el$42;
			})()
		}), null);
		insert(_el$17, createComponent(Show, {
			get when() {
				return header().preset;
			},
			children: () => {
				const badge = () => {
					const raw = model.compactionBadge();
					if (!raw) return null;
					return `[${isPt() ? raw.replace(/\bcompact\b/, "compacto") : raw}]`;
				};
				const leftPreset = () => {
					const b = badge();
					const maxCols = b ? Math.max(10, 31 - cellWidth(b) - 1) : HEADER_MAX_WIDTH;
					return truncateLabel(presetHeaderLine(model.preset().name ?? "", model.provider()), maxCols);
				};
				let compactInFlight = false;
				const triggerCompaction = () => {
					if (compactInFlight) return;
					compactInFlight = true;
					try {
						context.ui?.toast?.show?.({
							title: "Pantheon",
							message: "Iniciando compactação de contexto...",
							variant: "info"
						});
						const id = model.activeSessionID();
						if (id) {
							const compactCall = context.client?.session?.compact;
							const commandCall = context.client?.session?.command;
							const p = typeof compactCall === "function" ? compactCall.call(context.client.session, { sessionID: id }) : typeof commandCall === "function" ? commandCall.call(context.client.session, {
								sessionID: id,
								name: "compact",
								text: ""
							}) : Promise.reject(/* @__PURE__ */ new Error("compact indisponível"));
							Promise.resolve(p).then(() => {
								context.ui?.toast?.show?.({
									title: "Pantheon",
									message: "Contexto compactado com sucesso!",
									variant: "success"
								});
							}).catch((err) => {
								context.ui?.toast?.show?.({
									title: "Pantheon",
									message: `Erro na compactação: ${err?.message ?? "falhou"}`,
									variant: "error"
								});
							}).finally(() => {
								compactInFlight = false;
							});
						} else compactInFlight = false;
					} catch {
						compactInFlight = false;
					}
				};
				return (() => {
					var _el$44 = createElement("box"), _el$45 = createElement("text");
					insertNode(_el$44, _el$45);
					setProp(_el$44, "flexDirection", "row");
					setProp(_el$44, "justifyContent", "space-between");
					insert(_el$45, leftPreset);
					insert(_el$44, createComponent(Show, {
						get when() {
							return badge();
						},
						children: (b) => (() => {
							var _el$46 = createElement("box"), _el$47 = createElement("text");
							insertNode(_el$46, _el$47);
							setProp(_el$46, "onMouseDown", triggerCompaction);
							setProp(_el$46, "flexShrink", 0);
							setProp(_el$47, "attributes", 1);
							insert(_el$47, b);
							effect((_$p) => setProp(_el$47, "fg", accent(), _$p));
							return _el$46;
						})()
					}), null);
					effect((_$p) => setProp(_el$45, "fg", muted(), _$p));
					return _el$44;
				})();
			}
		}), null);
		insert(_el$17, createComponent(Show, {
			get when() {
				return memo(() => !!(header().session && model.activeSessionID() !== ""))() && model.session();
			},
			get fallback() {
				return createComponent(Show, {
					get when() {
						return header().session;
					},
					get fallback() {
						return (() => {
							var _el$49 = createElement("box");
							setProp(_el$49, "height", 0);
							return _el$49;
						})();
					},
					get children() {
						var _el$48 = createElement("text");
						insert(_el$48, () => sidebarPlaceholder(props.sessionID));
						effect((_$p) => setProp(_el$48, "fg", muted(), _$p));
						return _el$48;
					}
				});
			},
			children: (current) => (() => {
				var _el$50 = createElement("box"), _el$51 = createElement("text"), _el$53 = createElement("text"), _el$54 = createElement("text");
				insertNode(_el$50, _el$51);
				insertNode(_el$50, _el$53);
				insertNode(_el$50, _el$54);
				setProp(_el$50, "flexDirection", "row");
				insertNode(_el$51, createTextNode(`● `));
				setProp(_el$51, "fg", "#22c55e");
				insert(_el$53, () => isPt() ? "Sessão: " : "Session: ");
				setProp(_el$54, "attributes", 1);
				insert(_el$54, () => truncateLabel(current().title || current().id, 18));
				effect((_p$) => {
					var _v$7 = muted(), _v$8 = text();
					_v$7 !== _p$.e && (_p$.e = setProp(_el$53, "fg", _v$7, _p$.e));
					_v$8 !== _p$.t && (_p$.t = setProp(_el$54, "fg", _v$8, _p$.t));
					return _p$;
				}, {
					e: void 0,
					t: void 0
				});
				return _el$50;
			})()
		}), null);
		insert(_el$17, createComponent(Show, {
			get when() {
				return model.blocks().length > 0;
			},
			get children() {
				var _el$22 = createElement("box");
				setProp(_el$22, "height", 1);
				return _el$22;
			}
		}), null);
		insert(_el$17, createComponent(Show, {
			get when() {
				return block("context");
			},
			get children() {
				var _el$23 = createElement("box"), _el$25 = createElement("text");
				insertNode(_el$23, _el$25);
				setProp(_el$23, "flexDirection", "column");
				insert(_el$23, createComponent(Show, {
					get when() {
						return spacer("context");
					},
					get children() {
						var _el$24 = createElement("box");
						setProp(_el$24, "height", 1);
						return _el$24;
					}
				}), _el$25);
				insert(_el$23, createComponent(BlockHeader, {
					get icon() {
						return BLOCK_ICONS.context;
					},
					iconFg: "#38bdf8",
					get label() {
						return isPt() ? "Contexto" : "Context";
					},
					get fg() {
						return text();
					},
					get muted() {
						return muted();
					},
					get right() {
						return createComponent(Show, {
							get when() {
								return memo(() => !!tuiPrefs().sidebar.context.turnCost)() && model.turnCostLine();
							},
							children: (line) => {
								const display = () => {
									const l = line();
									if (cellWidth(l) + 11 > 31) {
										const cost = model.turnCost();
										return cost ? `Turn: ${formatTurnCostUSD(cost.current)}` : l;
									}
									return l;
								};
								const formattedValue = () => {
									const raw = display().replace(/^Turn:\s*/, "");
									return isPt() ? raw.replace(/\(prev:\s*/, "(ant: ") : raw;
								};
								return (() => {
									var _el$55 = createElement("box"), _el$56 = createElement("text"), _el$57 = createElement("text");
									insertNode(_el$55, _el$56);
									insertNode(_el$55, _el$57);
									setProp(_el$55, "flexDirection", "row");
									insert(_el$56, () => isPt() ? "Turno: " : "Turn: ");
									setProp(_el$57, "attributes", 1);
									insert(_el$57, formattedValue);
									effect((_p$) => {
										var _v$9 = muted(), _v$0 = successHex();
										_v$9 !== _p$.e && (_p$.e = setProp(_el$56, "fg", _v$9, _p$.e));
										_v$0 !== _p$.t && (_p$.t = setProp(_el$57, "fg", _v$0, _p$.t));
										return _p$;
									}, {
										e: void 0,
										t: void 0
									});
									return _el$55;
								})();
							}
						});
					}
				}), _el$25);
				insert(_el$23, createComponent(Show, {
					get when() {
						return contextRows();
					},
					children: (rows) => (() => {
						var _el$58 = createElement("box");
						setProp(_el$58, "flexDirection", "column");
						insert(_el$58, createComponent(Show, {
							get when() {
								return rows().percent;
							},
							children: (row) => (() => {
								var _el$59 = createElement("box");
								setProp(_el$59, "flexDirection", "row");
								setProp(_el$59, "justifyContent", "space-between");
								insert(_el$59, createComponent(ContextRowView, {
									get row() {
										return memo(() => !!model.contextRatioLine())() ? {
											...row(),
											suffix: null
										} : row();
									},
									get fg() {
										return gaugeFg(row());
									},
									get muted() {
										return muted();
									},
									get isPt() {
										return isPt();
									}
								}), null);
								insert(_el$59, createComponent(Show, {
									get when() {
										return model.contextRatioLine();
									},
									children: (ratio) => {
										const parts = ratio().split(" / ");
										return (() => {
											var _el$60 = createElement("box"), _el$61 = createElement("text"), _el$62 = createElement("text");
											insertNode(_el$60, _el$61);
											insertNode(_el$60, _el$62);
											setProp(_el$60, "flexDirection", "row");
											setProp(_el$61, "attributes", 1);
											insert(_el$61, () => parts[0]);
											insert(_el$62, () => ` / ${parts[1] ?? ""}`);
											effect((_p$) => {
												var _v$1 = text() ?? "#f1f5f9", _v$10 = muted();
												_v$1 !== _p$.e && (_p$.e = setProp(_el$61, "fg", _v$1, _p$.e));
												_v$10 !== _p$.t && (_p$.t = setProp(_el$62, "fg", _v$10, _p$.t));
												return _p$;
											}, {
												e: void 0,
												t: void 0
											});
											return _el$60;
										})();
									}
								}), null);
								return _el$59;
							})()
						}), null);
						insert(_el$58, createComponent(Show, {
							get when() {
								return memo(() => !!rows().tokens)() && !rows().percent;
							},
							children: (row) => createComponent(ContextRowView, {
								get row() {
									return row();
								},
								get fg() {
									return text();
								},
								get muted() {
									return muted();
								},
								get isPt() {
									return isPt();
								}
							})
						}), null);
						insert(_el$58, createComponent(Show, {
							get when() {
								return rows().spent;
							},
							children: (row) => createComponent(ContextRowView, {
								get row() {
									return row();
								},
								get fg() {
									return text();
								},
								get muted() {
									return muted();
								},
								get isPt() {
									return isPt();
								}
							})
						}), null);
						return _el$58;
					})()
				}), _el$25);
				insert(_el$23, createComponent(Show, {
					get when() {
						return memo(() => !!tuiPrefs().sidebar.context.tokenAnatomy)() && model.tokenAnatomySplit();
					},
					children: (anatomy) => (() => {
						var _el$63 = createElement("box"), _el$64 = createElement("box"), _el$65 = createElement("text"), _el$67 = createElement("text");
						insertNode(_el$63, _el$64);
						setProp(_el$63, "flexDirection", "row");
						setProp(_el$63, "justifyContent", "space-between");
						insertNode(_el$64, _el$65);
						insertNode(_el$64, _el$67);
						setProp(_el$64, "flexDirection", "row");
						insertNode(_el$65, createTextNode(`↑`));
						setProp(_el$65, "fg", "#60a5fa");
						insert(_el$67, () => anatomy().inOut?.split(" · ")[0]?.replace(/^↑\s*/, "") ?? "");
						insert(_el$64, createComponent(Show, {
							get when() {
								return anatomy().inOut?.includes(" · ");
							},
							get children() {
								return [
									(() => {
										var _el$68 = createElement("text");
										insertNode(_el$68, createTextNode(` · `));
										effect((_$p) => setProp(_el$68, "fg", muted(), _$p));
										return _el$68;
									})(),
									(() => {
										var _el$70 = createElement("text");
										insertNode(_el$70, createTextNode(`↓`));
										setProp(_el$70, "fg", "#4ade80");
										return _el$70;
									})(),
									(() => {
										var _el$72 = createElement("text");
										insert(_el$72, () => anatomy().inOut?.split(" · ")[1]?.replace(/^↓\s*/, "") ?? "");
										effect((_$p) => setProp(_el$72, "fg", muted(), _$p));
										return _el$72;
									})()
								];
							}
						}), null);
						insert(_el$63, createComponent(Show, {
							get when() {
								return anatomy().think;
							},
							children: (think) => (() => {
								var _el$73 = createElement("text");
								setProp(_el$73, "attributes", 1);
								insert(_el$73, (() => {
									var _c$2 = memo(() => !!isPt());
									return () => _c$2() ? think().replace(/ think$/, " pens.") : think();
								})());
								effect((_$p) => setProp(_el$73, "fg", olympusHex(), _$p));
								return _el$73;
							})()
						}), null);
						effect((_$p) => setProp(_el$67, "fg", muted(), _$p));
						return _el$63;
					})()
				}), _el$25);
				insert(_el$23, createComponent(Show, {
					get when() {
						return memo(() => !!tuiPrefs().sidebar.context.performance)() && model.performanceSplit();
					},
					children: (perf) => (() => {
						var _el$74 = createElement("box");
						setProp(_el$74, "flexDirection", "row");
						setProp(_el$74, "justifyContent", "space-between");
						insert(_el$74, createComponent(Show, {
							get when() {
								return perf().cache;
							},
							children: (cache) => (() => {
								var _el$75 = createElement("box"), _el$76 = createElement("text"), _el$78 = createElement("text");
								insertNode(_el$75, _el$76);
								insertNode(_el$75, _el$78);
								setProp(_el$75, "flexDirection", "row");
								insertNode(_el$76, createTextNode(`Cache: `));
								insert(_el$78, () => cache().replace(/^Cache:\s*/, ""));
								effect((_p$) => {
									var _v$11 = muted(), _v$12 = successHex();
									_v$11 !== _p$.e && (_p$.e = setProp(_el$76, "fg", _v$11, _p$.e));
									_v$12 !== _p$.t && (_p$.t = setProp(_el$78, "fg", _v$12, _p$.t));
									return _p$;
								}, {
									e: void 0,
									t: void 0
								});
								return _el$75;
							})()
						}), null);
						insert(_el$74, createComponent(Show, {
							get when() {
								return perf().speed;
							},
							children: (speed) => (() => {
								var _el$79 = createElement("box"), _el$80 = createElement("text"), _el$81 = createElement("text");
								insertNode(_el$79, _el$80);
								insertNode(_el$79, _el$81);
								setProp(_el$79, "flexDirection", "row");
								insert(_el$80, () => isPt() ? "Vel.: " : "Speed: ");
								setProp(_el$81, "fg", "#38bdf8");
								insert(_el$81, () => speed().replace(/^Speed:\s*/, ""));
								effect((_$p) => setProp(_el$80, "fg", muted(), _$p));
								return _el$79;
							})()
						}), null);
						return _el$74;
					})()
				}), _el$25);
				insertNode(_el$25, createTextNode(`──────────────────────────────`));
				insert(_el$23, createComponent(Clickable, {
					onClick: () => openPantheonCockpit(context, resolveSidebarCwd(context), "flightdeck"),
					get children() {
						return [(() => {
							var _el$27 = createElement("box"), _el$28 = createElement("text");
							insertNode(_el$27, _el$28);
							setProp(_el$27, "flexDirection", "column");
							insert(_el$27, createComponent(Show, {
								get when() {
									return model.toolCallsLine();
								},
								get fallback() {
									return (() => {
										var _el$82 = createElement("text");
										insert(_el$82, () => isPt() ? "ações: 0" : "tools: 0");
										effect((_$p) => setProp(_el$82, "fg", muted(), _$p));
										return _el$82;
									})();
								},
								children: (line) => (() => {
									var _el$83 = createElement("text");
									insert(_el$83, (() => {
										var _c$3 = memo(() => !!isPt());
										return () => _c$3() ? line() : line().replace(/ \(0 err\)$/, "");
									})());
									effect((_$p) => setProp(_el$83, "fg", muted(), _$p));
									return _el$83;
								})()
							}), _el$28);
							insert(_el$28, () => model.gateStatus());
							effect((_$p) => setProp(_el$28, "fg", model.gateStatus().startsWith("✓") ? successHex() : muted(), _$p));
							return _el$27;
						})(), createComponent(Show, {
							get when() {
								return model.toolCallsDetailLine();
							},
							children: (line) => (() => {
								var _el$84 = createElement("text");
								insert(_el$84, line);
								effect((_$p) => setProp(_el$84, "fg", muted(), _$p));
								return _el$84;
							})()
						})];
					}
				}), null);
				insert(_el$23, createComponent(Show, {
					get when() {
						return memo(() => !!tuiPrefs().sidebar.context.modelUsage)() && usageRows().length > 0;
					},
					get children() {
						return [
							(() => {
								var _el$29 = createElement("text");
								insert(_el$29, () => isPt() ? "Sessão · custo reportado" : "Session · reported cost");
								effect((_$p) => setProp(_el$29, "fg", muted(), _$p));
								return _el$29;
							})(),
							(() => {
								var _el$30 = createElement("text");
								insert(_el$30, () => (isPt() ? "Modelo" : "Model").padEnd(12) + "  Tokens".padStart(8) + "  USD".padStart(10));
								effect((_$p) => setProp(_el$30, "fg", muted(), _$p));
								return _el$30;
							})(),
							createComponent(For, {
								get each() {
									return usageRows();
								},
								children: (row) => (() => {
									var _el$85 = createElement("box");
									setProp(_el$85, "flexDirection", "column");
									insert(_el$85, createComponent(For, {
										get each() {
											return modelUsageRowLines(row);
										},
										children: (line) => (() => {
											var _el$86 = createElement("text");
											insert(_el$86, line);
											effect((_$p) => setProp(_el$86, "fg", text(), _$p));
											return _el$86;
										})()
									}));
									return _el$85;
								})()
							}),
							createComponent(Show, {
								get when() {
									return usageHidden();
								},
								children: (line) => createComponent(For, {
									get each() {
										return sidebarTextLines(line());
									},
									children: (part) => (() => {
										var _el$87 = createElement("text");
										insert(_el$87, part);
										effect((_$p) => setProp(_el$87, "fg", muted(), _$p));
										return _el$87;
									})()
								})
							})
						];
					}
				}), null);
				insert(_el$23, createComponent(Show, {
					get when() {
						return spendLine();
					},
					children: (line) => createComponent(For, {
						get each() {
							return contextSpendLines(line());
						},
						children: (part) => (() => {
							var _el$88 = createElement("text");
							insert(_el$88, part);
							effect((_$p) => setProp(_el$88, "fg", muted(), _$p));
							return _el$88;
						})()
					})
				}), null);
				insert(_el$23, createComponent(Show, {
					get when() {
						return subagentSpendLine();
					},
					children: (line) => (() => {
						var _el$89 = createElement("text");
						insert(_el$89, line);
						effect((_$p) => setProp(_el$89, "fg", muted(), _$p));
						return _el$89;
					})()
				}), null);
				effect((_$p) => setProp(_el$25, "fg", isLight() ? "#d4d4d8" : "#374151", _$p));
				return _el$23;
			}
		}), null);
		insert(_el$17, createComponent(Show, {
			get when() {
				return block("git");
			},
			get children() {
				var _el$31 = createElement("box"), _el$33 = createElement("box");
				insertNode(_el$31, _el$33);
				setProp(_el$31, "flexDirection", "column");
				insert(_el$31, createComponent(Show, {
					get when() {
						return spacer("git");
					},
					get children() {
						var _el$32 = createElement("box");
						setProp(_el$32, "height", 1);
						return _el$32;
					}
				}), _el$33);
				insert(_el$31, createComponent(BlockHeader, {
					get icon() {
						return BLOCK_ICONS.git;
					},
					iconFg: "#f59e0b",
					label: "Git status",
					get fg() {
						return text();
					},
					get muted() {
						return muted();
					}
				}), _el$33);
				setProp(_el$33, "flexDirection", "row");
				setProp(_el$33, "justifyContent", "space-between");
				insert(_el$33, createComponent(Show, {
					get when() {
						return model.branch();
					},
					children: (value) => (() => {
						var _el$90 = createElement("box"), _el$91 = createElement("text"), _el$93 = createElement("text");
						insertNode(_el$90, _el$91);
						insertNode(_el$90, _el$93);
						setProp(_el$90, "flexDirection", "row");
						insertNode(_el$91, createTextNode(`⎇ `));
						setProp(_el$91, "fg", "#38bdf8");
						setProp(_el$93, "attributes", 1);
						insert(_el$93, () => truncateLabel(value(), model.gitLine() ? 18 : 24));
						effect((_$p) => setProp(_el$93, "fg", text(), _$p));
						return _el$90;
					})()
				}), null);
				insert(_el$33, createComponent(Show, {
					get when() {
						return model.gitLine();
					},
					children: (line) => (() => {
						var _el$94 = createElement("text");
						setProp(_el$94, "fg", "#f59e0b");
						insert(_el$94, line);
						return _el$94;
					})()
				}), null);
				return _el$31;
			}
		}), null);
		insert(_el$17, createComponent(Show, {
			get when() {
				return block("todo");
			},
			get children() {
				var _el$34 = createElement("box");
				setProp(_el$34, "flexDirection", "column");
				insert(_el$34, createComponent(Show, {
					get when() {
						return spacer("todo");
					},
					get children() {
						var _el$35 = createElement("box");
						setProp(_el$35, "height", 1);
						return _el$35;
					}
				}), null);
				insert(_el$34, createComponent(Clickable, {
					onClick: () => openTodoPanel(context),
					get children() {
						return [
							createComponent(BlockHeader, {
								get icon() {
									return BLOCK_ICONS.todo;
								},
								get iconFg() {
									return olympusHex();
								},
								label: "Todo",
								get fg() {
									return text();
								},
								get muted() {
									return muted();
								},
								get right() {
									const sum = summarizeTodos(model.todoAll());
									return (() => {
										var _el$95 = createElement("text");
										insert(_el$95, () => `${sum.done}/${sum.total}`);
										effect((_$p) => setProp(_el$95, "fg", sum.allDone ? successHex() : muted(), _$p));
										return _el$95;
									})();
								}
							}),
							createComponent(Show, {
								get when() {
									return model.todoAll().length > 0;
								},
								get children() {
									return (() => {
										const sum = () => summarizeTodos(model.todoAll());
										return (() => {
											var _el$96 = createElement("box"), _el$97 = createElement("text"), _el$98 = createElement("text");
											insertNode(_el$96, _el$97);
											insertNode(_el$96, _el$98);
											setProp(_el$96, "flexDirection", "row");
											insert(_el$97, () => formatTodoProgressBar(sum().percent, 14));
											insert(_el$98, () => ` ${sum().percent}%`);
											effect((_p$) => {
												var _v$13 = sum().allDone ? successHex() : olympusHex(), _v$14 = muted();
												_v$13 !== _p$.e && (_p$.e = setProp(_el$97, "fg", _v$13, _p$.e));
												_v$14 !== _p$.t && (_p$.t = setProp(_el$98, "fg", _v$14, _p$.t));
												return _p$;
											}, {
												e: void 0,
												t: void 0
											});
											return _el$96;
										})();
									})();
								}
							}),
							createComponent(For, {
								get each() {
									return model.todo().visible;
								},
								children: (item) => {
									const marker = TODO_MARKERS[item.status];
									const label = truncateLabel(item.content, 28);
									const markerFg = item.status === "in_progress" ? "#38bdf8" : item.status === "completed" ? successHex() : muted();
									const labelFg = item.status === "in_progress" ? "#38bdf8" : item.status === "pending" ? text() : muted();
									return (() => {
										var _el$99 = createElement("box"), _el$100 = createElement("text"), _el$101 = createElement("text");
										insertNode(_el$99, _el$100);
										insertNode(_el$99, _el$101);
										setProp(_el$99, "flexDirection", "row");
										setProp(_el$100, "fg", markerFg);
										insert(_el$100, `${marker} `);
										setProp(_el$101, "fg", labelFg);
										insert(_el$101, label);
										effect((_$p) => setProp(_el$101, "attributes", item.status === "in_progress" ? 1 : 0, _$p));
										return _el$99;
									})();
								}
							}),
							createComponent(Show, {
								get when() {
									return hiddenTodoText(model.todo().hidden);
								},
								children: (line) => (() => {
									var _el$102 = createElement("text");
									insert(_el$102, () => `${line()} ›`);
									effect((_$p) => setProp(_el$102, "fg", muted(), _$p));
									return _el$102;
								})()
							})
						];
					}
				}), null);
				return _el$34;
			}
		}), null);
		insert(_el$17, createComponent(Show, {
			get when() {
				return block("dispatch");
			},
			get children() {
				var _el$36 = createElement("box");
				setProp(_el$36, "flexDirection", "column");
				insert(_el$36, createComponent(Show, {
					get when() {
						return spacer("dispatch");
					},
					get children() {
						var _el$37 = createElement("box");
						setProp(_el$37, "height", 1);
						return _el$37;
					}
				}), null);
				insert(_el$36, createComponent(Show, {
					get when() {
						return dispatchView();
					},
					children: (view) => (() => {
						var _el$103 = createElement("box");
						setProp(_el$103, "flexDirection", "column");
						insert(_el$103, createComponent(Clickable, {
							onClick: () => openDispatchPanel(context),
							get children() {
								return createComponent(BlockHeader, {
									get icon() {
										return BLOCK_ICONS.dispatch;
									},
									get iconFg() {
										return olympusHex();
									},
									get label() {
										return isPt() ? "Subagentes (Dispatch)" : "Subagents (Dispatch)";
									},
									get fg() {
										return memo(() => view().runningCount > 0)() ? tone("success") : muted();
									},
									get muted() {
										return muted();
									},
									get summary() {
										return dispatchSummary();
									}
								});
							}
						}), null);
						insert(_el$103, createComponent(For, {
							get each() {
								return view().running;
							},
							children: (row) => (() => {
								var _el$105 = createElement("box"), _el$106 = createElement("text");
								insertNode(_el$105, _el$106);
								setProp(_el$105, "flexShrink", 0);
								insert(_el$106, () => row.text);
								effect((_p$) => {
									var _v$15 = open(row.id), _v$16 = tone(row.tone ?? "success");
									_v$15 !== _p$.e && (_p$.e = setProp(_el$105, "onMouseDown", _v$15, _p$.e));
									_v$16 !== _p$.t && (_p$.t = setProp(_el$106, "fg", _v$16, _p$.t));
									return _p$;
								}, {
									e: void 0,
									t: void 0
								});
								return _el$105;
							})()
						}), null);
						insert(_el$103, createComponent(Clickable, {
							onClick: () => openDispatchPanel(context),
							get children() {
								return [
									createComponent(Show, {
										get when() {
											return view().runningHidden > 0;
										},
										get children() {
											var _el$104 = createElement("text");
											insert(_el$104, (() => {
												var _c$4 = memo(() => !!isPt());
												return () => _c$4() ? `\u2026 +${view().runningHidden} rodando ›` : `\u2026 +${view().runningHidden} running ›`;
											})());
											effect((_$p) => setProp(_el$104, "fg", muted(), _$p));
											return _el$104;
										}
									}),
									createComponent(Show, {
										get when() {
											return view().summary;
										},
										children: (line) => (() => {
											var _el$107 = createElement("box"), _el$108 = createElement("text");
											insertNode(_el$107, _el$108);
											setProp(_el$107, "flexDirection", "row");
											setProp(_el$107, "flexShrink", 0);
											insert(_el$108, line);
											insert(_el$107, createComponent(Show, {
												get when() {
													return failedSuffix();
												},
												children: (suffix) => (() => {
													var _el$109 = createElement("text");
													insert(_el$109, () => `${SPEND_LINE_SEPARATOR}${suffix()}`);
													effect((_$p) => setProp(_el$109, "fg", tone("error"), _$p));
													return _el$109;
												})()
											}), null);
											effect((_$p) => setProp(_el$108, "fg", muted(), _$p));
											return _el$107;
										})()
									}),
									createComponent(For, {
										get each() {
											return view().agents;
										},
										children: (row) => (() => {
											var _el$110 = createElement("text");
											insert(_el$110, () => childAgentRowText(row));
											effect((_$p) => setProp(_el$110, "fg", muted(), _$p));
											return _el$110;
										})()
									}),
									createComponent(Show, {
										get when() {
											return hiddenChildAgentsText(view().agentsHidden, view().agentsHiddenCost);
										},
										children: (line) => (() => {
											var _el$111 = createElement("text");
											insert(_el$111, () => `${line()} ›`);
											effect((_$p) => setProp(_el$111, "fg", muted(), _$p));
											return _el$111;
										})()
									})
								];
							}
						}), null);
						return _el$103;
					})()
				}), null);
				insert(_el$36, createComponent(Show, {
					get when() {
						return jobsView();
					},
					children: (view) => (() => {
						var _el$112 = createElement("box");
						setProp(_el$112, "flexDirection", "column");
						insert(_el$112, createComponent(Show, {
							get when() {
								return formatRunningJobsSummary(view(), isPt());
							},
							children: (line) => (() => {
								var _el$114 = createElement("text");
								insert(_el$114, line);
								effect((_$p) => setProp(_el$114, "fg", muted(), _$p));
								return _el$114;
							})()
						}), null);
						insert(_el$112, createComponent(For, {
							get each() {
								return view().items;
							},
							children: (job) => (() => {
								var _el$115 = createElement("text");
								insert(_el$115, () => truncateLabel(formatRunningJobLine(job), 32));
								effect((_$p) => setProp(_el$115, "fg", muted(), _$p));
								return _el$115;
							})()
						}), null);
						insert(_el$112, createComponent(Show, {
							get when() {
								return view().hidden > 0;
							},
							get children() {
								var _el$113 = createElement("text");
								insert(_el$113, () => `\u2026 +${view().hidden} jobs`);
								effect((_$p) => setProp(_el$113, "fg", muted(), _$p));
								return _el$113;
							}
						}), null);
						return _el$112;
					})()
				}), null);
				return _el$36;
			}
		}), null);
		insert(_el$17, createComponent(Show, {
			get when() {
				return artifacts().length > 0;
			},
			get children() {
				var _el$38 = createElement("box"), _el$39 = createElement("box"), _el$40 = createElement("text");
				insertNode(_el$38, _el$39);
				setProp(_el$38, "flexDirection", "column");
				setProp(_el$38, "marginTop", 1);
				insert(_el$38, createComponent(Show, {
					get when() {
						return activePlan();
					},
					children: (plan) => (() => {
						var _el$116 = createElement("box"), _el$117 = createElement("text");
						insertNode(_el$116, _el$117);
						setProp(_el$116, "onMouseDown", stopMouseEvent);
						setProp(_el$116, "onMouseUp", (event) => handleMouseClick(event, () => {
							openArtifactsDialog(context, resolveSidebarCwd(context), { initialArtifactId: plan().id });
						}));
						setProp(_el$116, "flexShrink", 0);
						setProp(_el$117, "wrapMode", "none");
						insert(_el$117, () => formatSidebarActivePlan(plan().title, isPt(), 28, noColor));
						effect((_$p) => setProp(_el$117, "fg", accent(), _$p));
						return _el$116;
					})()
				}), _el$39);
				insertNode(_el$39, _el$40);
				setProp(_el$39, "onMouseDown", stopMouseEvent);
				setProp(_el$39, "onMouseUp", (event) => handleMouseClick(event, () => {
					openArtifactsDialog(context, resolveSidebarCwd(context));
				}));
				setProp(_el$39, "flexShrink", 0);
				insert(_el$40, (() => {
					var _c$ = memo(() => !!isPt());
					return () => _c$() ? `◈ Docs & Planos (${artifacts().length})` : `◈ Docs & Plans (${artifacts().length})`;
				})());
				effect((_$p) => setProp(_el$40, "fg", muted(), _$p));
				return _el$38;
			}
		}), null);
		effect((_p$) => {
			var _v$5 = tuiPrefs().layout.preset === "compact" ? 0 : 1, _v$6 = tuiPrefs().layout.preset === "compact" ? 0 : 1;
			_v$5 !== _p$.e && (_p$.e = setProp(_el$17, "paddingTop", _v$5, _p$.e));
			_v$6 !== _p$.t && (_p$.t = setProp(_el$17, "paddingBottom", _v$6, _p$.t));
			return _p$;
		}, {
			e: void 0,
			t: void 0
		});
		return _el$17;
	})();
}
/** Panel actions that only make sense with a row selected. A panel over an
*  empty tree still owns `f`/`escape`, but the navigation keys fall through
*  instead of being swallowed by a no-op. */
const DISPATCH_PANEL_ROW_ACTIONS = /* @__PURE__ */ new Set([
	"up",
	"down",
	"home",
	"end",
	"pageup",
	"pagedown",
	"toggle"
]);
/** One command: runs only while the panel owns the keyboard, and reports
*  `false` (the host keeps the key) when it cannot act. `undefined` means the
*  key was consumed. */
function runDispatchPanelCommand(action, panel, model) {
	if (panel.focused !== true) return false;
	if (DISPATCH_PANEL_ROW_ACTIONS.has(action) && model.rows().length === 0) return false;
	performDispatchPanelAction(action, model, panel);
}
/** Keymap layer of the panel, as data. It is registered inside the
*  `session.panel` claim, but the host mounts the effects of *every* panel
*  contribution, so the layer itself is not proof of focus: without `enabled`
*  the `j/k/f/q/enter/escape` bindings were consumed while the panel was not
*  focused and the composer lost its keys. `enabled` (the documented gate) makes
*  the whole layer inert until `panel.focused` is true. Pure. */
function dispatchPanelKeymapLayer(panel, model) {
	const focused = () => panel.focused === true && !pantheonSettingsBlocking();
	return {
		mode: "global",
		enabled: focused,
		commands: DISPATCH_PANEL_COMMANDS.map((spec) => ({
			id: spec.id,
			title: spec.title,
			bind: spec.bind,
			run: () => focused() ? runDispatchPanelCommand(spec.action, panel, model) : false
		}))
	};
}
/** Keymap layer of the panel. Created inside the `session.panel` claim, so the
*  host removes it with the panel; it renders nothing. */
function DispatchPanelKeymap(props) {
	props.context.keymap.layer(() => dispatchPanelKeymapLayer(props.panel, props.model));
	return null;
}
/** The full-width dispatch panel: header counters, one row per child session,
*  the detail of the selected child and the key hints. Wide panels put the
*  detail beside the list; narrow ones stack it under the list and every cell is
*  truncated to its own column instead of wrapping. */
function DispatchPanel(props) {
	const model = createDispatchPanelModel(props.context, () => props.panel);
	const text = () => props.context.theme.text?.base;
	const muted = () => props.context.theme.text?.muted ?? text();
	const tone = (value) => props.context.theme?.text?.feedback?.[value]?.base ?? text();
	const rowFg = (state) => {
		if (state === "failed") return tone("error");
		if (state === "running") return tone("success");
		if (state === "interrupted") return tone("warning");
		return text();
	};
	const selected = (id) => id === model.selectedID();
	const rows = () => createComponent(For, {
		get each() {
			return model.visible().rows;
		},
		children: (row) => (() => {
			var _el$118 = createElement("box"), _el$119 = createElement("text"), _el$120 = createElement("text");
			insertNode(_el$118, _el$119);
			insertNode(_el$118, _el$120);
			setProp(_el$118, "flexDirection", "row");
			setProp(_el$118, "flexShrink", 0);
			insert(_el$119, () => selected(row.id) ? `▸ ` : "  ");
			insert(_el$120, () => row.text);
			effect((_p$) => {
				var _v$17 = selected(row.id) ? text() : muted(), _v$18 = rowFg(row.state), _v$19 = selected(row.id) ? 1 : 0;
				_v$17 !== _p$.e && (_p$.e = setProp(_el$119, "fg", _v$17, _p$.e));
				_v$18 !== _p$.t && (_p$.t = setProp(_el$120, "fg", _v$18, _p$.t));
				_v$19 !== _p$.a && (_p$.a = setProp(_el$120, "attributes", _v$19, _p$.a));
				return _p$;
			}, {
				e: void 0,
				t: void 0,
				a: void 0
			});
			return _el$118;
		})()
	});
	const detail = () => createComponent(For, {
		get each() {
			return model.detail();
		},
		children: (line, index) => (() => {
			var _el$121 = createElement("text");
			insert(_el$121, line);
			effect((_$p) => setProp(_el$121, "fg", index() === 0 ? text() : muted(), _$p));
			return _el$121;
		})()
	});
	const empty = () => (() => {
		var _el$122 = createElement("text");
		insertNode(_el$122, createTextNode(`No delegated sessions`));
		effect((_$p) => setProp(_el$122, "fg", muted(), _$p));
		return _el$122;
	})();
	return (() => {
		var _el$124 = createElement("box"), _el$125 = createElement("text"), _el$126 = createElement("text"), _el$130 = createElement("box"), _el$131 = createElement("text");
		insertNode(_el$124, _el$125);
		insertNode(_el$124, _el$126);
		insertNode(_el$124, _el$130);
		insertNode(_el$124, _el$131);
		setProp(_el$124, "flexDirection", "column");
		setProp(_el$124, "width", "100%");
		setProp(_el$124, "padding", 1);
		insert(_el$124, createComponent(DispatchPanelKeymap, {
			get context() {
				return props.context;
			},
			get panel() {
				return props.panel;
			},
			model
		}), _el$125);
		setProp(_el$125, "attributes", 1);
		insert(_el$125, () => model.title());
		insert(_el$124, createComponent(Show, {
			get when() {
				return model.header();
			},
			children: (line) => (() => {
				var _el$132 = createElement("text");
				insert(_el$132, line);
				effect((_$p) => setProp(_el$132, "fg", muted(), _$p));
				return _el$132;
			})()
		}), _el$126);
		insert(_el$126, () => dispatchPanelRule(props.panel.width - 2));
		insert(_el$124, createComponent(Show, {
			get when() {
				return model.layout().mode === "wide";
			},
			get fallback() {
				return (() => {
					var _el$133 = createElement("box");
					setProp(_el$133, "flexDirection", "column");
					insert(_el$133, createComponent(Show, {
						get when() {
							return model.rows().length > 0;
						},
						get fallback() {
							return empty();
						},
						get children() {
							var _el$134 = createElement("box");
							setProp(_el$134, "flexDirection", "column");
							insert(_el$134, rows);
							return _el$134;
						}
					}), null);
					insert(_el$133, createComponent(Show, {
						get when() {
							return model.selectedID();
						},
						get children() {
							var _el$135 = createElement("box"), _el$136 = createElement("box");
							insertNode(_el$135, _el$136);
							setProp(_el$135, "flexDirection", "column");
							setProp(_el$136, "height", 1);
							insert(_el$135, detail, null);
							return _el$135;
						}
					}), null);
					return _el$133;
				})();
			},
			get children() {
				var _el$127 = createElement("box"), _el$128 = createElement("box");
				insertNode(_el$127, _el$128);
				setProp(_el$127, "flexDirection", "row");
				setProp(_el$128, "flexDirection", "column");
				insert(_el$128, createComponent(Show, {
					get when() {
						return model.rows().length > 0;
					},
					get fallback() {
						return empty();
					},
					get children() {
						return rows();
					}
				}));
				insert(_el$127, createComponent(Show, {
					get when() {
						return model.selectedID();
					},
					get children() {
						var _el$129 = createElement("box");
						setProp(_el$129, "flexDirection", "column");
						insert(_el$129, detail);
						effect((_$p) => setProp(_el$129, "width", model.layout().detailWidth, _$p));
						return _el$129;
					}
				}), null);
				effect((_$p) => setProp(_el$128, "width", model.layout().listWidth, _$p));
				return _el$127;
			}
		}), _el$130);
		setProp(_el$130, "height", 1);
		insert(_el$131, () => model.footer());
		effect((_p$) => {
			var _v$20 = text(), _v$21 = muted(), _v$22 = muted();
			_v$20 !== _p$.e && (_p$.e = setProp(_el$125, "fg", _v$20, _p$.e));
			_v$21 !== _p$.t && (_p$.t = setProp(_el$126, "fg", _v$21, _p$.t));
			_v$22 !== _p$.a && (_p$.a = setProp(_el$131, "fg", _v$22, _p$.a));
			return _p$;
		}, {
			e: void 0,
			t: void 0,
			a: void 0
		});
		return _el$124;
	})();
}
/** Open the interactive Todo dialog on the newest `todowrite` of the current
*  session. Re-reads the transcript on every refresh, so it follows the agent. */
function openTodoPanel(context) {
	const readItems = () => {
		try {
			const route = context?.ui?.router?.current?.();
			const id = route?.type === "session" ? route.sessionID : void 0;
			if (!isValidSessionID(id)) return [];
			return latestTodoItems(readSessionMessages(context, id)) ?? [];
		} catch {
			return [];
		}
	};
	openTodoDialog(context, readItems);
}
/** App-level session command layer: registers `/pantheon-todo` and renders
*  nothing; the dispatch panel itself opens from the sidebar click or Cockpit. */
function PantheonSessionCommandLayer(props) {
	const isPt = () => resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
	props.context.keymap.layer(() => ({
		mode: "global",
		commands: [{
			id: "pantheon.todo.open",
			title: isPt() ? "Pantheon: Tarefas da Sessão (Todo)" : "Pantheon: Session Tasks (Todo)",
			group: "Pantheon",
			palette: true,
			slash: { name: "pantheon-todo" },
			run: () => {
				openTodoPanel(props.context);
			}
		}]
	}));
	return null;
}
/** Command layer for the settings window: palette + `/pantheon-settings`
*  entry, deliberately with no raw keybind — the host already owns a native
*  `/settings` surface (verified against the host command list), so a blind
*  bind would fight it. The window's in-dialog binds stay gated by
*  `enabled: () => open()` inside pantheon-settings.tsx. */
function PantheonSettingsCommandLayer(props) {
	const isPt = () => resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
	props.context.keymap.layer(() => ({
		mode: "global",
		commands: [
			{
				id: "pantheon.settings.open",
				title: isPt() ? "Pantheon: Configurações & Preferências" : "Pantheon: Settings & Preferences",
				group: "Pantheon",
				palette: true,
				slash: { name: "pantheon-settings" },
				run: () => {
					openPantheonSettings(props.context);
				}
			},
			{
				id: "pantheon.artifacts.open",
				title: isPt() ? "Pantheon: Ver planos, relatórios e decisões" : "Pantheon: Browse plans, reports & architecture decisions",
				group: "Pantheon",
				palette: true,
				slash: {
					name: "pantheon-artifacts",
					aliases: ["artifacts"]
				},
				run: () => {
					openArtifactsDialog(props.context, resolveSidebarCwd(props.context));
				}
			},
			{
				id: "pantheon.cockpit.open",
				title: isPt() ? "Pantheon: Painel da Equipe & Segurança (Cockpit)" : "Pantheon: Team & Safety Cockpit",
				group: "Pantheon",
				palette: true,
				slash: {
					name: "pantheon-cockpit",
					aliases: ["cockpit"]
				},
				run: () => {
					openPantheonCockpit(props.context, resolveSidebarCwd(props.context));
				}
			}
		]
	}));
	return null;
}
function useWorkspaceArtifacts(context) {
	const [entries, setEntries] = createSignal(scanPantheonArtifacts(resolveSidebarCwd(context)));
	let lastScan = Date.now();
	const refresh = () => {
		const now = Date.now();
		if (now - lastScan < 1500) return;
		lastScan = now;
		setEntries(scanPantheonArtifacts(resolveSidebarCwd(context)));
	};
	onMount(() => {
		setEntries(scanPantheonArtifacts(resolveSidebarCwd(context)));
		const stop = subscribeSidebarRefresh(context, refresh);
		onCleanup(stop);
	});
	return entries;
}
/** Home-screen status contribution. The sidebar slot is session-scoped, so
*  before the first prompt the sidebar may not mount at all (Known Issue) —
*  this keeps a compact Pantheon line visible on the home footer meanwhile. */
function HomeStatus(props) {
	const preset = useActivePreset(props.context).preset;
	const availableUpdate = useAvailableUpdate("2.11.1");
	const artifacts = useWorkspaceArtifacts(props.context);
	const activePlan = () => artifacts().find((entry) => entry.kind === "plan");
	const isPt = () => resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
	const hints = () => resolvePromptHints(props.context);
	const isLight = () => resolveThemeIsLight(tuiPrefs().theme?.mode, props.context?.themeMode === "light");
	const noColor = isNoColorEnv();
	const terminalCols = () => {
		const cols = props.context?.ui?.terminal?.width ?? process.stdout?.columns;
		return typeof cols === "number" && Number.isFinite(cols) ? cols : void 0;
	};
	const olympus = () => isLight() ? "#5b46e5" : "#a896ff";
	const accent = () => {
		const pref = tuiDraftPreview()?.theme?.accent ?? tuiPrefs().theme?.accent;
		if (pref && pref !== "host" && pref !== "pantheon") return resolveAccentColor(pref, props.context.theme);
		const hostWarn = props.context.theme?.text?.feedback?.warning?.base;
		if (pref === "host" && hostWarn) return hostWarn;
		return olympus();
	};
	const muted = () => props.context.theme?.text?.muted ?? props.context.theme?.text?.base;
	const updateBadge = () => formatUpdateBadge("2.11.1", availableUpdate(), {
		isPt: isPt(),
		compact: true
	});
	return createComponent(Show, {
		get when() {
			return tuiPrefs().footer.home;
		},
		get children() {
			var _el$137 = createElement("box"), _el$138 = createElement("box"), _el$139 = createElement("box"), _el$140 = createElement("text"), _el$141 = createElement("text"), _el$144 = createElement("box"), _el$145 = createElement("text"), _el$146 = createElement("box"), _el$147 = createElement("text"), _el$149 = createElement("box"), _el$150 = createElement("text");
			insertNode(_el$137, _el$138);
			setProp(_el$137, "flexDirection", "column");
			insertNode(_el$138, _el$139);
			insertNode(_el$138, _el$144);
			insertNode(_el$138, _el$146);
			insertNode(_el$138, _el$149);
			setProp(_el$138, "flexDirection", "row");
			setProp(_el$138, "flexWrap", "wrap");
			insertNode(_el$139, _el$140);
			insertNode(_el$139, _el$141);
			setProp(_el$139, "flexDirection", "row");
			setProp(_el$139, "onMouseDown", stopMouseEvent);
			setProp(_el$139, "onMouseUp", (event) => handleMouseClick(event, () => {
				openPantheonCockpit(props.context, resolveSidebarCwd(props.context));
			}));
			setProp(_el$140, "attributes", 1);
			insert(_el$140, () => formatStatusGlyph("◈ ", noColor));
			insert(_el$141, () => `Pantheon v2.11.1${preset().name ? ` ${formatStatusGlyph("▸", noColor)} ${preset().name}` : ""}`);
			insert(_el$138, createComponent(Show, {
				get when() {
					return updateBadge();
				},
				children: (badge) => (() => {
					var _el$152 = createElement("box"), _el$153 = createElement("text");
					insertNode(_el$152, _el$153);
					setProp(_el$152, "onMouseDown", stopMouseEvent);
					setProp(_el$152, "onMouseUp", (event) => handleMouseClick(event, () => {
						openPantheonSettings(props.context, { initialTab: "updates" });
					}));
					insert(_el$153, () => ` · ${badge()}`);
					effect((_$p) => setProp(_el$153, "fg", accent(), _$p));
					return _el$152;
				})()
			}), _el$144);
			insert(_el$138, createComponent(Show, {
				get when() {
					return activePlan();
				},
				children: (plan) => (() => {
					var _el$154 = createElement("box"), _el$155 = createElement("text");
					insertNode(_el$154, _el$155);
					setProp(_el$154, "onMouseDown", stopMouseEvent);
					setProp(_el$154, "onMouseUp", (event) => handleMouseClick(event, () => {
						openArtifactsDialog(props.context, resolveSidebarCwd(props.context), { initialArtifactId: plan().id });
					}));
					insert(_el$155, () => ` · ${isPt() ? "▸ Plano" : "▸ Plan"}: ${truncateLabel(plan().title, 20)}`);
					effect((_$p) => setProp(_el$155, "fg", accent(), _$p));
					return _el$154;
				})()
			}), _el$144);
			insert(_el$138, createComponent(Show, {
				get when() {
					return artifacts().length > 0;
				},
				get children() {
					var _el$142 = createElement("box"), _el$143 = createElement("text");
					insertNode(_el$142, _el$143);
					setProp(_el$142, "onMouseDown", stopMouseEvent);
					setProp(_el$142, "onMouseUp", (event) => handleMouseClick(event, () => {
						openArtifactsDialog(props.context, resolveSidebarCwd(props.context));
					}));
					insert(_el$143, (() => {
						var _c$5 = memo(() => !!isPt());
						return () => _c$5() ? ` · Docs & Planos (${artifacts().length})` : ` · Docs & Plans (${artifacts().length})`;
					})());
					effect((_$p) => setProp(_el$143, "fg", muted(), _$p));
					return _el$142;
				}
			}), _el$144);
			insertNode(_el$144, _el$145);
			setProp(_el$144, "onMouseDown", stopMouseEvent);
			setProp(_el$144, "onMouseUp", (event) => handleMouseClick(event, () => {
				openTodoPanel(props.context);
			}));
			insert(_el$145, () => isPt() ? " · Tarefas" : " · Tasks");
			insertNode(_el$146, _el$147);
			setProp(_el$146, "onMouseDown", stopMouseEvent);
			setProp(_el$146, "onMouseUp", (event) => handleMouseClick(event, () => {
				openPantheonCockpit(props.context, resolveSidebarCwd(props.context));
			}));
			insertNode(_el$147, createTextNode(` · Cockpit`));
			insertNode(_el$149, _el$150);
			setProp(_el$149, "onMouseDown", stopMouseEvent);
			setProp(_el$149, "onMouseUp", (event) => handleMouseClick(event, () => {
				openPantheonSettings(props.context);
			}));
			insert(_el$150, () => isPt() ? " · Ajustes" : " · Settings");
			insert(_el$137, createComponent(Show, {
				get when() {
					return hints();
				},
				get children() {
					var _el$151 = createElement("text");
					setProp(_el$151, "wrapMode", "none");
					insert(_el$151, () => clipToCellWidth(formatHomeCommandHints(isPt(), terminalCols()), terminalCols() ?? 120));
					effect((_$p) => setProp(_el$151, "fg", muted(), _$p));
					return _el$151;
				}
			}), null);
			effect((_p$) => {
				var _v$23 = olympus(), _v$24 = muted(), _v$25 = muted(), _v$26 = accent(), _v$27 = muted();
				_v$23 !== _p$.e && (_p$.e = setProp(_el$140, "fg", _v$23, _p$.e));
				_v$24 !== _p$.t && (_p$.t = setProp(_el$141, "fg", _v$24, _p$.t));
				_v$25 !== _p$.a && (_p$.a = setProp(_el$145, "fg", _v$25, _p$.a));
				_v$26 !== _p$.o && (_p$.o = setProp(_el$147, "fg", _v$26, _p$.o));
				_v$27 !== _p$.i && (_p$.i = setProp(_el$150, "fg", _v$27, _p$.i));
				return _p$;
			}, {
				e: void 0,
				t: void 0,
				a: void 0,
				o: void 0,
				i: void 0
			});
			return _el$137;
		}
	});
}
/** Lean footer model: only the preset label and the live delegation count. It
*  deliberately does not reuse `createSidebarModel` — that model owns the
*  completion toasts and the spinner, and a second instance would double-toast.
*  No session id in the slot input is a graceful no-op (count 0). */
function createFooterModel(context, sessionID) {
	const [revision, setRevision] = createSignal(0);
	const preset = useActivePreset(context).preset;
	const activeSessionID = () => {
		const id = sessionID();
		return isValidSessionID(id) ? id : "";
	};
	const running = createMemo(() => {
		revision();
		const id = activeSessionID();
		if (id === "") return 0;
		let family = [];
		try {
			const result = context.data.session.family?.(id);
			if (Array.isArray(result)) family = result;
		} catch {
			return 0;
		}
		const now = Date.now();
		let count = 0;
		for (const childID of family) {
			if (childID === id || !isValidSessionID(childID)) continue;
			try {
				const child = context.data.session.get(childID);
				if (child?.parentID !== id) continue;
				if (toDelegationView(child, sessionStatusOf(context, childID), now).state === "running") count += 1;
			} catch {}
		}
		return count;
	});
	onMount(() => {
		onCleanup(subscribeSidebarRefresh(context, () => setRevision((value) => value + 1)));
	});
	return {
		preset,
		running
	};
}
/** Prompt-footer contribution: `▸<preset> · ✦<n> ativos`, appended next to the
*  native line (never replacing it) and only while a delegation is running. */
function PromptFooter(props) {
	const model = createFooterModel(props.context, () => props.sessionID);
	const muted = () => props.context.theme?.text?.muted ?? props.context.theme?.text?.base;
	const isPt = () => resolveLanguage(tuiPrefs().layout?.language) === "pt-BR";
	const noColor = isNoColorEnv();
	return createComponent(Show, {
		get when() {
			return memo(() => !!tuiPrefs().footer.prompt)() && model.running() > 0;
		},
		get children() {
			var _el$156 = createElement("text");
			insert(_el$156, () => formatPromptFooterText(model.preset().name, model.running(), isPt(), noColor));
			effect((_$p) => setProp(_el$156, "fg", muted(), _$p));
			return _el$156;
		}
	});
}
const plugin = Plugin.define({
	id: "pantheon.tui",
	setup(context) {
		const currentVer = "2.11.1";
		const globalState = globalThis;
		const existing = globalState[SINGLETON];
		if (existing) {
			if (typeof existing === "object" && existing !== null) {
				const existingVer = typeof existing.version === "string" ? existing.version : "";
				if (existingVer && comparePantheonVersions(currentVer, existingVer) > 0 && typeof existing.dispose === "function") try {
					existing.dispose();
				} catch {}
				else return;
			} else {
				try {
					context.ui.toast?.show?.({
						variant: "warning",
						title: "Pantheon TUI",
						message: "Legacy Pantheon TUI conflict detected — remove `plugins/pantheon-tui` from tui.json or run `/pantheon-settings` -> Clean legacy, then restart OpenCode."
					});
				} catch {}
				return;
			}
		}
		const coreVer = resolveSiblingCoreVersion();
		if (coreVer && coreVer !== currentVer) try {
			context.ui.toast?.show?.({
				variant: "warning",
				title: "Pantheon Version Drift",
				message: `TUI v${currentVer} mismatches core v${coreVer}. Run \`opencode plugin update pantheon-opencode\` and restart OpenCode.`
			});
		} catch {}
		const location = resolveLocation(context);
		initTuiPrefs(context, resolveTuiPrefsNamespace(location));
		warmUpSidebarData(context, location);
		const unregisterSidebar = context.ui.slot({
			append: "sidebar.content",
			render: (slotProps) => createComponent(Sidebar, {
				context,
				get sessionID() {
					return slotProps?.sessionID;
				}
			})
		});
		const unregisterHome = context.ui.slot({
			append: "home.footer.status",
			render: () => createComponent(HomeStatus, { context })
		});
		setAvailableUpdateVersion(resolveCachedAvailableUpdate(currentVer, updateCheckStateFile().readState()));
		const updateNoticeTimer = setTimeout(() => {
			checkForPantheonUpdate(context).catch(() => {});
		}, 3e3);
		const updateNoticeInterval = setInterval(() => {
			checkForPantheonUpdate(context).catch(() => {});
		}, UPDATE_CHECK_TTL_MS);
		const unregisterPromptFooter = context.ui.slot({
			append: "prompt.footer",
			render: (slotProps) => createComponent(PromptFooter, {
				context,
				get sessionID() {
					return slotProps?.sessionID;
				}
			})
		});
		const unregisterPanel = context.ui.slot({
			append: "session.panel",
			render: (panel) => createComponent(Show, {
				get when() {
					return panel.name === DISPATCH_PANEL_NAME;
				},
				get children() {
					return createComponent(DispatchPanel, {
						context,
						panel
					});
				}
			})
		});
		const unregisterCommands = context.ui.slot({
			append: "app",
			render: () => createComponent(PantheonSessionCommandLayer, { context })
		});
		const unregisterSettingsCommands = context.ui.slot({
			append: "app",
			render: () => createComponent(PantheonSettingsCommandLayer, { context })
		});
		try {
			setupPantheonSettings(context, { renderSidebar: (ctx) => createComponent(Sidebar, { context: ctx }) });
		} catch {}
		try {
			setupPantheonCockpit(context, () => resolveSidebarCwd(context), {
				children: collectCockpitChildren,
				telemetry: collectCockpitTelemetry,
				openArtifacts: (initialArtifactId) => openArtifactsDialog(context, resolveSidebarCwd(context), initialArtifactId ? { initialArtifactId } : void 0),
				openSession: (sessionID) => navigateToSession(context.ui?.router, sessionID)
			});
		} catch {}
		try {
			setupPantheonArtifacts(context, () => resolveSidebarCwd(context));
		} catch {}
		const unregisterSettingsSlot = context.ui.slot({
			append: "session.composer.top",
			render: (slotProps) => createComponent(PantheonSettingsSlot, {
				context,
				get sessionID() {
					return slotProps?.sessionID ?? "";
				}
			})
		});
		maybeShowWhatsNew(context);
		let disposed = false;
		const cleanup = () => {
			if (disposed) return;
			disposed = true;
			clearTimeout(updateNoticeTimer);
			clearInterval(updateNoticeInterval);
			if (typeof unregisterSidebar === "function") unregisterSidebar();
			if (typeof unregisterHome === "function") unregisterHome();
			if (typeof unregisterPromptFooter === "function") unregisterPromptFooter();
			if (typeof unregisterPanel === "function") unregisterPanel();
			if (typeof unregisterSettingsSlot === "function") unregisterSettingsSlot();
			if (typeof unregisterCommands === "function") unregisterCommands();
			if (typeof unregisterSettingsCommands === "function") unregisterSettingsCommands();
			if (globalState[SINGLETON] === handle) delete globalState[SINGLETON];
		};
		const handle = {
			version: currentVer,
			dispose: cleanup
		};
		globalState[SINGLETON] = handle;
		return cleanup;
	}
});
export { BLOCK_ICONS, CONTEXT_BAR_CELLS, CONTEXT_BAR_EMPTY_CELL, CONTEXT_BAR_FILLED_CELL, DELEGATION_CHILD_STATUS_GRACE_MS, DISPATCH_AGENT_CEILING, DISPATCH_AGENT_WIDTH, DISPATCH_COST_WIDTH, DISPATCH_COUNT_WIDTH, DISPATCH_DONE_MARKER, DISPATCH_DURATION_WIDTH, DISPATCH_GROUP_COST_WIDTH, DISPATCH_KIND_ORIGIN_LABELS, DISPATCH_MAX_LINES, DISPATCH_MAX_WIDTH, DISPATCH_MIN_AGENT_WIDTH, DISPATCH_MODEL_WIDTH, DISPATCH_PANEL_AGENT_WIDTH, DISPATCH_PANEL_COMMANDS, DISPATCH_PANEL_COST_WIDTH, DISPATCH_PANEL_DASH, DISPATCH_PANEL_DURATION_WIDTH, DISPATCH_PANEL_EMPTY_TEXT, DISPATCH_PANEL_FULLSCREEN_BADGE, DISPATCH_PANEL_HEADER_MARKER, DISPATCH_PANEL_KIND_WIDTH, DISPATCH_PANEL_MIN_AGENT_WIDTH, DISPATCH_PANEL_NAME, DISPATCH_PANEL_PAGE_SIZE, DISPATCH_PANEL_RULE_CHAR, DISPATCH_PANEL_SELECTION_GUTTER, DISPATCH_PANEL_SELECTION_MARKER, DISPATCH_PANEL_TITLE_WIDTH, DISPATCH_PANEL_TOAST, DISPATCH_PANEL_WIDE_MIN_WIDTH, DISPATCH_RUNNING_CEILING, GIT_ARROW_DOWN, GIT_ARROW_UP, GIT_CHANGES_DEBOUNCE_MS, GIT_CLI_DEBOUNCE_MS, GIT_CLI_MAX_BUFFER, GIT_CLI_MIN_INTERVAL_MS, GIT_CLI_TIMEOUT_MS, HEADER_MAX_WIDTH, MODEL_USAGE_COST_WIDTH, MODEL_USAGE_DEBOUNCE_MS, MODEL_USAGE_MESSAGE_LIMIT, MODEL_USAGE_MODEL_WIDTH, MODEL_USAGE_SESSION_LIMIT, MODEL_USAGE_TOKEN_WIDTH, MODEL_USAGE_VISIBLE_CEILING, PRESET_MARKER, RUNNING_JOBS_CEILING, SIDEBAR_REFRESH_EVENTS, SIDEBAR_WAITING_LABEL, SPEND_30D_LABEL, SPEND_30D_MS, SPEND_LINE_SEPARATOR, SPEND_PROBE_TOLERANCE_MS, SPEND_PROBE_WINDOW_MS, SPEND_REFRESH_DEBOUNCE_MS, SPEND_TODAY_LABEL, TODO_TEXT_WIDTH, TODO_VISIBLE_CEILING, UNKNOWN_AGENT, agentKey, buildDispatchBlock, cacheHitPercent, cacheHitRate, ceilingModelUsage, ceilingTodoItems, cellWidth, childAgentRowText, classifyDispatchKind, classifyToolPart, clipToCellWidth, collectChildAgentUsage, collectCockpitChildren, collectCockpitTelemetry, collectDispatch, collectModelUsage, collectSubagentCalls, collectWarmupTargets, completedSummaryText, computeContextUsage, computeSubagentSpend, contextBar, contextBarFilled, contextBlockRows, contextPerformanceLine, contextProgressColor, contextSpendLine, contextSpendLines, contextUsageTone, countGitChanges, countSessionCompactions, countToolCalls, countUserTurns, createDispatchPanelModel, createFooterModel, createSidebarModel, plugin as default, defaultGitExec, delegationStateFromOutcome, delegationStateFromStatus, detectDelegationCompletions, dispatchAgentText, dispatchElapsed, dispatchHeaderSummary, dispatchKindFromAgent, dispatchKindFromPrefix, dispatchKindSuffix, dispatchModelText, dispatchPanelCell, dispatchPanelDetail, dispatchPanelFooter, dispatchPanelHeader, dispatchPanelKeymapLayer, dispatchPanelLayout, dispatchPanelMarker, dispatchPanelRangeText, dispatchPanelRowText, dispatchPanelRows, dispatchPanelRule, dispatchPanelTitle, dispatchPanelWindow, dispatchTokenLine, dispatchTokens, dispatchTotalCost, enrichDispatchEntries, extractChildActivity, extractCompactionInfo, extractTokenAnatomy, failedSuffixText, formatCompactionBadge, formatContextWindow, formatDispatchCost, formatDispatchDuration, formatGitChanges, formatGitSnapshot, formatHomeCommandHints, formatPromptFooterText, formatRunningJobLine, formatRunningJobsSummary, formatSidebarActivePlan, formatSidebarUpdateBadge, formatSpendUSD, formatSpent, formatStatusGlyph, formatSubagentSpendLine, formatTokenAnatomyLine, formatTokenAnatomySplit, formatTokenCount, formatToolCallLine, formatToolDomainLine, formatTurnCostLine, formatTurnCostUSD, formatTurnsBadge, formatUsageCost, formatUsageTokens, gitProbeAllowed, hiddenChildAgentsText, hiddenModelUsageText, hiddenTodoText, isNoColorEnv, isTodoStatus, isValidSessionID, lastAssistantWithTokens, latestTodoItems, latestTurnCost, messageTokensTotal, modelRefID, modelUsageRowLines, modelUsageRowText, modelUsageRows, navigateToSession, normalizeSessionStats, normalizeTokenCounters, openDispatchPanel, openTodoPanel, orderDispatchEntries, orderTodoItems, padCell, parseGitAheadBehind, parseGitStatusPorcelain, parsePresetOverrides, parseTodoItems, performDispatchPanelAction, presetFromEnv, presetHeaderLine, providerIDFromModels, providerIDFromRef, readGitSnapshot, readRunningJobs, resetSpendUnit, resolveActiveModelRef, resolveActivePresetForTui, resolveContextLimit, resolveGateStatus, resolveModelContextSnapshot, resolvePromptHints, resolveThemeIsLight, resolvedSpendUnit, runDispatchPanelCommand, runningChildRowText, shortModelID, shortSessionID, sidebarMoneyLines, sidebarPlaceholder, sidebarTextLines, spendWindows, spinnerFrame, startOfLocalDay, statsCost, statsRangeMatches, summarizeToolDomains, toDelegationView, toDispatchEntry, todoRowText, todoTone, transcriptWindow, truncateLabel, turnTokensPerSecond, withBlockSpacers };

//# sourceMappingURL=tui.js.map
