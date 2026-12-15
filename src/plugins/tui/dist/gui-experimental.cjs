let solid_js_web = require("solid-js/web");
let node_child_process = require("node:child_process");
let node_fs = require("node:fs");
let node_os = require("node:os");
let node_path = require("node:path");
let _opencode_plugin_gui = require("@opencode/plugin/gui");
let effect = require("effect");
let solid_js = require("solid-js");
let node_crypto = require("node:crypto");
let node_module = require("node:module");
let node_url = require("node:url");
let node_fs_promises = require("node:fs/promises");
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
		let cur = (0, node_path.resolve)(workspaceDir);
		for (let i = 0; i < 24; i += 1) {
			const gitEntry = (0, node_path.join)(cur, ".git");
			if ((0, node_fs.existsSync)(gitEntry)) {
				if ((0, node_fs.statSync)(gitEntry).isFile()) {
					const match = /^gitdir:\s*(.+)$/m.exec((0, node_fs.readFileSync)(gitEntry, "utf8"));
					if (match?.[1]) {
						const gitDir = (0, node_path.resolve)(cur, match[1].trim());
						const commonPath = (0, node_path.join)(gitDir, "commondir");
						if ((0, node_fs.existsSync)(commonPath)) {
							const commonDir = (0, node_path.resolve)(gitDir, (0, node_fs.readFileSync)(commonPath, "utf8").trim());
							if ((0, node_path.basename)(commonDir) === ".git") return (0, node_path.dirname)(commonDir);
						}
					}
				}
				return cur;
			}
			const parent = (0, node_path.dirname)(cur);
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
	const resolvedInput = (0, node_path.resolve)(input);
	if ((0, node_path.basename)(resolvedInput) === "approval-checkpoints.json") return resolvedInput;
	if ((0, node_path.basename)(resolvedInput) === "ledger" && (0, node_path.basename)((0, node_path.dirname)(resolvedInput)) === ".pantheon") return (0, node_path.join)(resolvedInput, APPROVAL_CHECKPOINTS_FILENAME);
	if ((0, node_path.basename)(resolvedInput) === ".pantheon") return (0, node_path.join)(resolvedInput, "ledger", APPROVAL_CHECKPOINTS_FILENAME);
	const local = (0, node_path.join)(resolvedInput, ".pantheon", "ledger", APPROVAL_CHECKPOINTS_FILENAME);
	if ((0, node_fs.existsSync)(local)) return local;
	const sharedRoot = resolveSharedRoot(resolvedInput);
	if ((0, node_path.resolve)(sharedRoot) !== resolvedInput) {
		const shared = (0, node_path.join)(sharedRoot, ".pantheon", "ledger", APPROVAL_CHECKPOINTS_FILENAME);
		if ((0, node_fs.existsSync)(shared)) return shared;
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
	return (0, node_crypto.createHash)("sha256").update(canonicalStringify(value), "utf8").digest("hex");
}
function loadStoreFile(dir) {
	const filePath = resolveApprovalCheckpointsPath(dir);
	if (!filePath || !(0, node_fs.existsSync)(filePath)) return {
		checkpointsRaw: null,
		decisionsRaw: null,
		missing: true
	};
	let parsed;
	try {
		parsed = JSON.parse((0, node_fs.readFileSync)(filePath, "utf8"));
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
function isRecord$4(value) {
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
	if (!isRecord$4(raw)) return null;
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
	if (!isRecord$4(raw)) return null;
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
		groupGoalLoop: {
			en: "Goal loop (multi-turn session auto-continuation)",
			pt: "Execução Contínua (Goal Loop)"
		},
		goalLoopName: {
			en: "Goal loop",
			pt: "Loop contínuo"
		},
		goalLoopNote: {
			en: "auto-continues multi-turn tasks when session goes idle · applies after OpenCode restart",
			pt: "continua tarefas de múltiplos passos automaticamente · requer reinício"
		},
		maxContinuationsName: {
			en: "Max continuations",
			pt: "Limite de turnos"
		},
		maxContinuationsNote: {
			en: "1..200 — safety ceiling to prevent runaway tasks",
			pt: "1..200 — teto de segurança contra tarefas infinitas"
		},
		cooldownName: {
			en: "Cooldown (ms)",
			pt: "Intervalo (ms)"
		},
		cooldownNote: {
			en: "delay between autonomous turns (min 1000ms)",
			pt: "tempo de espera entre turnos autônomos (mín 1000ms)"
		},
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
		groupGoalsPersisted: {
			en: "Persisted Goals (read-only · on disk)",
			pt: "Metas Persistentes (somente leitura · em disco)"
		},
		persistedGoalsName: {
			en: "Persisted goals",
			pt: "Metas persistentes"
		},
		runnerLiveName: {
			en: "Runner live state",
			pt: "Estado ao vivo do runner"
		},
		runnerLiveValue: {
			en: "in-memory (not read)",
			pt: "em memória (não lido)"
		},
		goalConfigNote: {
			en: "config value (rows above) · applies after OpenCode restart",
			pt: "valor de configuração (linhas acima) · vale após reiniciar o OpenCode"
		},
		groupSchedules: {
			en: "Schedules (read-only · .pantheon/schedules.json)",
			pt: "Agendamentos (somente leitura · .pantheon/schedules.json)"
		},
		schedulesName: {
			en: "Schedules",
			pt: "Agendamentos"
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
		},
		a2aName: {
			en: "Experimental A2A",
			pt: "A2A experimental"
		},
		a2aValue: {
			en: "library only",
			pt: "apenas biblioteca"
		},
		a2aNote: {
			en: "library adapter, no serving endpoint",
			pt: "adaptador de biblioteca, sem endpoint de serviço"
		},
		sweEvalName: {
			en: "SWE-eval harness",
			pt: "Harness SWE-eval"
		},
		sweEvalValue: {
			en: "test-time only",
			pt: "apenas em tempo de teste"
		},
		sweEvalNote: {
			en: "results via execution receipts/baseline reports",
			pt: "resultados via recibos de execução/relatórios de baseline"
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
		workMap: {
			en: "Work Map (Topology)",
			pt: "Mapa de Trabalho (Topologia)"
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
		designEvidenceTitle: {
			en: "Design evidence",
			pt: "Evidência de design"
		},
		designEvidenceEmpty: {
			en: "  ○ no recorded runs — design evidence is not persisted yet",
			pt: "  ○ nenhuma execução registrada — evidência de design ainda não é persistida"
		},
		auditReadOnlyNote: {
			en: "  (read-only — approve/reject via the chat approval flow)",
			pt: "  (somente leitura — aprove/rejeite pelo fluxo de aprovação no chat)"
		},
		counselTitle: {
			en: "Counsel receipts",
			pt: "Recibos de conselho"
		},
		noCounselReceipts: {
			en: "  ○ no counsel receipts recorded",
			pt: "  ○ nenhum recibo de conselho registrado"
		},
		teamworkSummary: {
			en: "Teamwork · counsel lifecycle board messages: {n}",
			pt: "Teamwork · mensagens do board do ciclo de vida do conselho: {n}"
		}
	}
};
/** Helper to get localized text */
function t(entry, lang) {
	return lang === "pt-BR" ? entry.pt : entry.en;
}
//#endregion
//#region src/sidebar-width.ts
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
function isRecord$3(value) {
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
	if (!isRecord$3(data)) return {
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
		if (!isRecord$3(gate) || !isNonEmptyString(gate.kind) || seen.has(gate.kind)) continue;
		seen.add(gate.kind);
		kinds.push(gate.kind);
	}
	return kinds;
}
function entryFromUnknown(data, source, fileName) {
	const structure = evaluateWorkflowStructure(data);
	const record = isRecord$3(data) ? data : {};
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
		dirs.push((0, node_url.fileURLToPath)(new URL(rel, moduleUrl)));
	} catch {}
	return dirs;
}
function isDirectory(path) {
	try {
		return (0, node_fs.statSync)(path).isDirectory();
	} catch {
		return false;
	}
}
function scanDir(dir, source, state) {
	if (!(0, node_fs.existsSync)(dir) || !isDirectory(dir)) return;
	let files;
	try {
		files = (0, node_fs.readdirSync)(dir).filter((name) => name.endsWith(".json")).sort();
	} catch {
		return;
	}
	state.scannedDirs.push((0, node_path.resolve)(dir));
	for (const fileName of files) {
		const filePath = (0, node_path.join)(dir, fileName);
		let entry;
		let key;
		try {
			const parsed = JSON.parse((0, node_fs.readFileSync)(filePath, "utf8"));
			entry = entryFromUnknown(parsed, source, fileName);
			key = isRecord$3(parsed) && isNonEmptyString(parsed.id) ? `id:${parsed.id}` : `file:${filePath}`;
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
	const builtinDirs = opts.builtinDirs !== void 0 ? [...opts.builtinDirs] : [...ws !== "" ? [(0, node_path.join)(ws, "src", "workflows")] : [], ...packageBuiltinDirs(opts.moduleUrl ?? require("url").pathToFileURL(__filename).href)];
	const projectDir = opts.projectDir !== void 0 ? opts.projectDir : ws !== "" ? (0, node_path.join)(ws, ".opencode", "workflows") : "";
	const state = {
		byKey: /* @__PURE__ */ new Map(),
		scannedDirs: [],
		corruptCount: 0,
		duplicateCount: 0
	};
	const seenDirs = /* @__PURE__ */ new Set();
	for (const dir of builtinDirs) {
		const resolved = (0, node_path.resolve)(dir);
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
//#endregion
//#region src/pantheon-settings-state.ts
/**
* pantheon-settings-state.ts — the pure state core of the settings window.
*
* TUI-local copy doctrine (same as cost-data.ts): the bundle must stay
* self-contained. The behaviors registry mirrors routing.yml's `behaviors:`
* (drift-pinned by tests/pantheon-settings-state.test.mjs).
*
* Model (2.0.0-beta.4, the quota-style full window): the window is a set of
* TABS; each tab holds GROUPS of setting ROWS; a row carries a display VALUE
* and — when the setting is editable — the CYCLE of allowed values that
* ←/→ steps through. Edits stage into a DRAFT (id → pending value); `save`
* applies the draft through injected writers, `reset` drops it. The disk
* never changes before save.
*/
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
/** End-ellipsis clamp to `width` cells; short text passes through. */
function ellipsizeEnd(text, width) {
	const budget = Math.max(0, Math.floor(width));
	if (budget <= 0) return "";
	if (cellWidth(text) <= budget) return text;
	if (budget === 1) return ELLIPSIS;
	return `${takeCells(text, budget - 1).replace(/\s+$/, "")}${ELLIPSIS}`;
}
/** Mirrors routing.yml `behaviors:` — drift-pinned by the registry test. */
const SETTINGS_BEHAVIORS = Object.freeze([
	{
		id: "skill-auto-continue",
		kind: "install",
		title: "Auto-continue skill",
		description: "Continue multi-step todos while keeping safety gates."
	},
	{
		id: "skill-tdd-with-agents",
		kind: "install",
		title: "TDD with agents skill",
		description: "RED, GREEN, REFACTOR test-driven implementation."
	},
	{
		id: "skill-code-review-checklist",
		kind: "install",
		title: "Code review checklist skill",
		description: "Systematic code review and quality gates."
	},
	{
		id: "skill-prompt-refinery",
		kind: "install",
		title: "Prompt refinery skill",
		description: "Vague requests refined — silent adjust, >> full contract."
	},
	{
		id: "gate-idle-todo-enforcer",
		kind: "runtime",
		title: "Idle todo enforcer",
		description: "Continues pending todos when a session goes idle."
	},
	{
		id: "gate-context-pruner",
		kind: "runtime",
		title: "Context pruner",
		description: "Prunes repeated tool output before summarization."
	},
	{
		id: "gate-j1-risk-gate",
		kind: "runtime",
		title: "J1 risk gate",
		description: "High-risk tool calls demand explicit human approval."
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
Object.freeze(["enabled", "disabled"]);
Object.freeze(["global", "project"]);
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
			"shell",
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
			"pantheon_board"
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
			value: extra?.j1Mode ?? "shadow",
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
	}, {
		id: "about.a2a",
		name: t(I18N.aboutCommands.a2aName, lang),
		value: t(I18N.aboutCommands.a2aValue, lang),
		note: t(I18N.aboutCommands.a2aNote, lang)
	}, {
		id: "about.swe-eval",
		name: t(I18N.aboutCommands.sweEvalName, lang),
		value: t(I18N.aboutCommands.sweEvalValue, lang),
		note: t(I18N.aboutCommands.sweEvalNote, lang)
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
const KNOWN_TABLES = [
	"memories",
	"context_checkpoints",
	"manual_goals",
	"memory_edges"
];
function openReadOnlyDb(dbPath) {
	const { DatabaseSync } = (typeof require === "function" ? require : (0, node_module.createRequire)(require("url").pathToFileURL(__filename).href))("node:sqlite");
	return new DatabaseSync(dbPath, { readOnly: true });
}
function memoryDbPath(workspaceDir) {
	return (0, node_path.join)(workspaceDir, ".pantheon", "memory", "memory.db");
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
	if (!(0, node_fs.existsSync)(dbPath)) return null;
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
//#endregion
//#region src/mermaid-ascii.ts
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
	if (maxLen <= 1) return text.slice(0, Math.max(0, maxLen));
	if (text.length <= maxLen) return text;
	return `${text.slice(0, maxLen - 1)}…`;
}
function drawBox(label, maxWidth, indent = "") {
	const text = truncateText(label, Math.max(8, maxWidth - indent.length - 4));
	const bar = "─".repeat(text.length + 2);
	return [
		`${indent}╭${bar}╮`,
		`${indent}│ ${text} │`,
		`${indent}╰${bar}╯`
	];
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
	const edgeWidths = edges.map((e) => e.label ? Math.max(5, e.label.length + 4) : 4);
	if (boxes.reduce((sum, b) => sum + (b[0]?.length ?? 0), 0) + edgeWidths.reduce((sum, w) => sum + w, 0) > maxWidth) return null;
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
			const arrowTop = lbl ? ` ${lbl}`.padEnd(ew, " ") : " ".repeat(ew);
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
			const boxW = label.length + 4;
			const start = Math.max(0, (centers[i] ?? 0) - Math.floor(boxW / 2));
			const top = `╭${"─".repeat(label.length + 2)}╮`;
			const mid = `│ ${label} │`;
			const bot = `╰${"─".repeat(label.length + 2)}╯`;
			for (let k = 0; k < boxW; k += 1) if (start + k < totalW) {
				topLine[start + k] = top[k];
				midLine[start + k] = mid[k];
				botLine[start + k] = k === (centers[i] ?? 0) - start ? "┬" : bot[k];
			}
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
			const left = Math.min(cFrom, cTo);
			const right = Math.max(cFrom, cTo);
			const labelRow = emptyLifelines();
			const msgText = truncateText(msg.text, Math.max(6, right - left - 2));
			for (let k = 0; k < msgText.length; k += 1) if (left + 2 + k < totalW) labelRow[left + 2 + k] = msgText[k];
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
		lines: rawLines.map((l) => `  ${l.trim()}`).filter((l) => l.trim().length > 0)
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
	const dir = (0, node_path.join)(workspaceDir, ".pantheon", "playbooks");
	if (!workspaceDir || !(0, node_fs.existsSync)(dir)) return {
		state: "empty",
		playbooks: [],
		corruptEntries: [],
		corruptCount: 0,
		overflowCount: 0,
		totalFiles: 0
	};
	let names;
	try {
		names = (0, node_fs.readdirSync)(dir).filter((name) => name.endsWith(".md")).sort();
	} catch {
		return {
			state: "corrupt",
			playbooks: [],
			corruptEntries: [{
				file: (0, node_path.basename)(dir),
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
			content = (0, node_fs.readFileSync)((0, node_path.join)(dir, name), "utf8");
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
			if (!(0, node_fs.existsSync)(candidate)) return;
			const real = (0, node_fs.realpathSync)(candidate);
			if (!seen.has(real)) {
				seen.add(real);
				roots.push(real);
			}
		} catch {}
	};
	pushRoot(workspaceDir);
	try {
		let cur = (0, node_path.resolve)(workspaceDir);
		for (let depth = 0; depth < 24; depth += 1) {
			const dotGit = (0, node_path.join)(cur, ".git");
			if ((0, node_fs.existsSync)(dotGit)) {
				if ((0, node_fs.statSync)(dotGit).isFile()) {
					const content = (0, node_fs.readFileSync)(dotGit, "utf8");
					const match = /^gitdir:\s*(.+)$/m.exec(content);
					if (match?.[1]) {
						const gitDir = (0, node_path.resolve)(cur, match[1].trim());
						const commonFile = (0, node_path.join)(gitDir, "commondir");
						const commonGitDir = (0, node_fs.existsSync)(commonFile) ? (0, node_path.resolve)(gitDir, (0, node_fs.readFileSync)(commonFile, "utf8").trim()) : (0, node_path.basename)((0, node_path.dirname)(gitDir)) === "worktrees" ? (0, node_path.dirname)((0, node_path.dirname)(gitDir)) : null;
						if (commonGitDir && (0, node_path.basename)(commonGitDir) === ".git") pushRoot((0, node_path.dirname)(commonGitDir));
					}
				}
				break;
			}
			const parent = (0, node_path.dirname)(cur);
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
		const real = (0, node_fs.realpathSync)(filePath);
		if (seenPaths.has(real)) return;
		const st = (0, node_fs.statSync)(real);
		if (!st.isFile()) return;
		const raw = (0, node_fs.readFileSync)(real, "utf8");
		const lineCount = raw === "" ? 0 : raw.split(/\r?\n/).length;
		const relPath = (0, node_path.relative)(root, real).replace(/\\/g, "/");
		const badge = kind === "plan" ? "PLAN" : kind === "report" ? "REPORT" : "ADR";
		const tasks = countMarkdownTasks(raw);
		seenPaths.add(real);
		out.push({
			id: real,
			kind,
			badge,
			title: extractTitle(raw, (0, node_path.basename)(real)),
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
	if (!workspaceDir || !(0, node_fs.existsSync)(workspaceDir)) return [];
	const roots = resolveArtifactRoots(workspaceDir);
	const out = [];
	const seenPaths = /* @__PURE__ */ new Set();
	for (const root of roots) {
		const deepworkDir = (0, node_path.join)(root, ".pantheon", "deepwork");
		if ((0, node_fs.existsSync)(deepworkDir)) try {
			for (const entry of (0, node_fs.readdirSync)(deepworkDir, { withFileTypes: true })) {
				if (!entry.isDirectory()) continue;
				const slugDir = (0, node_path.join)(deepworkDir, entry.name);
				for (const file of (0, node_fs.readdirSync)(slugDir, { withFileTypes: true })) {
					if (!file.isFile() || !file.name.endsWith(".md")) continue;
					const kind = file.name.startsWith("VERIFICATION") ? "report" : "plan";
					addArtifactFile(out, seenPaths, root, (0, node_path.join)(slugDir, file.name), kind);
				}
			}
		} catch {}
		const reportsDir = (0, node_path.join)(root, ".pantheon", "reports");
		if ((0, node_fs.existsSync)(reportsDir)) try {
			for (const file of (0, node_fs.readdirSync)(reportsDir, { withFileTypes: true })) {
				if (!file.isFile() || !file.name.endsWith(".md")) continue;
				addArtifactFile(out, seenPaths, root, (0, node_path.join)(reportsDir, file.name), "report");
			}
		} catch {}
		for (const adrDir of [(0, node_path.join)(root, "docs", "adr"), (0, node_path.join)(root, ".pantheon", "memory-bank", "adr")]) {
			if (!(0, node_fs.existsSync)(adrDir)) continue;
			try {
				for (const file of (0, node_fs.readdirSync)(adrDir, { withFileTypes: true })) {
					if (!file.isFile() || !file.name.endsWith(".md")) continue;
					if (file.name.toLowerCase() === "readme.md") continue;
					addArtifactFile(out, seenPaths, root, (0, node_path.join)(adrDir, file.name), "adr");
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
			const base = (0, node_path.basename)(pathPart);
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
function padCell(text, width, align) {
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
	const row = (cells, header) => `│${widths.map((w, i) => ` ${padCell(truncateCell(cells[i] ?? "", w), w, header ? "left" : align[i] ?? "left")} `).join("│")}│`;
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
const DEFAULT_GOAL_LOOP_PREFS = {
	enabled: false,
	cooldownMs: 5e3,
	maxContinuations: 25
};
const GOAL_LOOP_ENABLED_CYCLE = Object.freeze(["enabled", "disabled"]);
const MAX_CONTINUATIONS_CYCLE = Object.freeze([
	"10",
	"25",
	"50",
	"100",
	"200"
]);
const COOLDOWN_MS_CYCLE = Object.freeze([
	"1000",
	"2000",
	"5000",
	"10000"
]);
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
function goalStatusLabel(statusText, isPt) {
	if (!isPt) return statusText;
	if (statusText === "done") return "concluída";
	if (statusText === "in_progress") return "em andamento";
	if (statusText === "pending") return "pendente";
	if (statusText === "unknown") return "desconhecido";
	return statusText;
}
function buildGoalsGroup(input) {
	const lang = input.isPt ? "pt-BR" : "en";
	const { goals } = input;
	const rows = [{
		id: "autonomy.goals.summary",
		name: t(I18N.autonomy.persistedGoalsName, lang),
		value: goals.state === "empty" ? "0" : `${goals.goals.length}`,
		note: goals.state === "empty" ? input.isPt ? "nenhuma meta persistida em disco (.pantheon/goals) · metas manuais da memória ignoradas" : "no persisted goals on disk (.pantheon/goals) · manual memory goals ignored" : input.isPt ? `${goals.totalGoalFiles} arquivo(s) GoalStore · ${goals.skippedManualCount} manual(is) ignorado(s) · valores acima são configuração` : `${goals.totalGoalFiles} GoalStore file(s) · ${goals.skippedManualCount} manual skipped · rows above are config values`
	}, {
		id: "autonomy.goals.runner",
		name: t(I18N.autonomy.runnerLiveName, lang),
		value: t(I18N.autonomy.runnerLiveValue, lang),
		note: input.isPt ? "timers e contadores ao vivo do runner ficam em memória e não são lidos — só campos persistidos (status, objective, continuationCount)" : "runner live timers/counters are in-memory and not read — persisted fields only (status, objective, continuationCount)"
	}];
	if (goals.corruptCount > 0) rows.push({
		id: "autonomy.goals.corrupt",
		name: t(I18N.autonomy.persistedGoalsName, lang),
		value: t(I18N.autonomy.corruptValue, lang),
		note: input.isPt ? `${goals.corruptCount} arquivo(s) de meta corrompido(s) — estado desconhecido, não vazio` : `${goals.corruptCount} corrupt goal file(s) — state unknown, not empty`
	});
	goals.goals.slice(0, 10).forEach((goal, index) => {
		rows.push({
			id: `autonomy.goals.entry.${index}`,
			name: goal.sessionShort,
			value: goalStatusLabel(goal.statusText, input.isPt),
			note: `${goal.objectivePreview} · continuations ${goal.continuationCount}/${input.maxContinuations} (${input.isPt ? "config" : "config"}) · ${input.isPt ? "persistido" : "persisted"}`
		});
	});
	const hiddenByBuilder = Math.max(0, goals.goals.length - 10);
	if (hiddenByBuilder > 0 || goals.overflowCount > 0) rows.push({
		id: "autonomy.goals.overflow",
		name: t(I18N.autonomy.persistedGoalsName, lang),
		value: `+${hiddenByBuilder + goals.overflowCount}`,
		note: input.isPt ? `mais ${hiddenByBuilder + goals.overflowCount} meta(s) persistente(s) não listadas aqui` : `+${hiddenByBuilder + goals.overflowCount} more persisted goal(s) not listed here`
	});
	return {
		title: t(I18N.autonomy.groupGoalsPersisted, lang),
		rows
	};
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
		const nextText = schedule.nextRunSource === "runner" ? t(I18N.memoryPlaybooks.nextComputedByRunner, lang) : schedule.nextRunText;
		const rate = schedule.maxRunsPerWindow !== void 0 ? ` · max ${schedule.maxRunsPerWindow}/${schedule.windowMs ?? "?"}ms` : "";
		rows.push({
			id: `autonomy.schedules.entry.${index}`,
			name: schedule.id,
			value: schedule.enabledText,
			note: `${schedule.kind} · ${expr}${schedule.timezone ? ` · ${schedule.timezone}` : ""}${rate} · next: ${nextText} (${schedule.nextRunSource})`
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
				title: isPt ? "Loop Contínuo (auto-continuação de sessões multi-turn)" : "Auto-Continue Loop (multi-turn session auto-continuation)",
				rows: [
					{
						id: "autonomy.goal_loop.enabled",
						name: isPt ? "Loop Contínuo" : "Auto-Continue Loop",
						value: input.goalLoop.enabled ? "enabled" : "disabled",
						cycle: GOAL_LOOP_ENABLED_CYCLE,
						note: isPt ? "continua tarefas multi-turn quando a sessão fica ociosa" + (input.goalLoopRestartPending ? " · [!] reinício necessário para aplicar (restart)" : " · aplicado após reiniciar o OpenCode") : "auto-continues multi-turn tasks when session goes idle" + (input.goalLoopRestartPending ? " · [!] restart required to apply" : " · applies after OpenCode restart")
					},
					{
						id: "autonomy.goal_loop.maxContinuations",
						name: isPt ? "Limite continuações" : "Max continuations",
						value: String(input.goalLoop.maxContinuations),
						cycle: MAX_CONTINUATIONS_CYCLE,
						note: isPt ? "1..200 — teto de segurança contra loops infinitos" : "1..200 — safety ceiling to prevent runaway tasks"
					},
					{
						id: "autonomy.goal_loop.cooldownMs",
						name: isPt ? "Pausa entre turnos (ms)" : "Cooldown (ms)",
						value: String(input.goalLoop.cooldownMs),
						cycle: COOLDOWN_MS_CYCLE,
						note: isPt ? "intervalo entre turnos autônomos (mín 1000ms)" : "delay between autonomous turns (min 1000ms)"
					}
				]
			},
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
			...input.goals ? [buildGoalsGroup({
				goals: input.goals,
				maxContinuations: input.goalLoop.maxContinuations,
				isPt
			})] : [],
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
		let cur = (0, node_path.resolve)(workspaceDir);
		for (let i = 0; i < 24; i += 1) {
			const gitEntry = (0, node_path.join)(cur, ".git");
			if ((0, node_fs.existsSync)(gitEntry)) {
				if ((0, node_fs.statSync)(gitEntry).isFile()) {
					const match = /^gitdir:\s*(.+)$/m.exec((0, node_fs.readFileSync)(gitEntry, "utf8"));
					if (match?.[1]) {
						const gitDir = (0, node_path.resolve)(cur, match[1].trim());
						const commonPath = (0, node_path.join)(gitDir, "commondir");
						if ((0, node_fs.existsSync)(commonPath)) {
							const commonDir = (0, node_path.resolve)(gitDir, (0, node_fs.readFileSync)(commonPath, "utf8").trim());
							if ((0, node_path.basename)(commonDir) === ".git") return (0, node_path.dirname)(commonDir);
						}
					}
				}
				return cur;
			}
			const parent = (0, node_path.dirname)(cur);
			if (parent === cur) break;
			cur = parent;
		}
	} catch {}
	return workspaceDir;
}
function looksLikeDeepworkRoot(dir) {
	try {
		return (0, node_fs.readdirSync)(dir, { withFileTypes: true }).some((entry) => entry.isDirectory() && ((0, node_fs.existsSync)((0, node_path.join)(dir, entry.name, "plan.json")) || (0, node_fs.existsSync)((0, node_path.join)(dir, entry.name, "journal.ndjson"))));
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
	const resolvedInput = (0, node_path.resolve)(input);
	if ((0, node_path.basename)(resolvedInput) === "deepwork" && (0, node_path.basename)((0, node_path.dirname)(resolvedInput)) === ".pantheon") return input;
	const local = (0, node_path.join)(input, ".pantheon", "deepwork");
	if ((0, node_fs.existsSync)(local)) return local;
	const sharedRoot = resolveSharedDeepworkRoot(input);
	if ((0, node_path.resolve)(sharedRoot) !== (0, node_path.resolve)(input)) {
		const shared = (0, node_path.join)(sharedRoot, ".pantheon", "deepwork");
		if ((0, node_fs.existsSync)(shared)) return shared;
	}
	if (looksLikeDeepworkRoot(input)) return input;
	return local;
}
function resolveJournalPath(planDir) {
	const input = String(planDir ?? "").trim();
	if (!input) return "";
	if ((0, node_path.basename)(input) === "journal.ndjson") return input;
	try {
		if ((0, node_fs.existsSync)(input) && (0, node_fs.statSync)(input).isFile()) return input;
	} catch {}
	return (0, node_path.join)(input, "journal.ndjson");
}
/**
* Bounded tail read: at most the last {@link DEEPWORK_JOURNAL_TAIL_BYTES}
* bytes of the file. When the window starts mid-file its first (partial)
* line is dropped — it is a window artefact, not a corrupt line. Throws
* only on non-ENOENT errors; callers map those to the corrupt state.
*/
function readJournalTailText(journalPath) {
	const size = (0, node_fs.statSync)(journalPath).size;
	if (size <= 262144) return (0, node_fs.readFileSync)(journalPath, "utf8");
	const fd = (0, node_fs.openSync)(journalPath, "r");
	try {
		const buffer = Buffer.alloc(DEEPWORK_JOURNAL_TAIL_BYTES);
		const start = size - DEEPWORK_JOURNAL_TAIL_BYTES;
		const read = (0, node_fs.readSync)(fd, buffer, 0, DEEPWORK_JOURNAL_TAIL_BYTES, start);
		const text = buffer.subarray(0, read).toString("utf8");
		const firstNewline = text.indexOf("\n");
		return firstNewline >= 0 ? text.slice(firstNewline + 1) : "";
	} finally {
		(0, node_fs.closeSync)(fd);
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
	if (!journalPath || !(0, node_fs.existsSync)(journalPath)) return {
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
	const planDir = (0, node_path.join)(root, slugDir);
	const journal = readDeepworkJournal(planDir, Math.max(journalTailLimit, 1));
	const journalTail = journalTailLimit === 0 ? [] : journal.events.slice(-journalTailLimit);
	const updatedFromJournal = journal.events[journal.events.length - 1]?.timestamp ?? "";
	const planPath = (0, node_path.join)(planDir, "plan.json");
	if (!(0, node_fs.existsSync)(planPath)) return emptyPlanEntry(slugDir, "empty", journalTail, updatedFromJournal);
	let parsed;
	try {
		parsed = JSON.parse((0, node_fs.readFileSync)(planPath, "utf8"));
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
	if (!root || !(0, node_fs.existsSync)(root)) return emptyDeepworkPlansLoad();
	let slugDirs;
	try {
		slugDirs = (0, node_fs.readdirSync)(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name).sort((a, b) => a.localeCompare(b));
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
//#endregion
//#region src/cockpit-state.ts
/**
* cockpit-state.ts — Pure selectors, Gantt renderers, Work Map topology, and
* Gate Matrix aggregation for the TUI Mission Control Cockpit (`Overview`,
* `Swarm`, `Flightdeck`).
*/
/**
* One-line Best-of-N summary (pure). Only fields the ledger recorded are
* shown: a missing winner renders `winner=none` (failed election), never
* an invented candidate; the receipt is shortened to its first 8 chars.
*/
function formatBestOfNOutcome(outcome) {
	return [
		`winner=${outcome.winnerStepKey ?? "none"}`,
		`candidates=${outcome.candidateCount}`,
		outcome.receiptHash ? `receipt=${outcome.receiptHash.slice(0, 8)}` : void 0,
		outcome.reason ? `reason=${outcome.reason}` : void 0,
		outcome.status ? `status=${outcome.status}` : void 0
	].filter(Boolean).join(" ");
}
function formatGanttBar(startMs, endMs, minMs, maxMs, width = 24) {
	const span = Math.max(1, maxMs - minMs);
	const s = Math.max(0, Math.min(width - 1, Math.floor((startMs - minMs) / span * width)));
	const e = Math.max(s + 1, Math.min(width, Math.ceil((endMs - minMs) / span * width)));
	const cells = [];
	for (let i = 0; i < width; i += 1) cells.push(i >= s && i < e ? "█" : "░");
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
function formatTimelineAxis(spanSec, width = 24, startLabel = "0s", endLabel) {
	const end = endLabel ?? formatCockpitDuration(spanSec);
	const fill = Math.max(1, width - [...startLabel].length - 2 - [...end].length);
	return `${startLabel} ${"─".repeat(fill)} ${end}`;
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
function formatGateMatrixGlyphs(allowed, approved, waiting, blocked) {
	const cap = (n, ch) => ch.repeat(Math.min(12, Math.max(0, n)));
	const parts = [
		cap(allowed, "■"),
		cap(approved, "▣"),
		cap(waiting, "□"),
		cap(blocked, "✗")
	].filter(Boolean);
	return parts.length > 0 ? parts.join(" ") : "■";
}
function renderWorkMapLines(counts) {
	const subs = String(counts.subagents).padStart(2, " ");
	const arts = String(counts.artifacts).padStart(2, " ");
	const stps = `${counts.stepsDone}/${counts.stepsTotal}`;
	if (counts.isPt) return [
		`  [Você] ───── [Zeus] ───── [Equipe (${subs})]`,
		`                 │                 │`,
		`  [Docs/Planos ${arts}] ─┼─ [Etapas ${stps}] ─ [Revisão & Segurança]`,
		`                 │`,
		`  [Memória] ─────┴─ [Verificação de Código (LSP/AST)]`
	];
	return [
		`  [You] ────── [Zeus] ────── [Team (${subs})]`,
		`                 │                 │`,
		`  [Docs/Plans ${arts}] ─┼─ [Task Steps ${stps}] ─ [Review & Safety]`,
		`                 │`,
		`  [Memory] ─────┴─ [Code Checks (LSP/AST)]`
	];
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
/**
* Extract a Best-of-N outcome from a step record when one was persisted.
* The server `runBestOfN` outcome (best-of-n.ts) is not written onto step
* records today, so this accepts the canonical outcome shape under
* `bestOfN` / `bestOfNOutcome` / `best_of_n` / `bestOfNResult` when a
* future writer stores it, and returns `undefined` otherwise — no winner
* or receipt is ever derived from unrelated step fields.
*/
function extractBestOfNOutcome(step) {
	let source;
	for (const key of [
		"bestOfN",
		"bestOfNOutcome",
		"best_of_n",
		"bestOfNResult"
	]) if (isRecordValue(step[key])) {
		source = step[key];
		break;
	}
	if (!source) return {};
	const candidates = Array.isArray(source.candidates) ? source.candidates.filter(isRecordValue) : [];
	const winner = isRecordValue(source.winner) ? source.winner : void 0;
	const winnerStepKey = typeof winner?.stepKey === "string" && winner.stepKey || typeof source.winner === "string" && source.winner || candidates.find((c) => c.elected === true && typeof c.stepKey === "string")?.stepKey || void 0;
	const winnerCandidate = candidates.find((c) => c.elected === true) ?? (winnerStepKey ? candidates.find((c) => c.stepKey === winnerStepKey) : void 0);
	const receiptHash = (winnerCandidate && typeof winnerCandidate.receiptHash === "string" ? winnerCandidate.receiptHash : void 0) ?? (winnerCandidate && typeof winnerCandidate.receiptId === "string" ? winnerCandidate.receiptId : void 0);
	const declaredCount = typeof source.candidateCount === "number" && Number.isFinite(source.candidateCount) ? Math.max(0, Math.trunc(source.candidateCount)) : void 0;
	return { bestOfN: {
		...typeof source.status === "string" && source.status ? { status: source.status } : {},
		...typeof source.reason === "string" && source.reason ? { reason: source.reason } : {},
		...typeof winnerStepKey === "string" && winnerStepKey ? { winnerStepKey } : {},
		...typeof winner?.branch === "string" && winner.branch ? { winnerBranch: winner.branch } : {},
		...typeof winner?.diffHash === "string" && winner.diffHash ? { winnerDiffHash: winner.diffHash } : {},
		candidateCount: candidates.length > 0 ? candidates.length : declaredCount ?? 0,
		...receiptHash ? { receiptHash } : {}
	} };
}
function loadStepEntries(workspaceDir) {
	const ledgerPath = (0, node_path.join)(workspaceDir, ".pantheon", "ledger", "step-ledger.json");
	if (!(0, node_fs.existsSync)(ledgerPath)) return {
		entries: [],
		corrupt: false
	};
	try {
		const parsed = JSON.parse((0, node_fs.readFileSync)(ledgerPath, "utf8"));
		return {
			entries: Object.values(parsed.steps ?? {}).map((s) => ({
				stepKey: String(s.stepKey ?? ""),
				objective: String(s.objective ?? ""),
				agent: String(s.agent ?? "specialist"),
				state: String(s.state ?? "pending"),
				...typeof s.taskType === "string" ? { taskType: s.taskType } : {},
				...extractBestOfNOutcome(s),
				mutatedCount: Array.isArray(s.mutatedFiles) ? s.mutatedFiles.length : 0,
				...typeof s.hops === "number" && Number.isFinite(s.hops) && s.hops >= 0 ? { hops: s.hops } : {},
				...typeof s.tokensIn === "number" || s.tokensIn === null ? { tokensIn: s.tokensIn } : {},
				...typeof s.tokensOut === "number" || s.tokensOut === null ? { tokensOut: s.tokensOut } : {},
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
		let cur = (0, node_path.resolve)(workspaceDir);
		for (let i = 0; i < 10; i += 1) {
			const gitEntry = (0, node_path.join)(cur, ".git");
			if ((0, node_fs.existsSync)(gitEntry)) {
				const statText = (0, node_fs.readFileSync)(gitEntry, "utf8");
				const gitDirMatch = /^gitdir:\s*(.+)$/m.exec(statText);
				if (gitDirMatch?.[1]) {
					const gitDir = (0, node_path.resolve)(cur, gitDirMatch[1].trim());
					const commonPath = (0, node_path.join)(gitDir, "commondir");
					if ((0, node_fs.existsSync)(commonPath)) {
						const commonDir = (0, node_path.resolve)(gitDir, (0, node_fs.readFileSync)(commonPath, "utf8").trim());
						if (commonDir.endsWith(`${node_path.sep}.git`)) return (0, node_path.dirname)(commonDir);
					}
				}
				return cur;
			}
			const parent = (0, node_path.dirname)(cur);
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
		const filePath = (0, node_path.join)(root, ".pantheon", "board", "messages.ndjson");
		if (!(0, node_fs.existsSync)(filePath)) return [];
		const lines = (0, node_fs.readFileSync)(filePath, "utf8").split(/\r?\n/).filter(Boolean);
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
		return {
			verdict,
			summary,
			agent: ev.agent,
			timestamp: ev.timestamp,
			severity: ev.severity,
			...findings.length > 0 ? { findings } : {},
			...lensBreakdown.length > 0 ? { lensBreakdown } : {}
		};
	});
}
/**
* Decision convention written by counsel receipt callers
* (`issueCounselReceipt` input `decision: 'counsel-tier:<tier>'`,
* counsel-tiers.ts:305; persisted via `PolicyGate.recordJevReceipt`, which
* hardcodes `kind: 'policy-decision'` — so the prefix is the ONLY reliable
* counsel marker on the persisted record).
*/
const COUNSEL_DECISION_PREFIX = "counsel-tier:";
function isCounselDecisionReceipt(entry) {
	return entry.decision.startsWith(COUNSEL_DECISION_PREFIX);
}
/** `counsel-tier:1` → `tier 1`; missing/`null` tier (ask-first) → `ask-first`. */
function counselTierLabel(decision) {
	const suffix = decision.slice(13).trim();
	return suffix === "" || suffix === "null" ? "ask-first" : `tier ${suffix}`;
}
/**
* Filter loaded policy decisions to counsel receipts. Input is the reader's
* loaded window (oldest-first, capped by the approvals reader); output is
* newest-first, capped at `limit`, with the pre-cap filtered total.
*/
function projectCounselReceipts(decisions, limit = 5) {
	const cap = Math.max(0, Math.min(50, Math.trunc(Number.isFinite(limit) ? limit : 5)));
	const filtered = decisions.filter(isCounselDecisionReceipt);
	return {
		entries: [...filtered].slice(-cap).reverse().map((d) => ({
			decision: d.decision,
			tierLabel: counselTierLabel(d.decision),
			policyVersion: d.policyVersion,
			sessionID: d.sessionID,
			verdict: d.verdict,
			hashValid: d.hashValid,
			ts: d.ts
		})),
		total: filtered.length
	};
}
/**
* Exact counsel-lifecycle board patterns from the server
* `counselBoardRecords` (teamwork-orchestration.ts): swarm channel only,
* tag-checked (`note`/`consensus`/`alert`), summary prefix-matched.
* Anything else is not claimed as teamwork — no fabricated taxonomy.
*/
function isTeamworkCounselBoardMessage(message) {
	if (message.channel !== "swarm") return false;
	const body = message.body.trim();
	if (message.tag === "note") return body.startsWith("[note] CounselorInvited") || body.startsWith("[note] VoteCast") || body.startsWith("[note] counsel event");
	if (message.tag === "consensus") return body.startsWith("[consensus] QuorumReached");
	if (message.tag === "alert") return body.startsWith("[alert] Escalated");
	return false;
}
function summarizeTeamworkBoardMessages(messages) {
	const byTag = {};
	let count = 0;
	for (const message of messages) {
		if (!isTeamworkCounselBoardMessage(message)) continue;
		const tag = message.tag;
		byTag[tag] = (byTag[tag] ?? 0) + 1;
		count += 1;
	}
	return {
		boardMessageCount: count,
		byTag
	};
}
/** Build the snapshot audit projection (read-only; see CockpitAuditProjection). */
function buildCockpitAuditProjection(input) {
	const now = Number.isFinite(input.now) ? input.now : Date.now();
	const approvals = readApprovalCheckpoints(input.workspaceDir, { now });
	const decisions = readPolicyDecisions(input.workspaceDir);
	const counsel = projectCounselReceipts(decisions.decisions);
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
		verdictsRecent: buildReviewVerdictEntries(input.events, COCKPIT_AUDIT_RECENT_LIMIT),
		designEvidence: {
			state: "empty",
			recordedRuns: 0
		},
		counselRecent: counsel.entries,
		counselTotal: counsel.total,
		...input.boardMessages !== void 0 ? { teamwork: summarizeTeamworkBoardMessages(input.boardMessages) } : {}
	};
}
function loadPersistedCockpitEvents(workspaceDir) {
	try {
		const root = resolveSharedTelemetryRoot(workspaceDir);
		const filePath = (0, node_path.join)(root, ".pantheon", "telemetry", "cockpit-events.ndjson");
		if (!(0, node_fs.existsSync)(filePath)) return [];
		const lines = (0, node_fs.readFileSync)(filePath, "utf8").split(/\r?\n/).filter(Boolean);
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
					})()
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
		const filePath = (0, node_path.join)(root, ".pantheon", "telemetry", "waterfall.jsonl");
		if (!(0, node_fs.existsSync)(filePath)) return empty;
		const lines = (0, node_fs.readFileSync)(filePath, "utf8").split(/\r?\n/).filter((line) => line.trim().length > 0);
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
function probeWorkspaceSurfaces(opts) {
	const isPt = Boolean(opts.isPt);
	const dir = opts.workspaceDir.trim();
	const dirExists = dir !== "" && (0, node_fs.existsSync)(dir);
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
		].some((rel) => (0, node_fs.existsSync)((0, node_path.join)(dir, rel)));
		const hasPantheonDir = (0, node_fs.existsSync)((0, node_path.join)(dir, ".pantheon"));
		toolsStatus = localizeState(hasToolsConfig || hasPantheonDir ? opts.hasLiveActivity ? "active" : "ready" : "idle");
		const sharedRoot = resolveSharedTelemetryRoot(dir);
		const hasMemoryDb = (0, node_fs.existsSync)((0, node_path.join)(dir, ".pantheon", "memory", "memory.db")) || sharedRoot !== "" && (0, node_fs.existsSync)((0, node_path.join)(sharedRoot, ".pantheon", "memory", "memory.db"));
		const hasMemoryDir = (0, node_fs.existsSync)((0, node_path.join)(dir, ".pantheon", "memory"));
		const hasGit = (0, node_fs.existsSync)((0, node_path.join)(dir, ".git"));
		memoryWorktreeStatus = localizeState(hasMemoryDb && hasGit ? "active" : hasMemoryDb || hasMemoryDir || hasGit ? "ready" : "idle");
		const hasLspMarker = [
			"tsconfig.json",
			"package.json",
			"pyproject.toml",
			"Cargo.toml",
			"go.mod"
		].some((rel) => (0, node_fs.existsSync)((0, node_path.join)(dir, rel)));
		const hasGuardrailConfig = [
			"biome.json",
			"biome.jsonc",
			"ruff.toml",
			".eslintrc.json",
			".eslintrc.js",
			".eslintrc.cjs",
			"pantheon.json"
		].some((rel) => (0, node_fs.existsSync)((0, node_path.join)(dir, rel))) || (0, node_fs.existsSync)((0, node_path.join)(dir, ".pantheon", "ledger", "step-ledger.json"));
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
	const ctxTokens = Math.max(0, input.contextTokens ?? 0);
	const ctxWindow = Math.max(1, input.contextWindow ?? 2e5);
	const ctxPct = Math.min(100, Math.round(ctxTokens / ctxWindow * 100));
	const filled = Math.min(20, Math.round(ctxPct / 100 * 20));
	const gauge = `[${"█".repeat(filled)}${"░".repeat(20 - filled)}] ${ctxPct}%`;
	const artifacts = input.workspaceDir ? scanPantheonArtifacts(input.workspaceDir) : [];
	const deepwork = input.workspaceDir ? listDeepworkPlans(input.workspaceDir) : emptyDeepworkPlansLoad();
	const waterfall = input.workspaceDir ? loadWaterfallProjection(input.workspaceDir) : {
		state: "empty",
		spans: [],
		corruptLines: 0,
		scannedLines: 0
	};
	const stepLedger = input.workspaceDir ? loadStepEntries(input.workspaceDir) : {
		entries: [],
		corrupt: false
	};
	const steps = stepLedger.entries;
	const stepsDone = steps.filter((s) => s.state === "done").length;
	const runningCount = input.children.filter((c) => c.status === "running").length;
	const completedCount = input.children.filter((c) => c.status === "completed").length;
	const failedCount = input.children.filter((c) => c.status === "failed" || c.status === "interrupted").length;
	const childCost = input.children.reduce((acc, c) => acc + c.cost, 0);
	const now = Number.isFinite(input.now) ? input.now : Date.now();
	const endOf = (c) => c.status === "running" ? Math.max(c.updatedAt, now) : c.updatedAt;
	const minMs = input.children.reduce((m, c) => Math.min(m, c.startedAt), Infinity);
	const maxMs = input.children.reduce((m, c) => Math.max(m, endOf(c)), 0);
	const safeMin = Number.isFinite(minMs) ? minMs : 0;
	const safeMax = maxMs > safeMin ? maxMs : safeMin + 1e3;
	const windowed = safeMax - safeMin > SWARM_TIMELINE_WINDOW_MS;
	const winMin = windowed ? safeMax - SWARM_TIMELINE_WINDOW_MS : safeMin;
	const swarmRows = input.children.map((c) => ({
		...c,
		durationSec: Math.max(0, Math.round((endOf(c) - c.startedAt) / 100) / 10),
		ganttBar: formatGanttBar(Math.max(c.startedAt, winMin), Math.max(Math.max(c.startedAt, winMin) + 1, endOf(c)), winMin, safeMax),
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
	const allowed = stepsDone + events.filter((e) => e.severity === "ok").length + completedCount;
	const approved = steps.filter((s) => Boolean(s.receiptId)).length;
	const waiting = steps.filter((s) => s.state === "in_progress" || s.state === "pending").length + runningCount;
	const blocked = steps.filter((s) => s.state === "blocked" || s.state === "rolled_back").length + events.filter((e) => e.severity === "error").length + failedCount;
	const velocityBlocks = input.children.length > 0 ? input.children.slice(0, 14).map((c) => c.tokens > 2e4 ? "█" : c.tokens > 1e4 ? "▆" : c.tokens > 3e3 ? "▄" : "▂").join("") : "";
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
			workMap: renderWorkMapLines({
				subagents: input.children.length,
				artifacts: artifacts.length,
				stepsDone,
				stepsTotal: steps.length,
				isPt
			}),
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
			timelineAxis: formatTimelineAxis((safeMax - winMin) / 1e3, 24, windowed ? "-30m" : "0s", windowed ? "now" : void 0),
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
			allowed,
			approved,
			waiting,
			blocked,
			gateGlyphs: formatGateMatrixGlyphs(allowed, approved, waiting, blocked),
			gateSummary: isPt ? `${allowed} permitidos · ${approved} recibos · ${waiting} ativos · ${blocked} bloqueados` : `${allowed} allowed · ${approved} receipts · ${waiting} active · ${blocked} blocked`,
			steps,
			stepsCorrupt: stepLedger.corrupt,
			logs: events,
			waterfall
		}
	};
}
const TIDY_DAG_IGNORED_AGENTS = /* @__PURE__ */ new Set([
	"user",
	"pantheon",
	"ledger",
	"all",
	"unknown"
]);
const STALE_DAG_RUNNING_MS = 3e5;
const PROBE_SLUG_RE = /^(?:win-val-|probe-|diag-|smoke-)/i;
const CANONICAL_AGENTS = /* @__PURE__ */ new Set([
	"zeus",
	"athena",
	"hermes",
	"apollo",
	"themis",
	"hephaestus",
	"iris",
	"prometheus"
]);
const CANONICAL_ROLE_SUMMARIES = {
	zeus: "Orchestration & synthesis",
	athena: "Architecture & planning",
	hermes: "Implementation & refactoring",
	apollo: "Investigation & diagnostics",
	themis: "Verification & quality gate",
	hephaestus: "Build, tooling & infra",
	iris: "Memory bank & ADRs",
	prometheus: "Prompt & skill design"
};
function isProbeSlug(raw) {
	return Boolean(raw && PROBE_SLUG_RE.test(raw.trim()));
}
function normalizeDagAgentId(raw) {
	if (!raw) return null;
	const cleaned = raw.trim().replace(/^@+/, "");
	if (!cleaned || TIDY_DAG_IGNORED_AGENTS.has(cleaned.toLowerCase())) return null;
	return cleaned;
}
function clipPreview(raw, max = 80) {
	const clean = raw?.replace(/\s+/g, " ").trim();
	if (!clean) return void 0;
	return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
function statusFromString(raw) {
	if (!raw) return void 0;
	const s = raw.trim().toLowerCase();
	if (s === "running" || s === "active" || s === "working" || s === "in_progress") return "running";
	if (s === "done" || s === "completed" || s === "approve" || s === "approved") return "done";
	if (s === "blocked" || s === "failed" || s === "error" || s === "block" || s === "stuck") return "blocked";
}
function mergeDagStatus(prev, next) {
	if (!next) return prev ?? "idle";
	if (prev === "root") return "root";
	if (next === "blocked" || prev === "blocked") return "blocked";
	if (next === "running" || prev === "running") return "running";
	if (next === "done" || prev === "done") return "done";
	return next;
}
/**
* Computes a non-overlapping multi-level tidy tree layout rooted at `zeus`.
* Uses bottom-up subtree width measurement (Reingold-Tilford style) with cycle protection.
*/
function computeTidyDagLayout(input) {
	const nodeWidth = input.nodeWidth ?? 132;
	const nodeHeight = input.nodeHeight ?? 44;
	const siblingSpacing = input.siblingSpacing ?? 16;
	const levelSpacing = input.levelSpacing ?? 48;
	const padX = 16;
	const padY = 12;
	const now = Number.isFinite(input.now) ? input.now : Date.now();
	const parentOf = /* @__PURE__ */ new Map();
	const statusOf = /* @__PURE__ */ new Map([["zeus", "root"]]);
	const kindOf = /* @__PURE__ */ new Map([["zeus", "agent"]]);
	const previewOf = /* @__PURE__ */ new Map();
	const hasActiveJobRunning = /* @__PURE__ */ new Set();
	const hasDoneRecord = /* @__PURE__ */ new Set();
	const latestRunningEvTs = /* @__PURE__ */ new Map();
	const setKind = (id, kind) => {
		const existing = kindOf.get(id);
		if (!existing || existing === "step" || existing === "worker" && kind === "agent") kindOf.set(id, kind);
	};
	const setPreview = (id, raw, overwrite = false) => {
		const clipped = clipPreview(raw);
		if (!clipped) return;
		if (overwrite || !previewOf.has(id)) previewOf.set(id, clipped);
	};
	const wouldCreateCycle = (childId, candidateParentId) => {
		let cur = candidateParentId;
		const visited = /* @__PURE__ */ new Set([childId]);
		while (cur) {
			if (visited.has(cur)) return true;
			visited.add(cur);
			cur = parentOf.get(cur);
		}
		return false;
	};
	const linkNode = (parentRaw, childRaw, status, nodeKind) => {
		const child = normalizeDagAgentId(childRaw);
		if (!child || isProbeSlug(child)) return;
		if (status) statusOf.set(child, mergeDagStatus(statusOf.get(child), status));
		setKind(child, nodeKind ?? "agent");
		if (child === "zeus") return;
		const parentCandidate = normalizeDagAgentId(parentRaw);
		const parent = parentCandidate && !isProbeSlug(parentCandidate) ? parentCandidate : "zeus";
		if (parent === child) return;
		const existing = parentOf.get(child);
		if (!existing || existing === "zeus" && parent !== "zeus") {
			if (!wouldCreateCycle(child, parent)) parentOf.set(child, parent);
			else if (!existing) parentOf.set(child, "zeus");
		}
		if (!statusOf.has(child)) statusOf.set(child, "idle");
	};
	for (const ev of input.events ?? []) {
		const kind = (ev.kind ?? ev.type ?? "").trim();
		const st = statusFromString(ev.status) ?? (kind === "subagent:start" ? "running" : kind === "subagent:stop" ? "done" : void 0);
		const evTs = typeof ev.timestamp === "number" && Number.isFinite(ev.timestamp) ? ev.timestamp : void 0;
		let targetNode;
		if (kind === "ephemeral:worker") {
			const roleId = normalizeDagAgentId(ev.role);
			const agentId = normalizeDagAgentId(ev.agent);
			const stepId = normalizeDagAgentId(ev.stepKey);
			const parent = ev.baseAgent || ev.parentAgent || "zeus";
			if (roleId && !isProbeSlug(roleId)) {
				targetNode = roleId;
				linkNode(parent, roleId, st, CANONICAL_AGENTS.has(roleId.toLowerCase()) ? "agent" : "worker");
			} else if (agentId && !isProbeSlug(agentId)) {
				targetNode = agentId;
				linkNode(parent, agentId, st, "agent");
			} else if (stepId && !isProbeSlug(stepId)) {
				targetNode = stepId;
				linkNode(parent, stepId, st, "step");
			}
		} else if (ev.parentAgent && ev.agent) {
			if (!isProbeSlug(ev.agent)) {
				targetNode = normalizeDagAgentId(ev.agent) ?? void 0;
				linkNode(ev.parentAgent, ev.agent, st, "agent");
			}
		} else if (ev.agent) {
			if (!isProbeSlug(ev.agent)) {
				targetNode = normalizeDagAgentId(ev.agent) ?? void 0;
				linkNode("zeus", ev.agent, st, "agent");
			}
		}
		if (targetNode) {
			if (st === "done") hasDoneRecord.add(targetNode);
			if (st === "running" && evTs !== void 0) {
				if (evTs > (latestRunningEvTs.get(targetNode) ?? 0)) latestRunningEvTs.set(targetNode, evTs);
			}
			setPreview(targetNode, ev.detail || ev.stepKey);
		}
	}
	const seqSender = /* @__PURE__ */ new Map();
	for (const m of input.messages ?? []) {
		const sender = normalizeDagAgentId(m.from);
		if (sender && !isProbeSlug(sender)) seqSender.set(m.seq, sender);
	}
	for (const m of input.messages ?? []) {
		const from = normalizeDagAgentId(m.from);
		const tagStatus = statusFromString(m.tag);
		if (from && !isProbeSlug(from)) {
			if (m.replyToSeq !== void 0) {
				const origSender = seqSender.get(m.replyToSeq);
				if (origSender && origSender !== from) linkNode(origSender, from, tagStatus);
				else linkNode("zeus", from, tagStatus);
			} else linkNode("zeus", from, tagStatus);
		}
		for (const target of m.mentions ?? []) {
			const targetId = normalizeDagAgentId(target);
			if (!targetId || isProbeSlug(targetId)) continue;
			linkNode(from && !isProbeSlug(from) ? from : "zeus", targetId, tagStatus);
		}
	}
	for (const st of input.steps ?? []) {
		const agentId = normalizeDagAgentId(st.agent);
		if (agentId && !isProbeSlug(agentId)) setPreview(agentId, st.objective || st.stepKey);
	}
	for (const job of input.activeJobs ?? []) {
		const jobAgent = normalizeDagAgentId(job.agent);
		if (!jobAgent || isProbeSlug(jobAgent)) continue;
		const jobStatus = statusFromString(job.status);
		const jobFresh = job.updatedAt === void 0 || !Number.isFinite(job.updatedAt) || now - job.updatedAt <= STALE_DAG_RUNNING_MS;
		if (jobStatus === "running" && jobFresh) hasActiveJobRunning.add(jobAgent);
		else if (jobStatus === "done") hasDoneRecord.add(jobAgent);
		linkNode("zeus", jobAgent, jobStatus === "running" && !jobFresh ? "idle" : jobStatus);
		setPreview(jobAgent, job.title, jobStatus === "running");
	}
	for (const [id, st] of statusOf.entries()) {
		if (st !== "running") continue;
		if (hasActiveJobRunning.has(id)) continue;
		if (input.activeJobs !== void 0) statusOf.set(id, hasDoneRecord.has(id) ? "done" : "idle");
		else if (hasDoneRecord.has(id)) statusOf.set(id, "done");
		else {
			const lastTs = latestRunningEvTs.get(id);
			if (lastTs !== void 0 && now - lastTs > STALE_DAG_RUNNING_MS) statusOf.set(id, "idle");
		}
	}
	for (const p of [...parentOf.values()]) if (p !== "zeus" && !parentOf.has(p)) {
		if (!wouldCreateCycle(p, "zeus")) parentOf.set(p, "zeus");
		if (!statusOf.has(p)) statusOf.set(p, "idle");
	}
	const childrenMap = /* @__PURE__ */ new Map();
	for (const [child, parent] of parentOf.entries()) {
		const list = childrenMap.get(parent);
		if (list) list.push(child);
		else childrenMap.set(parent, [child]);
	}
	const measureVisited = /* @__PURE__ */ new Set();
	const measure = (id) => {
		measureVisited.add(id);
		const rawChildren = childrenMap.get(id) ?? [];
		const measuredChildren = [];
		for (const childId of rawChildren) if (!measureVisited.has(childId)) measuredChildren.push(measure(childId));
		const childrenWidth = measuredChildren.reduce((sum, c) => sum + c.subtreeWidth, 0) + Math.max(0, measuredChildren.length - 1) * siblingSpacing;
		return {
			id,
			children: measuredChildren,
			subtreeWidth: Math.max(nodeWidth, childrenWidth),
			childrenWidth
		};
	};
	const rootMeasured = measure("zeus");
	const nodes = [];
	const nodeById = /* @__PURE__ */ new Map();
	let maxDepth = 0;
	const assign = (m, leftX, depth, parentId) => {
		if (depth > maxDepth) maxDepth = depth;
		const y = padY + depth * (nodeHeight + levelSpacing);
		let x = leftX + (m.subtreeWidth - nodeWidth) / 2;
		if (m.children.length > 0) {
			let cursorX = leftX + (m.subtreeWidth - m.childrenWidth) / 2;
			for (const child of m.children) {
				assign(child, cursorX, depth + 1, m.id);
				cursorX += child.subtreeWidth + siblingSpacing;
			}
			const firstChildId = m.children[0]?.id;
			const lastChildId = m.children[m.children.length - 1]?.id;
			const firstChild = firstChildId ? nodeById.get(firstChildId) : void 0;
			const lastChild = lastChildId ? nodeById.get(lastChildId) : void 0;
			if (firstChild && lastChild) x = (firstChild.x + nodeWidth / 2 + (lastChild.x + nodeWidth / 2)) / 2 - nodeWidth / 2;
		}
		const taskPreview = previewOf.get(m.id) ?? CANONICAL_ROLE_SUMMARIES[m.id.toLowerCase()];
		const node = {
			id: m.id,
			label: m.id === "zeus" ? "zeus (root)" : m.id,
			parentId,
			depth,
			status: statusOf.get(m.id) ?? "idle",
			nodeKind: kindOf.get(m.id) ?? "agent",
			...taskPreview ? { taskPreview } : {},
			x,
			y,
			width: nodeWidth,
			height: nodeHeight
		};
		nodes.push(node);
		nodeById.set(m.id, node);
	};
	assign(rootMeasured, padX, 0, null);
	const edges = [];
	for (const node of nodes) {
		if (!node.parentId) continue;
		const parent = nodeById.get(node.parentId);
		if (!parent) continue;
		edges.push({
			fromId: parent.id,
			toId: node.id,
			x1: parent.x + nodeWidth / 2,
			y1: parent.y + nodeHeight,
			x2: node.x + nodeWidth / 2,
			y2: node.y,
			status: node.status
		});
	}
	return {
		nodes,
		edges,
		width: Math.max(320, Math.ceil(rootMeasured.subtreeWidth + 32)),
		height: Math.max(160, Math.ceil((maxDepth + 1) * nodeHeight + maxDepth * levelSpacing + 24))
	};
}
function toRadialTree(input) {
	if ("nodes" in input) {
		const map = /* @__PURE__ */ new Map();
		for (const n of input.nodes) map.set(n.id, {
			id: n.id,
			label: n.label,
			parentId: n.parentId,
			depth: n.depth,
			status: n.status,
			...n.nodeKind ? { nodeKind: n.nodeKind } : {},
			...n.taskPreview ? { taskPreview: n.taskPreview } : {},
			children: [],
			leafCount: 1
		});
		let root;
		for (const n of input.nodes) {
			const node = map.get(n.id);
			if (!node) continue;
			if (n.parentId && map.has(n.parentId)) map.get(n.parentId)?.children.push(node);
			else if (n.id === "zeus" || !root) root = node;
		}
		const resolvedRoot = root ?? {
			id: "zeus",
			label: "zeus (root)",
			parentId: null,
			depth: 0,
			status: "root",
			children: [],
			leafCount: 1
		};
		const computeLeaves = (node, depth) => {
			node.depth = depth;
			if (node.children.length === 0) {
				node.leafCount = 1;
				return 1;
			}
			let sum = 0;
			for (const c of node.children) sum += computeLeaves(c, depth + 1);
			node.leafCount = Math.max(1, sum);
			return node.leafCount;
		};
		computeLeaves(resolvedRoot, 0);
		return resolvedRoot;
	}
	const cloneNode = (n, depth) => {
		const children = (n.children ?? []).map((c) => cloneNode(c, depth + 1));
		const leafCount = children.length === 0 ? 1 : children.reduce((sum, c) => sum + c.leafCount, 0);
		return {
			id: n.id,
			label: n.label,
			parentId: n.parentId,
			depth,
			status: n.status,
			...n.nodeKind ? { nodeKind: n.nodeKind } : {},
			...n.taskPreview ? { taskPreview: n.taskPreview } : {},
			children,
			leafCount: Math.max(1, leafCount)
		};
	};
	return cloneNode(input, 0);
}
/**
* Computes a coordinator-centered radial hub layout where `zeus` sits at the center
* and Level-1+ subtrees fan out in proportional angular sectors without overlapping.
*/
function computeRadialHubLayout(rootOrLayout, options) {
	const nodeWidth = options?.nodeWidth ?? 132;
	const nodeHeight = options?.nodeHeight ?? 44;
	const innerRadius = options?.innerRadius ?? 170;
	const ringStep = options?.ringStep ?? 145;
	const tree = toRadialTree(rootOrLayout);
	const minRadiusForRing = Math.max(1, tree.leafCount) * (nodeWidth + 24) / (2 * Math.PI);
	const placed = [];
	const nodeById = /* @__PURE__ */ new Map();
	const placeNode = (item, startAngle, endAngle, cx, cy) => {
		const midAngle = (startAngle + endAngle) / 2;
		const radius = item.depth === 0 ? 0 : Math.max(innerRadius + (item.depth - 1) * ringStep, minRadiusForRing * (item.depth * .65));
		const x = cx + Math.cos(midAngle) * radius - nodeWidth / 2;
		const y = cy + Math.sin(midAngle) * radius - nodeHeight / 2;
		const dagNode = {
			id: item.id,
			label: item.label,
			parentId: item.parentId,
			depth: item.depth,
			status: item.status,
			...item.nodeKind ? { nodeKind: item.nodeKind } : {},
			...item.taskPreview ? { taskPreview: item.taskPreview } : {},
			x,
			y,
			width: nodeWidth,
			height: nodeHeight
		};
		placed.push({
			node: dagNode,
			angle: midAngle,
			radius
		});
		nodeById.set(dagNode.id, dagNode);
		if (item.children.length === 0) return;
		const span = endAngle - startAngle;
		let cursor = startAngle;
		for (const child of item.children) {
			const childSpan = span * (child.leafCount / item.leafCount);
			placeNode(child, cursor, cursor + childSpan, cx, cy);
			cursor += childSpan;
		}
	};
	placeNode(tree, -Math.PI / 2, 3 * Math.PI / 2, 0, 0);
	const margin = 12;
	for (let pass = 0; pass < 4; pass++) {
		let moved = false;
		for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
			const a = placed[i];
			const b = placed[j];
			if (!a || !b) continue;
			const overlapX = a.node.x < b.node.x + b.node.width + margin && a.node.x + a.node.width + margin > b.node.x;
			const overlapY = a.node.y < b.node.y + b.node.height + margin && a.node.y + a.node.height + margin > b.node.y;
			if (overlapX && overlapY) {
				const target = b.node.depth >= a.node.depth ? b : a;
				target.radius += nodeHeight + margin;
				target.node.x = Math.cos(target.angle) * target.radius - nodeWidth / 2;
				target.node.y = Math.sin(target.angle) * target.radius - nodeHeight / 2;
				moved = true;
			}
		}
		if (!moved) break;
	}
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const { node } of placed) {
		if (node.x < minX) minX = node.x;
		if (node.y < minY) minY = node.y;
		if (node.x + node.width > maxX) maxX = node.x + node.width;
		if (node.y + node.height > maxY) maxY = node.y + node.height;
	}
	const contentW = Math.max(nodeWidth, maxX - minX);
	const contentH = Math.max(nodeHeight, maxY - minY);
	const width = Math.max(options?.width ?? 760, Math.ceil(contentW + 48));
	const height = Math.max(options?.height ?? 520, Math.ceil(contentH + 48));
	const shiftX = (width - contentW) / 2 - minX;
	const shiftY = (height - contentH) / 2 - minY;
	const nodes = placed.map(({ node }) => {
		node.x = Math.round(node.x + shiftX);
		node.y = Math.round(node.y + shiftY);
		return node;
	});
	const edges = [];
	for (const node of nodes) {
		if (!node.parentId) continue;
		const parent = nodeById.get(node.parentId);
		if (!parent) continue;
		edges.push({
			fromId: parent.id,
			toId: node.id,
			x1: parent.x + nodeWidth / 2,
			y1: parent.y + nodeHeight / 2,
			x2: node.x + nodeWidth / 2,
			y2: node.y + nodeHeight / 2,
			status: node.status
		});
	}
	return {
		nodes,
		edges,
		width,
		height
	};
}
//#endregion
//#region src/model-pricing.ts
/**
* Model pricing — money for `pantheon_cost`.
*
* Prices come from the public catalog the OpenCode ecosystem already uses,
* `https://models.dev/api.json` (USD per 1M tokens). The rule that shapes this
* module is that a tool call must NEVER block on the network:
*
*   - every call reads a normalized on-disk cache synchronously;
*   - an explicit `refreshPricing` is the only AWAITED fetch (bounded timeout);
*   - a missing or stale cache is refreshed in the BACKGROUND, with a short
*     timeout, so the next call benefits without this one waiting;
*   - every network/parse failure degrades to "pricing unavailable" and the
*     token report keeps working.
*
* An unknown model is never priced at zero. `0` is a real catalog price (a free
* model), and conflating it with "no price" would report free usage for every
* model the catalog has never heard of — which is precisely the number a tier
* decision would be made on.
*
* Cache location follows the repository's existing config-dir convention
* (`PANTHEON_HOME` → `$XDG_CONFIG_HOME/opencode` → `~/.config/opencode`), so no
* new root is invented: `<configDir>/cache/models-dev.json`.
*
* @module model-pricing
*/
/** The catalog URL every OpenCode-adjacent tool prices against. */
const MODELS_DEV_URL = "https://models.dev/api.json";
/** Cache payload version; a mismatch is treated as "no cache". */
const PRICING_CACHE_VERSION = 1;
/** Cached prices are considered fresh for one day. */
const PRICING_TTL_MS = 864e5;
/** Upper bound for any catalog fetch, so no request can outlive a tool call. */
const PRICING_TIMEOUT_MS = 3e3;
/** Resolve the OpenCode config dir, mirroring `_pantheon_paths.py`. */
function resolvePricingCacheDir(env = process.env) {
	const explicit = env.PANTHEON_HOME?.trim();
	if (explicit !== void 0 && explicit !== "") return explicit;
	const xdg = env.XDG_CONFIG_HOME?.trim();
	const base = xdg !== void 0 && xdg !== "" ? xdg : (0, node_path.join)((0, node_os.homedir)(), ".config");
	return (0, node_path.join)(base, "opencode");
}
/** Cache file for the normalized catalog. */
function resolvePricingCachePath(env = process.env) {
	return (0, node_path.join)(resolvePricingCacheDir(env), "cache", "models-dev.json");
}
function isRecord$1(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function finiteNumber$1(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
/** Reject nonsense prices rather than reporting a $2B session. */
const MAX_SANE_PER_MTOK = 1e5;
function nonNegativePrice(value) {
	const parsed = finiteNumber$1(value);
	if (parsed === void 0 || parsed < 0 || parsed > MAX_SANE_PER_MTOK) return void 0;
	return parsed;
}
/** Validate one already-normalized price from the cache file. */
function buildPrice(input, output, cacheRead, cacheWrite) {
	if (input === void 0 || output === void 0) return void 0;
	return {
		inputPerMTok: input,
		outputPerMTok: output,
		...cacheRead === void 0 ? {} : { cacheReadPerMTok: cacheRead },
		...cacheWrite === void 0 ? {} : { cacheWritePerMTok: cacheWrite }
	};
}
function parseNormalizedPrice(value) {
	if (!isRecord$1(value)) return void 0;
	return buildPrice(nonNegativePrice(value.inputPerMTok), nonNegativePrice(value.outputPerMTok), nonNegativePrice(value.cacheReadPerMTok), nonNegativePrice(value.cacheWritePerMTok));
}
/**
* Validate the normalized `provider → model → price` shape.
*
* The cache stores the RESULT of {@link parseCatalogPayload}, not the raw
* models.dev payload, so it must not be re-parsed as one: a normalized entry has
* no `models` key, and treating it as a payload would silently read a valid
* cache as empty.
*/
function parseNormalizedProviders(value) {
	if (!isRecord$1(value)) return void 0;
	const providers = {};
	for (const [providerId, models] of Object.entries(value)) {
		if (!isRecord$1(models)) continue;
		const priced = {};
		for (const [modelId, price] of Object.entries(models)) {
			const parsed = parseNormalizedPrice(price);
			if (parsed !== void 0) priced[modelId.toLowerCase()] = parsed;
		}
		if (Object.keys(priced).length > 0) providers[providerId.toLowerCase()] = priced;
	}
	return Object.keys(providers).length === 0 ? void 0 : providers;
}
/** Parse one catalog model entry. Missing input/output cost ⇒ unpriced. */
function parseModelPrice(model) {
	if (!isRecord$1(model)) return void 0;
	const cost = model.cost;
	if (!isRecord$1(cost)) return void 0;
	return buildPrice(nonNegativePrice(cost.input), nonNegativePrice(cost.output), nonNegativePrice(cost.cache_read), nonNegativePrice(cost.cache_write));
}
/**
* Normalize a models.dev payload into `provider → model → price`.
*
* Provider and model ids are lowercased because the ledger stores whatever the
* host wrote (`opencode-go`) and the catalog keys are not case-normalized.
*/
function parseCatalogPayload(payload) {
	if (!isRecord$1(payload)) return void 0;
	const providers = {};
	for (const [providerId, provider] of Object.entries(payload)) {
		if (!isRecord$1(provider)) continue;
		const models = provider.models;
		if (!isRecord$1(models)) continue;
		const priced = {};
		for (const [modelId, model] of Object.entries(models)) {
			const price = parseModelPrice(model);
			if (price !== void 0) priced[modelId.toLowerCase()] = price;
		}
		if (Object.keys(priced).length > 0) providers[providerId.toLowerCase()] = priced;
	}
	return Object.keys(providers).length === 0 ? void 0 : providers;
}
function priceKey(price) {
	return [
		price.inputPerMTok,
		price.outputPerMTok,
		price.cacheReadPerMTok ?? "-",
		price.cacheWritePerMTok ?? "-"
	].join("/");
}
function indexCatalog(providers) {
	const index = /* @__PURE__ */ new Map();
	const modelIndex = /* @__PURE__ */ new Map();
	const seen = /* @__PURE__ */ new Map();
	for (const [providerId, models] of Object.entries(providers)) for (const [modelId, price] of Object.entries(models)) {
		index.set(`${providerId}/${modelId}`, price);
		const bucket = modelIndex.get(modelId) ?? [];
		const keys = seen.get(modelId) ?? /* @__PURE__ */ new Set();
		const key = priceKey(price);
		if (!keys.has(key)) {
			keys.add(key);
			bucket.push(price);
			seen.set(modelId, keys);
			modelIndex.set(modelId, bucket);
		}
	}
	return {
		index,
		modelIndex
	};
}
function snapshotFromCatalog(catalog, now, ttlMs, refreshing) {
	const { index, modelIndex } = indexCatalog(catalog.providers);
	return {
		index,
		modelIndex,
		fetchedAt: catalog.fetchedAt,
		stale: Math.max(0, now - catalog.fetchedAt) > ttlMs,
		refreshing
	};
}
function unavailableSnapshot(reason) {
	return {
		index: /* @__PURE__ */ new Map(),
		modelIndex: /* @__PURE__ */ new Map(),
		stale: false,
		refreshing: false,
		unavailableReason: reason
	};
}
function parseCachedCatalog(raw) {
	if (!isRecord$1(raw)) return void 0;
	if (raw.version !== PRICING_CACHE_VERSION) return void 0;
	const fetchedAt = finiteNumber$1(raw.fetchedAt);
	if (fetchedAt === void 0) return void 0;
	const providers = parseNormalizedProviders(raw.providers);
	if (providers === void 0) return void 0;
	return {
		version: PRICING_CACHE_VERSION,
		fetchedAt,
		providers
	};
}
/** Read the normalized cache. Any problem reads as "no cache", never as zero. */
function readPricingCache(cachePath) {
	try {
		if (!(0, node_fs.existsSync)(cachePath)) return void 0;
		return parseCachedCatalog(JSON.parse((0, node_fs.readFileSync)(cachePath, "utf8")));
	} catch {
		return;
	}
}
/** Write atomically; a cache that cannot be written must not break a report. */
function writePricingCache(cachePath, catalog) {
	const temp = `${cachePath}.tmp-${process.pid}`;
	try {
		(0, node_fs.mkdirSync)((0, node_path.dirname)(cachePath), { recursive: true });
		(0, node_fs.writeFileSync)(temp, `${JSON.stringify(catalog)}\n`, "utf8");
		(0, node_fs.renameSync)(temp, cachePath);
		return true;
	} catch {
		return false;
	}
}
const inFlight = /* @__PURE__ */ new Map();
/**
* Offline is a HOST-wide guarantee, not a hint.
*
* Both switches are honoured on every path that could open a socket, so the
* env var cannot be defeated by a caller that passes `refreshPricing` (or by a
* future code path that forgets to check). The reason names both switches,
* because a user reading the report needs to know which one to change.
*/
const OFFLINE_REFUSAL = "refreshPricing cannot run: PANTHEON_COST_OFFLINE=1 (or the offline option) forbids every network request";
function isPricingOffline(options) {
	const env = options?.env ?? process.env;
	return options?.offline === true || env.PANTHEON_COST_OFFLINE === "1";
}
/**
* Fetch the catalog once per cache path at a time, bounded by a timeout.
*
* Failures are values, not throws: the caller reports "pricing unavailable" and
* keeps the token ledger it already read.
*/
function refreshPricingCatalog(options) {
	if (isPricingOffline(options)) return Promise.resolve({
		...unavailableSnapshot(OFFLINE_REFUSAL),
		refused: true,
		offline: true
	});
	const env = options?.env ?? process.env;
	const cachePath = options?.cachePath ?? resolvePricingCachePath(env);
	const existing = inFlight.get(cachePath);
	if (existing !== void 0) return existing;
	const now = (options?.now ?? Date.now)();
	const ttlMs = options?.ttlMs ?? PRICING_TTL_MS;
	const doFetch = options?.fetchImpl ?? ((url, init) => fetch(url, {
		...init.signal === void 0 ? {} : { signal: init.signal },
		...init.headers === void 0 ? {} : { headers: init.headers }
	}));
	const task = (async () => {
		try {
			const response = await doFetch(MODELS_DEV_URL, {
				signal: AbortSignal.timeout(PRICING_TIMEOUT_MS),
				headers: { accept: "application/json" }
			});
			if (!response.ok) return unavailableSnapshot(`models.dev returned HTTP ${response.status}`);
			const providers = parseCatalogPayload(await response.json());
			if (providers === void 0) return unavailableSnapshot("models.dev payload carried no usable prices");
			const catalog = {
				version: PRICING_CACHE_VERSION,
				fetchedAt: now,
				providers
			};
			const cached = writePricingCache(cachePath, catalog);
			const snapshot = snapshotFromCatalog(catalog, now, ttlMs, false);
			return cached ? snapshot : {
				...snapshot,
				unavailableReason: "price cache is not writable"
			};
		} catch (error) {
			return unavailableSnapshot(`models.dev fetch failed: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			inFlight.delete(cachePath);
		}
	})();
	inFlight.set(cachePath, task);
	return task;
}
/**
* Load prices without blocking on the network.
*
* A stale cache is served immediately and refreshed in the background; with no
* cache there is nothing to serve, so the snapshot is explicitly unavailable
* and `pending` carries the opportunistic refresh for callers that want it.
*/
function loadPricing(options) {
	const env = options?.env ?? process.env;
	const cachePath = options?.cachePath ?? resolvePricingCachePath(env);
	const now = (options?.now ?? Date.now)();
	const ttlMs = options?.ttlMs ?? PRICING_TTL_MS;
	const catalog = readPricingCache(cachePath);
	const offline = isPricingOffline(options);
	if (catalog === void 0) {
		if (offline) return { snapshot: {
			...unavailableSnapshot("no price cache, and pricing is offline (PANTHEON_COST_OFFLINE=1 or the offline option)"),
			offline: true
		} };
		const pending = refreshPricingCatalog(options);
		return {
			snapshot: unavailableSnapshot("no cached models.dev catalog yet; fetching one in the background"),
			pending: pending.then(() => void 0)
		};
	}
	const snapshot = snapshotFromCatalog(catalog, now, ttlMs, false);
	if (!snapshot.stale || offline) return { snapshot: offline ? {
		...snapshot,
		offline: true
	} : snapshot };
	const pending = refreshPricingCatalog(options);
	return {
		snapshot: {
			...snapshot,
			refreshing: true
		},
		pending: pending.then(() => void 0)
	};
}
/**
* Resolve a price for one ledger model.
*
* Exact `provider/model` wins. A model that exists under exactly one provider
* price is accepted when the ledger's provider id is unknown to the catalog
* (real hosts name their own gateways, e.g. `opencode-go` serving a model the
* catalog lists under `opencode`). Two DIFFERENT prices for the same model id
* are ambiguous and stay unpriced rather than guessing a provider.
*/
function lookupModelPrice(snapshot, providerId, modelId) {
	if (snapshot.index.size === 0) return {
		ok: false,
		reason: "no-pricing"
	};
	const model = (modelId ?? "").trim().toLowerCase();
	if (model === "") return {
		ok: false,
		reason: "unknown-model"
	};
	const provider = (providerId ?? "").trim().toLowerCase();
	if (provider !== "") {
		const exact = snapshot.index.get(`${provider}/${model}`);
		if (exact !== void 0) return {
			ok: true,
			price: exact
		};
	}
	const candidates = snapshot.modelIndex.get(model) ?? [];
	const only = candidates.length === 1 ? candidates[0] : void 0;
	if (only !== void 0) return {
		ok: true,
		price: only
	};
	if (candidates.length === 0) return {
		ok: false,
		reason: "unknown-model"
	};
	return {
		ok: false,
		reason: "ambiguous-model"
	};
}
/**
* Cost of one model's token counts.
*
* Cache tokens are billed at their own rate; when the catalog has no cache rate
* the row is unpriced instead of being charged at the input rate or at zero.
*/
function computeModelCost(price, tokens) {
	let usd = (tokens.input * price.inputPerMTok + tokens.output * price.outputPerMTok) / 1e6;
	if (tokens.cacheRead > 0) {
		const rate = price.cacheReadPerMTok;
		if (rate === void 0) return {
			ok: false,
			reason: "missing-cache-price"
		};
		usd += tokens.cacheRead * rate / 1e6;
	}
	if (tokens.cacheWrite > 0) {
		const rate = price.cacheWritePerMTok;
		if (rate === void 0) return {
			ok: false,
			reason: "missing-cache-price"
		};
		usd += tokens.cacheWrite * rate / 1e6;
	}
	return {
		ok: true,
		usd
	};
}
//#endregion
//#region src/cost-data.ts
/**
* Read-only cost and usage data shared by the CLI and the TUI package.
*
* This module lives inside the TUI package so its worker and bundled server do
* not import source files outside the package boundary. The CLI imports these
* same helpers, preserving a single implementation.
*/
const COST_SOURCES = ["message", "session_message"];
/**
* Which table family each host generation stores its ledger in.
*
* Spelled out rather than comparing the literals: `'message' === 'v1'` is
* false, so a filter written as `source === requested` narrows to nothing and
* every version-pinned read fails.
*/
const VERSION_SOURCES = {
	v1: "message",
	v2: "session_message"
};
/**
* Detect the ledger families by TABLE PRESENCE.
*
* Presence is the only reliable discriminator: a migrated database carries both
* families, so pinning a schema-version constant would break whichever
* population it excluded, and no manifest declares a supported host range.
* PANTHEON_OPENCODE_VERSION only NARROWS an already-detected set — it never
* chooses a file and never invents a family that is not there.
*/
function resolveSources(db, requested) {
	const present = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('message', 'session_message')").all().map((row) => String(row.name)));
	const detected = COST_SOURCES.filter((source) => present.has(source));
	if (detected.length === 0) throw new Error("incompatible opencode.db schema: neither the \"message\" nor the \"session_message\" table exists, so there is no token ledger to read");
	if (requested === void 0) return detected;
	const wanted = VERSION_SOURCES[requested];
	const narrowed = detected.filter((source) => source === wanted);
	if (narrowed.length === 0) throw new Error(`incompatible opencode.db schema: PANTHEON_OPENCODE_VERSION=${requested} selected no table family, but this database contains ${detected.join(" and ")}`);
	return narrowed;
}
/**
* UTC day + provider/model aggregation used by the TUI charts.
*
* The only interpolated fragments are fixed module constants (family table,
* discriminator, and time predicates). JSON is validated in the CTE before
* extraction, and all time bounds remain bound SQL parameters.
*/
function assistantLedgerPredicate(source) {
	return source === "message" ? "CASE WHEN json_valid(data) THEN json_extract(data, '$.role') = 'assistant' ELSE 0 END" : "type = 'assistant'";
}
function usageHistorySql(source, rolling) {
	return `
    WITH valid AS (
      SELECT strftime('%Y-%m-%d', time_created / 1000, 'unixepoch') AS day,
             COALESCE(NULLIF(TRIM(json_extract(data, '$.model.providerID')), ''),
                      NULLIF(TRIM(json_extract(data, '$.providerID')), '')) AS provider,
             COALESCE(NULLIF(TRIM(json_extract(data, '$.model.id')), ''),
                      NULLIF(TRIM(json_extract(data, '$.modelID')), '')) AS model,
             CASE WHEN json_type(data, '$.agent') IS NULL
                        OR json_extract(data, '$.agent') IS NULL
                        OR TRIM(json_extract(data, '$.agent')) = ''
                  THEN 1 ELSE 0 END AS agentless,
             CASE WHEN json_type(data, '$.tokens.input') IN ('integer', 'real')
                        AND json_extract(data, '$.tokens.input') >= 0
                  THEN CAST(json_extract(data, '$.tokens.input') AS INTEGER) ELSE 0 END AS inTok,
             CASE WHEN json_type(data, '$.tokens.output') IN ('integer', 'real')
                        AND json_extract(data, '$.tokens.output') >= 0
                  THEN CAST(json_extract(data, '$.tokens.output') AS INTEGER) ELSE 0 END AS outTok,
             CASE WHEN json_type(data, '$.tokens.cache.read') IN ('integer', 'real')
                        AND json_extract(data, '$.tokens.cache.read') >= 0
                  THEN CAST(json_extract(data, '$.tokens.cache.read') AS INTEGER) ELSE 0 END AS cacheReadTok,
             CASE WHEN json_type(data, '$.tokens.cache.write') IN ('integer', 'real')
                        AND json_extract(data, '$.tokens.cache.write') >= 0
                  THEN CAST(json_extract(data, '$.tokens.cache.write') AS INTEGER) ELSE 0 END AS cacheWriteTok
      FROM ${source}
      WHERE json_valid(data) AND ${assistantLedgerPredicate(source)} ${rolling ? "AND time_created >= ? AND time_created <= ?" : "AND time_created <= ?"}
    )
    SELECT day,
           provider,
           model,
           COUNT(*) AS rows,
           SUM(agentless) AS agentlessRows,
           COALESCE(SUM(inTok), 0) AS tokensInput,
           COALESCE(SUM(outTok), 0) AS tokensOutput,
           COALESCE(SUM(cacheReadTok), 0) AS tokensCacheRead,
           COALESCE(SUM(cacheWriteTok), 0) AS tokensCacheWrite
    FROM valid
    GROUP BY day, provider, model
    ORDER BY day, provider, model`;
}
function usageCoverageSql(source) {
	return `SELECT MIN(time_created) AS coverageStartAt
          FROM ${source}
          WHERE json_valid(data) AND ${assistantLedgerPredicate(source)} AND time_created <= ?`;
}
function numberOf(value) {
	if (value === null || value === void 0) return void 0;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : void 0;
}
/** A ledger label the catalog cannot know; never an empty string. */
function ledgerLabel(value) {
	if (value === void 0 || value === null) return "unknown";
	const text = String(value).trim();
	return text === "" ? "unknown" : text;
}
/** Price one group, or explain why it cannot be priced. */
function priceTokens(pricing, provider, model, tokens) {
	if (pricing === void 0) return { reason: "no-pricing" };
	const lookup = lookupModelPrice(pricing, provider, model);
	if (!lookup.ok) return { reason: lookup.reason };
	const cost = computeModelCost(lookup.price, tokens);
	if (!cost.ok) return { reason: cost.reason };
	return { usd: cost.usd };
}
function emptyUsageTokens() {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0
	};
}
function addUsageTokens(target, source) {
	target.input += source.input;
	target.output += source.output;
	target.cacheRead += source.cacheRead;
	target.cacheWrite += source.cacheWrite;
}
function toUsageTokenTotals(tokens) {
	return {
		input: tokens.input,
		output: tokens.output,
		cacheRead: tokens.cacheRead,
		cacheWrite: tokens.cacheWrite,
		total: tokens.input + tokens.output
	};
}
function offlinePricing(options) {
	return options?.pricing ?? loadPricing({
		...options?.pricingOptions,
		offline: true
	}).snapshot;
}
/**
* Read daily token history for the Usage charts.
*
* Rolling periods are exact N×24-hour windows ending at `now`; daily buckets
* are UTC dates. Future-dated rows are excluded from every period, including
* `total`, while `total` has no lower age cap. Both V1 and V2 tables are read
* when a migrated database contains both. The database is opened read-only and
* model pricing comes only from a cached snapshot: this path never fetches pricing.
*/
async function queryUsageHistory(dbPath, period, options) {
	const dayCounts = {
		"7d": 7,
		"15d": 15,
		"30d": 30
	};
	if (period !== "total" && !Object.hasOwn(dayCounts, period)) throw new Error(`unsupported usage history period: ${String(period)}`);
	const now = options?.now ?? Date.now();
	if (!Number.isFinite(now)) throw new Error("usage history clock must be finite");
	const rolling = period !== "total";
	const since = rolling ? now - dayCounts[period] * 864e5 : void 0;
	const db = new (await (import("node:sqlite"))).DatabaseSync(dbPath, { readOnly: true });
	try {
		const sources = resolveSources(db, void 0);
		const models = /* @__PURE__ */ new Map();
		let rows = 0;
		let coverageStartAt = null;
		for (const source of sources) {
			const sourceStart = numberOf(db.prepare(usageCoverageSql(source)).get(now)?.coverageStartAt);
			if (sourceStart !== void 0) coverageStartAt = coverageStartAt === null ? sourceStart : Math.min(coverageStartAt, sourceStart);
			const groups = db.prepare(usageHistorySql(source, rolling)).all(...since === void 0 ? [now] : [since, now]);
			for (const group of groups) {
				if (typeof group.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(group.day)) continue;
				const providerID = ledgerLabel(group.provider);
				const modelID = ledgerLabel(group.model);
				const key = `${providerID}\u0000${modelID}`;
				const model = models.get(key) ?? {
					providerID,
					modelID,
					tokens: emptyUsageTokens(),
					rows: 0,
					agentlessRows: 0,
					days: /* @__PURE__ */ new Map()
				};
				const tokens = {
					input: numberOf(group.tokensInput) ?? 0,
					output: numberOf(group.tokensOutput) ?? 0,
					cacheRead: numberOf(group.tokensCacheRead) ?? 0,
					cacheWrite: numberOf(group.tokensCacheWrite) ?? 0
				};
				const groupRows = numberOf(group.rows) ?? 0;
				const agentlessRows = numberOf(group.agentlessRows) ?? 0;
				rows += groupRows;
				addUsageTokens(model.tokens, tokens);
				model.rows += groupRows;
				model.agentlessRows += agentlessRows;
				const day = model.days.get(group.day) ?? {
					tokens: emptyUsageTokens(),
					rows: 0,
					agentlessRows: 0
				};
				addUsageTokens(day.tokens, tokens);
				day.rows += groupRows;
				day.agentlessRows += agentlessRows;
				model.days.set(group.day, day);
				models.set(key, model);
			}
		}
		const priceSnapshot = offlinePricing(options);
		const daily = /* @__PURE__ */ new Map();
		let pricedModels = 0;
		let unpricedModels = 0;
		let estimatedUsd = 0;
		const modelRows = [];
		for (const model of models.values()) {
			const totalsPrice = priceTokens(priceSnapshot, model.providerID, model.modelID, {
				input: model.tokens.input,
				output: model.tokens.output,
				cacheRead: model.tokens.cacheRead,
				cacheWrite: model.tokens.cacheWrite
			});
			const modelPriced = "usd" in totalsPrice;
			if ("usd" in totalsPrice) {
				pricedModels += 1;
				estimatedUsd += totalsPrice.usd;
			} else unpricedModels += 1;
			const buckets = [...model.days.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, value]) => {
				const bucketPrice = priceTokens(priceSnapshot, model.providerID, model.modelID, {
					input: value.tokens.input,
					output: value.tokens.output,
					cacheRead: value.tokens.cacheRead,
					cacheWrite: value.tokens.cacheWrite
				});
				const dailyTotal = daily.get(date) ?? {
					tokens: emptyUsageTokens(),
					usd: 0,
					pricedModels: 0,
					unpricedModels: 0
				};
				addUsageTokens(dailyTotal.tokens, value.tokens);
				if ("usd" in bucketPrice) {
					dailyTotal.usd += bucketPrice.usd;
					dailyTotal.pricedModels += 1;
				} else dailyTotal.unpricedModels += 1;
				daily.set(date, dailyTotal);
				return {
					date,
					...toUsageTokenTotals(value.tokens),
					..."usd" in bucketPrice ? { estimatedUsd: bucketPrice.usd } : {},
					pricingComplete: "usd" in bucketPrice
				};
			});
			modelRows.push({
				providerID: model.providerID,
				modelID: model.modelID,
				rows: model.rows,
				agentlessRows: model.agentlessRows,
				buckets,
				totals: toUsageTokenTotals(model.tokens),
				..."usd" in totalsPrice ? { estimatedUsd: totalsPrice.usd } : {},
				pricingComplete: modelPriced,
				...!modelPriced && "reason" in totalsPrice ? { unpricedReason: totalsPrice.reason } : {}
			});
		}
		modelRows.sort((left, right) => left.providerID.localeCompare(right.providerID) || left.modelID.localeCompare(right.modelID));
		const buckets = [...daily.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, value]) => ({
			date,
			...toUsageTokenTotals(value.tokens),
			...value.pricedModels > 0 ? { estimatedUsd: value.usd } : {},
			pricingComplete: value.unpricedModels === 0
		}));
		const pricingStatus = rows === 0 ? "empty" : pricedModels === 0 ? "unavailable" : unpricedModels > 0 ? "partial" : "complete";
		const totals = emptyUsageTokens();
		for (const model of models.values()) addUsageTokens(totals, model.tokens);
		const requestedStart = since;
		return {
			period,
			coverageStart: coverageStartAt === null ? null : new Date(coverageStartAt).toISOString().slice(0, 10),
			coverageStartAt,
			partial: requestedStart !== void 0 && coverageStartAt !== null && coverageStartAt > requestedStart,
			rows,
			buckets,
			totals: toUsageTokenTotals(totals),
			models: modelRows,
			pricing: {
				status: pricingStatus,
				complete: pricingStatus === "complete",
				...pricedModels > 0 ? { estimatedUsd } : {},
				unpricedModels
			}
		};
	} finally {
		db.close();
	}
}
Object.freeze(["enabled", "disabled"]);
/** Exact top-level key set — anything else fail-closes the runtime. */
const DECISION_CONFIG_KEYS = Object.freeze([
	"egress_consent",
	"enabled",
	"enabled_candidates",
	"schema_version",
	"selection"
]);
const DEFAULT_DECISION_CONFIG = Object.freeze({
	schema_version: 2,
	enabled: false,
	selection: Object.freeze({ mode: "local" }),
	egress_consent: false,
	enabled_candidates: Object.freeze([])
});
/** The runtime's provider→model matrix (drift-pinned against the installer source). */
const DECISION_KNOWN_PROVIDERS = Object.freeze([
	"openrouter-jev",
	"opencode-go-jev",
	"opencode-console-jev"
]);
Object.freeze(["not granted", "granted"]);
/** provider → default model, straight from the runtime matrix (drift-pinned in tests). */
const DECISION_KNOWN_MODELS = Object.freeze({
	"openrouter-jev": "typesafe/jev-1.14",
	"opencode-go-jev": "jev-1.14",
	"opencode-console-jev": "jev-1.13-free"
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
	"openrouter-jev/typesafe/jev-1.14",
	"openrouter-jev/typesafe/jev-1.13",
	"openrouter-jev/~typesafe/jev-latest",
	"opencode-go-jev/jev-1.14",
	"opencode-console-jev/jev-1.13-free"
]);
function decisionRouterConfigPath(env = process.env) {
	const xdg = env.XDG_CONFIG_HOME;
	const home = env.HOME ?? "";
	const root = xdg ?? (0, node_path.join)(home, ".config");
	return (0, node_path.join)(root, "pantheon", "decision-router.json");
}
/** Fail-open read: a missing file is the default; an invalid one is reported, not guessed. */
function readDecisionRouterConfig(env = process.env) {
	let raw;
	try {
		raw = JSON.parse((0, node_fs.readFileSync)(decisionRouterConfigPath(env), "utf8"));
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
	return {
		config: cloneDefault(),
		corrupt: true
	};
}
function cloneDefault() {
	return {
		schema_version: DEFAULT_DECISION_CONFIG.schema_version,
		enabled: DEFAULT_DECISION_CONFIG.enabled,
		selection: { ...DEFAULT_DECISION_CONFIG.selection },
		egress_consent: DEFAULT_DECISION_CONFIG.egress_consent,
		enabled_candidates: [...DEFAULT_DECISION_CONFIG.enabled_candidates]
	};
}
/** The exact-key, exact-shape validation the runtime applies (fail-closed otherwise). */
function isValidDecisionConfig(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const record = value;
	const keys = Object.keys(record).sort();
	if (keys.length !== DECISION_CONFIG_KEYS.length) return false;
	for (const key of DECISION_CONFIG_KEYS) if (!keys.includes(key)) return false;
	if (record.schema_version !== 2) return false;
	if (typeof record.enabled !== "boolean") return false;
	if (typeof record.egress_consent !== "boolean") return false;
	if (!isValidSelection(record.selection)) return false;
	if (!Array.isArray(record.enabled_candidates)) return false;
	for (const candidate of record.enabled_candidates) {
		if (typeof candidate !== "object" || candidate === null) return false;
		const entry = candidate;
		if (typeof entry.provider !== "string" || typeof entry.model !== "string") return false;
		if (Object.keys(entry).length !== 2) return false;
	}
	return true;
}
function isValidSelection(value) {
	if (typeof value !== "object" || value === null) return false;
	const selection = value;
	if (selection.mode !== "local" && selection.mode !== "auto" && selection.mode !== "explicit") return false;
	const keys = Object.keys(selection).sort();
	for (const key of keys) if (key !== "mode" && key !== "provider" && key !== "model") return false;
	if (selection.provider !== void 0 && typeof selection.provider !== "string") return false;
	if (selection.model !== void 0 && typeof selection.model !== "string") return false;
	return true;
}
/** Stable serializer: exact keys in sorted order, 2-space, trailing newline. */
function serializeDecisionConfig(config) {
	const ordered = {
		egress_consent: config.egress_consent,
		enabled: config.enabled,
		enabled_candidates: config.enabled_candidates.map((candidate) => ({
			model: candidate.model,
			provider: candidate.provider
		})),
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
* fail-close: with remote candidates and no egress consent, an enabled flag
* would be a lie — enabling requires consent, or a local-only selection.
* Never touches `egress_consent` (CLI-owned).
*/
function setDecisionEnabled(config, enabled) {
	if (enabled) {
		if (!(config.selection.mode === "local" || config.enabled_candidates.length === 0) && !config.egress_consent) return {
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
	(0, node_fs.mkdirSync)((0, node_path.dirname)(path), {
		recursive: true,
		mode: 448
	});
	const temp = `${path}.tui.tmp`;
	(0, node_fs.writeFileSync)(temp, serializeDecisionConfig(config), { mode: 384 });
	(0, node_fs.renameSync)(temp, path);
	(0, node_fs.chmodSync)(path, 384);
}
const DECISION_SELECTION_CYCLE = Object.freeze([
	"local",
	"auto",
	"explicit"
]);
/** Stage a selection/consent row into a config copy; unknown rows are no-ops. */
function applyDecisionRow(config, id, value) {
	const next = {
		...config,
		selection: { ...config.selection },
		enabled_candidates: [...config.enabled_candidates]
	};
	switch (id) {
		case "decision.selection.mode": {
			const mode = value;
			if (mode !== "local" && mode !== "auto" && mode !== "explicit") return config;
			next.selection.mode = mode;
			if (mode === "local") next.enabled_candidates = [];
			return next;
		}
		case "decision.selection.target": {
			const separator = value.indexOf("/");
			if (separator <= 0) return config;
			const provider = value.slice(0, separator);
			const model = value.slice(separator + 1);
			if (!DECISION_KNOWN_PROVIDERS.includes(provider)) return config;
			if (DECISION_KNOWN_MODELS[provider] !== model) return config;
			next.selection = {
				mode: "explicit",
				provider,
				model
			};
			next.enabled_candidates = [{
				provider,
				model
			}];
			return next;
		}
		case "decision.consent":
			next.egress_consent = value === "granted";
			return next;
		default: return config;
	}
}
/** Provider ids as they appear in the host auth store / config providers. */
const PROVIDER_AUTH_NAMES = Object.freeze({
	"openrouter-jev": Object.freeze(["openrouter"]),
	"opencode-go-jev": Object.freeze([]),
	"opencode-console-jev": Object.freeze([])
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
	if (provider === "opencode-console-jev" || provider === "opencode-go-jev") return "auth store";
	return "missing";
}
//#endregion
//#region src/update-notice.ts
const isBetaOrRc = (version) => /-(?:beta|rc)\.\d+$/.test(String(version).trim());
/** True when `latestVersion` is strictly newer and compatible with `currentVersion` channel. */
function isNewerUpdateAvailable(currentVersion, latestVersion) {
	const current = String(currentVersion).trim();
	const latest = String(latestVersion).trim();
	if (!current || !latest) return false;
	if (!isBetaOrRc(current) && isBetaOrRc(latest)) return false;
	return comparePantheonVersions(latest, current) > 0;
}
/** Stamp `lastKnownLatestVersion` onto an `UpdateCheckState` without altering TTL/notice fields. */
function withKnownLatest(state, latestVersion) {
	if (!latestVersion) return state;
	return {
		...state,
		lastKnownLatestVersion: latestVersion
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
/** The state to persist after a check (notified or not) for the TTL. */
function nextCheckState(previous, notice, nowMs) {
	const lastNotifiedVersion = notice?.version ?? previous.lastNotifiedVersion;
	return {
		lastCheckMs: nowMs,
		...lastNotifiedVersion !== void 0 ? { lastNotifiedVersion } : {}
	};
}
//#endregion
//#region src/doctor-state.ts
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
	const root = xdg ?? (0, node_path.join)(home, ".config");
	return (0, node_path.join)(root, "opencode", ".pantheon");
}
/**
* H2: the installed package version (install-state) vs the running one.
* Fail-open: a missing/unreadable state file means "unknown", not a failure —
* pre-2.0 installs may not have one.
*/
function classifyInstallVersion(runningVersion, env = process.env) {
	let installed = null;
	try {
		const path = (0, node_path.join)(opencodePantheonDir(env), "install-state.json");
		const raw = JSON.parse((0, node_fs.readFileSync)(path, "utf8"));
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
	if (!(0, node_fs.existsSync)((0, node_path.join)(env.XDG_CONFIG_HOME ?? (0, node_path.join)(env.HOME ?? "", ".config"), "pantheon", "decision-router.json"))) return { status: "absent" };
	return readDecisionRouterConfig(env).corrupt ? { status: "corrupt" } : { status: "ok" };
}
/** Objective preview budget in terminal cells (full objective stays in `objective`). */
const GOAL_OBJECTIVE_PREVIEW_WIDTH = 32;
const VALID_GOAL_STATUSES = /* @__PURE__ */ new Set([
	"pending",
	"in_progress",
	"done"
]);
/**
* Mirror of `memory-store.mjs` `isGoalStoreRecord`: a parsed
* `.pantheon/goals/*.json` document is a GoalStore (session goal-loop)
* record when it carries string `sessionID` + string `objective` and
* numeric `createdAt`/`updatedAt`. The manual `goal_*` shape never does.
*/
function isGoalStoreRecord(record) {
	if (record === null || typeof record !== "object" || Array.isArray(record)) return false;
	const candidate = record;
	return typeof candidate.sessionID === "string" && typeof candidate.objective === "string" && typeof candidate.createdAt === "number" && typeof candidate.updatedAt === "number";
}
/** Manual `goal_*` shape: string `id` + string `title`, never GoalStore-shaped. */
function isManualGoalRecord(record) {
	if (record === null || typeof record !== "object" || Array.isArray(record)) return false;
	if (isGoalStoreRecord(record)) return false;
	const candidate = record;
	return typeof candidate.id === "string" && typeof candidate.title === "string";
}
/** `ses_abcdef…` style short id for list rows (full id stays on the entry). */
function shortGoalSessionID(sessionID) {
	const text = typeof sessionID === "string" ? sessionID.trim() : "";
	if (text === "") return "—";
	return text.length <= 12 ? text : `${text.slice(0, 11)}…`;
}
function finiteCount(value) {
	return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}
function emptyLoad(skippedManualCount = 0) {
	return {
		state: "empty",
		goals: [],
		corruptEntries: [],
		corruptCount: 0,
		skippedManualCount,
		overflowCount: 0,
		totalGoalFiles: 0
	};
}
/**
* List persisted GoalStore goals under `<workspaceDir>/.pantheon/goals`.
* Missing dir = `empty` (ok). Manual `goal_*` files are skipped/counted.
* Unparseable files, non-GoalStore/non-manual shapes, and filename/sessionID
* mismatches are corrupt entries (counted, banner via `state: 'corrupt'`).
* Never throws, never writes.
*/
function listPersistedGoals(workspaceDir) {
	const dir = (0, node_path.join)(workspaceDir, ".pantheon", "goals");
	if (!workspaceDir || !(0, node_fs.existsSync)(dir)) return emptyLoad();
	let names;
	try {
		names = (0, node_fs.readdirSync)(dir).filter((name) => name.endsWith(".json")).sort();
	} catch {
		return {
			...emptyLoad(),
			state: "corrupt",
			corruptCount: 1
		};
	}
	if (names.length === 0) return emptyLoad();
	const goals = [];
	const corruptEntries = [];
	let skippedManualCount = 0;
	let totalGoalFiles = 0;
	for (const name of names) {
		const fileStem = name.slice(0, -5);
		let parsed;
		try {
			parsed = JSON.parse((0, node_fs.readFileSync)((0, node_path.join)(dir, name), "utf8"));
		} catch (err) {
			corruptEntries.push({
				file: name,
				fileStem,
				error: err instanceof Error ? err.message : "invalid JSON"
			});
			continue;
		}
		if (isManualGoalRecord(parsed)) {
			skippedManualCount += 1;
			continue;
		}
		if (!isGoalStoreRecord(parsed)) {
			corruptEntries.push({
				file: name,
				fileStem,
				error: "not a GoalStore record (sessionID/objective/numeric timestamps missing)"
			});
			continue;
		}
		const record = parsed;
		if (fileStem !== record.sessionID) {
			corruptEntries.push({
				file: name,
				fileStem,
				error: `filename stem "${fileStem}" does not match sessionID "${record.sessionID}"`
			});
			continue;
		}
		totalGoalFiles += 1;
		const status = typeof record.status === "string" && record.status !== "" ? record.status : "";
		const objectivePreview = ellipsizeEnd(record.objective, GOAL_OBJECTIVE_PREVIEW_WIDTH);
		goals.push({
			sessionID: record.sessionID,
			sessionShort: shortGoalSessionID(record.sessionID),
			fileStem,
			objective: record.objective,
			objectivePreview,
			detail: objectivePreview !== record.objective ? record.objective : void 0,
			status,
			statusText: VALID_GOAL_STATUSES.has(status) ? status : status === "" ? "unknown" : status,
			continuationCount: finiteCount(record.continuationCount),
			createdAt: record.createdAt,
			updatedAt: record.updatedAt
		});
	}
	const listed = [...goals].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 50);
	const corruptCount = corruptEntries.length;
	return {
		state: corruptCount > 0 ? "corrupt" : listed.length > 0 ? "ok" : "empty",
		goals: listed,
		corruptEntries,
		corruptCount,
		skippedManualCount,
		overflowCount: Math.max(0, totalGoalFiles - listed.length),
		totalGoalFiles
	};
}
//#endregion
//#region src/j1-gate-status.ts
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
//#endregion
//#region src/legacy-audit.ts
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
	const { DatabaseSync } = (typeof require === "function" ? require : (0, node_module.createRequire)(require("url").pathToFileURL(__filename).href))("node:sqlite");
	return options ? new DatabaseSync(dbPath, options) : new DatabaseSync(dbPath);
}
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._:-]{1,128}$/;
const CANONICAL_AGENT_MD_FILES = Object.freeze([
	"aphrodite.md",
	"apollo.md",
	"athena.md",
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
	const isPythonScript = parts.some((p) => LEGACY_PYTHON_MCP_SCRIPTS.has((0, node_path.basename)(p.replaceAll("\\", "/"))));
	const exe = parts[0];
	const isPythonBin = typeof exe === "string" && /(?:^|[\\/])python(?:\d+(?:\.\d+)*)?(?:\.exe)?$/i.test(exe);
	const isVenvPath = parts.some((p) => /(?:^|[\\/])\.venv(?:[\\/]|$)/.test(p));
	const isPython = isPythonScript || isPythonBin || isVenvPath;
	const cwd = typeof entry.cwd === "string" && entry.cwd.trim() !== "" ? (0, node_path.resolve)(configDir, entry.cwd) : configDir;
	const hasMissingExe = typeof exe === "string" && (exe.includes("/") || exe.includes("\\")) && !(0, node_fs.existsSync)((0, node_path.isAbsolute)(exe) ? exe : (0, node_path.resolve)(cwd, exe));
	const hasMissingScript = parts.slice(1).some((p) => {
		if (!/\.(?:py|mjs|js|ts)$/i.test(p) || p.startsWith("-")) return false;
		return !(0, node_fs.existsSync)((0, node_path.isAbsolute)(p) ? p : (0, node_path.resolve)(cwd, p));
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
		const targetPath = (0, node_path.isAbsolute)(ref) ? ref : (0, node_path.resolve)(configDir, ref);
		if (!(0, node_fs.existsSync)(targetPath)) return { action: "remove" };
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
	if (!(0, node_fs.existsSync)(filePath)) return null;
	try {
		const st = (0, node_fs.lstatSync)(filePath);
		if (st.isSymbolicLink() || !st.isFile()) return null;
		const raw = (0, node_fs.readFileSync)(filePath, "utf8");
		const parsed = JSON.parse(filePath.endsWith(".jsonc") ? stripJsonCommentsAndTrailingCommas(raw) : raw);
		if (!isPlainRecord(parsed)) return null;
		const legacyMcps = [];
		if ((0, node_path.basename)(filePath) !== "tui.json" && isPlainRecord(parsed.mcp)) {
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
		const isTuiCfg = (0, node_path.basename)(filePath) === "tui.json" || (0, node_path.basename)(filePath) === "cli.json";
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
			if (hasNpmNativePlugin || ref.startsWith("!") || !(0, node_fs.existsSync)((0, node_path.resolve)(configDir, cleanRef))) return { action: "remove" };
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
		if (cfg[key].length === 0 && (key === "plugin" || (0, node_path.basename)(filePath) === "tui.json" || (0, node_path.basename)(filePath) === "cli.json")) delete cfg[key];
	}
	const next = `${JSON.stringify(cfg, null, 2)}\n`;
	if (next === inspected.raw) return;
	try {
		const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
		const bdir = (0, node_path.join)(backupScopeRoot, ".pantheon", "backups", `legacy-migration-${stamp}`);
		(0, node_fs.mkdirSync)(bdir, {
			recursive: true,
			mode: 448
		});
		(0, node_fs.chmodSync)(bdir, 448);
		const bfile = (0, node_path.join)(bdir, (0, node_path.basename)(filePath));
		(0, node_fs.writeFileSync)(bfile, inspected.raw, {
			encoding: "utf8",
			mode: 384
		});
		(0, node_fs.chmodSync)(bfile, 384);
	} catch {}
	if (((0, node_path.basename)(filePath) === "tui.json" || (0, node_path.basename)(filePath) === "cli.json") && Object.keys(cfg).length === 0) {
		(0, node_fs.rmSync)(filePath, { force: true });
		return;
	}
	const st = (0, node_fs.lstatSync)(filePath);
	const tmpPath = `${filePath}.tmp-${process.pid}`;
	(0, node_fs.writeFileSync)(tmpPath, next, {
		encoding: "utf8",
		mode: st.mode & 511
	});
	(0, node_fs.renameSync)(tmpPath, filePath);
}
function resolveAuditCacheDir(env = process.env) {
	if (env.NODE_TEST_CONTEXT) return void 0;
	if (env.XDG_CACHE_HOME?.trim()) return (0, node_path.join)((0, node_path.resolve)(env.XDG_CACHE_HOME.trim()), "opencode", "npm");
	const home = env.HOME?.trim();
	return home ? (0, node_path.join)((0, node_path.resolve)(home), ".cache", "opencode", "npm") : void 0;
}
function readCachedPackageVersion(candidateDir) {
	for (const manifest of [(0, node_path.join)(candidateDir, "node_modules", "pantheon-opencode", "package.json"), (0, node_path.join)(candidateDir, "package.json")]) try {
		if (!(0, node_fs.existsSync)(manifest)) continue;
		const parsed = JSON.parse((0, node_fs.readFileSync)(manifest, "utf8"));
		if (typeof parsed.version === "string" && parsed.version.trim() !== "") return parsed.version.trim();
	} catch {}
	return null;
}
function isUnderPath(parentDir, targetPath) {
	try {
		const parentReal = (0, node_fs.realpathSync)(parentDir);
		const targetReal = (0, node_fs.realpathSync)(targetPath);
		return targetReal === parentReal || targetReal.startsWith(`${parentReal}/`);
	} catch {
		return false;
	}
}
function collectCacheAudit(cacheNpmDir, options) {
	const items = [];
	if (!(0, node_fs.existsSync)(cacheNpmDir) || cacheNpmDir === "/") return items;
	const activeBundlePath = options.activeBundlePath ?? "";
	const runningVersion = options.runningVersion ? String(options.runningVersion).trim() : "";
	const runningIsStable = runningVersion !== "" && !/-(?:beta|rc)\./i.test(runningVersion);
	const seen = /* @__PURE__ */ new Set();
	const pushCacheItem = (targetPath, reason) => {
		const resolved = (0, node_path.resolve)(targetPath);
		if (seen.has(resolved) || !(0, node_fs.existsSync)(resolved)) return;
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
		channelEntries = (0, node_fs.readdirSync)(cacheNpmDir, { withFileTypes: true });
	} catch {
		return items;
	}
	for (const entry of channelEntries) {
		if (!entry.isDirectory()) continue;
		if (entry.name !== "pantheon-opencode" && !entry.name.startsWith("pantheon-opencode@")) continue;
		const channelDir = (0, node_path.join)(cacheNpmDir, entry.name);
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
			const revisions = (0, node_fs.readdirSync)(channelDir, { withFileTypes: true }).filter((sub) => sub.isDirectory() && sub.name !== "node_modules" && !sub.name.startsWith(".")).map((sub) => {
				const full = (0, node_path.join)(channelDir, sub.name);
				let mtime = 0;
				try {
					mtime = (0, node_fs.statSync)(full).mtimeMs;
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
	if (env.PANTHEON_HOME?.trim()) return (0, node_path.resolve)(env.PANTHEON_HOME.trim());
	if (env.XDG_CONFIG_HOME?.trim()) return (0, node_path.join)((0, node_path.resolve)(env.XDG_CONFIG_HOME.trim()), "opencode");
	if (env.NODE_TEST_CONTEXT) return void 0;
	const home = env.HOME?.trim();
	return home ? (0, node_path.join)((0, node_path.resolve)(home), ".config", "opencode") : void 0;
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
		const st = (0, node_fs.statSync)(targetPath);
		if (st.isFile()) return st.size;
		if (!st.isDirectory()) return 0;
		let total = 0;
		for (const entry of (0, node_fs.readdirSync)(targetPath, { withFileTypes: true })) total += measurePathBytes((0, node_path.join)(targetPath, entry.name), depth + 1);
		return total;
	} catch {
		return 0;
	}
}
function samePath(a, b) {
	if ((0, node_path.resolve)(a) === (0, node_path.resolve)(b)) return true;
	if (!(0, node_fs.existsSync)(a) || !(0, node_fs.existsSync)(b)) return false;
	try {
		return (0, node_fs.realpathSync)(a) === (0, node_fs.realpathSync)(b);
	} catch {
		return false;
	}
}
function isConfinedWithin(rootDir, targetPath) {
	try {
		const realRoot = (0, node_fs.realpathSync)(rootDir);
		const parentReal = (0, node_fs.realpathSync)((0, node_path.dirname)(targetPath));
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
		const resolved = (0, node_path.resolve)(filePath);
		if (seen.has(resolved) || !(0, node_fs.existsSync)(resolved)) return;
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
	]) addItem((0, node_path.join)(configRoot, "plugins", hookName), "hooks", "Obsolete OpenCode V1 hook plugin");
	addItem((0, node_path.join)(configRoot, "tiers.json"), "v1Obsolete", "Obsolete V1 model tiers registry");
	addItem((0, node_path.join)(baseRoot, "tiers.json"), "v1Obsolete", "Obsolete V1 model tiers registry");
	const configCandidates = /* @__PURE__ */ new Set();
	for (const dir of [baseRoot, configRoot]) for (const fileName of [
		"opencode.json",
		"opencode.jsonc",
		"tui.json"
	]) configCandidates.add((0, node_path.resolve)((0, node_path.join)(dir, fileName)));
	let removedPythonMcpInConfig = false;
	for (const cfgPath of configCandidates) {
		const inspected = inspectAuditConfigFile(cfgPath, (0, node_path.dirname)(cfgPath));
		if (!inspected) continue;
		for (const mcp of inspected.legacyMcps) {
			removedPythonMcpInConfig = true;
			items.push({
				path: `${cfgPath}#legacy-mcp:${mcp.name}`,
				scope,
				category: "v1Obsolete",
				reason: `Legacy or broken MCP entry (${mcp.name}) in ${(0, node_path.basename)(cfgPath)}`,
				bytes: 0
			});
		}
		if (inspected.legacyPlugins.length > 0) items.push({
			path: `${cfgPath}#legacy-plugin`,
			scope,
			category: "hooks",
			reason: `Legacy or broken Pantheon plugin entry in ${(0, node_path.basename)(cfgPath)}`,
			bytes: 0
		});
	}
	if (!((0, node_fs.existsSync)((0, node_path.join)(configRoot, "src", "mcp", "code_mode.py")) && (0, node_fs.existsSync)((0, node_path.join)(configRoot, "package.json"))) && (0, node_fs.existsSync)(configRoot)) {
		const scriptsDir = (0, node_path.join)(configRoot, "scripts");
		const hasPyScripts = (0, node_fs.existsSync)(scriptsDir) && LEGACY_PYTHON_RUNTIME_SCRIPTS.some((name) => (0, node_fs.existsSync)((0, node_path.join)(scriptsDir, name)));
		if ((0, node_fs.existsSync)(scriptsDir)) for (const name of LEGACY_PYTHON_RUNTIME_SCRIPTS) addItem((0, node_path.join)(scriptsDir, name), "v1Obsolete", "Obsolete legacy Python MCP script (replaced by native tools / Node MCP)");
		const reqVision = (0, node_path.join)(configRoot, "requirements-vision.txt");
		addItem(reqVision, "v1Obsolete", "Obsolete Python vision requirements file");
		const configVenv = (0, node_path.join)(configRoot, ".venv");
		if ((0, node_fs.existsSync)(configVenv) && (hasPyScripts || (0, node_fs.existsSync)(reqVision) || removedPythonMcpInConfig)) addItem(configVenv, "v1Obsolete", "Obsolete Python virtual environment for legacy MCPs");
	}
	const pantheonDir = (0, node_path.join)(baseRoot, ".pantheon");
	addItem((0, node_path.join)(pantheonDir, "fastembed_cache"), "v1Obsolete", "Unused legacy fastembed cache");
	addItem((0, node_path.join)(pantheonDir, ".fastembed"), "v1Obsolete", "Unused legacy fastembed cache");
	addItem((0, node_path.join)(baseRoot, "fastembed_cache"), "v1Obsolete", "Unused legacy fastembed cache");
	addItem((0, node_path.join)(pantheonDir, ".migration-checkpoint"), "v1Obsolete", "Stale migration checkpoint file");
	for (const bakDir of [configRoot, pantheonDir]) {
		if (!(0, node_fs.existsSync)(bakDir)) continue;
		try {
			for (const name of (0, node_fs.readdirSync)(bakDir)) if (name.startsWith("opencode.json.bak") || name.startsWith("active-preset.json.bak")) addItem((0, node_path.join)(bakDir, name), "backup", "Old configuration backup sidecar");
		} catch {}
	}
	const legacyFlatMemDb = (0, node_path.join)(pantheonDir, "memory.db");
	if ((0, node_fs.existsSync)(legacyFlatMemDb)) {
		unmigratedStores += 1;
		addItem(legacyFlatMemDb, "legacyStore", "Unmigrated flat .pantheon/memory.db");
	}
	const canonicalMemDb = (0, node_path.join)(pantheonDir, "memory", "memory.db");
	if ((0, node_fs.existsSync)(canonicalMemDb)) try {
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
		const persDbPath = (0, node_path.join)(pantheonDir, "persistence", dbName);
		if ((0, node_fs.existsSync)(persDbPath)) {
			unmigratedStores += 1;
			addItem(persDbPath, "legacyStore", `Unmigrated persistence/${dbName}`);
		}
	}
	const legacyGoalsJson = (0, node_path.join)(pantheonDir, "goals.json");
	if ((0, node_fs.existsSync)(legacyGoalsJson)) {
		unmigratedStores += 1;
		addItem(legacyGoalsJson, "legacyStore", "Unmigrated legacy goals.json");
	}
	if (options.includeRedundantCopiedAssets !== false) {
		for (const agentFile of CANONICAL_AGENT_MD_FILES) {
			addItem((0, node_path.join)(configRoot, "agents", agentFile), "redundantAsset", "Canonical Pantheon agent copy shadowed by native plugin transform");
			addItem((0, node_path.join)(configRoot, "agent", agentFile), "redundantAsset", "Legacy singular agent copy shadowed by native plugin transform");
			addItem((0, node_path.join)(configRoot, "prompts", agentFile), "redundantAsset", "Legacy prompt template copy provided in package");
		}
		for (const agentFile of OBSOLETE_AGENT_MD_FILES) {
			addItem((0, node_path.join)(configRoot, "agents", agentFile), "v1Obsolete", "V1-only Pantheon agent removed from the roster");
			addItem((0, node_path.join)(configRoot, "agent", agentFile), "v1Obsolete", "V1-only Pantheon agent removed from the roster");
			addItem((0, node_path.join)(configRoot, "prompts", agentFile), "v1Obsolete", "V1-only Pantheon agent prompt removed from the roster");
		}
		for (const cmdFile of CANONICAL_COMMAND_MD_FILES) {
			addItem((0, node_path.join)(configRoot, "commands", cmdFile), "redundantAsset", "Canonical Pantheon command copy shadowed by native plugin transform");
			addItem((0, node_path.join)(configRoot, "command", cmdFile), "redundantAsset", "Legacy singular command directory copy");
		}
		for (const cmdFile of OBSOLETE_COMMAND_MD_FILES) {
			addItem((0, node_path.join)(configRoot, "commands", cmdFile), "v1Obsolete", "Legacy Pantheon command removed from the server transform");
			addItem((0, node_path.join)(configRoot, "command", cmdFile), "v1Obsolete", "Legacy Pantheon command removed from the server transform");
		}
		for (const instr of LEGACY_INSTRUCTION_FILES) addItem((0, node_path.join)(configRoot, "instructions", instr), "redundantAsset", "Legacy instruction file superseded by AGENTS.global.md");
		if (!((0, node_fs.existsSync)((0, node_path.join)(configRoot, "src", "mcp", "code_mode.py")) && (0, node_fs.existsSync)((0, node_path.join)(configRoot, "package.json")))) {
			const globalAgentsCopy = (0, node_path.join)(configRoot, "AGENTS.global.md");
			if ((0, node_fs.existsSync)(globalAgentsCopy)) try {
				const st = (0, node_fs.lstatSync)(globalAgentsCopy);
				if (!st.isSymbolicLink() && st.isFile() && /<!--\s*pantheon:generated:begin|Pantheon Agent System/i.test((0, node_fs.readFileSync)(globalAgentsCopy, "utf8"))) addItem(globalAgentsCopy, "redundantAsset", "Copied AGENTS.global.md superseded by native reference transform");
			} catch {}
			const agentsCopy = (0, node_path.join)(configRoot, "AGENTS.md");
			if ((0, node_fs.existsSync)(agentsCopy)) try {
				const st = (0, node_fs.lstatSync)(agentsCopy);
				if (!st.isSymbolicLink() && st.isFile()) {
					const content = (0, node_fs.readFileSync)(agentsCopy, "utf8");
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
		for (const skillId of CANONICAL_SKILL_IDS) addItem((0, node_path.join)(configRoot, "skills", skillId), "redundantAsset", "Bundled Pantheon skill directory provided natively by plugin");
		const tuiCopyDir = (0, node_path.join)(configRoot, "plugins", "pantheon-tui");
		if ((0, node_fs.existsSync)(tuiCopyDir)) {
			let copiedVersion = "";
			try {
				copiedVersion = String(JSON.parse((0, node_fs.readFileSync)((0, node_path.join)(tuiCopyDir, "package.json"), "utf8")).version ?? "");
			} catch {
				copiedVersion = "";
			}
			const runningVersion = options.runningVersion ? String(options.runningVersion) : "";
			const drifted = Boolean(runningVersion && copiedVersion && copiedVersion !== runningVersion);
			addItem(tuiCopyDir, drifted ? "drift" : "redundantAsset", drifted ? `Copied TUI plugin v${copiedVersion} drifts from v${runningVersion}` : "Copied TUI directory superseded by npm package export");
		}
		const routingPath = (0, node_path.join)(configRoot, "routing.yml");
		if ((0, node_fs.existsSync)(routingPath)) try {
			if (/pantheon|zeus:|athena:|apollo:/i.test((0, node_fs.readFileSync)(routingPath, "utf8"))) addItem(routingPath, "redundantAsset", "Copied routing.yml superseded by bundled roster");
		} catch {}
		const isRepoRoot = (0, node_fs.existsSync)((0, node_path.join)(baseRoot, "package.json")) && (0, node_fs.existsSync)((0, node_path.join)(baseRoot, "src", "plugin.ts")) && (0, node_fs.existsSync)((0, node_path.join)(baseRoot, "src", "agents", "roster.json"));
		const statePaths = [(0, node_path.join)(configRoot, ".pantheon", "install-state.json")];
		if (!isRepoRoot) statePaths.push((0, node_path.join)(pantheonDir, "install-state.json"));
		for (const statePath of statePaths) addItem(statePath, "redundantAsset", "Legacy CLI installer manifest");
		const codeModeDirs = [(0, node_path.join)(configRoot, ".pantheon", "code-mode")];
		if (!isRepoRoot && (0, node_path.join)(pantheonDir, "code-mode") !== codeModeDirs[0]) codeModeDirs.push((0, node_path.join)(pantheonDir, "code-mode"));
		for (const cmDir of codeModeDirs) {
			if (!(0, node_fs.existsSync)(cmDir)) continue;
			try {
				for (const entry of (0, node_fs.readdirSync)(cmDir)) if (entry.endsWith(".py") || entry.endsWith(".sh") || entry === "manifest.json") addItem((0, node_path.join)(cmDir, entry), "v1Obsolete", "Obsolete Python code-mode script (replaced by native tools)");
			} catch {}
		}
	}
	return {
		items,
		unmigratedStores
	};
}
function ensureCanonicalMemoryDb(dbPath) {
	(0, node_fs.mkdirSync)((0, node_path.dirname)(dbPath), { recursive: true });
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
	const pantheonDir = (0, node_path.join)(baseRoot, ".pantheon");
	if (!(0, node_fs.existsSync)(pantheonDir)) return 0;
	let migrated = 0;
	const nowIso = (/* @__PURE__ */ new Date()).toISOString();
	const flatMemDbPath = (0, node_path.join)(pantheonDir, "memory.db");
	const canonicalMemPath = (0, node_path.join)(pantheonDir, "memory", "memory.db");
	if ((0, node_fs.existsSync)(flatMemDbPath)) try {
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
	if ((0, node_fs.existsSync)(canonicalMemPath)) try {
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
	const persDir = (0, node_path.join)(pantheonDir, "persistence");
	for (const dbName of ["global.db", "project.db"]) {
		const dbPath = (0, node_path.join)(persDir, dbName);
		if (!(0, node_fs.existsSync)(dbPath)) continue;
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
					const targetDir = (0, node_path.join)(persDir, ns);
					const targetFile = (0, node_path.join)(targetDir, `${key}.json`);
					if (!(0, node_fs.existsSync)(targetFile)) {
						(0, node_fs.mkdirSync)(targetDir, { recursive: true });
						(0, node_fs.writeFileSync)(targetFile, JSON.stringify({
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
	const legacyGoalsPath = (0, node_path.join)(pantheonDir, "goals.json");
	if ((0, node_fs.existsSync)(legacyGoalsPath)) try {
		const parsed = JSON.parse((0, node_fs.readFileSync)(legacyGoalsPath, "utf8"));
		const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" && Array.isArray(parsed.goals) ? parsed.goals ?? [] : [];
		const goalsDir = (0, node_path.join)(pantheonDir, "goals");
		for (const item of list) {
			if (!item || typeof item !== "object") continue;
			const rec = item;
			const safeId = toSafeSegment(rec.id ?? rec.goal_id, "");
			if (!safeId) continue;
			const target = (0, node_path.join)(goalsDir, `${safeId}.json`);
			if (!(0, node_fs.existsSync)(target)) {
				(0, node_fs.mkdirSync)(goalsDir, { recursive: true });
				(0, node_fs.writeFileSync)(target, JSON.stringify({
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
	const workspaceDir = options.workspaceDir ? (0, node_path.resolve)(options.workspaceDir) : void 0;
	const globalConfigDir = options.globalConfigDir ? (0, node_path.resolve)(options.globalConfigDir) : resolveAuditGlobalDir(options.env);
	const cacheNpmDir = options.cacheDir ? (0, node_path.resolve)(options.cacheDir) : resolveAuditCacheDir(options.env);
	const items = [];
	let unmigratedStores = 0;
	if (globalConfigDir && (0, node_fs.existsSync)(globalConfigDir) && globalConfigDir !== "/") {
		const res = collectScopeAudit("global", globalConfigDir, globalConfigDir, options);
		items.push(...res.items);
		unmigratedStores += res.unmigratedStores;
	}
	if (cacheNpmDir && (0, node_fs.existsSync)(cacheNpmDir) && cacheNpmDir !== "/") items.push(...collectCacheAudit(cacheNpmDir, options));
	if (workspaceDir && (0, node_fs.existsSync)(workspaceDir) && workspaceDir !== "/" && (!globalConfigDir || !samePath(workspaceDir, globalConfigDir))) {
		const res = collectScopeAudit("project", workspaceDir, (0, node_path.join)(workspaceDir, ".opencode"), options);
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
	const workspaceDir = options.workspaceDir ? (0, node_path.resolve)(options.workspaceDir) : void 0;
	const globalConfigDir = options.globalConfigDir ? (0, node_path.resolve)(options.globalConfigDir) : resolveAuditGlobalDir(options.env);
	const cacheNpmDir = options.cacheDir ? (0, node_path.resolve)(options.cacheDir) : resolveAuditCacheDir(options.env);
	const scopeFilter = options.scope && options.scope !== "all" ? options.scope : null;
	const scan = scanLegacyArtifacts(options);
	let migratedRecords = 0;
	if (scopeFilter !== "project" && globalConfigDir && (0, node_fs.existsSync)(globalConfigDir) && globalConfigDir !== "/") migratedRecords += migrateScopeBeforeDelete(globalConfigDir);
	if (scopeFilter !== "global" && workspaceDir && (0, node_fs.existsSync)(workspaceDir) && workspaceDir !== "/" && (!globalConfigDir || !samePath(workspaceDir, globalConfigDir))) migratedRecords += migrateScopeBeforeDelete(workspaceDir);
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
				if ((0, node_fs.existsSync)(agentsPath)) {
					const stripped = (0, node_fs.readFileSync)(agentsPath, "utf8").replace(/<!--\s*pantheon:generated:begin[\s\S]*?<!--\s*pantheon:generated:end[^\n]*-->\r?\n?/gi, "").trim();
					const st = (0, node_fs.lstatSync)(agentsPath);
					const tmp = `${agentsPath}.tmp-${process.pid}`;
					(0, node_fs.writeFileSync)(tmp, stripped === "" ? "" : `${stripped}\n`, {
						encoding: "utf8",
						mode: st.mode & 511
					});
					(0, node_fs.renameSync)(tmp, agentsPath);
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
					cleanAuditConfigFile(cfgPath, (0, node_path.dirname)(cfgPath), scopeRoot);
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
			if ((0, node_fs.existsSync)(item.path)) {
				(0, node_fs.rmSync)(item.path, {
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
				if ((0, node_fs.existsSync)(sidecar) && isConfinedWithin(confineRoot, sidecar)) {
					const sidecarBytes = measurePathBytes(sidecar);
					(0, node_fs.rmSync)(sidecar, { force: true });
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
	const workspaceDir = options.workspaceDir ? (0, node_path.resolve)(options.workspaceDir) : void 0;
	const globalConfigDir = options.globalConfigDir ? (0, node_path.resolve)(options.globalConfigDir) : resolveAuditGlobalDir(options.env);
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
		if (!rootDir || rootDir === "/" || !(0, node_fs.existsSync)(rootDir)) return;
		if ((0, node_fs.existsSync)((0, node_path.join)(rootDir, "src", "mcp", "code_mode.py")) && (0, node_fs.existsSync)((0, node_path.join)(rootDir, "package.json"))) return;
		for (const store of [(0, node_path.join)(rootDir, ".pantheon"), (0, node_path.join)(configRoot, ".pantheon")]) {
			if (!(0, node_fs.existsSync)(store) || !isConfinedWithin(rootDir, store)) continue;
			const bytes = measurePathBytes(store);
			try {
				if (!dryRun) (0, node_fs.rmSync)(store, {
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
	if (scopeFilter !== "global" && workspaceDir && (!globalConfigDir || !samePath(workspaceDir, globalConfigDir))) purgeRoot(workspaceDir, (0, node_path.join)(workspaceDir, ".opencode"));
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
//#endregion
//#region src/preset-state.ts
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
	const root = xdg ?? (0, node_path.join)(home, ".config");
	return (0, node_path.join)(root, "opencode", ".pantheon", "active-preset.json");
}
/** Fail-open read: missing/corrupt marker = no active preset. */
function readActivePresetMarker(path) {
	try {
		const raw = JSON.parse((0, node_fs.readFileSync)(path, "utf8"));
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
	(0, node_fs.mkdirSync)((0, node_path.dirname)(path), { recursive: true });
	const temp = `${path}.tui.tmp`;
	(0, node_fs.writeFileSync)(temp, content);
	(0, node_fs.renameSync)(temp, path);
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
	(0, node_fs.rmSync)(path, { force: true });
}
function backupMarker(path) {
	if (!(0, node_fs.existsSync)(path)) return;
	(0, node_fs.mkdirSync)((0, node_path.dirname)(path), { recursive: true });
	(0, node_fs.copyFileSync)(path, `${path}.bak`);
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
	const xdg = env.XDG_CONFIG_HOME ?? (0, node_path.join)(home, ".config");
	return [(0, node_path.join)(cwd, ".opencode", "opencode-vision.json"), (0, node_path.join)(xdg, "opencode", "opencode-vision.json")];
}
function readConfiguredVisionModel(cwd = process.cwd(), env = process.env) {
	for (const path of visionConfigPaths(cwd, env)) try {
		if ((0, node_fs.existsSync)(path)) {
			const parsed = JSON.parse((0, node_fs.readFileSync)(path, "utf8"));
			if (typeof parsed?.visionModel === "string" && parsed.visionModel.trim()) return parsed.visionModel.trim();
		}
	} catch {}
	return "auto";
}
function writeConfiguredVisionModel(model, cwd = process.cwd(), env = process.env) {
	const home = env.HOME ?? "";
	const xdg = env.XDG_CONFIG_HOME ?? (0, node_path.join)(home, ".config");
	const projectDir = (0, node_path.join)(cwd, ".opencode");
	const targetPath = (0, node_fs.existsSync)(projectDir) ? (0, node_path.join)(projectDir, "opencode-vision.json") : (0, node_path.join)(xdg, "opencode", "opencode-vision.json");
	let current = {};
	try {
		if ((0, node_fs.existsSync)(targetPath)) current = JSON.parse((0, node_fs.readFileSync)(targetPath, "utf8"));
	} catch {
		current = {};
	}
	if (model === "auto" || !model.trim()) delete current.visionModel;
	else current.visionModel = model.trim();
	(0, node_fs.mkdirSync)((0, node_path.dirname)(targetPath), { recursive: true });
	const temp = `${targetPath}.tui.tmp`;
	(0, node_fs.writeFileSync)(temp, `${JSON.stringify(current, null, 2)}\n`, "utf8");
	(0, node_fs.renameSync)(temp, targetPath);
}
Object.freeze([
	"zeus",
	"athena",
	"apollo",
	"hermes",
	"aphrodite",
	"demeter",
	"themis",
	"iris"
]);
Object.freeze(VISION_MODEL_OPTIONS.filter((model) => model !== "auto"));
/** The staged value 'none' means: delete the global marker (the CLI contract). */
const PRESET_NONE = "none";
Object.freeze([PRESET_NONE, ...PRESET_NAMES]);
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
	const next = scheduleNextRunDisplay({
		...cron !== void 0 ? { cron } : {},
		...intervalMs !== void 0 ? { intervalMs } : {},
		...finiteNumber(record.nextRunAt) !== void 0 ? { nextRunAt: finiteNumber(record.nextRunAt) } : {},
		...finiteNumber(record.lastRunAt) !== void 0 ? { lastRunAt: finiteNumber(record.lastRunAt) } : {}
	});
	return {
		id: String(record.id),
		kind,
		cron,
		intervalMs,
		timezone: typeof record.timezone === "string" && record.timezone !== "" ? record.timezone : void 0,
		triggerEvents,
		enabled: record.enabled !== false,
		enabledText: record.enabled === false ? "disabled" : "enabled",
		maxRunsPerWindow: finiteNumber(record.maxRunsPerWindow),
		windowMs: finiteNumber(record.windowMs),
		lastRunAt: finiteNumber(record.lastRunAt),
		runCount: finiteNumber(record.runCount),
		lastOutcome: typeof record.lastOutcome === "string" ? record.lastOutcome : void 0,
		nextRunAtText: finiteNumber(record.nextRunAt) !== void 0 ? isoText(finiteNumber(record.nextRunAt)) : void 0,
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
	const filePath = (0, node_path.join)(workspaceDir, ".pantheon", "schedules.json");
	if (!workspaceDir || !(0, node_fs.existsSync)(filePath)) return {
		state: "empty",
		schedules: [],
		corruptCount: 0,
		overflowCount: 0,
		totalSchedules: 0,
		error: void 0
	};
	let parsed;
	try {
		parsed = JSON.parse((0, node_fs.readFileSync)(filePath, "utf8"));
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
//#endregion
//#region src/todo-state.ts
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
//#endregion
//#region src/tui-prefs.ts
const GAUGE_STYLES = Object.freeze([
	"both",
	"bar",
	"percent",
	"off"
]);
Object.freeze(["enabled", "disabled"]);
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
//#endregion
//#region src/update-status.ts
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
/**
* Candidate CHANGELOG.md locations for a bundle, first readable wins:
*   1. the plugin copy root (`<configDir>/plugins/pantheon-tui/CHANGELOG.md`,
*      shipped by both installers next to package.json);
*   2. the package root (dev checkout; also an npm-package install when the
*      bundle runs from `<pkg>/src/plugins/tui/dist/`).
*/
function changelogCandidates(bundlePath) {
	const dist = (0, node_path.dirname)(bundlePath);
	const copyRoot = (0, node_path.dirname)(dist);
	const packageRoot = (0, node_path.dirname)((0, node_path.dirname)((0, node_path.dirname)(copyRoot)));
	return [(0, node_path.join)(copyRoot, "CHANGELOG.md"), (0, node_path.join)(packageRoot, "CHANGELOG.md")];
}
/** Read the first existing candidate; null when none is readable (no window). */
async function readChangelogForBundle(bundleUrl) {
	try {
		const bundlePath = (0, node_url.fileURLToPath)(bundleUrl);
		for (const candidate of changelogCandidates(bundlePath)) try {
			return await (0, node_fs_promises.readFile)(candidate, "utf8");
		} catch {}
		return null;
	} catch {
		return null;
	}
}
//#endregion
//#region src/gui.tsx
/** @jsxImportSource solid-js */
/**
* gui.tsx — Native OpenCode Desktop GUI plugin (`./gui-experimental`).
*
* Provides:
* - Side Panel (`Pantheon Cockpit`) with Olympus Topology (DAG + Timeline/Gantt
*   + replay scrubber), interactive Agora Board (`#seq` stream + post), Ephemeral
*   & Bots (`state.json` + `board-signals/*.signal.json`), and Settings/Cost.
* - `ComposerPill` (`pantheon.status`) showing live bots & quick actions.
* - Interactive `SettingsPage` (`Pantheon`) in Desktop Settings reading/writing
*   overrides via Electron `main(ctx)` IPC + host `tui-prefs` storage.
* - Slash commands `/pantheon-cockpit` and `/pantheon-settings`.
*/
var _tmpl$ = /*#__PURE__*/ (0, solid_js_web.template)(`<svg viewBox="0 0 64 64"fill=none style=flex-shrink:0;display:block><title>Pantheon</title><polygon points="32,5 56,18.5 56,45.5 32,59 8,45.5 8,18.5"stroke-width=3.6 stroke-linejoin=miter></polygon><polygon points="32,17 47,26.5 17,26.5"></polygon><path d="M19.5 29h25M22 29v12.5M32 29v12.5M42 29v12.5M19.5 42.5h25M17.5 46h29"stroke-width=2.6 stroke-linecap=butt>`);
var _tmpl$2 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><g fill=none stroke-width=1.3></svg>`, false, true, false);
var _tmpl$3 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><path d="M7 1L2 7h4l-1 4 5-6H6l1-4z"stroke=none></svg>`, false, true, false);
var _tmpl$4 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><path d="M6 1L2 2.8v3c0 2.6 1.7 4.5 4 5.2 2.3-.7 4-2.6 4-5.2v-3L6 1z"></svg>`, false, true, false);
var _tmpl$5 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><path d="M1.5 7.5C3.5 4.5 6.5 3 10.5 2c-1 2.8-3 4.6-6 5.5l-3 0zm2.5 2c2-.8 4-1.8 5.5-3-.8 1.8-2.4 2.8-4.5 3.5L4 9.5z"></svg>`, false, true, false);
var _tmpl$6 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><g><circle cx=6 cy=6 r=2.2></circle><path d="M6 1v1.5M6 9.5V11M1 6h1.5M9.5 6H11M2.5 2.5l1 1M8.5 8.5l1 1M9.5 2.5l-1 1M3.5 8.5l-1 1"></svg>`, false, true, false);
var _tmpl$7 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><path d="M6 1.5v9M2 3.5h8M3 3.5L1.5 7h3L3 3.5zm6 0L7.5 7h3L9 3.5zM4 10.5h4"></svg>`, false, true, false);
var _tmpl$8 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><path d="M6 1l1.4 3.6L11 6 7.4 7.4 6 11 4.6 7.4 1 6l3.6-1.4L6 1z"></svg>`, false, true, false);
var _tmpl$9 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><path d="M10 2C5 2 2 5 2 10c5 0 8-3 8-8zM2 10l4.5-4.5"></svg>`, false, true, false);
var _tmpl$0 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><path d="M1.5 8.5a4.5 4.5 0 0 1 9 0M3.5 8.5a2.5 2.5 0 0 1 5 0"></svg>`, false, true, false);
var _tmpl$1 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><path d="M6 1.5v9M1.5 6h9M2.8 2.8l6.4 6.4M9.2 2.8L2.8 9.2"></svg>`, false, true, false);
var _tmpl$10 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="margin-top:6px;padding-top:8px;border-top:1px solid var(--border-weak-base, #2e2e32);display:flex;flex-direction:column;gap:8px;cursor:default">`);
var _tmpl$11 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="font-size:11px;color:var(--text-weak, #888)">`);
var _tmpl$12 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style="font-family:var(--font-mono, monospace)">`);
var _tmpl$13 = /*#__PURE__*/ (0, solid_js_web.template)(`<span>`);
var _tmpl$14 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px><div style=display:flex;align-items:center;gap:4px;flex-wrap:wrap></div><div style=display:flex;align-items:center;gap:6px><button type=button>`);
var _tmpl$15 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div></div><div style="margin-top:3px;padding:6px 8px;border-radius:6px;background:var(--background-weak, rgba(128, 128, 128, 0.08));font-size:11.5px;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.45">`);
var _tmpl$16 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div></div><div style="margin-top:3px;font-size:11.5px;color:var(--text-weak, #888);white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.4">`);
var _tmpl$17 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-wrap:wrap;gap:4px>`);
var _tmpl$18 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div></div><div style=display:flex;flex-direction:column;gap:4px;margin-top:3px>`);
var _tmpl$19 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div></div><div style=display:flex;flex-direction:column;gap:3px;margin-top:3px;font-size:11px>`);
var _tmpl$20 = /*#__PURE__*/ (0, solid_js_web.template)(`<button type=button>`);
var _tmpl$21 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style="font-family:var(--font-mono, monospace);color:var(--text-weak, #888)">`);
var _tmpl$22 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px><span style="font-family:var(--font-mono, monospace)">`);
var _tmpl$23 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;gap:6px;align-items:center;flex-wrap:wrap><span></span><span style="color:var(--text-weak, #888)">`);
var _tmpl$24 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;gap:6px;align-items:center;flex-wrap:wrap><span style="font-family:var(--font-mono, monospace)"></span><span style="color:var(--text-weak, #888)">`);
var _tmpl$25 = /*#__PURE__*/ (0, solid_js_web.template)(`<button type=button>×`);
var _tmpl$26 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="display:flex;flex-shrink:0;justify-content:space-between;align-items:center;padding:6px 8px;border-radius:4px"><span></span><button type=button style=border:none;background:transparent;color:inherit;cursor:pointer>✕`);
var _tmpl$27 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:inline-flex;align-items:center;gap:6px;margin-left:4px><input type=range min=0 style=width:90px><span style="font-size:11px;color:var(--text-weak, #888)">`);
var _tmpl$28 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;align-items:center;gap:4px><button type=button>-</button><button type=button style="font-family:var(--font-mono, monospace)"></button><button type=button>+</button><button type=button>`);
var _tmpl$29 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:8px>`);
var _tmpl$30 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:8px><div style="display:flex;justify-content:space-between;align-items:center;color:var(--text-weak, #888);font-size:11px"><span>`);
var _tmpl$31 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="height:6px;cursor:row-resize;background:rgba(148, 163, 184, 0.16);border-radius:3px;width:100%;flex-shrink:0">`);
var _tmpl$32 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="font-size:11.5px;color:var(--text-weak, #888)">`);
var _tmpl$33 = /*#__PURE__*/ (0, solid_js_web.template)(`<div>`);
var _tmpl$34 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:4px>`);
var _tmpl$35 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:8px><div style="padding:8px 10px;gap:4px"><div><div style=display:flex;align-items:center;gap:6px><span style="font-weight:700;font-family:var(--font-mono, monospace)"></span><span></span></div><span style="font-size:10.5px;color:var(--text-weak, #888)"></span></div></div><div style=display:flex;flex-wrap:wrap;gap:6px><button type=button></button><button type=button></button></div><div style=display:flex;gap:6px;margin-top:auto;padding-top:4px><input type=text style="flex:1;padding:5px 8px;border-radius:6px;border:1px solid var(--border-weak-base, #3f3f46);background:var(--input-base, transparent);color:inherit;font-size:11px"><button type=button>`);
var _tmpl$36 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:6px;font-size:11px>`);
var _tmpl$37 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:6px;font-size:11px><div>`);
var _tmpl$38 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;display:flex;gap:8px;overflow:hidden><div style="position:relative;flex:1;min-width:0;min-height:160px;overflow:hidden;user-select:none;border:1px solid var(--border-weak-base, #2e2e32);border-radius:8px;background-size:18px 18px;padding:8px"><div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;transform-origin:center center"><svg style=display:block;overflow:visible><title></title><style>\n                      @keyframes pantheonDashFlow \{\n                        to \{ stroke-dashoffset: -20; }\n                      }\n                      @keyframes pantheonPulse \{\n                        0%, 100% \{ opacity: 0.22; }\n                        50% \{ opacity: 0.78; }\n                      }\n                    </style></svg></div></div><div style="border-radius:8px;border:1px solid var(--border-weak-base, #2e2e32);padding:10px;display:flex;flex-direction:column;gap:8px;overflow:hidden;flex-shrink:0"><div style=display:flex;flex-shrink:0;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap><div style=display:flex;align-items:center;gap:4px;flex-wrap:wrap><button type=button></button><button type=button></button><button type=button>`);
var _tmpl$39 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;overflow:hidden><div style="font-size:11px;color:var(--text-weak, #888);flex-shrink:0"></div><div style=display:flex;flex-shrink:0;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px><div style=display:flex;align-items:center;gap:4px;flex-wrap:wrap><button type=button></button><button type=button></button><button type=button></button><button type=button></button></div></div><div style="display:grid;flex-shrink:0;grid-template-columns:repeat(auto-fit, minmax(76px, 1fr));gap:6px">`);
var _tmpl$40 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:8px><div style=display:flex;flex-shrink:0;gap:6px><input type=text style="width:96px;padding:6px 8px;border-radius:6px;border:1px solid var(--border-weak-base, #3f3f46);background:var(--input-base, transparent);color:inherit"><input type=text style="flex:1;padding:6px 8px;border-radius:6px;border:1px solid var(--border-weak-base, #3f3f46);background:var(--input-base, transparent);color:inherit"><button type=button style="border:none;padding:6px 12px"></button></div><div style="font-size:11px;color:var(--text-weak, #888);flex-shrink:0">`);
var _tmpl$41 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div></div><div style="font-size:11px;color:var(--text-weak, #888);margin-top:2px">`);
var _tmpl$42 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:10px><div><div></div><div style="font-size:11px;color:var(--text-weak, #888);margin-top:2px">`);
var _tmpl$43 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="display:flex;flex-wrap:wrap;gap:6px;padding-top:4px;border-top:1px solid var(--border-weak-base, #2e2e32)">`);
var _tmpl$44 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div><span style=font-weight:600></span><span style="font-size:11px;color:var(--text-weak, #888)"></span></div><div style=display:flex;flex-direction:column;gap:4px>`);
var _tmpl$45 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=font-size:11.5px>`);
var _tmpl$46 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:12px><div style="font-size:11px;color:var(--text-weak, #888)"></div><div><div><div style=display:flex;align-items:center;gap:6px><span></span><span style=font-weight:600></span></div><span style="font-family:var(--font-mono, monospace)"></span></div><div style="font-size:12px;color:var(--text-weak, #888)"></div></div><div></div><div></div><div></div><div><div><span style=font-weight:600></span><span style="font-family:var(--font-mono, monospace)"></span></div></div><div></div><div><div><span style=font-weight:600></span><span style="font-family:var(--font-mono, monospace)"></span></div></div><div></div><div><div><span style=font-weight:600></span></div><div style="font-size:11px;color:var(--text-weak, #888)"></div><div style=font-weight:600;font-size:12px></div><div style=font-weight:600;font-size:12px></div><div style=font-weight:600;font-size:12px></div><div style=font-weight:600;font-size:12px></div><div style=font-weight:600;font-size:12px></div><div style="font-size:11.5px;color:var(--text-weak, #888)">`);
var _tmpl$47 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;min-width:0;overflow-y:auto;display:flex;flex-direction:column;gap:10px>`);
var _tmpl$48 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column>`);
var _tmpl$49 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:10px;padding:12px;font-size:12px;height:100%;min-height:0;overflow:hidden><div style="display:flex;flex-shrink:0;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;border-bottom:1px solid var(--border-weak-base, #2e2e32);padding-bottom:8px"><div style=display:flex;align-items:center;gap:8px;min-width:0><span style=font-weight:600;font-size:13px>Pantheon Cockpit</span><span style="font-family:var(--font-mono, monospace)"></span><span style="font-family:var(--font-mono, monospace);max-width:180px;overflow:hidden;text-overflow:ellipsis;display:inline-block"></span></div><div style=display:flex;align-items:center;gap:6px><span><span>●</span></span><button type=button></button></div></div><div style="display:flex;flex-shrink:0;gap:14px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;border-bottom:1px solid var(--border-weak-base, #2e2e32)">`);
var _tmpl$50 = /*#__PURE__*/ (0, solid_js_web.template)(`<button type=button style="display:inline-flex;align-items:center;gap:6px;padding:4px 2px 8px;border:none;background:transparent;color:inherit;white-space:nowrap;flex-shrink:0;cursor:pointer"><span>`);
var _tmpl$51 = /*#__PURE__*/ (0, solid_js_web.template)(`<button type=button style="padding:5px 8px;border-radius:6px;background:var(--surface-base, transparent);border:1px solid var(--border-weak-base, #2e2e32);color:inherit;display:flex;justify-content:space-between;align-items:center;gap:4px;cursor:pointer"><span style="font-size:10px;text-transform:uppercase;letter-spacing:0.04em;color:var(--text-weak, #888)"></span><span style="font-family:var(--font-mono, monospace);font-weight:700">`);
var _tmpl$52 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="color:var(--text-weak, #888)">`);
var _tmpl$53 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:8px 12px"><div><span></span><span>`);
var _tmpl$54 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style="font-size:11px;color:var(--text-weak, #888)">`);
var _tmpl$55 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:8px 12px;gap:4px"><div><div style=display:flex;align-items:center;gap:6px;min-width:0><span></span><span style=font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap></span></div><div style=display:flex;align-items:center;gap:6px;flex-shrink:0><span>`);
var _tmpl$56 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="color:var(--text-weak, #888);font-size:11px">`);
var _tmpl$57 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:8px 10px;gap:4px"><div><span style="font-family:var(--font-mono, monospace)">`);
var _tmpl$58 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><path fill=none opacity=0.88></svg>`, false, true, false);
var _tmpl$59 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><path fill=none stroke-width=1 stroke-dasharray="4 4"opacity=0.45></svg>`, false, true, false);
var _tmpl$60 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><rect rx=11 fill=none stroke-width=1.5 style="animation:pantheonPulse 1.8s ease-in-out infinite"></svg>`, false, true, false);
var _tmpl$61 = /*#__PURE__*/ (0, solid_js_web.template)(`<svg><g role=button tabIndex=0 style=cursor:pointer><title></title><rect rx=8></rect><text fill=currentColor></text><circle r=3></circle><text font-size=9.5 font-family=monospace></text><text font-size=9.5></svg>`, false, true, false);
var _tmpl$62 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:6px 8px;gap:2px"><div style=font-weight:600;font-size:11px></div><div style="font-size:11px;color:var(--text-weak, #888)">`);
var _tmpl$63 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:6px 8px;gap:2px"><div><span style="font-family:var(--font-mono, monospace);font-size:11px;font-weight:600"></span><span></span></div><div style="font-size:11px;color:var(--text-weak, #888)">`);
var _tmpl$64 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:6px 8px"><div><span style=font-size:11px;font-weight:500></span><span>`);
var _tmpl$65 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="font-size:10px;color:var(--text-weak, #888);font-family:var(--font-mono, monospace)">`);
var _tmpl$66 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:6px 8px;gap:3px"><div><span style=font-size:11px;font-weight:600></span><span>`);
var _tmpl$67 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style=font-size:10px>`);
var _tmpl$68 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style="color:var(--text-weak, #888)">`);
var _tmpl$69 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style="color:var(--text-weak, #888);font-size:10.5px">`);
var _tmpl$70 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:6px 8px;gap:3px"><div><div style=display:flex;align-items:center;gap:6px><button type=button style="padding:1px 6px;font-family:var(--font-mono, monospace)"></button><span></span></div></div><div style=white-space:pre-wrap;overflow-wrap:anywhere>`);
var _tmpl$71 = /*#__PURE__*/ (0, solid_js_web.template)(`<button type=button style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px;border-radius:6px;color:inherit;cursor:pointer;text-align:left"><div style=display:flex;align-items:center;gap:6px;min-width:0><svg width=14 height=14 viewBox="0 0 12 12"><title></title></svg><span style="font-family:var(--font-mono, monospace);font-weight:600"></span><span style="color:var(--text-weak, #888);overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span></div><span style="font-family:var(--font-mono, monospace);font-size:10px;flex-shrink:0">`);
var _tmpl$72 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap><div style=display:flex;align-items:center;gap:6px;flex-wrap:wrap><span style="font-family:var(--font-mono, monospace);font-size:11px;color:var(--text-weak, #888)"></span><span></span></div><div style=display:flex;align-items:center;gap:6px;flex-shrink:0></div></div><div style=line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere>`);
var _tmpl$73 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style=flex-shrink:0>`);
var _tmpl$74 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:10px 12px;gap:4px"><div style=display:flex;justify-content:space-between;align-items:center;gap:8px><button type=button style=flex:1;min-width:0;display:flex;align-items:center;gap:6px;padding:0;border:none;background:transparent;color:inherit;cursor:pointer;text-align:left><span style="color:var(--text-weak, #888);font-size:11px"></span><span style=font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap></span></button><div style=display:flex;align-items:center;gap:6px;flex-shrink:0><span></span></div></div><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;font-size:11px;color:var(--text-weak, #888)"><div style=display:flex;align-items:center;gap:6px;flex-wrap:wrap><span style="font-family:var(--font-mono, monospace)">`);
var _tmpl$75 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:8px 12px"><div><span style=font-weight:500></span><span>`);
var _tmpl$76 = /*#__PURE__*/ (0, solid_js_web.template)(`<button type=button style=flex:1;min-width:0;display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:0;border:none;background:transparent;color:inherit;cursor:pointer;text-align:left><span style="color:var(--text-weak, #888);font-size:11px"></span><span style=font-weight:600></span><span style=flex-shrink:0>`);
var _tmpl$77 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style="font-size:11px;color:var(--text-weak, #888);flex-shrink:0">`);
var _tmpl$78 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="font-size:11.5px;color:var(--text-weak, #888);white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.45">`);
var _tmpl$79 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:8px 12px;gap:4px"><div style=display:flex;justify-content:space-between;align-items:center;gap:8px>`);
var _tmpl$80 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0><span style=font-weight:600></span><span style=flex-shrink:0>`);
var _tmpl$81 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div><div style=display:flex;align-items:center;gap:6px><span>TODO</span><span style=font-weight:600></span></div><span style="font-family:var(--font-mono, monospace)"></span></div><div style=display:flex;flex-direction:column;gap:4px>`);
var _tmpl$82 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;align-items:center;gap:6px;font-size:11.5px><span style="font-family:var(--font-mono, monospace);font-weight:700"></span><span>`);
var _tmpl$83 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style="font-size:10.5px;color:var(--text-weak, #888);font-family:var(--font-mono, monospace)">`);
var _tmpl$84 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=font-size:11.5px><span style=font-weight:500></span><div style=display:flex;align-items:center;gap:4px><span>`);
var _tmpl$85 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=gap:6px><div style=display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap><div style=display:flex;align-items:center;gap:6px><span></span><span style=font-weight:600></span></div><div style=display:flex;align-items:center;gap:4px><span></span></div></div><div style="font-size:11.5px;color:var(--text-weak, #888);line-height:1.45"></div><div style=display:flex;flex-wrap:wrap;gap:6px><button type=button></button><button type=button>`);
var _tmpl$86 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding-top:6px;border-top:1px solid var(--border-weak-base, #2e2e32)"><span style=font-size:11.5px;color:inherit></span><button type=button>`);
var _tmpl$87 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="color:var(--text-weak, #888);gap:8px"><div>`);
var _tmpl$88 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="padding:10px 12px;gap:6px"><div style=display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap><div style=display:flex;align-items:center;gap:6px;flex-wrap:wrap><span style="font-family:var(--font-mono, monospace);font-weight:600"></span><span></span></div><span></span></div><div style="font-size:11.5px;color:var(--text-weak, #888)"></div><div style=display:flex;flex-wrap:wrap;gap:6px><button type=button></button><button type=button>`);
var _tmpl$89 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="font-family:var(--font-mono, monospace);font-size:11px">`);
var _tmpl$90 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="color:var(--text-weak, #888);font-size:11.5px">`);
var _tmpl$91 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:2px><div style="font-size:11.5px;color:var(--text-weak, #888)">`);
var _tmpl$92 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:4px><button type=button style=min-height:24px></button><div style=display:flex;flex-wrap:wrap;gap:4px><span></span><span>`);
var _tmpl$93 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="font-size:11.5px;color:var(--text-weak, #888);font-family:var(--font-mono, monospace)">`);
var _tmpl$94 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;font-family:var(--font-mono, monospace);color:var(--text-weak, #888)"><span></span><span>`);
var _tmpl$95 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=font-size:11.5px><span style="font-family:var(--font-mono, monospace)"></span><span>`);
var _tmpl$96 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="font-size:11.5px;font-family:var(--font-mono, monospace)">`);
var _tmpl$97 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:2px><div style=font-size:11.5px>`);
var _tmpl$98 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="font-size:11px;color:var(--text-weak, #888);font-family:var(--font-mono, monospace)">`);
var _tmpl$99 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-shrink:0;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px><div style=display:flex;gap:6px;flex-wrap:wrap></div><div style=display:flex;align-items:center;gap:6px;flex:1;justify-content:flex-end;min-width:160px><input type=search style="flex:0 1 200px;min-width:120px;padding:4px 8px;border-radius:6px;border:1px solid var(--border-weak-base, #3f3f46);background:var(--input-base, transparent);color:inherit;font-size:11px">`);
var _tmpl$100 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=font-weight:600></div><div style=display:flex;flex-direction:column;gap:2px>`);
var _tmpl$101 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><button type=button>`);
var _tmpl$102 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="color:var(--text-weak, #888);gap:6px"><div style=font-weight:600;color:inherit></div><div style="font-family:var(--font-mono, monospace);font-size:11px"></div><div style=font-size:11px;line-height:1.45><div style="font-family:var(--font-mono, monospace);margin-top:2px"><div>• .pantheon/deepwork/&lt;slug&gt;/*.md</div><div>• .pantheon/reports/*.md</div><div>• docs/adr/*.md</div><div>• .pantheon/memory-bank/adr/*.md`);
var _tmpl$103 = /*#__PURE__*/ (0, solid_js_web.template)(`<button type=button style="text-align:left;color:inherit;cursor:pointer;padding:10px 12px;gap:4px"><div><div style=display:flex;align-items:center;gap:8px;min-width:0><span></span><span style=font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap></span></div><span style="color:var(--text-weak, #888);font-size:14px">›</span></div><div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-weak, #888);font-family:var(--font-mono, monospace)"><span></span><span>`);
var _tmpl$104 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="font-family:var(--font-mono, monospace);font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--text-weak, #888)">`);
var _tmpl$105 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="display:flex;flex-shrink:0;flex-wrap:wrap;gap:8px;font-size:11px;font-family:var(--font-mono, monospace);color:var(--text-weak, #888)">`);
var _tmpl$106 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=flex:1;min-height:0;min-width:0;display:flex;flex-direction:column;gap:8px><div style="display:flex;flex-shrink:0;justify-content:space-between;align-items:center;gap:8px;padding-bottom:6px;border-bottom:1px solid var(--border-weak-base, #2e2e32)"><button type=button></button><strong style=flex:1;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap></strong><div style=display:flex;align-items:center;gap:4px;flex-shrink:0></div></div><div style=flex:1;min-height:0;overflow-y:auto;padding-right:2px>`);
var _tmpl$107 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=white-space:pre;min-height:1.05em;overflow:auto>`);
var _tmpl$108 = /*#__PURE__*/ (0, solid_js_web.template)(`<code style="font-family:var(--font-mono, monospace);font-size:11px;padding:1px 4px;border-radius:4px;background:var(--background-weak, rgba(128, 128, 128, 0.15))">`);
var _tmpl$109 = /*#__PURE__*/ (0, solid_js_web.template)(`<strong>`);
var _tmpl$110 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style=text-decoration:underline>`);
var _tmpl$111 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:10px;line-height:1.5>`);
var _tmpl$112 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=font-weight:700>`);
var _tmpl$113 = /*#__PURE__*/ (0, solid_js_web.template)(`<hr style="border:none;border-top:1px solid var(--border-weak-base, #2e2e32);margin:2px 0">`);
var _tmpl$114 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="gap:4px;padding:8px 10px"><div><span>`);
var _tmpl$115 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=font-size:12px>`);
var _tmpl$116 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="border-left:3px solid var(--border-weak-base, #3f3f46);padding-left:10px;color:var(--text-weak, #888);display:flex;flex-direction:column;gap:2px">`);
var _tmpl$117 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="overflow-x:auto;border-radius:8px;border:1px solid var(--border-weak-base, #2e2e32)"><table style=width:100%;border-collapse:collapse;font-size:11.5px><thead><tr style="background:var(--surface-base, transparent)"></tr></thead><tbody>`);
var _tmpl$118 = /*#__PURE__*/ (0, solid_js_web.template)(`<th style="text-align:left;padding:6px 8px;font-weight:600;border-bottom:1px solid var(--border-weak-base, #2e2e32)">`);
var _tmpl$119 = /*#__PURE__*/ (0, solid_js_web.template)(`<tr>`);
var _tmpl$120 = /*#__PURE__*/ (0, solid_js_web.template)(`<td style="padding:5px 8px;border-top:1px solid var(--border-weak-base, #2e2e32);vertical-align:top">`);
var _tmpl$121 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div><span>MERMAID</span><span style="font-size:11px;color:var(--text-weak, #888)"></span></div><pre style="margin:0;padding:8px;border-radius:6px;background:var(--background-weak, rgba(128, 128, 128, 0.1));font-family:var(--font-mono, monospace);font-size:11px;line-height:1.2;overflow-x:auto">`);
var _tmpl$122 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="border-radius:8px;border:1px solid var(--border-weak-base, #2e2e32);background:var(--background-weak, rgba(128, 128, 128, 0.1));overflow:hidden"><div style="display:flex;justify-content:space-between;align-items:center;padding:4px 8px;background:var(--surface-base, transparent);border-bottom:1px solid var(--border-weak-base, #2e2e32)"><span></span></div><pre style="margin:0;padding:8px 10px;font-family:var(--font-mono, monospace);font-size:11px;line-height:1.4;overflow-x:auto"><code>`);
var _tmpl$123 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;align-items:flex-start;gap:6px><span>`);
var _tmpl$124 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style="font-family:var(--font-mono, monospace);font-weight:700">`);
var _tmpl$125 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style="color:var(--text-weak, #888);font-family:var(--font-mono, monospace)">`);
var _tmpl$126 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=margin:0;font-size:12px>`);
var _tmpl$127 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:4px><div><span style=font-size:12px></span><span style=opacity:0.7;font-family:monospace;font-size:11px></span></div><div style=display:flex;flex-wrap:wrap;gap:4px>`);
var _tmpl$128 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="display:flex;flex-shrink:0;justify-content:space-between;align-items:center;padding:6px 8px;border-radius:4px;font-size:11px"><span></span><button type=button style=border:none;background:transparent;color:inherit;cursor:pointer>✕`);
var _tmpl$129 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="display:flex;flex-direction:column;gap:4px;border-top:1px solid var(--border-weak-base, #2e2e32);padding-top:6px"><span style=opacity:0.75;font-size:11px>`);
var _tmpl$130 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=font-weight:600></div><div><span></span><span style=font-family:monospace;font-weight:600>`);
var _tmpl$131 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div><span></span><div style=display:flex;gap:4px></div></div><div><span></span><span style=font-family:monospace;font-size:11px>`);
var _tmpl$132 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=opacity:0.75;font-size:11px>`);
var _tmpl$133 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=font-weight:600></div><div><span></span><button type=button></button></div><div><span></span><button type=button>`);
var _tmpl$134 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=font-weight:600>`);
var _tmpl$135 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style=font-size:11px>`);
var _tmpl$136 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div><span style=font-weight:600></span><div style=display:flex;gap:4px>`);
var _tmpl$137 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div><span style=font-weight:600></span><span style=opacity:0.7;font-family:monospace;font-size:11px></span></div><div style=display:flex;flex-wrap:wrap;gap:4px>`);
var _tmpl$138 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=opacity:0.75;font-size:11px;font-family:monospace>`);
var _tmpl$139 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=font-weight:600></div><div><span></span><button type=button></button></div><div><span></span><div style=display:flex;gap:4px></div></div><div style=display:flex;flex-direction:column;gap:4px><div><span></span><span style=opacity:0.7;font-family:monospace;font-size:11px></span></div><div style=display:flex;flex-wrap:wrap;gap:4px></div></div><div><span></span><button type=button>`);
var _tmpl$140 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div><span style=font-weight:600></span></div><div><span></span><button type=button></button></div><div><span></span><div style=display:flex;gap:4px></div></div><div><span></span><div style=display:flex;gap:4px>`);
var _tmpl$141 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=font-weight:600></div><div><span></span><div style=display:flex;flex-wrap:wrap;gap:4px></div></div><div><span></span><div style=display:flex;flex-wrap:wrap;gap:4px>`);
var _tmpl$142 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div><div style=font-weight:600></div><button type=button></button></div><div><span></span><div style=display:flex;gap:4px;flex-wrap:wrap></div></div><div><span></span><span style=font-family:monospace></span></div><div><span></span><span style=font-family:monospace></span></div><div><span style=opacity:0.65;font-size:10px></span><button type=button>`);
var _tmpl$143 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=font-weight:600></div><div><span></span><div style=display:flex;gap:4px></div></div><div><span></span><span style=font-family:monospace></span></div><div style=display:flex;gap:6px;flex-wrap:wrap><button type=button></button><button type=button>`);
var _tmpl$144 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=font-weight:600></div><div><span></span><span style=font-family:monospace></span></div><div style=display:flex;gap:6px;flex-wrap:wrap><button type=button></button><button type=button></button><button type=button>`);
var _tmpl$145 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=font-weight:600></div><div><span></span><span style=font-family:monospace></span></div><div><span></span><span style=font-family:monospace></span></div><div><span></span><span style=font-family:monospace></span></div><div><span></span><span style=font-family:monospace>`);
var _tmpl$146 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:10px><div style=display:flex;flex-shrink:0;flex-wrap:wrap;gap:4px>`);
var _tmpl$147 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=font-size:11px;font-family:monospace><span style=opacity:0.9></span><span style=opacity:0.75>`);
var _tmpl$148 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style=opacity:0.65;font-size:10px>`);
var _tmpl$149 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=display:flex;flex-direction:column><span></span><span style=opacity:0.65;font-size:10px></span></div><button type=button>`);
var _tmpl$150 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;gap:6px;align-items:center><input type=text style="flex:1;padding:3px 6px;border-radius:4px;border:1px solid var(--border-weak-base, #3f3f46);background:transparent;color:inherit;font-family:monospace;font-size:11px"><select style="padding:3px 6px;border-radius:4px;border:1px solid var(--border-weak-base, #3f3f46);color:inherit;font-size:11px"><option value=default>default</option><option value=low>low</option><option value=medium>medium</option><option value=high>high</option></select><button type=button>`);
var _tmpl$151 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:4px><div><span style=font-family:monospace;font-weight:600></span><div style=display:flex;align-items:center;gap:6px><span style=opacity:0.8;font-family:monospace;font-size:11px></span><button type=button>`);
var _tmpl$152 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=display:flex;flex-direction:column><span style=font-family:monospace;font-size:11px></span><span style=opacity:0.65;font-size:10px></span></div><span style=font-family:monospace;font-size:11px>`);
var _tmpl$153 = /*#__PURE__*/ (0, solid_js_web.template)(`<div><div style=font-weight:600></div><div style=opacity:0.75;font-size:11px>`);
var _tmpl$154 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:2px><div><span></span><span style=font-family:monospace;font-size:11px>`);
var _tmpl$155 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=font-size:11px><strong></strong><span style=opacity:0.75>`);
var _tmpl$156 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:2px><div><span style=font-size:11px;font-weight:600></span><span style=font-family:monospace;font-size:10px;opacity:0.8></span></div><span style=opacity:0.65;font-size:10px;font-family:monospace>`);
var _tmpl$157 = /*#__PURE__*/ (0, solid_js_web.template)(`<span style=opacity:0.65;font-size:10px;font-family:monospace>`);
var _tmpl$158 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=display:flex;flex-direction:column;gap:2px><div><span></span><span style=font-family:monospace;font-size:10px;opacity:0.8>`);
var _tmpl$159 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="flex-shrink:0;padding:6px 8px;border-radius:4px;font-size:12px">`);
var _tmpl$160 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style=padding:16px;display:flex;flex-direction:column;gap:12px;min-height:0;overflow-y:auto><div style=display:flex;flex-shrink:0;justify-content:space-between;align-items:center><h2 style=font-size:16px;font-weight:600></h2><button type=button></button></div><p style=font-size:12px;opacity:0.7>`);
var _tmpl$161 = /*#__PURE__*/ (0, solid_js_web.template)(`<div style="width:min(1080px, 90vw);height:min(760px, 85vh);min-height:0;display:flex;flex-direction:column;padding:12px;gap:8px"><div style=display:flex;flex-shrink:0;justify-content:space-between;align-items:center><strong>Pantheon Cockpit</strong><button type=button></button></div><div style=flex:1;min-height:0;display:flex;flex-direction:column>`);
/** Read-only F3–F6 mirrors carried on the bridge snapshot (additive). */
const KNOWN_AGENTS = [
	"zeus",
	"athena",
	"apollo",
	"hermes",
	"aphrodite",
	"demeter",
	"themis",
	"iris"
];
function resolveRunningVersion() {
	return "2.8.1";
}
const PantheonBridge = _opencode_plugin_gui.Ipc.define({
	id: "pantheon-opencode.bridge",
	methods: {
		snapshot: {
			input: effect.Schema.String,
			output: effect.Schema.String
		},
		postBoardMessage: {
			input: effect.Schema.String,
			output: effect.Schema.String
		},
		saveSettings: {
			input: effect.Schema.String,
			output: effect.Schema.String
		},
		runAction: {
			input: effect.Schema.String,
			output: effect.Schema.String
		}
	}
});
function readNdjsonLines(filePath, limit = 80) {
	if (!(0, node_fs.existsSync)(filePath)) return [];
	try {
		const slice = (0, node_fs.readFileSync)(filePath, "utf8").trim().split(/\r?\n/).filter(Boolean).slice(-limit);
		const parsed = [];
		for (const line of slice) try {
			parsed.push(JSON.parse(line));
		} catch {}
		return parsed;
	} catch {
		return [];
	}
}
function resolveOpenCodeDbPaths() {
	const candidates = [
		process.env.PANTHEON_COST_DB,
		process.env.OPENCODE_DB,
		process.env.XDG_DATA_HOME ? (0, node_path.join)(process.env.XDG_DATA_HOME, "opencode", "opencode.db") : "",
		process.env.LOCALAPPDATA ? (0, node_path.join)(process.env.LOCALAPPDATA, "opencode", "opencode.db") : "",
		process.env.APPDATA ? (0, node_path.join)(process.env.APPDATA, "opencode", "opencode.db") : "",
		(0, node_path.join)((0, node_os.homedir)(), ".local", "share", "opencode", "opencode.db")
	];
	const seen = /* @__PURE__ */ new Set();
	const existing = [];
	for (const raw of candidates) {
		const candidate = raw?.trim();
		if (!candidate || seen.has(candidate)) continue;
		seen.add(candidate);
		if ((0, node_fs.existsSync)(candidate)) existing.push(candidate);
	}
	return existing;
}
async function openSqliteReadOnly(dbPath) {
	try {
		return new (await (import("node:sqlite"))).DatabaseSync(dbPath, { readOnly: true });
	} catch {
		return null;
	}
}
const COST_CACHE_TTL_MS = 1e4;
let guiCachedCosts = null;
async function readOpenCodeCosts() {
	const dbPaths = resolveOpenCodeDbPaths();
	if (dbPaths.length === 0) return {
		todayCostUSD: 0,
		monthCostUSD: 0,
		modelSpend: []
	};
	const now = Date.now();
	const startOfDay = /* @__PURE__ */ new Date();
	startOfDay.setHours(0, 0, 0, 0);
	const dayMs = startOfDay.getTime();
	const monthMs = now - 2592e6;
	for (const dbPath of dbPaths) {
		const db = await openSqliteReadOnly(dbPath);
		if (!db) continue;
		try {
			const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('message', 'session_message')").all().map((r) => String(r.name)));
			if (tables.size === 0) continue;
			let todayCostUSD = 0;
			let monthCostUSD = 0;
			for (const table of ["message", "session_message"]) {
				if (!tables.has(table)) continue;
				const row = db.prepare(`SELECT
              COALESCE(SUM(CASE WHEN time_created >= ? THEN CASE WHEN json_valid(data) THEN COALESCE(json_extract(data, '$.cost'), 0) ELSE 0 END ELSE 0 END), 0) AS today_cost,
              COALESCE(SUM(CASE WHEN time_created >= ? THEN CASE WHEN json_valid(data) THEN COALESCE(json_extract(data, '$.cost'), 0) ELSE 0 END ELSE 0 END), 0) AS month_cost
            FROM ${table}`).get(dayMs, monthMs);
				todayCostUSD += Number(row?.today_cost ?? 0) || 0;
				monthCostUSD += Number(row?.month_cost ?? 0) || 0;
			}
			let modelSpend = [];
			try {
				modelSpend = (await queryUsageHistory(dbPath, "30d", { now })).models.map((m) => ({
					providerID: m.providerID,
					modelID: m.modelID,
					tokens: m.totals.total,
					...m.estimatedUsd !== void 0 ? { estimatedUsd: m.estimatedUsd } : {},
					rows: m.rows
				})).sort((a, b) => (b.estimatedUsd ?? 0) - (a.estimatedUsd ?? 0) || b.tokens - a.tokens).slice(0, 8);
			} catch {
				modelSpend = [];
			}
			return {
				todayCostUSD,
				monthCostUSD,
				modelSpend
			};
		} catch {} finally {
			try {
				db.close();
			} catch {}
		}
	}
	return {
		todayCostUSD: 0,
		monthCostUSD: 0,
		modelSpend: []
	};
}
function normalizeWindowsDriveRoot(dir) {
	const trimmed = dir.trim();
	if (/^[a-zA-Z]:$/.test(trimmed)) return `${trimmed}\\`;
	return trimmed;
}
function normalizeDirForCompare(dir) {
	return dir.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
function extractAgentFromSessionTitle(title) {
	if (typeof title !== "string" || !title.trim()) return "subagent";
	const mentionMatch = title.match(/@([a-zA-Z0-9_-]+)/);
	if (mentionMatch?.[1]) return mentionMatch[1].toLowerCase();
	const prefixMatch = title.match(/^([a-zA-Z0-9_-]+)\s*:/);
	if (prefixMatch?.[1]) return prefixMatch[1].toLowerCase();
	const known = [
		"apollo",
		"hermes",
		"themis",
		"athena",
		"zeus",
		"artemis",
		"hephaestus",
		"atlas"
	];
	const lower = title.toLowerCase();
	return known.find((name) => lower.includes(name)) ?? "subagent";
}
async function readOpenCodeChildSessions(rootDirectory) {
	const dbPaths = resolveOpenCodeDbPaths();
	if (dbPaths.length === 0) return [];
	const normalizedRoot = normalizeDirForCompare(rootDirectory);
	for (const dbPath of dbPaths) {
		const db = await openSqliteReadOnly(dbPath);
		if (!db) continue;
		try {
			const existingTables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session_v2', 'session')").all().map((r) => String(r.name)));
			const collected = [];
			const seenIds = /* @__PURE__ */ new Set();
			const now = Date.now();
			for (const table of ["session_v2", "session"]) {
				if (!existingTables.has(table)) continue;
				const cols = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => String(c.name)));
				if (!cols.has("id") || !cols.has("parent_id")) continue;
				const timeCol = cols.has("time_updated") ? "time_updated" : cols.has("time_created") ? "time_created" : null;
				const selectCols = [
					"id",
					"parent_id",
					cols.has("agent") ? "agent" : "NULL AS agent",
					cols.has("title") ? "title" : "'' AS title",
					cols.has("directory") ? "directory" : "'' AS directory",
					cols.has("model") ? "model" : "NULL AS model",
					cols.has("cost") ? "cost" : "0 AS cost",
					cols.has("summary_files") ? "summary_files" : "0 AS summary_files",
					cols.has("summary_additions") ? "summary_additions" : "0 AS summary_additions",
					cols.has("summary_deletions") ? "summary_deletions" : "0 AS summary_deletions",
					cols.has("idle_outcome") ? "idle_outcome" : "NULL AS idle_outcome",
					timeCol ? `${timeCol} AS time_updated` : "0 AS time_updated",
					cols.has("time_archived") ? "time_archived" : "NULL AS time_archived"
				].join(", ");
				const orderClause = timeCol ? `ORDER BY ${timeCol} DESC` : "ORDER BY rowid DESC";
				const rows = db.prepare(`SELECT ${selectCols} FROM ${table}
             WHERE parent_id IS NOT NULL AND parent_id != ''
             ${orderClause} LIMIT 30`).all();
				const filtered = normalizedRoot && cols.has("directory") ? rows.filter((r) => {
					const dir = typeof r.directory === "string" ? normalizeDirForCompare(r.directory) : "";
					return Boolean(dir && dir === normalizedRoot);
				}) : rows;
				for (const r of filtered) {
					if (typeof r.id !== "string" || !r.id || seenIds.has(r.id)) continue;
					seenIds.add(r.id);
					const updated = Number(r.time_updated ?? 0);
					const isRecentActive = !(r.time_archived !== null && r.time_archived !== void 0) && Number.isFinite(updated) && now - updated < 3e4;
					const explicitAgent = typeof r.agent === "string" && r.agent.trim() ? r.agent.trim().toLowerCase() : "";
					const cleanTitle = typeof r.title === "string" && r.title.trim() ? r.title.trim() : void 0;
					const modelStr = typeof r.model === "string" && r.model.trim() ? r.model.trim() : void 0;
					const costNum = typeof r.cost === "number" && Number.isFinite(r.cost) ? r.cost : 0;
					const filesNum = typeof r.summary_files === "number" && Number.isFinite(r.summary_files) ? r.summary_files : 0;
					const addNum = typeof r.summary_additions === "number" && Number.isFinite(r.summary_additions) ? r.summary_additions : 0;
					const delNum = typeof r.summary_deletions === "number" && Number.isFinite(r.summary_deletions) ? r.summary_deletions : 0;
					const idleOutcome = typeof r.idle_outcome === "string" && r.idle_outcome.trim() ? r.idle_outcome.trim() : void 0;
					const status = isRecentActive ? "running" : idleOutcome && /error|fail/i.test(idleOutcome) ? "error" : "completed";
					collected.push({
						id: r.id,
						agent: explicitAgent || extractAgentFromSessionTitle(r.title),
						status,
						cost: costNum,
						...cleanTitle ? { title: cleanTitle } : {},
						...Number.isFinite(updated) && updated > 0 ? { updatedAt: updated } : {},
						...modelStr ? { model: modelStr } : {},
						...filesNum > 0 ? { filesChanged: filesNum } : {},
						...addNum > 0 ? { additions: addNum } : {},
						...delNum > 0 ? { deletions: delNum } : {},
						...idleOutcome ? { idleOutcome } : {}
					});
				}
			}
			if (collected.length > 0) return collected;
		} catch {} finally {
			try {
				db.close();
			} catch {}
		}
	}
	return [];
}
const VALID_TODO_STATUSES = /* @__PURE__ */ new Set([
	"in_progress",
	"pending",
	"completed",
	"cancelled"
]);
async function readOpenCodeTodos(directory) {
	const dbPaths = resolveOpenCodeDbPaths();
	if (dbPaths.length === 0) return [];
	const normalizedRoot = normalizeDirForCompare(directory);
	for (const dbPath of dbPaths) {
		const db = await openSqliteReadOnly(dbPath);
		if (!db) continue;
		try {
			const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => String(r.name)));
			const getCols = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => String(c.name)));
			const matchedSessionIds = /* @__PURE__ */ new Set();
			let hasDirectoryFilter = false;
			for (const sTable of ["session_v2", "session"]) {
				if (!tables.has(sTable)) continue;
				const cols = getCols(sTable);
				if (!cols.has("id")) continue;
				const timeCol = cols.has("time_updated") ? "time_updated" : cols.has("time_created") ? "time_created" : "";
				const orderClause = timeCol ? `ORDER BY ${timeCol} DESC` : "ORDER BY rowid DESC";
				const sel = ["id", cols.has("directory") ? "directory" : "NULL AS directory"].join(", ");
				const sRows = db.prepare(`SELECT ${sel} FROM ${sTable} ${orderClause} LIMIT 30`).all();
				if (cols.has("directory") && normalizedRoot) hasDirectoryFilter = true;
				for (const r of sRows) {
					if (typeof r.id !== "string" || !r.id) continue;
					if (cols.has("directory") && normalizedRoot) {
						const dir = typeof r.directory === "string" ? normalizeDirForCompare(r.directory) : "";
						if (!dir || dir !== normalizedRoot) continue;
					}
					matchedSessionIds.add(r.id);
					if (matchedSessionIds.size >= 12) break;
				}
			}
			if (hasDirectoryFilter && matchedSessionIds.size === 0) continue;
			for (const pTable of ["part", "session_part"]) {
				if (!tables.has(pTable)) continue;
				const pCols = getCols(pTable);
				if (!pCols.has("data")) continue;
				const pSelect = [
					pCols.has("session_id") ? "session_id" : "NULL AS session_id",
					pCols.has("type") ? "type" : "'' AS type",
					pCols.has("time_created") ? "time_created" : "0 AS time_created",
					"data"
				].join(", ");
				const pOrder = pCols.has("time_created") ? "ORDER BY time_created DESC, rowid DESC" : "ORDER BY rowid DESC";
				const pRows = db.prepare(`SELECT ${pSelect} FROM ${pTable} ${pOrder} LIMIT 250`).all();
				for (const row of pRows) {
					if (matchedSessionIds.size > 0 && typeof row.session_id === "string" && !matchedSessionIds.has(row.session_id)) continue;
					const data = parseJsonSafe(row.data);
					if (!data) continue;
					const pType = String(data.type ?? row.type ?? "").toLowerCase();
					const toolName = String(data.tool ?? data.name ?? "").toLowerCase();
					if (pType !== "tool" && toolName !== "todowrite") continue;
					if (toolName !== "todowrite") continue;
					const state = data.state && typeof data.state === "object" ? data.state : void 0;
					const status = typeof state?.status === "string" ? state.status.toLowerCase() : "";
					if (status && status !== "completed") continue;
					const rawTodos = (state?.input && typeof state.input === "object" ? state.input : data.input)?.todos;
					if (!Array.isArray(rawTodos)) continue;
					const items = [];
					for (const entry of rawTodos) {
						if (!entry || typeof entry !== "object") continue;
						const rec = entry;
						if (typeof rec.content !== "string" || !rec.content.trim()) continue;
						const st = String(rec.status ?? "").trim();
						if (!VALID_TODO_STATUSES.has(st)) continue;
						items.push({
							content: rec.content.trim(),
							status: st
						});
					}
					return items.slice(0, 40);
				}
			}
		} catch {} finally {
			try {
				db.close();
			} catch {}
		}
	}
	return [];
}
function parseJsonSafe(raw) {
	if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
	if (typeof raw !== "string" || !raw.trim()) return null;
	try {
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
	} catch {
		return null;
	}
}
function clipSummaryText(raw, max) {
	const clean = raw.trim();
	if (!clean) return "";
	return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
function extractDbMessagePayload(dataRaw) {
	const data = parseJsonSafe(dataRaw);
	if (!data) return { text: typeof dataRaw === "string" ? clipSummaryText(dataRaw, 500) : "" };
	const chunks = [];
	const content = data.content;
	if (typeof content === "string") chunks.push(content);
	else if (Array.isArray(content)) {
		for (const part of content) if (typeof part === "string") chunks.push(part);
		else if (part && typeof part === "object") {
			const rec = part;
			if (rec.type === "text" && typeof rec.text === "string") chunks.push(rec.text);
			else if (typeof rec.text === "string" && !rec.type) chunks.push(rec.text);
			else if (typeof rec.content === "string") chunks.push(rec.content);
		}
	} else if (typeof data.text === "string") chunks.push(data.text);
	let model;
	if (typeof data.model === "string" && data.model.trim()) model = data.model.trim();
	else if (data.model && typeof data.model === "object") {
		const m = data.model;
		if (typeof m.modelID === "string" && m.modelID) model = typeof m.providerID === "string" && m.providerID ? `${m.providerID}/${m.modelID}` : m.modelID;
	}
	const tokens = data.tokens && typeof data.tokens === "object" ? data.tokens : void 0;
	const errObj = data.error && typeof data.error === "object" ? data.error : void 0;
	const error = typeof data.error === "string" ? data.error : typeof errObj?.message === "string" ? errObj.message : void 0;
	return {
		text: clipSummaryText(chunks.join("\n"), 600),
		role: typeof data.role === "string" ? data.role : void 0,
		model,
		cost: typeof data.cost === "number" && Number.isFinite(data.cost) ? data.cost : void 0,
		tokensIn: typeof tokens?.input === "number" && Number.isFinite(tokens.input) ? tokens.input : void 0,
		tokensOut: typeof tokens?.output === "number" && Number.isFinite(tokens.output) ? tokens.output : void 0,
		error
	};
}
function extractDbToolPart(dataRaw, fallbackName) {
	const data = parseJsonSafe(dataRaw);
	if (!data) return { name: fallbackName || "tool" };
	const name = typeof data.name === "string" && data.name || typeof data.tool === "string" && data.tool || fallbackName || "tool";
	const state = parseJsonSafe(data.state) ?? {};
	const input = parseJsonSafe(state.input) ?? parseJsonSafe(data.input) ?? {};
	const meta = parseJsonSafe(state.metadata) ?? parseJsonSafe(data.metadata) ?? {};
	const status = typeof state.status === "string" ? state.status : data.executed === true ? "completed" : void 0;
	const rawTarget = typeof state.title === "string" && state.title || typeof input.filePath === "string" && input.filePath || typeof input.path === "string" && input.path || typeof input.command === "string" && input.command || typeof input.pattern === "string" && input.pattern || typeof input.description === "string" && input.description || "";
	const rawPreview = typeof state.error === "string" && state.error || typeof state.output === "string" && state.output || "";
	const linkedCandidate = typeof meta.sessionId === "string" && meta.sessionId || typeof meta.sessionID === "string" && meta.sessionID || typeof state.sessionId === "string" && state.sessionId || "";
	return {
		name,
		...status ? { status } : {},
		...rawTarget ? { target: clipSummaryText(rawTarget, 96) } : {},
		...rawPreview ? { preview: clipSummaryText(rawPreview, 180) } : {},
		...linkedCandidate.startsWith("ses_") ? { linkedSessionId: linkedCandidate } : {}
	};
}
async function readSessionSummaryFromDisk(rootDirectory, sessionId, agentHint) {
	let openableSessionId = sessionId.startsWith("ses_") ? sessionId : void 0;
	let title = sessionId;
	let agent = agentHint?.trim().toLowerCase() || "subagent";
	let model;
	let status;
	let cost;
	let tokensIn;
	let tokensOut;
	let filesChanged;
	let additions;
	let deletions;
	let promptPreview;
	let outputPreview;
	const tools = [];
	let mutatedFiles;
	const dbPaths = resolveOpenCodeDbPaths();
	for (const dbPath of dbPaths) {
		const db = await openSqliteReadOnly(dbPath);
		if (!db) continue;
		try {
			const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session_v2', 'session', 'session_message', 'message', 'session_part', 'part')").all().map((r) => String(r.name)));
			const getCols = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => String(c.name)));
			let targetSessionId = sessionId;
			const partTable = tables.has("session_part") ? "session_part" : tables.has("part") ? "part" : null;
			if (sessionId.startsWith("call_") && partTable) {
				const pCols = getCols(partTable);
				if (pCols.has("call_id") && pCols.has("data")) {
					const pSelect = [
						pCols.has("session_id") ? "session_id" : "NULL AS session_id",
						pCols.has("type") ? "type" : "'' AS type",
						"data"
					].join(", ");
					const partRow = db.prepare(`SELECT ${pSelect} FROM ${partTable} WHERE call_id = ? LIMIT 1`).get(sessionId);
					if (partRow) {
						const parsedTool = extractDbToolPart(partRow.data, String(partRow.type ?? "tool"));
						tools.push({
							name: parsedTool.name,
							...parsedTool.status ? { status: parsedTool.status } : {},
							...parsedTool.target ? { target: parsedTool.target } : {},
							...parsedTool.preview ? { preview: parsedTool.preview } : {}
						});
						if (parsedTool.target && title === sessionId) title = parsedTool.target;
						if (parsedTool.preview && !outputPreview) outputPreview = parsedTool.preview;
						if (parsedTool.status && !status) status = parsedTool.status;
						if (parsedTool.linkedSessionId) {
							targetSessionId = parsedTool.linkedSessionId;
							openableSessionId = parsedTool.linkedSessionId;
						} else if (typeof partRow.session_id === "string" && partRow.session_id.startsWith("ses_")) openableSessionId = partRow.session_id;
					}
				}
			}
			for (const sTable of ["session_v2", "session"]) {
				if (!tables.has(sTable)) continue;
				const sCols = getCols(sTable);
				if (!sCols.has("id")) continue;
				const sSelect = [
					"id",
					sCols.has("title") ? "title" : "'' AS title",
					sCols.has("agent") ? "agent" : "NULL AS agent",
					sCols.has("model") ? "model" : "NULL AS model",
					sCols.has("cost") ? "cost" : "NULL AS cost",
					sCols.has("tokens_input") ? "tokens_input" : "NULL AS tokens_input",
					sCols.has("tokens_output") ? "tokens_output" : "NULL AS tokens_output",
					sCols.has("summary_files") ? "summary_files" : "NULL AS summary_files",
					sCols.has("summary_additions") ? "summary_additions" : "NULL AS summary_additions",
					sCols.has("summary_deletions") ? "summary_deletions" : "NULL AS summary_deletions",
					sCols.has("summary_diffs") ? "summary_diffs" : "NULL AS summary_diffs",
					sCols.has("idle_outcome") ? "idle_outcome" : "NULL AS idle_outcome",
					sCols.has("time_updated") ? "time_updated" : "0 AS time_updated",
					sCols.has("time_archived") ? "time_archived" : "NULL AS time_archived"
				].join(", ");
				const sRow = db.prepare(`SELECT ${sSelect} FROM ${sTable} WHERE id = ? LIMIT 1`).get(targetSessionId);
				if (!sRow) continue;
				openableSessionId = String(sRow.id);
				if (typeof sRow.title === "string" && sRow.title.trim()) title = sRow.title.trim();
				if (typeof sRow.agent === "string" && sRow.agent.trim()) agent = sRow.agent.trim().toLowerCase();
				else if (title !== sessionId) {
					const guessed = extractAgentFromSessionTitle(title);
					if (guessed !== "subagent") agent = guessed;
				}
				if (typeof sRow.model === "string" && sRow.model.trim()) model = sRow.model.trim();
				if (typeof sRow.cost === "number" && Number.isFinite(sRow.cost)) cost = sRow.cost;
				if (typeof sRow.tokens_input === "number" && Number.isFinite(sRow.tokens_input)) tokensIn = sRow.tokens_input;
				if (typeof sRow.tokens_output === "number" && Number.isFinite(sRow.tokens_output)) tokensOut = sRow.tokens_output;
				if (typeof sRow.summary_files === "number" && sRow.summary_files > 0) filesChanged = sRow.summary_files;
				if (typeof sRow.summary_additions === "number" && sRow.summary_additions > 0) additions = sRow.summary_additions;
				if (typeof sRow.summary_deletions === "number" && sRow.summary_deletions > 0) deletions = sRow.summary_deletions;
				if (typeof sRow.summary_diffs === "string" && sRow.summary_diffs.trim()) try {
					const diffs = JSON.parse(sRow.summary_diffs);
					if (Array.isArray(diffs)) {
						const files = diffs.map((d) => d && typeof d === "object" ? String(d.file ?? d.path ?? "") : "").filter(Boolean);
						if (files.length > 0) mutatedFiles = files.slice(0, 20);
					}
				} catch {}
				const updated = Number(sRow.time_updated ?? 0);
				const recent = !(sRow.time_archived !== null && sRow.time_archived !== void 0) && Number.isFinite(updated) && Date.now() - updated < 3e4;
				const outcome = typeof sRow.idle_outcome === "string" ? sRow.idle_outcome.trim() : void 0;
				status = recent ? "running" : outcome && /error|fail/i.test(outcome) ? "error" : outcome || "completed";
				break;
			}
			const msgTable = tables.has("session_message") ? "session_message" : tables.has("message") ? "message" : null;
			if (msgTable && targetSessionId.startsWith("ses_")) {
				const mCols = getCols(msgTable);
				if (mCols.has("session_id") && mCols.has("data")) {
					const mOrder = mCols.has("seq") ? "ORDER BY seq ASC" : mCols.has("time_created") ? "ORDER BY time_created ASC" : "ORDER BY rowid ASC";
					const mSelect = [mCols.has("type") ? "type" : "'' AS type", "data"].join(", ");
					const msgRows = db.prepare(`SELECT ${mSelect} FROM ${msgTable} WHERE session_id = ? ${mOrder} LIMIT 60`).all(targetSessionId);
					for (const mr of msgRows) {
						const parsed = extractDbMessagePayload(mr.data);
						const mType = typeof mr.type === "string" && mr.type || parsed.role || "";
						if (mType === "user" && !promptPreview && parsed.text) promptPreview = clipSummaryText(parsed.text, 400);
						else if (mType === "assistant") {
							if (parsed.text) outputPreview = parsed.text;
							else if (parsed.error && !outputPreview) outputPreview = `Error: ${parsed.error}`;
							if (!model && parsed.model) model = parsed.model;
							if (cost === void 0 && parsed.cost !== void 0) cost = parsed.cost;
							if (tokensIn === void 0 && parsed.tokensIn !== void 0) tokensIn = parsed.tokensIn;
							if (tokensOut === void 0 && parsed.tokensOut !== void 0) tokensOut = parsed.tokensOut;
						}
					}
				}
			}
			if (partTable && targetSessionId.startsWith("ses_")) {
				const pCols = getCols(partTable);
				if (pCols.has("session_id") && pCols.has("data")) {
					const pOrder = pCols.has("time_created") ? "ORDER BY time_created DESC" : pCols.has("ordinal") ? "ORDER BY ordinal DESC" : "ORDER BY rowid DESC";
					const pTypeFilter = pCols.has("type") ? "AND type = 'tool'" : "";
					const pSelect = [pCols.has("type") ? "type" : "'tool' AS type", "data"].join(", ");
					const pRows = db.prepare(`SELECT ${pSelect} FROM ${partTable} WHERE session_id = ? ${pTypeFilter} ${pOrder} LIMIT 16`).all(targetSessionId);
					for (const pr of pRows.reverse()) {
						const parsed = extractDbToolPart(pr.data, String(pr.type ?? "tool"));
						if (!pCols.has("type")) {
							const raw = parseJsonSafe(pr.data);
							if (raw && raw.type !== "tool") continue;
						}
						tools.push({
							name: parsed.name,
							...parsed.status ? { status: parsed.status } : {},
							...parsed.target ? { target: parsed.target } : {},
							...parsed.preview ? { preview: parsed.preview } : {}
						});
					}
				}
			}
			if (openableSessionId || tools.length > 0 || outputPreview || promptPreview) break;
		} catch {} finally {
			try {
				db.close();
			} catch {}
		}
	}
	const matchedEvents = readNdjsonLines((0, node_path.join)(rootDirectory, ".pantheon", "telemetry", "cockpit-events.ndjson"), 150).filter((ev) => {
		const evAgent = ev.agent?.trim().toLowerCase();
		return ev.stepKey === sessionId || ev.threadId === sessionId || agent !== "subagent" && evAgent === agent;
	}).slice(-8).reverse().map((ev) => ({
		kind: ev.kind ?? ev.type ?? "event",
		detail: clipSummaryText(ev.detail ?? ev.stepKey ?? ev.status ?? "", 200),
		ts: typeof ev.timestamp === "number" ? ev.timestamp : 0
	}));
	const ledgerPath = (0, node_path.join)(rootDirectory, ".pantheon", "ledger", "step-ledger.json");
	if ((0, node_fs.existsSync)(ledgerPath)) try {
		const ledger = JSON.parse((0, node_fs.readFileSync)(ledgerPath, "utf8"));
		const step = Object.entries(ledger.steps ?? {}).find(([stepKey, s]) => stepKey === sessionId || s.stepKey === sessionId || agent !== "subagent" && s.agent?.trim().toLowerCase() === agent)?.[1];
		if (step) {
			if (!promptPreview && typeof step.objective === "string" && step.objective.trim()) promptPreview = clipSummaryText(step.objective, 400);
			if (!status && typeof step.state === "string") status = step.state;
			if (!outputPreview && typeof step.blockReason === "string" && step.blockReason.trim()) outputPreview = `Blocked: ${step.blockReason.trim()}`;
			if (!mutatedFiles && Array.isArray(step.mutatedFiles)) {
				const files = step.mutatedFiles.filter((f) => typeof f === "string");
				if (files.length > 0) mutatedFiles = files.slice(0, 20);
			}
		}
	} catch {}
	const matchedMessages = readNdjsonLines((0, node_path.join)(rootDirectory, ".pantheon", "board", "messages.ndjson"), 100).filter((m) => {
		if (m.body.includes(sessionId)) return true;
		if (agent === "subagent") return false;
		const from = m.from.trim().replace(/^@+/, "").toLowerCase();
		const mentions = m.mentions.map((x) => x.trim().replace(/^@+/, "").toLowerCase());
		return from === agent || mentions.includes(agent);
	}).slice(-6).reverse().map((m) => ({
		seq: m.seq,
		from: m.from,
		body: clipSummaryText(m.body, 200)
	}));
	return {
		id: sessionId,
		...openableSessionId ? { openableSessionId } : {},
		title,
		agent,
		...model ? { model } : {},
		...status ? { status } : {},
		...cost !== void 0 ? { cost } : {},
		...tokensIn !== void 0 ? { tokensIn } : {},
		...tokensOut !== void 0 ? { tokensOut } : {},
		...filesChanged !== void 0 ? { filesChanged } : {},
		...additions !== void 0 ? { additions } : {},
		...deletions !== void 0 ? { deletions } : {},
		...promptPreview ? { promptPreview } : {},
		...outputPreview ? { outputPreview } : {},
		tools: tools.slice(-12),
		...mutatedFiles ? { mutatedFiles } : {},
		events: matchedEvents,
		messages: matchedMessages
	};
}
function atomicWriteFile(filePath, content, mode) {
	(0, node_fs.mkdirSync)((0, node_path.dirname)(filePath), { recursive: true });
	const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
	(0, node_fs.writeFileSync)(tmpPath, content, mode !== void 0 ? {
		encoding: "utf8",
		mode
	} : "utf8");
	(0, node_fs.renameSync)(tmpPath, filePath);
}
function xdgConfigRoot() {
	return process.env.XDG_CONFIG_HOME ?? (0, node_path.join)(process.env.HOME ?? (0, node_os.homedir)(), ".config");
}
function globalOverridesPath() {
	return (0, node_path.join)(xdgConfigRoot(), "opencode", "pantheon-overrides.json");
}
function projectOverridesPath(workspaceDir) {
	return (0, node_path.join)(workspaceDir, ".pantheon", "overrides.json");
}
function readOneOverrides(filePath) {
	try {
		const parsed = JSON.parse((0, node_fs.readFileSync)(filePath, "utf8"));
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
function readOverridesLoad(workspaceDir) {
	const globalRead = readOneOverrides(globalOverridesPath());
	const projectRead = readOneOverrides(projectOverridesPath(workspaceDir));
	return {
		global: globalRead.value,
		project: projectRead.value,
		corruptGlobal: globalRead.corrupt
	};
}
function userOpenCodeConfigPath() {
	return (0, node_path.join)(xdgConfigRoot(), "opencode", "opencode.json");
}
function readGoalLoopPrefs() {
	const fallback = { ...DEFAULT_GOAL_LOOP_PREFS };
	try {
		const raw = JSON.parse((0, node_fs.readFileSync)(userOpenCodeConfigPath(), "utf8"))?.options?.goal_loop;
		if (raw && typeof raw === "object") return {
			enabled: typeof raw.enabled === "boolean" ? raw.enabled : fallback.enabled,
			cooldownMs: typeof raw.cooldownMs === "number" && raw.cooldownMs >= 1e3 ? Math.floor(raw.cooldownMs) : fallback.cooldownMs,
			maxContinuations: typeof raw.maxContinuations === "number" && raw.maxContinuations >= 1 ? Math.min(200, Math.floor(raw.maxContinuations)) : fallback.maxContinuations
		};
	} catch {}
	return fallback;
}
function writeUserOption(key, value) {
	const filePath = userOpenCodeConfigPath();
	let doc = {};
	try {
		const parsed = JSON.parse((0, node_fs.readFileSync)(filePath, "utf8"));
		if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) doc = parsed;
	} catch {}
	const options = typeof doc.options === "object" && doc.options !== null && !Array.isArray(doc.options) ? { ...doc.options } : {};
	options[key] = value;
	doc.options = options;
	atomicWriteFile(filePath, `${JSON.stringify(doc, null, 2)}\n`);
}
function decisionRouterPath() {
	return (0, node_path.join)(xdgConfigRoot(), "pantheon", "decision-router.json");
}
function readDecisionBudgets() {
	const fallback = { ...DEFAULT_DECISION_BUDGETS };
	try {
		const raw = JSON.parse((0, node_fs.readFileSync)(decisionRouterPath(), "utf8"))?.budget;
		if (raw && typeof raw === "object") return {
			monthlyUsd: typeof raw.monthlyUsd === "number" && raw.monthlyUsd > 0 ? raw.monthlyUsd : fallback.monthlyUsd,
			perDecisionUsd: typeof raw.perDecisionUsd === "number" && raw.perDecisionUsd > 0 ? raw.perDecisionUsd : fallback.perDecisionUsd
		};
	} catch {}
	return fallback;
}
function writeDecisionBudget(budgets) {
	const filePath = decisionRouterPath();
	let doc = {};
	try {
		const parsed = JSON.parse((0, node_fs.readFileSync)(filePath, "utf8"));
		if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) doc = parsed;
	} catch {
		throw new Error("decision-router.json unreadable — repair via `decision-router setup-model`");
	}
	doc.budget = { ...budgets };
	atomicWriteFile(filePath, `${JSON.stringify(doc, null, 2)}\n`, 384);
}
function readAuthProviders() {
	const names = /* @__PURE__ */ new Set();
	try {
		const xdgData = process.env.XDG_DATA_HOME ?? (0, node_path.join)(process.env.HOME ?? (0, node_os.homedir)(), ".local", "share");
		const parsed = JSON.parse((0, node_fs.readFileSync)((0, node_path.join)(xdgData, "opencode", "auth.json"), "utf8"));
		for (const key of Object.keys(parsed)) names.add(key);
	} catch {}
	return names;
}
function readConfigProviders() {
	const names = /* @__PURE__ */ new Set();
	try {
		const parsed = JSON.parse((0, node_fs.readFileSync)(userOpenCodeConfigPath(), "utf8"));
		for (const key of Object.keys(parsed?.providers ?? {})) names.add(key);
	} catch {}
	return names;
}
function guiTuiPrefsPath() {
	return (0, node_path.join)(xdgConfigRoot(), "opencode", ".pantheon", "tui-prefs.json");
}
function readTuiPrefsFromDisk() {
	try {
		return normalizeTuiPrefs(JSON.parse((0, node_fs.readFileSync)(guiTuiPrefsPath(), "utf8")));
	} catch {
		return DEFAULT_TUI_PREFS;
	}
}
function writeTuiPrefsToDisk(prefs) {
	atomicWriteFile(guiTuiPrefsPath(), `${JSON.stringify(prefs, null, 2)}\n`);
}
function readAgentModelsFromDisk(workspaceDir) {
	const candidates = [(0, node_path.join)(workspaceDir, ".pantheon", "active-preset.json"), globalActivePresetPath()];
	const agentsMap = {};
	for (const candidate of candidates) {
		if (!(0, node_fs.existsSync)(candidate)) continue;
		try {
			const agents = JSON.parse((0, node_fs.readFileSync)(candidate, "utf8"))?.overrides?.agents;
			if (agents && typeof agents === "object" && !Array.isArray(agents)) {
				for (const [k, v] of Object.entries(agents)) if (!agentsMap[k] && v && typeof v === "object") agentsMap[k] = v;
			}
		} catch {}
	}
	return KNOWN_AGENTS.map((agent) => {
		const entry = agentsMap[agent];
		return {
			agent,
			model: typeof entry?.model === "string" ? entry.model : "",
			variant: typeof entry?.variant === "string" ? entry.variant : typeof entry?.reasoning_effort === "string" ? entry.reasoning_effort : "default"
		};
	});
}
function writeAgentModelToDisk(workspaceDir, agent, model, variant) {
	if (!KNOWN_AGENTS.includes(agent)) throw new Error(`Unknown canonical agent "${agent}"`);
	const targetPath = (0, node_path.join)(workspaceDir, ".pantheon", "active-preset.json");
	let doc = {
		version: 1,
		preset: PRESET_NONE,
		source: "gui-settings"
	};
	if ((0, node_fs.existsSync)(targetPath)) try {
		const parsed = JSON.parse((0, node_fs.readFileSync)(targetPath, "utf8"));
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) doc = parsed;
	} catch {}
	const overrides = doc.overrides && typeof doc.overrides === "object" && !Array.isArray(doc.overrides) ? { ...doc.overrides } : {};
	const agents = overrides.agents && typeof overrides.agents === "object" && !Array.isArray(overrides.agents) ? { ...overrides.agents } : {};
	const trimmedModel = model.trim();
	if (!trimmedModel) delete agents[agent];
	else {
		const entry = { model: trimmedModel };
		if (variant === "low" || variant === "medium" || variant === "high") entry.variant = variant;
		agents[agent] = entry;
	}
	overrides.agents = agents;
	doc.overrides = overrides;
	doc.updated_at = (/* @__PURE__ */ new Date()).toISOString();
	atomicWriteFile(targetPath, `${JSON.stringify(doc, null, 2)}\n`);
}
function updateCheckStatePath() {
	const stateDir = process.env.XDG_STATE_HOME ?? (0, node_path.join)(process.env.HOME ?? (0, node_os.homedir)(), ".local", "state");
	return (0, node_path.join)(stateDir, "pantheon", "update-check.json");
}
function readUpdateCheckState() {
	try {
		return JSON.parse((0, node_fs.readFileSync)(updateCheckStatePath(), "utf8"));
	} catch {
		return {};
	}
}
function persistUpdateCheckState(previous, latest) {
	try {
		const next = withKnownLatest(nextCheckState(previous, latest ? {
			version: latest,
			message: ""
		} : null, Date.now()), latest);
		atomicWriteFile(updateCheckStatePath(), `${JSON.stringify(next, null, 2)}\n`);
	} catch {}
}
let guiGoalLoopRestartPending = false;
let guiSelectedUpdateChannel = null;
let guiCachedLegacyAudit = null;
let guiCachedChangelog = null;
async function readSnapshotFromDisk(directory) {
	const explicitDirectory = normalizeWindowsDriveRoot(directory);
	const root = explicitDirectory || process.cwd();
	const workspaceMissing = !explicitDirectory || !(0, node_fs.existsSync)(root);
	const runningVersion = resolveRunningVersion();
	const messages = readNdjsonLines((0, node_path.join)(root, ".pantheon", "board", "messages.ndjson"), 80);
	const events = readNdjsonLines((0, node_path.join)(root, ".pantheon", "telemetry", "cockpit-events.ndjson"), 100);
	const activeJobs = [];
	const seenJobIds = /* @__PURE__ */ new Set();
	const statePath = (0, node_path.join)(root, ".pantheon", "board", "state.json");
	if ((0, node_fs.existsSync)(statePath)) try {
		const state = JSON.parse((0, node_fs.readFileSync)(statePath, "utf8"));
		if (Array.isArray(state)) for (const job of state) {
			if (!job || typeof job !== "object") continue;
			const rec = job;
			const id = typeof rec.taskID === "string" ? rec.taskID : typeof rec.id === "string" ? rec.id : "";
			if (!id || seenJobIds.has(id)) continue;
			seenJobIds.add(id);
			activeJobs.push({
				id,
				agent: typeof rec.agent === "string" && rec.agent ? rec.agent : "specialist",
				status: typeof rec.state === "string" ? rec.state : typeof rec.status === "string" ? rec.status : "unknown",
				cost: typeof rec.cost === "number" ? rec.cost : 0
			});
		}
		else if (state && typeof state === "object") {
			const legacy = state.jobs;
			if (legacy && typeof legacy === "object") for (const [id, job] of Object.entries(legacy)) {
				if (seenJobIds.has(id)) continue;
				seenJobIds.add(id);
				activeJobs.push({
					id,
					agent: job.agent ?? "specialist",
					status: job.status ?? "unknown",
					cost: typeof job.cost === "number" ? job.cost : 0
				});
			}
		}
	} catch {}
	const signalsDir = (0, node_path.join)(root, ".pantheon", "deepwork", "board-signals");
	if ((0, node_fs.existsSync)(signalsDir)) try {
		for (const file of (0, node_fs.readdirSync)(signalsDir)) {
			if (!file.endsWith(".signal.json")) continue;
			try {
				const sig = JSON.parse((0, node_fs.readFileSync)((0, node_path.join)(signalsDir, file), "utf8"));
				const id = sig.jobId ?? file.replace(".signal.json", "");
				if (seenJobIds.has(id)) continue;
				seenJobIds.add(id);
				activeJobs.push({
					id,
					agent: sig.agent ?? "specialist",
					status: sig.status ?? "completed",
					cost: typeof sig.cost === "number" ? sig.cost : 0
				});
			} catch {}
		}
	} catch {}
	const childSessions = await readOpenCodeChildSessions(root);
	for (const child of childSessions) {
		if (seenJobIds.has(child.id)) continue;
		seenJobIds.add(child.id);
		activeJobs.push(child);
	}
	const eventJobIndex = /* @__PURE__ */ new Map();
	for (const ev of events) {
		const kind = ev.kind ?? ev.type ?? "";
		if (kind !== "subagent:start" && kind !== "subagent:stop" && kind !== "ephemeral:worker") continue;
		const agent = typeof ev.agent === "string" && ev.agent ? ev.agent : "subagent";
		const key = ev.stepKey || ev.threadId || `${agent}:${ev.timestamp}`;
		if (seenJobIds.has(key)) continue;
		const status = kind === "subagent:start" ? "running" : ev.severity === "error" ? "error" : "completed";
		const existingIdx = eventJobIndex.get(key);
		const evTitle = (ev.detail || ev.stepKey || "").trim().slice(0, 100) || void 0;
		const evUpdated = typeof ev.timestamp === "number" && Number.isFinite(ev.timestamp) && ev.timestamp > 0 ? ev.timestamp : void 0;
		if (existingIdx !== void 0) {
			const existing = activeJobs[existingIdx];
			if (existing) {
				existing.status = status;
				if (evUpdated) existing.updatedAt = evUpdated;
			}
		} else {
			eventJobIndex.set(key, activeJobs.length);
			activeJobs.push({
				id: key,
				agent,
				status,
				cost: 0,
				...evTitle ? { title: evTitle } : {},
				...evUpdated ? { updatedAt: evUpdated } : {}
			});
		}
	}
	const load = readOverridesLoad(root);
	const merged = mergedOverrides(load);
	const overridesCount = Object.keys(merged).length;
	const behaviorsGlobal = SETTINGS_BEHAVIORS.map((b) => ({
		id: b.id,
		title: b.title,
		description: b.description,
		kind: b.kind,
		enabled: !isBehaviorDisabled(load.global, b.id),
		projectOverride: load.project[b.id] !== void 0
	}));
	const behaviorsProject = SETTINGS_BEHAVIORS.map((b) => ({
		id: b.id,
		title: b.title,
		description: b.description,
		kind: b.kind,
		enabled: !isBehaviorDisabled(merged, b.id),
		projectOverride: load.project[b.id] !== void 0
	}));
	let gateMode = "shadow";
	let cockpitAutoOpen = false;
	let cockpitShowTodo = true;
	const settingsPath = (0, node_path.join)(root, ".pantheon", "cockpit-settings.json");
	if ((0, node_fs.existsSync)(settingsPath)) try {
		const cfg = JSON.parse((0, node_fs.readFileSync)(settingsPath, "utf8"));
		if (typeof cfg.gateMode === "string" && cfg.gateMode) gateMode = cfg.gateMode;
		if (typeof cfg.autoOpen === "boolean") cockpitAutoOpen = cfg.autoOpen;
		if (typeof cfg.showTodo === "boolean") cockpitShowTodo = cfg.showTodo;
	} catch {}
	const globalPreset = readActivePresetMarker(globalActivePresetPath());
	const projectPreset = readActivePresetMarker((0, node_path.join)(root, ".pantheon", "active-preset.json"));
	const activePreset = globalPreset?.name ?? "none";
	const presetProjectOverride = projectPreset?.name ?? null;
	const visionModel = readConfiguredVisionModel(root);
	const agentModels = readAgentModelsFromDisk(root);
	const decisionRead = readDecisionRouterConfig();
	const dec = decisionRead.config;
	const decisionTarget = dec.selection.provider ? `${dec.selection.provider}/${dec.selection.model ?? ""}` : DECISION_TARGET_CYCLE[0] ?? "openai-decisions/gpt-6-luna";
	const authProviders = readAuthProviders();
	const configProviders = readConfigProviders();
	const credentials = DECISION_KNOWN_PROVIDERS.map((provider) => {
		const status = credentialStatus(provider, process.env, authProviders, configProviders);
		const cred = DECISION_PROVIDER_CREDENTIALS[provider] ?? { note: "" };
		return {
			provider,
			status: status === "missing" ? "MISSING" : status,
			note: cred.note
		};
	});
	const goalLoop = readGoalLoopPrefs();
	const budgets = readDecisionBudgets();
	const j1Mode = j1ModeFromEnv(process.env);
	const j1Threshold = j1ThresholdFromEnv(process.env);
	const j1DisabledByOverride = isBehaviorDisabled(merged, "gate-j1-risk-gate");
	const tuiPrefs = readTuiPrefsFromDisk();
	const updateState = readUpdateCheckState();
	const updateChannel = guiSelectedUpdateChannel ?? updateChannelFor(runningVersion);
	if (guiCachedLegacyAudit === null) try {
		guiCachedLegacyAudit = scanLegacyArtifacts({
			workspaceDir: root,
			runningVersion
		}).summary;
	} catch {
		guiCachedLegacyAudit = null;
	}
	if (guiCachedChangelog === null) try {
		const md = await readChangelogForBundle(require("url").pathToFileURL(__filename).href ? require("url").pathToFileURL(__filename).href : root);
		if (md) {
			const hl = extractHighlights(md, runningVersion);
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
				guiCachedChangelog = items;
			} else guiCachedChangelog = [];
		} else guiCachedChangelog = [];
	} catch {
		guiCachedChangelog = [];
	}
	const installHealth = classifyInstallVersion(runningVersion);
	const overridesHealth = classifyOverridesHealth(load);
	const decisionHealth = classifyDecisionConfigHealth();
	const doctor = {
		installVersion: installHealth.installed ?? "unknown",
		installStatus: installHealth.status,
		nodeVersion: process.versions.node,
		nodeSupported: isSupportedNodeFloor(process.versions.node),
		overridesStatus: overridesHealth.status,
		overridesUnknownCount: overridesHealth.unknownIds.length,
		decisionStatus: decisionHealth.status
	};
	const aboutTab = buildAboutTab(runningVersion, {
		nodeVersion: process.versions.node,
		platform: process.platform,
		preset: projectPreset?.name ?? globalPreset?.name ?? null,
		decisionEnabled: dec.enabled,
		j1Mode,
		languagePref: resolveLanguage(tuiPrefs.layout?.language),
		workspaceDir: root
	});
	const toolsGroup = aboutTab.groups.find((g) => g.rows.some((r) => r.id.startsWith("about.tools.")));
	const aboutToolGroups = (toolsGroup?.rows ?? []).map((r) => ({
		name: r.name,
		value: r.value,
		note: r.note ?? ""
	}));
	const aboutToolsTitle = toolsGroup?.title ?? "";
	const commandsGroup = aboutTab.groups.find((g) => g.rows.some((r) => r.id === "about.commands"));
	const aboutCommandGroups = commandsGroup ? [{
		title: commandsGroup.title ?? "",
		rows: commandsGroup.rows.map((r) => ({
			id: r.id,
			name: r.name,
			value: r.value,
			note: r.note ?? ""
		}))
	}] : [];
	const mainIsPt = resolveLanguage(tuiPrefs.layout?.language) === "pt-BR";
	let artifacts = [];
	try {
		const now = Date.now();
		artifacts = scanPantheonArtifacts(root).slice(0, 60).map((a) => ({
			id: a.id,
			kind: a.kind,
			title: a.title,
			relPath: a.relPath,
			path: a.path,
			lineCount: a.lineCount,
			bytes: a.bytes,
			...a.tasksTotal !== void 0 ? {
				tasksDone: a.tasksDone ?? 0,
				tasksTotal: a.tasksTotal
			} : {},
			age: formatArtifactAge(a.modifiedMs, now, mainIsPt)
		}));
	} catch {
		artifacts = [];
	}
	const artifactsCount = artifacts.length;
	let attention = [];
	let steps = [];
	let stepsCorrupt = false;
	let gateSummary = "";
	let deepwork = {
		state: "empty",
		totalPlans: 0,
		corruptCount: 0,
		overflowCount: 0,
		plans: []
	};
	let waterfall = {
		state: "empty",
		corruptLines: 0,
		scannedLines: 0,
		spans: []
	};
	let audit = {
		approvalsSummary: {
			pendingCount: 0,
			corrupt: false,
			state: "empty",
			totalCheckpoints: 0,
			overflowCount: 0,
			corruptEntries: 0
		},
		pending: [],
		history: [],
		decisionsTotal: 0,
		decisionsInvalidHash: 0,
		decisionsRecent: [],
		counselTotal: 0,
		counselRecent: [],
		verdictsRecent: [],
		designEvidence: {
			state: "empty",
			recordedRuns: 0
		}
	};
	let surfaces = [];
	let outcomeThreads = {
		totalMessages: 0,
		headSeq: 0,
		groups: []
	};
	try {
		const cockpit = buildCockpitSnapshot({
			workspaceDir: root,
			children: [],
			isPt: mainIsPt
		});
		attention = cockpit.attention.slice(0, 8).map((i) => ({
			category: i.category,
			title: i.title,
			detail: i.detail.slice(0, 160),
			agent: i.agent,
			...i.seq !== void 0 ? { seq: i.seq } : {}
		}));
		steps = cockpit.flightdeck.steps.slice(0, 10).map((st) => ({
			stepKey: st.stepKey,
			state: st.state,
			agent: st.agent,
			objective: st.objective.slice(0, 120),
			mutatedCount: st.mutatedCount,
			...st.receiptId ? { receiptId: st.receiptId } : {},
			...st.bestOfN ? { bestOfN: { ...st.bestOfN } } : {}
		}));
		stepsCorrupt = cockpit.flightdeck.stepsCorrupt;
		gateSummary = cockpit.flightdeck.gateSummary;
		if (cockpit.deepwork) deepwork = {
			state: cockpit.deepwork.state,
			totalPlans: cockpit.deepwork.totalPlans,
			corruptCount: cockpit.deepwork.corruptCount,
			overflowCount: cockpit.deepwork.overflowCount,
			plans: cockpit.deepwork.plans.slice(0, 20).map((plan) => ({
				slug: plan.slug,
				title: plan.title,
				state: plan.state,
				tasksDone: plan.tasksDone,
				tasksTotal: plan.tasksTotal,
				tasksBlocked: plan.tasksBlocked,
				tasksTruncated: plan.tasksTruncated,
				tasks: plan.tasks.slice(0, 8).map((task) => ({
					id: task.id,
					state: task.state,
					title: task.title
				})),
				pendingDecisionCount: plan.pendingDecisionCount,
				pendingDecisions: plan.pendingDecisions.slice(0, 5).map((dec) => ({
					id: dec.id,
					question: dec.question
				})),
				doneWhenCount: plan.doneWhenCount,
				updatedAt: plan.updatedAt,
				journalTail: plan.journalTail.slice(-3).map((ev) => ({
					type: ev.type,
					timestamp: ev.timestamp,
					...ev.taskId ? { taskId: ev.taskId } : {}
				})),
				...plan.error ? { error: plan.error } : {}
			}))
		};
		if (cockpit.flightdeck.waterfall) {
			const wf = cockpit.flightdeck.waterfall;
			waterfall = {
				state: wf.state,
				corruptLines: wf.corruptLines,
				scannedLines: wf.scannedLines,
				spans: wf.spans.slice(-8).map((span) => ({
					operationName: span.operationName,
					traceId: span.traceId,
					spanId: span.spanId,
					...span.parentSpanId ? { parentSpanId: span.parentSpanId } : {},
					durationMs: span.durationMs,
					status: span.status
				}))
			};
		}
		if (cockpit.audit) {
			const checkpoints = cockpit.audit.approvals.checkpoints;
			const toApprovalRow = (cp) => ({
				id: cp.id,
				status: cp.status,
				...cp.tool ? { tool: cp.tool } : {},
				...cp.stepKey ? { stepKey: cp.stepKey } : {}
			});
			audit = {
				approvalsSummary: { ...cockpit.audit.approvalsSummary },
				...cockpit.audit.approvals.error ? { approvalsError: cockpit.audit.approvals.error } : {},
				pending: checkpoints.filter((cp) => cp.status === "pending").slice(0, 5).map((cp) => ({
					...toApprovalRow(cp),
					...cp.expiresInMs !== void 0 ? { expiresInMs: cp.expiresInMs } : {}
				})),
				history: checkpoints.filter((cp) => cp.status !== "pending").slice(0, 5).map((cp) => ({
					...toApprovalRow(cp),
					...cp.approver ? { approver: cp.approver } : {},
					...cp.reason ? { reason: cp.reason } : {}
				})),
				decisionsTotal: cockpit.audit.decisions.totalDecisions,
				decisionsInvalidHash: cockpit.audit.decisions.invalidHashCount,
				decisionsRecent: cockpit.audit.decisionsRecent.map((d) => ({
					decision: d.decision,
					effect: d.effect,
					policyVersion: d.policyVersion,
					sessionID: d.sessionID,
					hashValid: d.hashValid
				})),
				counselTotal: cockpit.audit.counselTotal ?? 0,
				counselRecent: (cockpit.audit.counselRecent ?? []).map((c) => ({
					decision: c.decision,
					tierLabel: c.tierLabel,
					policyVersion: c.policyVersion,
					sessionID: c.sessionID,
					verdict: c.verdict,
					hashValid: c.hashValid,
					ts: c.ts
				})),
				verdictsRecent: cockpit.audit.verdictsRecent.map((v) => ({
					verdict: v.verdict,
					summary: v.summary,
					agent: v.agent,
					severity: v.severity,
					...v.lensBreakdown ? { lensBreakdown: v.lensBreakdown.map((lens) => ({
						lens: lens.lens,
						count: lens.count,
						ruleIds: [...lens.ruleIds]
					})) } : {}
				})),
				designEvidence: { ...cockpit.audit.designEvidence },
				...cockpit.audit.teamwork ? { teamwork: { boardMessageCount: cockpit.audit.teamwork.boardMessageCount } } : {}
			};
		}
		surfaces = cockpit.overview.surfaces.map((s) => ({
			label: s.label,
			status: s.status
		}));
		outcomeThreads = {
			totalMessages: cockpit.threads.totalMessages,
			headSeq: cockpit.threads.headSeq,
			groups: cockpit.threads.groups.slice(0, 6).map((g) => {
				const wsSet = /* @__PURE__ */ new Set();
				let messageCount = 0;
				for (const th of g.threads) {
					messageCount += th.messages.length;
					for (const ws of th.workstreams) if (ws.workstream) wsSet.add(ws.workstream);
				}
				return {
					goal: g.goal,
					latestSeq: g.latestSeq,
					statusTag: g.statusTag,
					threadCount: g.threads.length,
					messageCount,
					workstreams: [...wsSet].slice(0, 6)
				};
			})
		};
	} catch {}
	const todos = await readOpenCodeTodos(root);
	let costs = guiCachedCosts;
	const nowMs = Date.now();
	if (!costs || nowMs - costs.fetchedAt >= COST_CACHE_TTL_MS) try {
		costs = {
			...await readOpenCodeCosts(),
			fetchedAt: nowMs
		};
		guiCachedCosts = costs;
	} catch {
		costs = costs ?? {
			todayCostUSD: 0,
			monthCostUSD: 0,
			modelSpend: [],
			fetchedAt: nowMs
		};
	}
	const { todayCostUSD, monthCostUSD, modelSpend } = costs;
	const autonomyReadOnlyGroups = buildAutonomyTab({
		goalLoop,
		budgets,
		goalLoopRestartPending: guiGoalLoopRestartPending,
		languagePref: mainIsPt ? "pt-BR" : "en",
		goals: listPersistedGoals(root),
		schedules: listSchedules(root)
	}).groups.filter((g) => g.rows.some((r) => r.id.startsWith("autonomy.goals.") || r.id.startsWith("autonomy.schedules."))).map((g) => ({
		title: g.title ?? "",
		rows: g.rows.map((r) => ({
			id: r.id,
			name: r.name,
			value: r.value,
			note: r.note ?? ""
		}))
	}));
	let memorySectionLines = [];
	let playbookSectionLines = [];
	try {
		memorySectionLines = buildMemorySectionLines(root, { isPt: mainIsPt });
	} catch {}
	try {
		playbookSectionLines = buildPlaybooksSectionLines(root, { isPt: mainIsPt });
	} catch {}
	return {
		messages,
		events,
		activeJobs,
		todayCostUSD,
		monthCostUSD,
		modelSpend,
		overridesCount,
		corruptGlobalOverrides: load.corruptGlobal,
		gateMode,
		cockpitAutoOpen,
		cockpitShowTodo,
		artifactsCount,
		artifacts,
		attention,
		steps,
		stepsCorrupt,
		gateSummary,
		surfaces,
		outcomeThreads,
		todos,
		workspaceDirectory: root,
		workspaceMissing,
		activePreset,
		presetProjectOverride,
		visionModel,
		agentModels,
		decisionEnabled: dec.enabled,
		decisionMode: dec.selection.mode,
		decisionTarget,
		decisionConsent: dec.egress_consent,
		decisionCorrupt: decisionRead.corrupt,
		decisionCandidates: [...dec.enabled_candidates],
		credentials,
		goalLoop,
		goalLoopRestartPending: guiGoalLoopRestartPending,
		budgets,
		j1Mode,
		j1Threshold,
		j1DisabledByOverride,
		tuiPrefs,
		updateChannel,
		lastUpdateCheckMs: updateState.lastCheckMs ?? null,
		latestVersion: updateState.lastNotifiedVersion ?? null,
		legacyAudit: guiCachedLegacyAudit,
		doctor,
		changelogHighlights: guiCachedChangelog ?? [],
		aboutToolGroups,
		aboutToolsTitle,
		behaviorsGlobal,
		behaviorsProject,
		deepwork,
		waterfall,
		audit,
		autonomyReadOnlyGroups,
		aboutCommandGroups,
		memorySectionLines,
		playbookSectionLines
	};
}
function appendBoardMessageToDisk(payloadRaw) {
	try {
		const payload = JSON.parse(payloadRaw);
		const root = normalizeWindowsDriveRoot(payload.directory ?? "") || process.cwd();
		const body = String(payload.body ?? "").trim();
		if (!body) return JSON.stringify({
			ok: false,
			error: "Empty message"
		});
		const boardDir = (0, node_path.join)(root, ".pantheon", "board");
		(0, node_fs.mkdirSync)(boardDir, { recursive: true });
		const msgPath = (0, node_path.join)(boardDir, "messages.ndjson");
		const existing = readNdjsonLines(msgPath, 500);
		const nextSeq = existing.length > 0 ? (existing[existing.length - 1]?.seq ?? 0) + 1 : 1;
		const mentions = [...body.matchAll(/@([a-zA-Z0-9_-]+)/g)].map((m) => `@${m[1]}`);
		const record = {
			seq: nextSeq,
			timestamp: Date.now(),
			channel: payload.channel?.trim() || "default",
			from: "user",
			mentions,
			tag: "note",
			body
		};
		(0, node_fs.appendFileSync)(msgPath, `${JSON.stringify(record)}\n`, "utf8");
		return JSON.stringify({
			ok: true,
			seq: nextSeq
		});
	} catch (err) {
		return JSON.stringify({
			ok: false,
			error: err instanceof Error ? err.message : "Failed to post board message"
		});
	}
}
function saveSettingsToDisk(payloadRaw) {
	try {
		const payload = JSON.parse(payloadRaw);
		const root = normalizeWindowsDriveRoot(payload.directory ?? "") || process.cwd();
		const pantheonDir = (0, node_path.join)(root, ".pantheon");
		(0, node_fs.mkdirSync)(pantheonDir, { recursive: true });
		if (typeof payload.gateMode === "string" || typeof payload.cockpitAutoOpen === "boolean" || typeof payload.cockpitShowTodo === "boolean") {
			const settingsPath = (0, node_path.join)(pantheonDir, "cockpit-settings.json");
			let current = {};
			if ((0, node_fs.existsSync)(settingsPath)) try {
				const parsed = JSON.parse((0, node_fs.readFileSync)(settingsPath, "utf8"));
				if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) current = parsed;
			} catch {
				current = {};
			}
			if (typeof payload.gateMode === "string") current.gateMode = payload.gateMode;
			if (typeof payload.cockpitAutoOpen === "boolean") current.autoOpen = payload.cockpitAutoOpen;
			if (typeof payload.cockpitShowTodo === "boolean") current.showTodo = payload.cockpitShowTodo;
			atomicWriteFile(settingsPath, `${JSON.stringify(current, null, 2)}\n`);
		}
		if (typeof payload.preset === "string") {
			const globalPath = globalActivePresetPath();
			if (payload.preset === "none") clearActivePreset(globalPath);
			else writeActivePreset(globalPath, payload.preset);
		}
		if (typeof payload.visionModel === "string") writeConfiguredVisionModel(payload.visionModel, root);
		if (payload.agentModel) writeAgentModelToDisk(root, payload.agentModel.agent, payload.agentModel.model, payload.agentModel.variant);
		if (payload.overrideToggle) {
			const { id, scope, enabled } = payload.overrideToggle;
			const load = readOverridesLoad(root);
			const target = enabled ? "enabled" : "disabled";
			if (scope === "project") {
				const nextProject = setOverrideState(load.project, id, target, "toggled in Pantheon GUI");
				atomicWriteFile(projectOverridesPath(root), serializeOverrides(nextProject));
			} else {
				if (!canWriteOverrides(load)) return JSON.stringify({
					ok: false,
					error: "Global overrides file unreadable — repair with `doctor --fix`"
				});
				const nextGlobal = setOverrideState(load.global, id, target, "toggled in Pantheon GUI");
				atomicWriteFile(globalOverridesPath(), serializeOverrides(nextGlobal));
			}
		}
		if (typeof payload.decisionEnabled === "boolean" || typeof payload.decisionMode === "string" || typeof payload.decisionTarget === "string" || typeof payload.decisionConsent === "boolean") {
			const read = readDecisionRouterConfig();
			if (read.corrupt) return JSON.stringify({
				ok: false,
				error: "Decision router config is corrupt; refusing to overwrite"
			});
			let nextCfg = read.config;
			if (typeof payload.decisionConsent === "boolean") nextCfg = applyDecisionRow(nextCfg, "decision.consent", payload.decisionConsent ? "granted" : "not granted");
			if (typeof payload.decisionMode === "string") nextCfg = applyDecisionRow(nextCfg, "decision.selection.mode", payload.decisionMode);
			if (typeof payload.decisionTarget === "string") nextCfg = applyDecisionRow(nextCfg, "decision.selection.target", payload.decisionTarget);
			if (typeof payload.decisionEnabled === "boolean") {
				const guarded = setDecisionEnabled(nextCfg, payload.decisionEnabled);
				if (!guarded.ok) return JSON.stringify({
					ok: false,
					error: guarded.reason
				});
				nextCfg = guarded.config;
			}
			writeDecisionRouterConfig(nextCfg);
		}
		if (payload.goalLoop) {
			const current = readGoalLoopPrefs();
			writeUserOption("goal_loop", {
				enabled: typeof payload.goalLoop.enabled === "boolean" ? payload.goalLoop.enabled : current.enabled,
				maxContinuations: typeof payload.goalLoop.maxContinuations === "number" && payload.goalLoop.maxContinuations >= 1 && payload.goalLoop.maxContinuations <= 200 ? Math.floor(payload.goalLoop.maxContinuations) : current.maxContinuations,
				cooldownMs: typeof payload.goalLoop.cooldownMs === "number" && payload.goalLoop.cooldownMs >= 1e3 ? Math.floor(payload.goalLoop.cooldownMs) : current.cooldownMs
			});
			guiGoalLoopRestartPending = true;
		}
		if (typeof payload.budgetMonthly === "string" || typeof payload.budgetPerDecision === "string") {
			const current = readDecisionBudgets();
			const monthly = typeof payload.budgetMonthly === "string" ? parseUsd(payload.budgetMonthly) : current.monthlyUsd;
			const perDecision = typeof payload.budgetPerDecision === "string" ? parseUsd(payload.budgetPerDecision) : current.perDecisionUsd;
			if (monthly === null || perDecision === null) return JSON.stringify({
				ok: false,
				error: "Invalid USD budget value"
			});
			writeDecisionBudget({
				monthlyUsd: monthly,
				perDecisionUsd: perDecision
			});
		}
		if (payload.tuiPref) {
			const current = readTuiPrefsFromDisk();
			const copy = JSON.parse(JSON.stringify(current));
			applyTuiRow(copy, payload.tuiPref.id, payload.tuiPref.value);
			writeTuiPrefsToDisk(copy);
		}
		if (payload.updateChannel === "stable" || payload.updateChannel === "beta") guiSelectedUpdateChannel = payload.updateChannel;
		return JSON.stringify({ ok: true });
	} catch (err) {
		return JSON.stringify({
			ok: false,
			error: err instanceof Error ? err.message : "Failed to save Pantheon settings"
		});
	}
}
async function runActionOnDisk(payloadRaw) {
	try {
		const payload = JSON.parse(payloadRaw);
		const root = normalizeWindowsDriveRoot(payload.directory ?? "") || process.cwd();
		const runningVersion = resolveRunningVersion();
		const channel = payload.channel ?? guiSelectedUpdateChannel ?? updateChannelFor(runningVersion);
		if (payload.action === "read-session-summary") {
			const req = payload;
			const sid = typeof req.sessionId === "string" ? req.sessionId.trim() : "";
			if (!sid) return JSON.stringify({
				ok: false,
				error: "missing sessionId"
			});
			const summary = await readSessionSummaryFromDisk(root, sid, req.agent);
			return JSON.stringify({
				ok: true,
				summary
			});
		}
		if (payload.action === "read-artifact") {
			const wanted = payload.artifactId;
			const known = scanPantheonArtifacts(root).find((a) => a.id === wanted);
			if (!known) return JSON.stringify({
				ok: false,
				error: "unknown artifact"
			});
			try {
				const rawContent = (0, node_fs.readFileSync)(known.path, "utf8");
				const lines = formatArtifactBlocks((0, node_fs.readFileSync)(known.path, "utf8"), 110);
				return JSON.stringify({
					ok: true,
					title: known.title,
					path: known.path,
					lineCount: known.lineCount,
					bytes: known.bytes,
					tasksDone: known.tasksDone,
					tasksTotal: known.tasksTotal,
					age: formatArtifactAge(known.modifiedMs, Date.now(), resolveLanguage(readTuiPrefsFromDisk().layout?.language) === "pt-BR"),
					lines,
					content: rawContent
				});
			} catch {
				return JSON.stringify({
					ok: false,
					error: "unreadable artifact"
				});
			}
		}
		if (payload.action === "read-memory-search") {
			const lines = buildMemorySectionLines(root, {
				query: String(payload.query ?? ""),
				isPt: resolveLanguage(readTuiPrefsFromDisk().layout?.language) === "pt-BR"
			});
			return JSON.stringify({
				ok: true,
				lines
			});
		}
		if (payload.action === "update-check") {
			const prev = readUpdateCheckState();
			let latest = null;
			try {
				const json = await (await fetch(registryUrlForChannel(channel), { signal: AbortSignal.timeout(5e3) })).json();
				latest = typeof json?.version === "string" && json.version ? json.version : null;
			} catch {
				latest = null;
			}
			persistUpdateCheckState(prev, latest);
			const isNewer = latest ? isNewerUpdateAvailable(runningVersion, latest) : false;
			return JSON.stringify({
				ok: true,
				message: latest ? isNewer ? `Update available: v${latest} (channel: ${channel})` : `Up to date on v${runningVersion} (latest: v${latest})` : "Could not reach npm registry (offline or timeout)"
			});
		}
		if (payload.action === "update-run") {
			const pkgSpec = channel === "beta" ? "pantheon-opencode@beta" : "pantheon-opencode";
			const runCmd = (cmd, args) => new Promise((resolve) => {
				(0, node_child_process.execFile)(cmd, args, {
					cwd: root,
					timeout: 6e4,
					windowsHide: true
				}, (err) => resolve(err ?? null));
			});
			let err = await runCmd("opencode", [
				"plugin",
				"update",
				pkgSpec
			]);
			if (err) err = await runCmd("opencode", [
				"plugin",
				"add",
				pkgSpec
			]);
			if (err) err = await runCmd("npm", [
				"install",
				"-g",
				pkgSpec
			]);
			if (err) return JSON.stringify({
				ok: false,
				error: `Run in terminal: opencode plugin update ${pkgSpec}`
			});
			return JSON.stringify({
				ok: true,
				message: `Updated ${pkgSpec} — restart OpenCode to reload`
			});
		}
		if (payload.action === "legacy-scan") {
			const scan = scanLegacyArtifacts({
				workspaceDir: root,
				runningVersion
			});
			guiCachedLegacyAudit = scan.summary;
			return JSON.stringify({
				ok: true,
				message: scan.summary.total === 0 ? "No legacy or obsolete files detected" : `Found ${scan.summary.total} item(s) (${formatBytes(scan.summary.totalBytes)})`
			});
		}
		if (payload.action === "legacy-clean") {
			const res = cleanLegacyArtifacts({
				workspaceDir: root,
				runningVersion
			});
			guiCachedLegacyAudit = scanLegacyArtifacts({
				workspaceDir: root,
				runningVersion
			}).summary;
			return JSON.stringify({
				ok: true,
				message: `Removed ${res.removed.length} item(s) (${formatBytes(res.reclaimedBytes)}), ${res.migratedRecords} record(s) migrated`
			});
		}
		if (payload.action === "legacy-purge") {
			const res = purgeAllPantheonData({
				workspaceDir: root,
				runningVersion
			});
			guiCachedLegacyAudit = scanLegacyArtifacts({
				workspaceDir: root,
				runningVersion
			}).summary;
			return JSON.stringify({
				ok: true,
				message: `Purged ${res.removed.length} item(s) (${formatBytes(res.reclaimedBytes)})`
			});
		}
		return JSON.stringify({
			ok: false,
			error: `Unknown action "${payload.action ?? ""}"`
		});
	} catch (err) {
		return JSON.stringify({
			ok: false,
			error: err instanceof Error ? err.message : "Action failed"
		});
	}
}
const [sharedSnapshot, setSharedSnapshot] = (0, solid_js.createSignal)({
	messages: [],
	events: [],
	activeJobs: [],
	todayCostUSD: 0,
	monthCostUSD: 0,
	modelSpend: [],
	overridesCount: 0,
	corruptGlobalOverrides: false,
	gateMode: "shadow",
	cockpitAutoOpen: false,
	cockpitShowTodo: true,
	artifactsCount: 0,
	artifacts: [],
	attention: [],
	steps: [],
	stepsCorrupt: false,
	gateSummary: "",
	surfaces: [],
	outcomeThreads: {
		totalMessages: 0,
		headSeq: 0,
		groups: []
	},
	todos: [],
	workspaceDirectory: "",
	workspaceMissing: false,
	activePreset: PRESET_NONE,
	presetProjectOverride: null,
	visionModel: "auto",
	agentModels: KNOWN_AGENTS.map((agent) => ({
		agent,
		model: "",
		variant: "default"
	})),
	decisionEnabled: false,
	decisionMode: "local",
	decisionTarget: DECISION_TARGET_CYCLE[0] ?? "openai-decisions/gpt-6-luna",
	decisionConsent: false,
	decisionCorrupt: false,
	decisionCandidates: [],
	credentials: DECISION_KNOWN_PROVIDERS.map((provider) => ({
		provider,
		status: "MISSING",
		note: DECISION_PROVIDER_CREDENTIALS[provider]?.note ?? ""
	})),
	goalLoop: { ...DEFAULT_GOAL_LOOP_PREFS },
	goalLoopRestartPending: false,
	budgets: { ...DEFAULT_DECISION_BUDGETS },
	j1Mode: "shadow",
	j1Threshold: .8,
	j1DisabledByOverride: false,
	tuiPrefs: DEFAULT_TUI_PREFS,
	updateChannel: "stable",
	lastUpdateCheckMs: null,
	latestVersion: null,
	legacyAudit: null,
	doctor: {
		installVersion: "unknown",
		installStatus: "unknown",
		nodeVersion: "26.x",
		nodeSupported: true,
		overridesStatus: "clean",
		overridesUnknownCount: 0,
		decisionStatus: "absent"
	},
	changelogHighlights: [],
	aboutToolGroups: [],
	aboutToolsTitle: "",
	behaviorsGlobal: SETTINGS_BEHAVIORS.map((b) => ({
		id: b.id,
		title: b.title,
		description: b.description,
		kind: b.kind,
		enabled: true,
		projectOverride: false
	})),
	behaviorsProject: SETTINGS_BEHAVIORS.map((b) => ({
		id: b.id,
		title: b.title,
		description: b.description,
		kind: b.kind,
		enabled: true,
		projectOverride: false
	})),
	deepwork: {
		state: "empty",
		totalPlans: 0,
		corruptCount: 0,
		overflowCount: 0,
		plans: []
	},
	waterfall: {
		state: "empty",
		corruptLines: 0,
		scannedLines: 0,
		spans: []
	},
	audit: {
		approvalsSummary: {
			pendingCount: 0,
			corrupt: false,
			state: "empty",
			totalCheckpoints: 0,
			overflowCount: 0,
			corruptEntries: 0
		},
		pending: [],
		history: [],
		decisionsTotal: 0,
		decisionsInvalidHash: 0,
		decisionsRecent: [],
		counselTotal: 0,
		counselRecent: [],
		verdictsRecent: [],
		designEvidence: {
			state: "empty",
			recordedRuns: 0
		}
	},
	autonomyReadOnlyGroups: [],
	aboutCommandGroups: [],
	memorySectionLines: [],
	playbookSectionLines: []
});
const [activeDirectory, setActiveDirectory] = (0, solid_js.createSignal)("");
const [manualDirectory, setManualDirectory] = (0, solid_js.createSignal)("");
const [requestedSubTab, setRequestedSubTab] = (0, solid_js.createSignal)(null);
const [uiError, setUiError] = (0, solid_js.createSignal)(null);
const [uiNotice, setUiNotice] = (0, solid_js.createSignal)(null);
const [hostAppearanceMode, setHostAppearanceMode] = (0, solid_js.createSignal)(null);
const [domLightTheme, setDomLightTheme] = (0, solid_js.createSignal)(false);
function parseRgbLuminance(color) {
	const parts = color.match(/[\d.]+/g)?.map(Number);
	if (!parts || parts.length < 3) return null;
	if (parts.length >= 4 && parts[3] === 0) return null;
	const [r = 0, g = 0, b = 0] = parts;
	return .299 * r + .587 * g + .114 * b;
}
function detectDomIsLight() {
	try {
		if (typeof document !== "undefined") {
			const bodyLum = document.body ? parseRgbLuminance(getComputedStyle(document.body).backgroundColor) : null;
			if (bodyLum !== null) return bodyLum > 150;
			const rootLum = document.documentElement ? parseRgbLuminance(getComputedStyle(document.documentElement).backgroundColor) : null;
			if (rootLum !== null) return rootLum > 150;
			for (const el of [document.documentElement, document.body]) {
				if (!el) continue;
				const attr = el.getAttribute("data-theme") ?? el.getAttribute("data-color-scheme") ?? el.getAttribute("data-color-mode") ?? "";
				if (/light/i.test(attr)) return true;
				if (/dark/i.test(attr)) return false;
				if (el.classList?.contains("light")) return true;
				if (el.classList?.contains("dark")) return false;
			}
		}
		if (typeof window !== "undefined" && typeof window.matchMedia === "function") return window.matchMedia("(prefers-color-scheme: light)").matches;
		return false;
	} catch {
		return false;
	}
}
function refreshGuiTheme() {
	setDomLightTheme(detectDomIsLight());
}
let themeListenerRefCount = 0;
let detachThemeListeners = null;
function attachGuiThemeListeners() {
	refreshGuiTheme();
	themeListenerRefCount += 1;
	if (themeListenerRefCount === 1) {
		const cleanups = [];
		if (typeof window !== "undefined") {
			const onFocus = () => refreshGuiTheme();
			window.addEventListener("focus", onFocus);
			cleanups.push(() => window.removeEventListener("focus", onFocus));
			if (typeof window.matchMedia === "function") {
				const mql = window.matchMedia("(prefers-color-scheme: light)");
				const onMediaChange = () => refreshGuiTheme();
				if (typeof mql.addEventListener === "function") {
					mql.addEventListener("change", onMediaChange);
					cleanups.push(() => mql.removeEventListener("change", onMediaChange));
				}
			}
		}
		if (typeof document !== "undefined") {
			const onVisibility = () => {
				if (document.visibilityState === "visible") refreshGuiTheme();
			};
			document.addEventListener("visibilitychange", onVisibility);
			cleanups.push(() => document.removeEventListener("visibilitychange", onVisibility));
			if (typeof MutationObserver !== "undefined") {
				const observer = new MutationObserver(() => refreshGuiTheme());
				const opts = {
					attributes: true,
					attributeFilter: [
						"style",
						"class",
						"data-theme",
						"data-color-scheme",
						"data-color-mode"
					]
				};
				if (document.documentElement) observer.observe(document.documentElement, opts);
				if (document.body) observer.observe(document.body, opts);
				cleanups.push(() => observer.disconnect());
			}
		}
		detachThemeListeners = () => {
			for (const fn of cleanups) try {
				fn();
			} catch {}
		};
	}
	return () => {
		themeListenerRefCount = Math.max(0, themeListenerRefCount - 1);
		if (themeListenerRefCount === 0 && detachThemeListeners) {
			detachThemeListeners();
			detachThemeListeners = null;
		}
	};
}
/** Reactive check for light host theme (`ctx.appearance.mode()` or DOM/media fallback). */
function guiIsLight() {
	const hostMode = hostAppearanceMode();
	if (hostMode !== null) return hostMode === "light";
	return domLightTheme();
}
/** Semantic accent colors with AA contrast on the host's current background. */
function guiAccents() {
	return guiIsLight() ? {
		warn: "#b45309",
		info: "#5b46e5",
		info2: "#1d4ed8",
		ok: "#047857",
		bad: "#b91c1c",
		accentBg: "#5b46e5",
		accentFg: "#ffffff",
		muted: "#475569"
	} : {
		warn: "#fbbf24",
		info: "#a896ff",
		info2: "#7dd3fc",
		ok: "#49d9ab",
		bad: "#f87171",
		accentBg: "#a896ff",
		accentFg: "#0b1020",
		muted: "#667085"
	};
}
function renderPantheonBrandMark(size = 18) {
	const light = guiIsLight();
	const primary = light ? "#5b46e5" : "#a896ff";
	const ink = light ? "#0b1020" : "#f5f3ff";
	const bg = light ? "#f5f3ff" : "#0b1020";
	return (() => {
		var _el$ = _tmpl$(), _el$3 = _el$.firstChild.nextSibling, _el$4 = _el$3.nextSibling, _el$5 = _el$4.nextSibling;
		(0, solid_js_web.setAttribute)(_el$, "width", size);
		(0, solid_js_web.setAttribute)(_el$, "height", size);
		(0, solid_js_web.setAttribute)(_el$3, "fill", bg);
		(0, solid_js_web.setAttribute)(_el$3, "stroke", primary);
		(0, solid_js_web.setAttribute)(_el$4, "fill", ink);
		(0, solid_js_web.setAttribute)(_el$5, "stroke", ink);
		return _el$;
	})();
}
function guiLang() {
	return resolveLanguage(sharedSnapshot().tuiPrefs.layout?.language);
}
function tr(en, pt) {
	return guiLang() === "pt-BR" ? pt : en;
}
function guiStatusLabel(rawStatus) {
	switch (rawStatus.trim().toLowerCase()) {
		case "running": return tr("running", "em execução");
		case "completed": return tr("completed", "concluído");
		case "done": return tr("done", "concluído");
		case "blocked": return tr("blocked", "bloqueado");
		case "rolled_back": return tr("rolled back", "revertido");
		case "error": return tr("error", "erro");
		case "failed": return tr("failed", "falhou");
		case "idle": return tr("idle", "ocioso");
		case "waiting": return tr("waiting", "aguardando");
		case "pending": return tr("pending", "pendente");
		case "active": return tr("active", "ativo");
		case "root": return tr("coordinator", "coordenador");
		default: return rawStatus;
	}
}
function guiArtifactKindLabel(kind) {
	switch (kind) {
		case "all": return tr("All", "Todos");
		case "plan": return tr("Plan", "Plano");
		case "report": return tr("Report", "Relatório");
		case "adr": return tr("Decision (ADR)", "Decisão (ADR)");
	}
}
function guiJ1ModeLabel(mode) {
	switch (mode) {
		case "off": return tr("Off", "Desligado");
		case "shadow": return tr("Log only (shadow)", "Só registrar (shadow)");
		case "warn": return tr("Warn", "Avisar");
		case "enforce": return tr("Block (enforce)", "Bloquear (enforce)");
		default: return mode;
	}
}
function guiSurfaceTone(status) {
	if (/corrupt|corromp|missing|ausente|error|erro|ileg[íi]vel/i.test(status)) return "bad";
	if (/active|ativo|ready|pronto|done|conclu/i.test(status)) return "ok";
	return "muted";
}
function formatGuiRelativeTime(ts) {
	if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return "";
	const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1e3));
	if (diffSec < 60) return tr(`${diffSec}s ago`, `há ${diffSec}s`);
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin < 60) return tr(`${diffMin}m ago`, `há ${diffMin}m`);
	const diffHr = Math.floor(diffMin / 60);
	if (diffHr < 24) return tr(`${diffHr}h ago`, `há ${diffHr}h`);
	const diffDays = Math.floor(diffHr / 24);
	return tr(`${diffDays}d ago`, `há ${diffDays}d`);
}
function formatGuiClock(ts) {
	if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return "";
	try {
		return new Date(ts).toLocaleTimeString([], {
			hour: "2-digit",
			minute: "2-digit"
		});
	} catch {
		return "";
	}
}
function pickNonEmptyDir(...candidates) {
	for (const candidate of candidates) if (typeof candidate === "string") {
		const normalized = normalizeWindowsDriveRoot(candidate);
		if (normalized) return normalized;
	}
	return "";
}
function resolveHostDirectory(ctx, explicit) {
	const direct = normalizeWindowsDriveRoot(explicit?.() ?? "");
	if (direct) return direct;
	const session = ctx.sessions?.current?.();
	const screenDir = ctx.screen?.current?.()?.file?.root;
	const ctxAny = ctx;
	return pickNonEmptyDir(session?.directory, session?.location?.directory, screenDir, session?.listedProject?.worktree, session?.project?.worktree, session?.workspace?.directory, ctxAny.project?.directory, ctxAny.project?.worktree, ctxAny.workspace?.directory);
}
function resolveServerId(ctx) {
	const current = ctx.sessions?.current?.()?.server?.id;
	if (current) return current;
	const firstTab = ctx.sessions?.list?.()?.[0]?.server?.id;
	if (firstTab) return firstTab;
	const serverIds = ctx.servers?.list?.() ?? [];
	return serverIds.map((id) => ctx.servers.get(id)).find((s) => s?.builtin)?.id ?? serverIds[0];
}
function resolveActiveDirectory(ctx, explicit) {
	const manual = normalizeWindowsDriveRoot(manualDirectory());
	if (manual) return manual;
	const hostDir = resolveHostDirectory(ctx, explicit);
	if (hostDir) return hostDir;
	const cached = normalizeWindowsDriveRoot(activeDirectory());
	if (cached) return cached;
	try {
		const sessions = ctx.sessions?.list?.() ?? [];
		for (const item of sessions) {
			const ref = item;
			const listedDir = pickNonEmptyDir(ref?.location?.directory, ref?.directory, ref?.listedProject?.worktree, ref?.project?.worktree, ref?.workspace?.directory);
			if (listedDir) return listedDir;
		}
	} catch {}
	return "";
}
function renderMythEmblem(agentId, x, y, color) {
	const id = agentId.toLowerCase();
	return (() => {
		var _el$6 = _tmpl$2();
		(0, solid_js_web.setAttribute)(_el$6, "transform", `translate(${x}, ${y})`);
		(0, solid_js_web.setAttribute)(_el$6, "stroke", color);
		(0, solid_js_web.insert)(_el$6, id === "zeus" ? (() => {
			var _el$7 = _tmpl$3();
			(0, solid_js_web.setAttribute)(_el$7, "fill", color);
			return _el$7;
		})() : id === "athena" ? _tmpl$4() : id === "hermes" ? _tmpl$5() : id === "apollo" ? _tmpl$6() : id === "themis" ? _tmpl$7() : id === "aphrodite" ? _tmpl$8() : id === "demeter" ? _tmpl$9() : id === "iris" ? _tmpl$0() : _tmpl$1());
		return _el$6;
	})();
}
const OLYMPUS_ROSTER_INFO = [
	{
		id: "zeus",
		en: "Coordinator · orchestrates tasks, quality checks & synthesis",
		pt: "Coordenador · orquestra tarefas, revisões e entrega final"
	},
	{
		id: "athena",
		en: "Planner · breaks down architecture, plans & risks",
		pt: "Planejadora · define arquitetura, planos e riscos"
	},
	{
		id: "hermes",
		en: "Builder · implements backend, APIs, CLI & tests",
		pt: "Construtor · implementa backend, APIs, CLI e testes"
	},
	{
		id: "apollo",
		en: "Explorer · searches codebase & docs read-only",
		pt: "Explorador · pesquisa código e documentos sem alterar arquivos"
	},
	{
		id: "themis",
		en: "Reviewer · checks diffs, quality gates & correctness",
		pt: "Revisora · valida diffs, qualidade e correção"
	},
	{
		id: "aphrodite",
		en: "UI/UX · builds frontend views, styling & accessibility",
		pt: "UI/UX · cria telas, estilos e acessibilidade"
	},
	{
		id: "demeter",
		en: "Data · designs schemas, migrations & SQLite queries",
		pt: "Dados · modela schemas, migrações e consultas SQLite"
	},
	{
		id: "iris",
		en: "Custodian · keeps memory-bank, git hygiene & releases",
		pt: "Guardiã · mantém memória, histórico git e releases"
	},
	{
		id: "hephaestus",
		en: "Infra · automates scripts, builds & sandboxes",
		pt: "Infra · automatiza scripts, builds e sandboxes"
	},
	{
		id: "ephemeral",
		en: "Subagents · temporary isolated workers per task",
		pt: "Subagentes · executores temporários isolados por tarefa"
	}
];
function PantheonCockpitView(props) {
	(0, solid_js.onCleanup)(attachGuiThemeListeners());
	const [subTab, setSubTab] = (0, solid_js.createSignal)("topology");
	const [topoView, setTopoView] = (0, solid_js.createSignal)("dag");
	const [dagStyle, setDagStyle] = (0, solid_js.createSignal)("radial");
	const [dagZoom, setDagZoom] = (0, solid_js.createSignal)(1);
	const [panX, setPanX] = (0, solid_js.createSignal)(0);
	const [panY, setPanY] = (0, solid_js.createSignal)(0);
	const [isPanning, setIsPanning] = (0, solid_js.createSignal)(false);
	const [bottomHeight, setBottomHeight] = (0, solid_js.createSignal)(220);
	const [bottomTab, setBottomTab] = (0, solid_js.createSignal)("summary");
	const [isWideSplit, setIsWideSplit] = (0, solid_js.createSignal)(false);
	const [selectedAgent, setSelectedAgent] = (0, solid_js.createSignal)("zeus");
	const [scrubberSeq, setScrubberSeq] = (0, solid_js.createSignal)(null);
	const [draftMsg, setDraftMsg] = (0, solid_js.createSignal)("");
	const [quickReply, setQuickReply] = (0, solid_js.createSignal)("");
	const [artifactFilter, setArtifactFilter] = (0, solid_js.createSignal)("all");
	const [artifactQuery, setArtifactQuery] = (0, solid_js.createSignal)("");
	const [expandedDeepwork, setExpandedDeepwork] = (0, solid_js.createSignal)(null);
	const [memorySearchLines, setMemorySearchLines] = (0, solid_js.createSignal)([]);
	const [openArtifact, setOpenArtifact] = (0, solid_js.createSignal)(null);
	const [artifactError, setArtifactError] = (0, solid_js.createSignal)("");
	const [draftChannel, setDraftChannel] = (0, solid_js.createSignal)("default");
	const [expandedRunId, setExpandedRunId] = (0, solid_js.createSignal)(null);
	const [runSummaryLoading, setRunSummaryLoading] = (0, solid_js.createSignal)(false);
	const [runSummaries, setRunSummaries] = (0, solid_js.createSignal)({});
	(0, solid_js.createEffect)(() => {
		const req = requestedSubTab();
		if (req) {
			setSubTab(req);
			if (req === "artifacts") setOpenArtifact(null);
			setRequestedSubTab(null);
		}
	});
	const filteredArtifacts = (0, solid_js.createMemo)(() => {
		const kind = artifactFilter();
		const q = artifactQuery().trim().toLowerCase();
		return sharedSnapshot().artifacts.filter((a) => {
			if (kind !== "all" && a.kind !== kind) return false;
			if (!q) return true;
			return a.title.toLowerCase().includes(q) || a.relPath.toLowerCase().includes(q) || a.kind.toLowerCase().includes(q);
		});
	});
	const attachSplitObserver = (el) => {
		if (typeof ResizeObserver === "undefined") return;
		const update = () => setIsWideSplit(el.clientWidth >= 720);
		update();
		const obs = new ResizeObserver(update);
		obs.observe(el);
		(0, solid_js.onCleanup)(() => obs.disconnect());
	};
	let panStartX = 0;
	let panStartY = 0;
	let panOriginX = 0;
	let panOriginY = 0;
	const startBottomResize = (e) => {
		e.preventDefault();
		const startY = e.clientY;
		const startHeight = bottomHeight();
		const onMove = (ev) => {
			const next = Math.min(420, Math.max(110, startHeight - (ev.clientY - startY)));
			setBottomHeight(next);
		};
		const onUp = () => {
			if (typeof window !== "undefined") {
				window.removeEventListener("mousemove", onMove);
				window.removeEventListener("mouseup", onUp);
			}
		};
		if (typeof window !== "undefined") {
			window.addEventListener("mousemove", onMove);
			window.addEventListener("mouseup", onUp);
		}
	};
	const effectiveDirectory = () => resolveActiveDirectory(props.ctx, props.directory);
	let memorySearchSeq = 0;
	(0, solid_js.createEffect)(() => {
		const query = artifactQuery().trim();
		if (subTab() !== "artifacts" || query === "") {
			setMemorySearchLines([]);
			return;
		}
		const seq = ++memorySearchSeq;
		const timer = setTimeout(() => {
			(async () => {
				try {
					const raw = await props.ctx.main(PantheonBridge).runAction(JSON.stringify({
						directory: effectiveDirectory(),
						action: "read-memory-search",
						query
					}));
					if (seq !== memorySearchSeq) return;
					const res = JSON.parse(raw);
					setMemorySearchLines(res.ok && Array.isArray(res.lines) ? res.lines : []);
				} catch {
					if (seq === memorySearchSeq) setMemorySearchLines([]);
				}
			})();
		}, 300);
		(0, solid_js.onCleanup)(() => clearTimeout(timer));
	});
	const canPickFolder = () => typeof props.ctx.desktop?.pick === "function";
	let refreshSeq = 0;
	let lastHostDir = "";
	const refresh = async () => {
		const seq = ++refreshSeq;
		try {
			const hostDir = resolveHostDirectory(props.ctx, props.directory);
			const dir = effectiveDirectory();
			if (hostDir) setActiveDirectory(hostDir);
			else if (dir && !activeDirectory()) setActiveDirectory(dir);
			const raw = await props.ctx.main(PantheonBridge).snapshot(dir);
			if (seq !== refreshSeq) return;
			setSharedSnapshot(JSON.parse(raw));
		} catch {}
	};
	const pickWorkspaceFolder = async () => {
		try {
			const folder = normalizeWindowsDriveRoot((await props.ctx.desktop?.pick?.({
				directory: true,
				title: tr("Select Pantheon workspace folder", "Selecionar pasta do workspace Pantheon")
			}) ?? [])[0] ?? "");
			if (!folder) return;
			setManualDirectory(folder);
			setActiveDirectory(folder);
			await refresh();
		} catch (err) {
			setUiError(err instanceof Error ? err.message : tr("Could not pick folder", "Não foi possível selecionar a pasta"));
		}
	};
	const copyText = (text) => {
		try {
			if (typeof props.ctx.system?.copy === "function") props.ctx.system.copy(text);
			else if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) navigator.clipboard.writeText(text);
			setUiNotice(tr("Copied to clipboard", "Copiado para a área de transferência"));
		} catch {}
	};
	const loadArtifact = async (id) => {
		setArtifactError("");
		try {
			const raw = await props.ctx.main(PantheonBridge).runAction(JSON.stringify({
				directory: effectiveDirectory(),
				action: "read-artifact",
				artifactId: id
			}));
			const res = JSON.parse(raw);
			if (res.ok && res.lines) {
				const meta = sharedSnapshot().artifacts.find((a) => a.id === id);
				setOpenArtifact({
					id,
					title: res.title ?? "",
					path: res.path,
					lineCount: res.lineCount ?? meta?.lineCount,
					bytes: res.bytes ?? meta?.bytes,
					tasksDone: res.tasksDone ?? meta?.tasksDone,
					tasksTotal: res.tasksTotal ?? meta?.tasksTotal,
					age: res.age ?? meta?.age,
					lines: res.lines,
					content: res.content
				});
			} else setArtifactError(res.error ?? "error");
		} catch {
			setArtifactError(tr("Could not read the artifact.", "Não foi possível ler o artefato."));
		}
	};
	const postBoardText = async (bodyText, clearFn) => {
		const body = bodyText.trim();
		if (!body) return;
		try {
			const raw = await props.ctx.main(PantheonBridge).postBoardMessage(JSON.stringify({
				directory: effectiveDirectory(),
				channel: draftChannel(),
				body
			}));
			const res = JSON.parse(raw);
			if (res.ok === false) {
				setUiError(res.error ?? "Failed to post board message");
				return;
			}
			setUiError(null);
			clearFn();
			await refresh();
		} catch (err) {
			setUiError(err instanceof Error ? err.message : "Board IPC unavailable");
		}
	};
	const sendBoardMsg = async () => postBoardText(draftMsg(), () => setDraftMsg(""));
	const sendQuickReply = async (agent) => {
		const raw = quickReply().trim();
		if (!raw) return;
		const text = raw.startsWith(`@${agent}`) ? raw : `@${agent} ${raw}`;
		await postBoardText(text, () => setQuickReply(""));
	};
	const insertMentionInComposer = (agent) => {
		const mention = `@${agent} `;
		const composer = props.ctx.screen?.current?.()?.composer;
		if (composer && typeof composer.insert === "function") try {
			composer.insert(mention);
			composer.focus?.();
			return;
		} catch {}
		copyText(mention);
	};
	const openSessionTab = (sessionId) => {
		const server = resolveServerId(props.ctx);
		if (!server || typeof props.ctx.tabs?.open !== "function") {
			copyText(sessionId);
			setUiNotice(tr(`Session ID copied (${sessionId}) — host tabs API unavailable`, `ID da sessão copiado (${sessionId}) — API de abas indisponível`));
			return;
		}
		try {
			props.ctx.tabs.open({
				server,
				id: sessionId
			}, { focus: true });
		} catch {
			copyText(sessionId);
		}
	};
	const toggleRunDrawer = async (id, agent) => {
		if (expandedRunId() === id) {
			setExpandedRunId(null);
			return;
		}
		setExpandedRunId(id);
		if (runSummaries()[id]) return;
		setRunSummaryLoading(true);
		try {
			const raw = await props.ctx.main(PantheonBridge).runAction(JSON.stringify({
				directory: effectiveDirectory(),
				action: "read-session-summary",
				sessionId: id,
				agent
			}));
			const res = JSON.parse(raw);
			if (res.ok && res.summary) {
				const summary = res.summary;
				setRunSummaries((prev) => ({
					...prev,
					[id]: summary
				}));
			}
		} catch {} finally {
			setRunSummaryLoading(false);
		}
	};
	const renderRunDetailDrawer = (id) => {
		const summary = () => runSummaries()[id];
		return (() => {
			var _el$14 = _tmpl$10();
			(0, solid_js_web.insert)(_el$14, (0, solid_js_web.createComponent)(solid_js.Show, {
				get when() {
					return summary();
				},
				get fallback() {
					return (() => {
						var _el$15 = _tmpl$11();
						(0, solid_js_web.insert)(_el$15, (() => {
							var _c$ = (0, solid_js_web.memo)(() => !!runSummaryLoading());
							return () => _c$() ? tr("Loading session summary…", "Carregando resumo da sessão…") : tr("No additional details found.", "Nenhum detalhe adicional encontrado.");
						})());
						return _el$15;
					})();
				},
				children: (sum) => {
					const s = sum();
					const copyableSummary = () => [
						`${s.title} (@${s.agent}, ${s.status ?? "unknown"})`,
						s.model ? `Model: ${s.model}` : "",
						s.promptPreview ? `Task: ${s.promptPreview}` : "",
						s.outputPreview ? `Result: ${s.outputPreview}` : "",
						s.mutatedFiles?.length ? `Files: ${s.mutatedFiles.join(", ")}` : ""
					].filter(Boolean).join("\n");
					return [
						(() => {
							var _el$16 = _tmpl$14(), _el$17 = _el$16.firstChild, _el$21 = _el$17.nextSibling, _el$22 = _el$21.firstChild;
							(0, solid_js_web.insert)(_el$17, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return s.model;
								},
								get children() {
									var _el$18 = _tmpl$12();
									(0, solid_js_web.insert)(_el$18, () => s.model);
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$18, { ...badgeStyle("muted") }, _$p));
									return _el$18;
								}
							}), null);
							(0, solid_js_web.insert)(_el$17, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return (s.tokensIn ?? 0) > 0 || (s.tokensOut ?? 0) > 0;
								},
								get children() {
									var _el$19 = _tmpl$12();
									(0, solid_js_web.insert)(_el$19, () => `${s.tokensIn ?? 0} in · ${s.tokensOut ?? 0} out`);
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$19, { ...badgeStyle("muted") }, _$p));
									return _el$19;
								}
							}), null);
							(0, solid_js_web.insert)(_el$17, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return (s.filesChanged ?? 0) > 0;
								},
								get children() {
									var _el$20 = _tmpl$13();
									(0, solid_js_web.insert)(_el$20, () => `${s.filesChanged} ${tr("files", "arquivos")}${s.additions || s.deletions ? ` (+${s.additions ?? 0}/-${s.deletions ?? 0})` : ""}`);
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$20, badgeStyle("info"), _$p));
									return _el$20;
								}
							}), null);
							_el$22.$$click = (e) => {
								e.stopPropagation();
								copyText(copyableSummary());
							};
							(0, solid_js_web.insert)(_el$22, () => tr("Copy summary", "Copiar resumo"));
							(0, solid_js_web.insert)(_el$21, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return s.openableSessionId;
								},
								children: (sid) => (() => {
									var _el$36 = _tmpl$20();
									_el$36.$$click = (e) => {
										e.stopPropagation();
										openSessionTab(sid());
									};
									(0, solid_js_web.insert)(_el$36, () => tr("Open session ↗", "Abrir sessão ↗"));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$36, pillButtonStyle(true), _$p));
									return _el$36;
								})()
							}), null);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$22, pillButtonStyle(false), _$p));
							return _el$16;
						})(),
						(0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return s.outputPreview;
							},
							get children() {
								var _el$23 = _tmpl$15(), _el$24 = _el$23.firstChild, _el$25 = _el$24.nextSibling;
								(0, solid_js_web.insert)(_el$24, () => tr("What was done / Result", "O que foi feito / Resultado"));
								(0, solid_js_web.insert)(_el$25, () => s.outputPreview);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$24, sectionLabelStyle, _$p));
								return _el$23;
							}
						}),
						(0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return s.promptPreview;
							},
							get children() {
								var _el$26 = _tmpl$16(), _el$27 = _el$26.firstChild, _el$28 = _el$27.nextSibling;
								(0, solid_js_web.insert)(_el$27, () => tr("Task / Prompt", "Tarefa / Prompt"));
								(0, solid_js_web.insert)(_el$28, () => s.promptPreview);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$27, sectionLabelStyle, _$p));
								return _el$26;
							}
						}),
						(0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return s.tools.length > 0 || (s.mutatedFiles?.length ?? 0) > 0;
							},
							get children() {
								var _el$29 = _tmpl$18(), _el$30 = _el$29.firstChild, _el$31 = _el$30.nextSibling;
								(0, solid_js_web.insert)(_el$30, () => tr("Tools & Files", "Ferramentas & Arquivos"));
								(0, solid_js_web.insert)(_el$31, (0, solid_js_web.createComponent)(solid_js.For, {
									get each() {
										return s.tools.slice(-8);
									},
									children: (tool) => (() => {
										var _el$37 = _tmpl$22(), _el$38 = _el$37.firstChild;
										(0, solid_js_web.insert)(_el$38, () => tool.name);
										(0, solid_js_web.insert)(_el$37, (0, solid_js_web.createComponent)(solid_js.Show, {
											get when() {
												return tool.target;
											},
											get children() {
												var _el$39 = _tmpl$21();
												(0, solid_js_web.insert)(_el$39, () => tool.target);
												return _el$39;
											}
										}), null);
										(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$38, { ...badgeStyle(tool.status === "error" ? "bad" : "info2") }, _$p));
										return _el$37;
									})()
								}), null);
								(0, solid_js_web.insert)(_el$31, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return (s.mutatedFiles?.length ?? 0) > 0;
									},
									get children() {
										var _el$32 = _tmpl$17();
										(0, solid_js_web.insert)(_el$32, (0, solid_js_web.createComponent)(solid_js.For, {
											get each() {
												return s.mutatedFiles ?? [];
											},
											children: (f) => (() => {
												var _el$40 = _tmpl$12();
												(0, solid_js_web.insert)(_el$40, f);
												(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$40, { ...badgeStyle("muted") }, _$p));
												return _el$40;
											})()
										}));
										return _el$32;
									}
								}), null);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$30, sectionLabelStyle, _$p));
								return _el$29;
							}
						}),
						(0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return s.events.length > 0 || s.messages.length > 0;
							},
							get children() {
								var _el$33 = _tmpl$19(), _el$34 = _el$33.firstChild, _el$35 = _el$34.nextSibling;
								(0, solid_js_web.insert)(_el$34, () => tr("Related Events & Board", "Eventos & Board relacionados"));
								(0, solid_js_web.insert)(_el$35, (0, solid_js_web.createComponent)(solid_js.For, {
									get each() {
										return s.events.slice(0, 4);
									},
									children: (ev) => (() => {
										var _el$41 = _tmpl$23(), _el$42 = _el$41.firstChild, _el$43 = _el$42.nextSibling;
										(0, solid_js_web.insert)(_el$42, () => ev.kind);
										(0, solid_js_web.insert)(_el$43, () => ev.detail);
										(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$42, badgeStyle("muted"), _$p));
										return _el$41;
									})()
								}), null);
								(0, solid_js_web.insert)(_el$35, (0, solid_js_web.createComponent)(solid_js.For, {
									get each() {
										return s.messages.slice(0, 4);
									},
									children: (m) => (() => {
										var _el$44 = _tmpl$24(), _el$45 = _el$44.firstChild, _el$46 = _el$45.nextSibling;
										(0, solid_js_web.insert)(_el$45, () => `#${m.seq} @${m.from}`);
										(0, solid_js_web.insert)(_el$46, () => m.body);
										(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$45, { ...badgeStyle("info2") }, _$p));
										return _el$44;
									})()
								}), null);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$34, sectionLabelStyle, _$p));
								return _el$33;
							}
						})
					];
				}
			}));
			return _el$14;
		})();
	};
	(0, solid_js.createEffect)(() => {
		const hostDir = resolveHostDirectory(props.ctx, props.directory);
		if (hostDir && hostDir !== lastHostDir) {
			lastHostDir = hostDir;
			if (manualDirectory()) setManualDirectory("");
			setActiveDirectory(hostDir);
		} else if (!hostDir) lastHostDir = "";
		const dir = effectiveDirectory();
		if (dir && !hostDir) setActiveDirectory(dir);
		refresh();
		const timer = setInterval(() => void refresh(), 3e3);
		const onFocus = () => void refresh();
		const onVisibility = () => {
			if (typeof document !== "undefined" && document.visibilityState === "visible") refresh();
		};
		if (typeof window !== "undefined") window.addEventListener("focus", onFocus);
		if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
		(0, solid_js.onCleanup)(() => {
			clearInterval(timer);
			if (typeof window !== "undefined") window.removeEventListener("focus", onFocus);
			if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
		});
	});
	const maxSeq = (0, solid_js.createMemo)(() => {
		const msgs = sharedSnapshot().messages;
		return msgs.length > 0 ? msgs[msgs.length - 1]?.seq ?? 0 : 0;
	});
	const visibleMessages = (0, solid_js.createMemo)(() => {
		const cap = scrubberSeq();
		const msgs = sharedSnapshot().messages;
		return cap === null ? msgs : msgs.filter((m) => m.seq <= cap);
	});
	const interactionEdges = (0, solid_js.createMemo)(() => {
		const edges = [];
		for (const m of visibleMessages()) {
			const from = m.from.trim().replace(/^@+/, "") || "unknown";
			const rawTargets = m.mentions.length > 0 ? m.mentions.map((t) => t.trim().replace(/^@+/, "")) : Array.from(m.body.matchAll(/(?:^|[\s(])@([A-Za-z0-9][A-Za-z0-9_-]*)/g), (x) => x[1]);
			const seen = /* @__PURE__ */ new Set();
			const preview = m.body.trim().replace(/\s+/g, " ").slice(0, 72);
			for (const target of rawTargets) {
				if (!target || seen.has(target)) continue;
				seen.add(target);
				edges.push({
					from,
					target,
					seq: m.seq,
					tag: m.tag,
					replyToSeq: m.replyToSeq,
					timestamp: m.timestamp,
					bodyPreview: preview
				});
			}
		}
		return edges;
	});
	const ephemeralWorkers = (0, solid_js.createMemo)(() => visibleMessages().filter((m) => m.ephemeral !== void 0));
	const subagentEvents = (0, solid_js.createMemo)(() => sharedSnapshot().events.filter((ev) => {
		const kind = ev.kind ?? ev.type ?? "";
		return kind === "subagent:start" || kind === "subagent:stop" || kind === "ephemeral:worker" || kind === "review:verdict" || kind === "agent:execution:receipt";
	}));
	const uniqueAgents = (0, solid_js.createMemo)(() => {
		const set = /* @__PURE__ */ new Set(["zeus"]);
		for (const m of visibleMessages()) if (m.from && m.from !== "user") set.add(m.from);
		for (const j of sharedSnapshot().activeJobs) if (j.agent) set.add(j.agent);
		for (const ev of sharedSnapshot().events) {
			const agent = ev.agent?.trim();
			if (agent && agent !== "pantheon" && agent !== "ledger" && agent !== "user") set.add(agent);
		}
		return [...set].slice(0, 10);
	});
	const treeDagLayout = (0, solid_js.createMemo)(() => computeTidyDagLayout({
		events: sharedSnapshot().events,
		messages: visibleMessages(),
		activeJobs: sharedSnapshot().activeJobs,
		steps: sharedSnapshot().steps,
		nodeWidth: 184,
		nodeHeight: 54
	}));
	const radialDagLayout = (0, solid_js.createMemo)(() => computeRadialHubLayout(treeDagLayout()));
	const activeDagLayout = (0, solid_js.createMemo)(() => dagStyle() === "radial" ? radialDagLayout() : treeDagLayout());
	const unifiedActiveCount = (0, solid_js.createMemo)(() => {
		const activeSet = /* @__PURE__ */ new Set();
		for (const j of sharedSnapshot().activeJobs) if (j.status === "running") activeSet.add(j.agent.trim().toLowerCase() || j.id);
		for (const n of activeDagLayout().nodes) if (n.status === "running") activeSet.add(n.id.trim().toLowerCase());
		return activeSet.size;
	});
	const selectedNodeInfo = (0, solid_js.createMemo)(() => {
		const id = selectedAgent();
		const node = activeDagLayout().nodes.find((n) => n.id === id) ?? activeDagLayout().nodes[0];
		const nodeId = node?.id ?? id;
		const childCount = activeDagLayout().nodes.filter((n) => n.parentId === nodeId).length;
		const msgs = visibleMessages().filter((m) => {
			const from = m.from.trim().replace(/^@+/, "");
			const mentions = m.mentions.map((x) => x.trim().replace(/^@+/, ""));
			return from === nodeId || mentions.includes(nodeId);
		}).slice(-6).reverse();
		const events = sharedSnapshot().events.filter((ev) => {
			const a = ev.agent?.trim().replace(/^@+/, "");
			const b = ev.baseAgent?.trim().replace(/^@+/, "");
			const r = ev.role?.trim().replace(/^@+/, "");
			return a === nodeId || b === nodeId || r === nodeId;
		}).slice(-6).reverse();
		const matchingJobs = sharedSnapshot().activeJobs.filter((j) => j.agent.trim().toLowerCase() === nodeId.toLowerCase());
		const matchingSteps = sharedSnapshot().steps.filter((st) => st.agent.trim().toLowerCase() === nodeId.toLowerCase());
		const matchingAttention = sharedSnapshot().attention.filter((att) => att.agent.trim().toLowerCase() === nodeId.toLowerCase());
		const matchingChildSession = matchingJobs.find((j) => j.id.startsWith("ses_"));
		const rosterEntry = OLYMPUS_ROSTER_INFO.find((r) => r.id === nodeId);
		const roleSummary = rosterEntry ? tr(rosterEntry.en, rosterEntry.pt) : "";
		const mentionCount = interactionEdges().filter((e) => e.from === nodeId || e.target === nodeId).length;
		return {
			id: nodeId,
			label: node?.label ?? nodeId,
			status: node?.status ?? "idle",
			nodeKind: node?.nodeKind ?? "agent",
			taskPreview: node?.taskPreview || roleSummary,
			roleSummary,
			childCount,
			mentionCount,
			msgs,
			events,
			matchingJobs,
			matchingSteps,
			matchingAttention,
			matchingChildSession
		};
	});
	const dagSummaryCounts = (0, solid_js.createMemo)(() => {
		const nodes = activeDagLayout().nodes;
		return {
			total: nodes.length,
			active: unifiedActiveCount(),
			done: nodes.filter((n) => n.status === "done").length,
			blocked: nodes.filter((n) => n.status === "blocked").length
		};
	});
	const dagStatusColor = (status) => {
		const a = guiAccents();
		switch (status) {
			case "root": return a.info;
			case "running": return a.info2;
			case "done": return a.ok;
			case "blocked": return a.bad;
			default: return a.muted;
		}
	};
	const totalCost = (0, solid_js.createMemo)(() => sharedSnapshot().activeJobs.reduce((sum, j) => sum + (Number.isFinite(j.cost) ? j.cost : 0), 0));
	return (() => {
		var _el$47 = _tmpl$49(), _el$48 = _el$47.firstChild, _el$49 = _el$48.firstChild, _el$50 = _el$49.firstChild, _el$51 = _el$50.nextSibling, _el$52 = _el$51.nextSibling, _el$55 = _el$49.nextSibling, _el$56 = _el$55.firstChild;
		_el$56.firstChild;
		var _el$59 = _el$56.nextSibling, _el$63 = _el$48.nextSibling;
		(0, solid_js_web.insert)(_el$49, () => renderPantheonBrandMark(18), _el$50);
		(0, solid_js_web.insert)(_el$51, () => `v${resolveRunningVersion()}`);
		(0, solid_js_web.insert)(_el$52, () => sharedSnapshot().workspaceDirectory || effectiveDirectory() || "—");
		(0, solid_js_web.insert)(_el$49, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return canPickFolder();
			},
			get children() {
				var _el$53 = _tmpl$20();
				_el$53.$$click = () => void pickWorkspaceFolder();
				(0, solid_js_web.insert)(_el$53, () => tr("Pick folder", "Trocar pasta"));
				(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$53, pillButtonStyle(Boolean(manualDirectory())), _$p));
				return _el$53;
			}
		}), null);
		(0, solid_js_web.insert)(_el$49, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return Boolean(manualDirectory());
			},
			get children() {
				var _el$54 = _tmpl$25();
				_el$54.$$click = () => {
					setManualDirectory("");
					refresh();
				};
				(0, solid_js_web.effect)((_p$) => {
					var _v$ = tr("Reset manual folder override", "Restaurar pasta da sessão"), _v$2 = pillButtonStyle(false);
					_v$ !== _p$.e && (0, solid_js_web.setAttribute)(_el$54, "title", _p$.e = _v$);
					_p$.t = (0, solid_js_web.style)(_el$54, _v$2, _p$.t);
					return _p$;
				}, {
					e: void 0,
					t: void 0
				});
				return _el$54;
			}
		}), null);
		(0, solid_js_web.insert)(_el$56, () => `${unifiedActiveCount()} ${tr("active", "ativos")}`, null);
		(0, solid_js_web.insert)(_el$55, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return totalCost() > 0;
			},
			get children() {
				var _el$58 = _tmpl$12();
				(0, solid_js_web.insert)(_el$58, () => `$${totalCost().toFixed(2)}`);
				(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$58, { ...badgeStyle("muted") }, _$p));
				return _el$58;
			}
		}), _el$59);
		_el$59.$$click = () => void refresh();
		(0, solid_js_web.insert)(_el$59, () => tr("Refresh", "Atualizar"));
		(0, solid_js_web.insert)(_el$47, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return uiError() !== null;
			},
			get children() {
				var _el$60 = _tmpl$26(), _el$61 = _el$60.firstChild, _el$62 = _el$61.nextSibling;
				(0, solid_js_web.insert)(_el$61, uiError);
				_el$62.$$click = () => setUiError(null);
				(0, solid_js_web.effect)((_p$) => {
					var _v$3 = `1px solid ${guiAccents().bad}`, _v$4 = guiAccents().bad;
					_v$3 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$60, "border", _p$.e = _v$3);
					_v$4 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$60, "color", _p$.t = _v$4);
					return _p$;
				}, {
					e: void 0,
					t: void 0
				});
				return _el$60;
			}
		}), _el$63);
		(0, solid_js_web.insert)(_el$63, () => [
			[
				"topology",
				tr("Team & Flow", "Equipe & Fluxo"),
				null
			],
			[
				"board",
				tr("Team Board", "Mural da Equipe"),
				sharedSnapshot().messages.length
			],
			[
				"ephemeral",
				tr("Runs & Subagents", "Execuções & Subagentes"),
				sharedSnapshot().activeJobs.length
			],
			[
				"flightdeck",
				tr("Safety & Steps", "Segurança & Passos"),
				sharedSnapshot().attention.length > 0 ? sharedSnapshot().attention.length : null
			],
			[
				"artifacts",
				tr("Docs & Plans", "Docs & Planos"),
				sharedSnapshot().artifacts.length
			],
			[
				"settings",
				tr("Settings & Costs", "Config & Custos"),
				null
			]
		].map(([id, label, count]) => (() => {
			var _el$191 = _tmpl$50(), _el$192 = _el$191.firstChild;
			_el$191.$$click = () => setSubTab(id);
			(0, solid_js_web.insert)(_el$192, label);
			(0, solid_js_web.insert)(_el$191, (0, solid_js_web.createComponent)(solid_js.Show, {
				when: count !== null,
				get children() {
					var _el$193 = _tmpl$13();
					(0, solid_js_web.insert)(_el$193, count);
					(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$193, badgeStyle(subTab() === id ? "info" : "muted"), _$p));
					return _el$193;
				}
			}), null);
			(0, solid_js_web.effect)((_p$) => {
				var _v$66 = subTab() === id ? `2px solid ${guiAccents().info}` : "2px solid transparent", _v$67 = subTab() === id ? 1 : .7, _v$68 = subTab() === id ? 600 : 400;
				_v$66 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$191, "border-bottom", _p$.e = _v$66);
				_v$67 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$191, "opacity", _p$.t = _v$67);
				_v$68 !== _p$.a && (0, solid_js_web.setStyleProperty)(_el$191, "font-weight", _p$.a = _v$68);
				return _p$;
			}, {
				e: void 0,
				t: void 0,
				a: void 0
			});
			return _el$191;
		})()));
		(0, solid_js_web.insert)(_el$47, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return subTab() === "topology";
			},
			get children() {
				var _el$64 = _tmpl$39(), _el$65 = _el$64.firstChild, _el$66 = _el$65.nextSibling, _el$67 = _el$66.firstChild, _el$68 = _el$67.firstChild, _el$69 = _el$68.nextSibling, _el$70 = _el$69.nextSibling, _el$71 = _el$70.nextSibling, _el$80 = _el$66.nextSibling;
				(0, solid_js_web.use)(attachSplitObserver, _el$64);
				(0, solid_js_web.insert)(_el$65, () => tr("Click any agent to inspect active work, messages, and quick actions.", "Clique em qualquer agente para ver tarefas ativas, mensagens e ações rápidas."));
				_el$68.$$click = () => {
					setTopoView("dag");
					setDagStyle("radial");
				};
				(0, solid_js_web.insert)(_el$68, () => tr("Radial", "Radial"));
				_el$69.$$click = () => {
					setTopoView("dag");
					setDagStyle("tree");
				};
				(0, solid_js_web.insert)(_el$69, () => tr("Hierarchy", "Hierarquia"));
				_el$70.$$click = () => setTopoView("gantt");
				(0, solid_js_web.insert)(_el$70, () => tr("Timeline", "Cronologia"));
				_el$71.$$click = () => setTopoView("interactions");
				(0, solid_js_web.insert)(_el$71, () => tr("Interactions", "Interações"));
				(0, solid_js_web.insert)(_el$67, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return maxSeq() > 0;
					},
					get children() {
						var _el$72 = _tmpl$27(), _el$73 = _el$72.firstChild, _el$74 = _el$73.nextSibling;
						_el$73.$$input = (e) => {
							const val = Number(e.currentTarget.value);
							setScrubberSeq(val >= maxSeq() ? null : val);
						};
						(0, solid_js_web.insert)(_el$74, (() => {
							var _c$2 = (0, solid_js_web.memo)(() => scrubberSeq() === null);
							return () => _c$2() ? `#${maxSeq()} · ${tr("Live", "Ao vivo")}` : `#${scrubberSeq()}/${maxSeq()}`;
						})());
						(0, solid_js_web.effect)(() => (0, solid_js_web.setAttribute)(_el$73, "max", maxSeq()));
						(0, solid_js_web.effect)(() => _el$73.value = scrubberSeq() ?? maxSeq());
						return _el$72;
					}
				}), null);
				(0, solid_js_web.insert)(_el$66, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return topoView() === "dag";
					},
					get children() {
						var _el$75 = _tmpl$28(), _el$76 = _el$75.firstChild, _el$77 = _el$76.nextSibling, _el$78 = _el$77.nextSibling, _el$79 = _el$78.nextSibling;
						_el$76.$$click = () => setDagZoom((z) => Math.max(.4, Number((z - .15).toFixed(2))));
						_el$77.$$click = () => {
							setDagZoom(1);
							setPanX(0);
							setPanY(0);
						};
						(0, solid_js_web.insert)(_el$77, () => `${Math.round(dagZoom() * 100)}%`);
						_el$78.$$click = () => setDagZoom((z) => Math.min(2.2, Number((z + .15).toFixed(2))));
						_el$79.$$click = () => {
							setDagZoom(.85);
							setPanX(0);
							setPanY(0);
						};
						(0, solid_js_web.insert)(_el$79, () => tr("Fit", "Ajustar"));
						(0, solid_js_web.effect)((_p$) => {
							var _v$5 = pillButtonStyle(false), _v$6 = { ...pillButtonStyle(false) }, _v$7 = pillButtonStyle(false), _v$8 = pillButtonStyle(false);
							_p$.e = (0, solid_js_web.style)(_el$76, _v$5, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$77, _v$6, _p$.t);
							_p$.a = (0, solid_js_web.style)(_el$78, _v$7, _p$.a);
							_p$.o = (0, solid_js_web.style)(_el$79, _v$8, _p$.o);
							return _p$;
						}, {
							e: void 0,
							t: void 0,
							a: void 0,
							o: void 0
						});
						return _el$75;
					}
				}), null);
				(0, solid_js_web.insert)(_el$80, () => [
					[
						tr("Agents", "Agentes"),
						String(dagSummaryCounts().total),
						"muted",
						() => setBottomTab("members")
					],
					[
						tr("Active", "Ativos"),
						String(dagSummaryCounts().active),
						dagSummaryCounts().active > 0 ? "info2" : "muted",
						() => setSubTab("ephemeral")
					],
					[
						tr("Done", "Concluídos"),
						String(dagSummaryCounts().done),
						dagSummaryCounts().done > 0 ? "ok" : "muted",
						() => {
							const snap = sharedSnapshot();
							setSubTab(snap.steps.length > 0 ? "flightdeck" : snap.activeJobs.length > 0 || subagentEvents().length > 0 ? "ephemeral" : "board");
						}
					],
					[
						tr("Blocked", "Bloqueados"),
						String(dagSummaryCounts().blocked),
						dagSummaryCounts().blocked > 0 ? "bad" : "muted",
						() => {
							const snap = sharedSnapshot();
							setSubTab(snap.attention.length > 0 || snap.steps.some((s) => s.state === "blocked" || s.state === "rolled_back") ? "flightdeck" : snap.activeJobs.some((j) => j.status === "error" || j.status === "failed") ? "ephemeral" : "board");
						}
					],
					[
						"Board",
						`#${maxSeq()}`,
						"muted",
						() => setSubTab("board")
					],
					[
						tr("Cost", "Custo"),
						`$${totalCost().toFixed(2)}`,
						"muted",
						() => setSubTab("settings")
					]
				].map(([label, val, tone, onClick]) => (() => {
					var _el$194 = _tmpl$51(), _el$195 = _el$194.firstChild, _el$196 = _el$195.nextSibling;
					(0, solid_js_web.addEventListener)(_el$194, "click", onClick, true);
					(0, solid_js_web.insert)(_el$195, label);
					(0, solid_js_web.insert)(_el$196, val);
					(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$196, "color", tone === "muted" ? "inherit" : guiAccents()[tone]));
					return _el$194;
				})()));
				(0, solid_js_web.insert)(_el$64, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return topoView() === "gantt";
					},
					get children() {
						var _el$81 = _tmpl$29();
						(0, solid_js_web.insert)(_el$81, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return sharedSnapshot().activeJobs.length > 0;
							},
							get fallback() {
								return (0, solid_js_web.createComponent)(solid_js.For, {
									get each() {
										return uniqueAgents();
									},
									get fallback() {
										return (() => {
											var _el$197 = _tmpl$52();
											(0, solid_js_web.insert)(_el$197, () => tr("No worker runs or timeline events recorded yet.", "Nenhuma execução de worker ou evento de linha do tempo registrado ainda."));
											(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$197, { ...cardStyle }, _$p));
											return _el$197;
										})();
									},
									children: (agent) => {
										const liveNode = () => activeDagLayout().nodes.find((n) => n.id === agent);
										const status = () => liveNode()?.status ?? "idle";
										return (() => {
											var _el$198 = _tmpl$53(), _el$199 = _el$198.firstChild, _el$200 = _el$199.firstChild, _el$201 = _el$200.nextSibling;
											(0, solid_js_web.insert)(_el$200, `@${agent}`);
											(0, solid_js_web.insert)(_el$201, () => guiStatusLabel(status()));
											(0, solid_js_web.effect)((_p$) => {
												var _v$69 = { ...cardStyle }, _v$70 = rowStyle, _v$71 = badgeStyle(agent === "zeus" ? "info" : "info2"), _v$72 = badgeStyle(status() === "running" ? "info2" : status() === "done" ? "ok" : status() === "blocked" ? "bad" : "muted");
												_p$.e = (0, solid_js_web.style)(_el$198, _v$69, _p$.e);
												_p$.t = (0, solid_js_web.style)(_el$199, _v$70, _p$.t);
												_p$.a = (0, solid_js_web.style)(_el$200, _v$71, _p$.a);
												_p$.o = (0, solid_js_web.style)(_el$201, _v$72, _p$.o);
												return _p$;
											}, {
												e: void 0,
												t: void 0,
												a: void 0,
												o: void 0
											});
											return _el$198;
										})();
									}
								});
							},
							get children() {
								return (0, solid_js_web.createComponent)(solid_js.For, {
									get each() {
										return sharedSnapshot().activeJobs;
									},
									children: (job) => (() => {
										var _el$202 = _tmpl$55(), _el$203 = _el$202.firstChild, _el$204 = _el$203.firstChild, _el$205 = _el$204.firstChild, _el$206 = _el$205.nextSibling, _el$207 = _el$204.nextSibling, _el$209 = _el$207.firstChild;
										(0, solid_js_web.insert)(_el$205, () => `@${job.agent}`);
										(0, solid_js_web.insert)(_el$206, () => job.title || job.id.slice(0, 12));
										(0, solid_js_web.insert)(_el$207, (0, solid_js_web.createComponent)(solid_js.Show, {
											get when() {
												return job.updatedAt;
											},
											get children() {
												var _el$208 = _tmpl$54();
												(0, solid_js_web.insert)(_el$208, () => formatGuiRelativeTime(job.updatedAt));
												return _el$208;
											}
										}), _el$209);
										(0, solid_js_web.insert)(_el$209, () => guiStatusLabel(job.status));
										(0, solid_js_web.effect)((_p$) => {
											var _v$73 = { ...cardStyle }, _v$74 = rowStyle, _v$75 = badgeStyle(job.agent === "zeus" ? "info" : "info2"), _v$76 = badgeStyle(job.status === "running" ? "info2" : job.status === "error" || job.status === "failed" ? "bad" : job.status === "completed" || job.status === "done" ? "ok" : "muted");
											_p$.e = (0, solid_js_web.style)(_el$202, _v$73, _p$.e);
											_p$.t = (0, solid_js_web.style)(_el$203, _v$74, _p$.t);
											_p$.a = (0, solid_js_web.style)(_el$205, _v$75, _p$.a);
											_p$.o = (0, solid_js_web.style)(_el$209, _v$76, _p$.o);
											return _p$;
										}, {
											e: void 0,
											t: void 0,
											a: void 0,
											o: void 0
										});
										return _el$202;
									})()
								});
							}
						}));
						return _el$81;
					}
				}), null);
				(0, solid_js_web.insert)(_el$64, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return topoView() === "interactions";
					},
					get children() {
						var _el$82 = _tmpl$30(), _el$83 = _el$82.firstChild, _el$84 = _el$83.firstChild;
						(0, solid_js_web.insert)(_el$84, () => `${interactionEdges().length} ${tr("@mention edges", "arestas @mention")} · ${visibleMessages().length}/${sharedSnapshot().messages.length} ${tr("msgs up to", "msgs até")} #${scrubberSeq() ?? maxSeq()}`);
						(0, solid_js_web.insert)(_el$83, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return scrubberSeq() !== null;
							},
							get children() {
								var _el$85 = _tmpl$20();
								_el$85.$$click = () => setScrubberSeq(null);
								(0, solid_js_web.insert)(_el$85, () => tr("Live", "Ao vivo"));
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$85, pillButtonStyle(false), _$p));
								return _el$85;
							}
						}), null);
						(0, solid_js_web.insert)(_el$82, (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return interactionEdges();
							},
							get fallback() {
								return (() => {
									var _el$210 = _tmpl$52();
									(0, solid_js_web.insert)(_el$210, () => tr("No @mention interactions up to this #seq.", "Nenhuma interação @mention até este #seq."));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$210, { ...cardStyle }, _$p));
									return _el$210;
								})();
							},
							children: (edge) => {
								const tone = edge.tag === "done" ? "ok" : edge.tag === "blocker" || edge.tag === "deadlock" ? "bad" : edge.tag === "claim" || edge.tag === "handoff" ? "warn" : "info2";
								return (() => {
									var _el$211 = _tmpl$57(), _el$212 = _el$211.firstChild, _el$213 = _el$212.firstChild;
									(0, solid_js_web.insert)(_el$213, () => `#${edge.seq} ${edge.from} → @${edge.target}`, null);
									(0, solid_js_web.insert)(_el$213, (() => {
										var _c$3 = (0, solid_js_web.memo)(() => edge.replyToSeq !== void 0);
										return () => _c$3() ? ` (re:#${edge.replyToSeq})` : "";
									})(), null);
									(0, solid_js_web.insert)(_el$212, (0, solid_js_web.createComponent)(solid_js.Show, {
										get when() {
											return edge.tag;
										},
										get children() {
											var _el$214 = _tmpl$13();
											(0, solid_js_web.insert)(_el$214, () => edge.tag);
											(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$214, badgeStyle(tone), _$p));
											return _el$214;
										}
									}), null);
									(0, solid_js_web.insert)(_el$211, (0, solid_js_web.createComponent)(solid_js.Show, {
										get when() {
											return edge.bodyPreview.length > 0;
										},
										get children() {
											var _el$215 = _tmpl$56();
											(0, solid_js_web.insert)(_el$215, () => edge.bodyPreview);
											return _el$215;
										}
									}), null);
									(0, solid_js_web.effect)((_p$) => {
										var _v$77 = { ...cardStyle }, _v$78 = rowStyle;
										_p$.e = (0, solid_js_web.style)(_el$211, _v$77, _p$.e);
										_p$.t = (0, solid_js_web.style)(_el$212, _v$78, _p$.t);
										return _p$;
									}, {
										e: void 0,
										t: void 0
									});
									return _el$211;
								})();
							}
						}), null);
						return _el$82;
					}
				}), null);
				(0, solid_js_web.insert)(_el$64, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return topoView() === "dag";
					},
					get children() {
						var _el$86 = _tmpl$38(), _el$87 = _el$86.firstChild, _el$88 = _el$87.firstChild, _el$89 = _el$88.firstChild, _el$90 = _el$89.firstChild;
						_el$90.nextSibling;
						var _el$93 = _el$87.nextSibling, _el$96 = _el$93.firstChild.firstChild.firstChild, _el$97 = _el$96.nextSibling, _el$98 = _el$97.nextSibling;
						_el$87.addEventListener("mouseleave", () => setIsPanning(false));
						_el$87.$$mouseup = () => setIsPanning(false);
						_el$87.$$mousemove = (e) => {
							if (!isPanning()) return;
							setPanX(panOriginX + (e.clientX - panStartX));
							setPanY(panOriginY + (e.clientY - panStartY));
						};
						_el$87.$$mousedown = (e) => {
							if (e.target?.closest("g[role=\"button\"], button")) return;
							setIsPanning(true);
							panStartX = e.clientX;
							panStartY = e.clientY;
							panOriginX = panX();
							panOriginY = panY();
						};
						_el$87.addEventListener("wheel", (e) => {
							e.preventDefault();
							const delta = e.deltaY < 0 ? .1 : -.1;
							setDagZoom((z) => Math.min(2.2, Math.max(.4, Number((z + delta).toFixed(2)))));
						});
						(0, solid_js_web.insert)(_el$90, () => tr("Olympus Topology DAG", "Topologia Olympus (DAG)"));
						(0, solid_js_web.insert)(_el$89, (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return activeDagLayout().edges;
							},
							children: (edge) => {
								const stroke = dagStatusColor(edge.status);
								const isActive = edge.status === "running";
								const pathD = dagStyle() === "radial" ? (() => {
									const mx = (edge.x1 + edge.x2) / 2;
									const my = (edge.y1 + edge.y2) / 2;
									const dx = edge.x2 - edge.x1;
									const cx = mx - (edge.y2 - edge.y1) * .08;
									const cy = my + dx * .08;
									return `M ${edge.x1} ${edge.y1} Q ${cx} ${cy}, ${edge.x2} ${edge.y2}`;
								})() : (() => {
									const midY = (edge.y1 + edge.y2) / 2;
									return `M ${edge.x1} ${edge.y1} C ${edge.x1} ${midY}, ${edge.x2} ${midY}, ${edge.x2} ${edge.y2}`;
								})();
								return (() => {
									var _el$216 = _tmpl$58();
									(0, solid_js_web.setAttribute)(_el$216, "d", pathD);
									(0, solid_js_web.setAttribute)(_el$216, "stroke", stroke);
									(0, solid_js_web.setAttribute)(_el$216, "stroke-width", isActive ? "2" : "1.6");
									(0, solid_js_web.setAttribute)(_el$216, "stroke-dasharray", isActive ? "6 4" : void 0);
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$216, isActive ? { animation: "pantheonDashFlow 1s linear infinite" } : void 0, _$p));
									return _el$216;
								})();
							}
						}), null);
						(0, solid_js_web.insert)(_el$89, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return dagStyle() === "radial";
							},
							get children() {
								return (0, solid_js_web.createComponent)(solid_js.For, {
									get each() {
										return interactionEdges().slice(-24);
									},
									children: (edge) => {
										const fromNode = activeDagLayout().nodes.find((n) => n.id === edge.from);
										const toNode = activeDagLayout().nodes.find((n) => n.id === edge.target);
										if (!fromNode || !toNode || fromNode.id === toNode.id) return null;
										if (toNode.parentId === fromNode.id || fromNode.parentId === toNode.id) return null;
										const x1 = fromNode.x + fromNode.width / 2;
										const y1 = fromNode.y + fromNode.height / 2;
										const x2 = toNode.x + toNode.width / 2;
										const y2 = toNode.y + toNode.height / 2;
										return (() => {
											var _el$217 = _tmpl$59();
											(0, solid_js_web.setAttribute)(_el$217, "d", `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${(y1 + y2) / 2 - 22}, ${x2} ${y2}`);
											(0, solid_js_web.effect)(() => (0, solid_js_web.setAttribute)(_el$217, "stroke", guiAccents().muted));
											return _el$217;
										})();
									}
								});
							}
						}), null);
						(0, solid_js_web.insert)(_el$89, (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return activeDagLayout().nodes;
							},
							children: (node) => {
								const stroke = dagStatusColor(node.status);
								const isSelected = () => selectedAgent() === node.id;
								const isActive = node.status === "running";
								const isSubordinate = node.nodeKind === "worker" || node.nodeKind === "step";
								const label = node.id === "zeus" ? tr("zeus", "zeus") : node.label.length > 15 ? `${node.label.slice(0, 14)}…` : node.label;
								const rosterFallback = OLYMPUS_ROSTER_INFO.find((r) => r.id === node.id);
								const rawPreview = node.taskPreview || (rosterFallback ? tr(rosterFallback.en, rosterFallback.pt) : node.status);
								const subtitle = rawPreview.length > 26 ? `${rawPreview.slice(0, 25)}…` : rawPreview;
								return (() => {
									var _el$218 = _tmpl$61(), _el$219 = _el$218.firstChild, _el$221 = _el$219.nextSibling, _el$222 = _el$221.nextSibling, _el$223 = _el$222.nextSibling, _el$224 = _el$223.nextSibling, _el$225 = _el$224.nextSibling;
									_el$218.$$keydown = (e) => {
										if (e.key === "Enter" || e.key === " ") setSelectedAgent(node.id);
									};
									_el$218.$$click = () => setSelectedAgent(node.id);
									(0, solid_js_web.insert)(_el$219, () => `${node.id} (${node.status}): ${rawPreview}`);
									(0, solid_js_web.insert)(_el$218, (0, solid_js_web.createComponent)(solid_js.Show, {
										when: isActive,
										get children() {
											var _el$220 = _tmpl$60();
											(0, solid_js_web.setAttribute)(_el$220, "stroke", stroke);
											(0, solid_js_web.effect)((_p$) => {
												var _v$79 = node.x - 4, _v$80 = node.y - 4, _v$81 = node.width + 8, _v$82 = node.height + 8;
												_v$79 !== _p$.e && (0, solid_js_web.setAttribute)(_el$220, "x", _p$.e = _v$79);
												_v$80 !== _p$.t && (0, solid_js_web.setAttribute)(_el$220, "y", _p$.t = _v$80);
												_v$81 !== _p$.a && (0, solid_js_web.setAttribute)(_el$220, "width", _p$.a = _v$81);
												_v$82 !== _p$.o && (0, solid_js_web.setAttribute)(_el$220, "height", _p$.o = _v$82);
												return _p$;
											}, {
												e: void 0,
												t: void 0,
												a: void 0,
												o: void 0
											});
											return _el$220;
										}
									}), _el$221);
									(0, solid_js_web.setAttribute)(_el$221, "stroke-dasharray", isSubordinate ? "4 2" : void 0);
									(0, solid_js_web.insert)(_el$218, () => renderMythEmblem(node.id, node.x + 8, node.y + 9, stroke), _el$222);
									(0, solid_js_web.insert)(_el$222, label);
									(0, solid_js_web.setAttribute)(_el$223, "fill", stroke);
									(0, solid_js_web.setAttribute)(_el$224, "fill", stroke);
									(0, solid_js_web.insert)(_el$224, () => guiStatusLabel(node.status));
									(0, solid_js_web.insert)(_el$225, subtitle);
									(0, solid_js_web.effect)((_p$) => {
										var _v$83 = node.x, _v$84 = node.y, _v$85 = node.width, _v$86 = node.height, _v$87 = guiIsLight() ? "var(--surface-raised-base, #ffffff)" : "#0b1020", _v$88 = isSelected() ? guiAccents().info : stroke, _v$89 = isSelected() ? "2.5" : node.id === "zeus" ? "2" : "1.4", _v$90 = node.x + 25, _v$91 = node.y + 19, _v$92 = node.id === "zeus" ? "12" : "11", _v$93 = node.id === "zeus" || isSelected() ? "600" : "500", _v$94 = node.x + node.width - 48, _v$95 = node.y + 15, _v$96 = node.x + node.width - 42, _v$97 = node.y + 18, _v$98 = node.x + 10, _v$99 = node.y + 39, _v$100 = guiAccents().muted;
										_v$83 !== _p$.e && (0, solid_js_web.setAttribute)(_el$221, "x", _p$.e = _v$83);
										_v$84 !== _p$.t && (0, solid_js_web.setAttribute)(_el$221, "y", _p$.t = _v$84);
										_v$85 !== _p$.a && (0, solid_js_web.setAttribute)(_el$221, "width", _p$.a = _v$85);
										_v$86 !== _p$.o && (0, solid_js_web.setAttribute)(_el$221, "height", _p$.o = _v$86);
										_v$87 !== _p$.i && (0, solid_js_web.setAttribute)(_el$221, "fill", _p$.i = _v$87);
										_v$88 !== _p$.n && (0, solid_js_web.setAttribute)(_el$221, "stroke", _p$.n = _v$88);
										_v$89 !== _p$.s && (0, solid_js_web.setAttribute)(_el$221, "stroke-width", _p$.s = _v$89);
										_v$90 !== _p$.h && (0, solid_js_web.setAttribute)(_el$222, "x", _p$.h = _v$90);
										_v$91 !== _p$.r && (0, solid_js_web.setAttribute)(_el$222, "y", _p$.r = _v$91);
										_v$92 !== _p$.d && (0, solid_js_web.setAttribute)(_el$222, "font-size", _p$.d = _v$92);
										_v$93 !== _p$.l && (0, solid_js_web.setAttribute)(_el$222, "font-weight", _p$.l = _v$93);
										_v$94 !== _p$.u && (0, solid_js_web.setAttribute)(_el$223, "cx", _p$.u = _v$94);
										_v$95 !== _p$.c && (0, solid_js_web.setAttribute)(_el$223, "cy", _p$.c = _v$95);
										_v$96 !== _p$.w && (0, solid_js_web.setAttribute)(_el$224, "x", _p$.w = _v$96);
										_v$97 !== _p$.m && (0, solid_js_web.setAttribute)(_el$224, "y", _p$.m = _v$97);
										_v$98 !== _p$.f && (0, solid_js_web.setAttribute)(_el$225, "x", _p$.f = _v$98);
										_v$99 !== _p$.y && (0, solid_js_web.setAttribute)(_el$225, "y", _p$.y = _v$99);
										_v$100 !== _p$.g && (0, solid_js_web.setAttribute)(_el$225, "fill", _p$.g = _v$100);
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
										c: void 0,
										w: void 0,
										m: void 0,
										f: void 0,
										y: void 0,
										g: void 0
									});
									return _el$218;
								})();
							}
						}), null);
						(0, solid_js_web.insert)(_el$86, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return !isWideSplit();
							},
							get children() {
								var _el$92 = _tmpl$31();
								_el$92.$$mousedown = startBottomResize;
								(0, solid_js_web.effect)(() => (0, solid_js_web.setAttribute)(_el$92, "title", tr("Drag to resize panel", "Arraste para redimensionar")));
								return _el$92;
							}
						}), _el$93);
						_el$96.$$click = () => setBottomTab("summary");
						(0, solid_js_web.insert)(_el$96, () => tr("Summary & Actions", "Resumo & Ações"));
						_el$97.$$click = () => setBottomTab("inspector");
						(0, solid_js_web.insert)(_el$97, () => `${tr("Messages", "Mensagens")} (${selectedNodeInfo().msgs.length})`);
						_el$98.$$click = () => setBottomTab("members");
						(0, solid_js_web.insert)(_el$98, () => tr("Team & Roles", "Equipe & Papéis"));
						(0, solid_js_web.insert)(_el$93, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return bottomTab() === "summary";
							},
							get children() {
								var _el$99 = _tmpl$35(), _el$100 = _el$99.firstChild, _el$101 = _el$100.firstChild, _el$102 = _el$101.firstChild, _el$103 = _el$102.firstChild, _el$104 = _el$103.nextSibling, _el$106 = _el$102.nextSibling, _el$108 = _el$100.nextSibling, _el$109 = _el$108.firstChild, _el$110 = _el$109.nextSibling, _el$118 = _el$108.nextSibling, _el$119 = _el$118.firstChild, _el$120 = _el$119.nextSibling;
								(0, solid_js_web.insert)(_el$103, () => `@${selectedNodeInfo().id}`);
								(0, solid_js_web.insert)(_el$104, () => guiStatusLabel(selectedNodeInfo().status));
								(0, solid_js_web.insert)(_el$102, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return selectedNodeInfo().nodeKind !== "agent";
									},
									get children() {
										var _el$105 = _tmpl$13();
										(0, solid_js_web.insert)(_el$105, () => selectedNodeInfo().nodeKind);
										(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$105, badgeStyle("muted"), _$p));
										return _el$105;
									}
								}), null);
								(0, solid_js_web.insert)(_el$106, () => `${selectedNodeInfo().mentionCount} msgs · ${selectedNodeInfo().childCount} ${tr("children", "filhos")}`);
								(0, solid_js_web.insert)(_el$100, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return selectedNodeInfo().taskPreview;
									},
									get children() {
										var _el$107 = _tmpl$32();
										(0, solid_js_web.insert)(_el$107, () => selectedNodeInfo().taskPreview);
										return _el$107;
									}
								}), null);
								_el$109.$$click = () => insertMentionInComposer(selectedNodeInfo().id);
								(0, solid_js_web.insert)(_el$109, () => tr(`Insert @${selectedNodeInfo().id} in chat`, `Inserir @${selectedNodeInfo().id} no chat`));
								(0, solid_js_web.insert)(_el$108, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return selectedNodeInfo().matchingChildSession;
									},
									children: (sess) => (() => {
										var _el$226 = _tmpl$20();
										_el$226.$$click = () => openSessionTab(sess().id);
										(0, solid_js_web.insert)(_el$226, () => tr("Open session ↗", "Abrir sessão ↗"));
										(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$226, pillButtonStyle(false), _$p));
										return _el$226;
									})()
								}), _el$110);
								_el$110.$$click = () => setSubTab("board");
								(0, solid_js_web.insert)(_el$110, () => tr("View in Board", "Ver no Board"));
								(0, solid_js_web.insert)(_el$99, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return selectedNodeInfo().matchingAttention.length > 0;
									},
									get children() {
										return [(() => {
											var _el$111 = _tmpl$33();
											(0, solid_js_web.insert)(_el$111, () => tr("Attention & Blockers", "Atenção & Bloqueios"));
											(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$111, sectionLabelStyle, _$p));
											return _el$111;
										})(), (0, solid_js_web.createComponent)(solid_js.For, {
											get each() {
												return selectedNodeInfo().matchingAttention.slice(0, 3);
											},
											children: (att) => (() => {
												var _el$227 = _tmpl$62(), _el$228 = _el$227.firstChild, _el$229 = _el$228.nextSibling;
												(0, solid_js_web.insert)(_el$228, () => `[${att.category}] ${att.title}`);
												(0, solid_js_web.insert)(_el$229, () => att.detail);
												(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$227, {
													...cardStyle,
													"border-left": `3px solid ${guiAccents().bad}`
												}, _$p));
												return _el$227;
											})()
										})];
									}
								}), _el$118);
								(0, solid_js_web.insert)(_el$99, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return selectedNodeInfo().matchingSteps.length > 0;
									},
									get children() {
										return [(() => {
											var _el$112 = _tmpl$33();
											(0, solid_js_web.insert)(_el$112, () => tr("Steps", "Passos"));
											(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$112, sectionLabelStyle, _$p));
											return _el$112;
										})(), (0, solid_js_web.createComponent)(solid_js.For, {
											get each() {
												return selectedNodeInfo().matchingSteps.slice(0, 3);
											},
											children: (st) => (() => {
												var _el$230 = _tmpl$63(), _el$231 = _el$230.firstChild, _el$232 = _el$231.firstChild, _el$233 = _el$232.nextSibling, _el$234 = _el$231.nextSibling;
												(0, solid_js_web.insert)(_el$232, () => st.stepKey);
												(0, solid_js_web.insert)(_el$233, () => st.state);
												(0, solid_js_web.insert)(_el$234, () => st.objective);
												(0, solid_js_web.effect)((_p$) => {
													var _v$101 = { ...cardStyle }, _v$102 = rowStyle, _v$103 = badgeStyle(st.state === "done" ? "ok" : st.state === "blocked" ? "bad" : "info2");
													_p$.e = (0, solid_js_web.style)(_el$230, _v$101, _p$.e);
													_p$.t = (0, solid_js_web.style)(_el$231, _v$102, _p$.t);
													_p$.a = (0, solid_js_web.style)(_el$233, _v$103, _p$.a);
													return _p$;
												}, {
													e: void 0,
													t: void 0,
													a: void 0
												});
												return _el$230;
											})()
										})];
									}
								}), _el$118);
								(0, solid_js_web.insert)(_el$99, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return selectedNodeInfo().matchingJobs.length > 0;
									},
									get children() {
										return [(() => {
											var _el$113 = _tmpl$33();
											(0, solid_js_web.insert)(_el$113, () => tr("Child Runs", "Execuções"));
											(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$113, sectionLabelStyle, _$p));
											return _el$113;
										})(), (0, solid_js_web.createComponent)(solid_js.For, {
											get each() {
												return selectedNodeInfo().matchingJobs.slice(0, 3);
											},
											children: (job) => (() => {
												var _el$235 = _tmpl$64(), _el$236 = _el$235.firstChild, _el$237 = _el$236.firstChild, _el$238 = _el$237.nextSibling;
												(0, solid_js_web.insert)(_el$237, () => job.title || job.id.slice(0, 12));
												(0, solid_js_web.insert)(_el$238, () => job.status);
												(0, solid_js_web.effect)((_p$) => {
													var _v$104 = { ...cardStyle }, _v$105 = rowStyle, _v$106 = badgeStyle(job.status === "running" ? "info2" : job.status === "error" ? "bad" : "ok");
													_p$.e = (0, solid_js_web.style)(_el$235, _v$104, _p$.e);
													_p$.t = (0, solid_js_web.style)(_el$236, _v$105, _p$.t);
													_p$.a = (0, solid_js_web.style)(_el$238, _v$106, _p$.a);
													return _p$;
												}, {
													e: void 0,
													t: void 0,
													a: void 0
												});
												return _el$235;
											})()
										})];
									}
								}), _el$118);
								(0, solid_js_web.insert)(_el$99, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return sharedSnapshot().outcomeThreads.groups.length > 0;
									},
									get children() {
										return [(() => {
											var _el$114 = _tmpl$33();
											(0, solid_js_web.insert)(_el$114, () => tr("Goals & Workstreams", "Objetivos & Frentes"));
											(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$114, sectionLabelStyle, _$p));
											return _el$114;
										})(), (() => {
											var _el$115 = _tmpl$34();
											(0, solid_js_web.insert)(_el$115, (0, solid_js_web.createComponent)(solid_js.For, {
												get each() {
													return sharedSnapshot().outcomeThreads.groups.slice(0, 3);
												},
												children: (grp) => (() => {
													var _el$239 = _tmpl$66(), _el$240 = _el$239.firstChild, _el$241 = _el$240.firstChild, _el$242 = _el$241.nextSibling;
													(0, solid_js_web.insert)(_el$241, () => grp.goal);
													(0, solid_js_web.insert)(_el$242, () => `#${grp.latestSeq} · ${grp.messageCount}m`);
													(0, solid_js_web.insert)(_el$239, (0, solid_js_web.createComponent)(solid_js.Show, {
														get when() {
															return grp.workstreams.length > 0;
														},
														get children() {
															var _el$243 = _tmpl$65();
															(0, solid_js_web.insert)(_el$243, () => grp.workstreams.join(" · "));
															return _el$243;
														}
													}), null);
													(0, solid_js_web.effect)((_p$) => {
														var _v$107 = { ...cardStyle }, _v$108 = rowStyle, _v$109 = badgeStyle(grp.statusTag === "done" ? "ok" : grp.statusTag === "blocker" || grp.statusTag === "deadlock" ? "bad" : "info2");
														_p$.e = (0, solid_js_web.style)(_el$239, _v$107, _p$.e);
														_p$.t = (0, solid_js_web.style)(_el$240, _v$108, _p$.t);
														_p$.a = (0, solid_js_web.style)(_el$242, _v$109, _p$.a);
														return _p$;
													}, {
														e: void 0,
														t: void 0,
														a: void 0
													});
													return _el$239;
												})()
											}));
											return _el$115;
										})()];
									}
								}), _el$118);
								(0, solid_js_web.insert)(_el$99, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return sharedSnapshot().surfaces.length > 0;
									},
									get children() {
										return [(() => {
											var _el$116 = _tmpl$33();
											(0, solid_js_web.insert)(_el$116, () => tr("Tools & Health", "Ferramentas & Saúde"));
											(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$116, sectionLabelStyle, _$p));
											return _el$116;
										})(), (() => {
											var _el$117 = _tmpl$17();
											(0, solid_js_web.insert)(_el$117, (0, solid_js_web.createComponent)(solid_js.For, {
												get each() {
													return sharedSnapshot().surfaces;
												},
												children: (surf) => (() => {
													var _el$244 = _tmpl$67();
													(0, solid_js_web.insert)(_el$244, () => `${surf.label}: ${surf.status}`);
													(0, solid_js_web.effect)((_p$) => {
														var _v$110 = `${surf.label}: ${surf.status}`, _v$111 = { ...badgeStyle(guiSurfaceTone(surf.status)) };
														_v$110 !== _p$.e && (0, solid_js_web.setAttribute)(_el$244, "title", _p$.e = _v$110);
														_p$.t = (0, solid_js_web.style)(_el$244, _v$111, _p$.t);
														return _p$;
													}, {
														e: void 0,
														t: void 0
													});
													return _el$244;
												})()
											}));
											return _el$117;
										})()];
									}
								}), _el$118);
								_el$119.$$keydown = (e) => {
									if (e.key === "Enter") sendQuickReply(selectedNodeInfo().id);
								};
								_el$119.$$input = (e) => setQuickReply(e.currentTarget.value);
								_el$120.$$click = () => void sendQuickReply(selectedNodeInfo().id);
								(0, solid_js_web.insert)(_el$120, () => tr("Send", "Enviar"));
								(0, solid_js_web.effect)((_p$) => {
									var _v$9 = { ...cardStyle }, _v$0 = rowStyle, _v$1 = badgeStyle(selectedNodeInfo().status === "running" ? "info2" : selectedNodeInfo().status === "done" ? "ok" : selectedNodeInfo().status === "blocked" ? "bad" : selectedNodeInfo().status === "root" ? "warn" : "muted"), _v$10 = pillButtonStyle(false), _v$11 = pillButtonStyle(false), _v$12 = tr(`Send @${selectedNodeInfo().id} on Board...`, `Enviar @${selectedNodeInfo().id} no Board...`), _v$13 = pillButtonStyle(true);
									_p$.e = (0, solid_js_web.style)(_el$100, _v$9, _p$.e);
									_p$.t = (0, solid_js_web.style)(_el$101, _v$0, _p$.t);
									_p$.a = (0, solid_js_web.style)(_el$104, _v$1, _p$.a);
									_p$.o = (0, solid_js_web.style)(_el$109, _v$10, _p$.o);
									_p$.i = (0, solid_js_web.style)(_el$110, _v$11, _p$.i);
									_v$12 !== _p$.n && (0, solid_js_web.setAttribute)(_el$119, "placeholder", _p$.n = _v$12);
									_p$.s = (0, solid_js_web.style)(_el$120, _v$13, _p$.s);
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
								(0, solid_js_web.effect)(() => _el$119.value = quickReply());
								return _el$99;
							}
						}), null);
						(0, solid_js_web.insert)(_el$93, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return bottomTab() === "inspector";
							},
							get children() {
								var _el$121 = _tmpl$36();
								(0, solid_js_web.insert)(_el$121, (0, solid_js_web.createComponent)(solid_js.For, {
									get each() {
										return selectedNodeInfo().msgs;
									},
									get fallback() {
										return (() => {
											var _el$245 = _tmpl$68();
											(0, solid_js_web.insert)(_el$245, () => tr("No board messages recorded for this node yet.", "Nenhuma mensagem registrada no board para este nó ainda."));
											return _el$245;
										})();
									},
									children: (m) => (() => {
										var _el$246 = _tmpl$70(), _el$247 = _el$246.firstChild, _el$248 = _el$247.firstChild, _el$249 = _el$248.firstChild, _el$250 = _el$249.nextSibling, _el$253 = _el$247.nextSibling;
										_el$249.$$click = () => setSubTab("board");
										(0, solid_js_web.insert)(_el$249, () => `#${m.seq}`);
										(0, solid_js_web.insert)(_el$250, () => `@${m.from}`);
										(0, solid_js_web.insert)(_el$248, (0, solid_js_web.createComponent)(solid_js.Show, {
											get when() {
												return m.tag;
											},
											get children() {
												var _el$251 = _tmpl$13();
												(0, solid_js_web.insert)(_el$251, () => m.tag);
												(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$251, badgeStyle("muted"), _$p));
												return _el$251;
											}
										}), null);
										(0, solid_js_web.insert)(_el$247, (0, solid_js_web.createComponent)(solid_js.Show, {
											get when() {
												return m.timestamp > 0;
											},
											get children() {
												var _el$252 = _tmpl$69();
												(0, solid_js_web.insert)(_el$252, () => formatGuiClock(m.timestamp));
												return _el$252;
											}
										}), null);
										(0, solid_js_web.insert)(_el$253, () => m.body.trim().slice(0, 180));
										(0, solid_js_web.effect)((_p$) => {
											var _v$112 = { ...cardStyle }, _v$113 = rowStyle, _v$114 = { ...pillButtonStyle(false) }, _v$115 = badgeStyle("info2");
											_p$.e = (0, solid_js_web.style)(_el$246, _v$112, _p$.e);
											_p$.t = (0, solid_js_web.style)(_el$247, _v$113, _p$.t);
											_p$.a = (0, solid_js_web.style)(_el$249, _v$114, _p$.a);
											_p$.o = (0, solid_js_web.style)(_el$250, _v$115, _p$.o);
											return _p$;
										}, {
											e: void 0,
											t: void 0,
											a: void 0,
											o: void 0
										});
										return _el$246;
									})()
								}));
								return _el$121;
							}
						}), null);
						(0, solid_js_web.insert)(_el$93, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return bottomTab() === "members";
							},
							get children() {
								var _el$122 = _tmpl$37(), _el$124 = _el$122.firstChild;
								(0, solid_js_web.insert)(_el$122, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return selectedNodeInfo().events.length > 0;
									},
									get children() {
										return [(() => {
											var _el$123 = _tmpl$33();
											(0, solid_js_web.insert)(_el$123, () => tr("Recent Events", "Eventos Recentes"));
											(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$123, sectionLabelStyle, _$p));
											return _el$123;
										})(), (0, solid_js_web.createComponent)(solid_js.For, {
											get each() {
												return selectedNodeInfo().events;
											},
											children: (ev) => (() => {
												var _el$254 = _tmpl$23(), _el$255 = _el$254.firstChild, _el$256 = _el$255.nextSibling;
												(0, solid_js_web.insert)(_el$255, () => ev.kind ?? ev.type ?? "event");
												(0, solid_js_web.insert)(_el$256, () => ev.stepKey ?? ev.role ?? ev.status ?? "");
												(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$255, badgeStyle("info2"), _$p));
												return _el$254;
											})()
										})];
									}
								}), _el$124);
								(0, solid_js_web.insert)(_el$124, () => tr("Olympus Roster", "Equipe Olympus"));
								(0, solid_js_web.insert)(_el$122, (0, solid_js_web.createComponent)(solid_js.For, {
									each: OLYMPUS_ROSTER_INFO,
									children: (member) => {
										const liveNode = () => activeDagLayout().nodes.find((n) => n.id === member.id);
										const status = () => liveNode()?.status ?? "idle";
										const color = () => dagStatusColor(status());
										return (() => {
											var _el$257 = _tmpl$71(), _el$258 = _el$257.firstChild, _el$259 = _el$258.firstChild, _el$260 = _el$259.firstChild, _el$261 = _el$259.nextSibling, _el$262 = _el$261.nextSibling, _el$263 = _el$258.nextSibling;
											_el$257.$$click = () => setSelectedAgent(member.id);
											(0, solid_js_web.insert)(_el$260, () => member.id);
											(0, solid_js_web.insert)(_el$259, () => renderMythEmblem(member.id, 0, 0, color()), null);
											(0, solid_js_web.insert)(_el$261, () => `@${member.id}`);
											(0, solid_js_web.insert)(_el$262, () => tr(member.en, member.pt));
											(0, solid_js_web.insert)(_el$263, status);
											(0, solid_js_web.effect)((_p$) => {
												var _v$116 = selectedAgent() === member.id ? `1px solid ${guiAccents().info}` : "1px solid transparent", _v$117 = guiIsLight() ? "rgba(15, 23, 42, 0.04)" : "rgba(255, 255, 255, 0.03)", _v$118 = color();
												_v$116 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$257, "border", _p$.e = _v$116);
												_v$117 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$257, "background", _p$.t = _v$117);
												_v$118 !== _p$.a && (0, solid_js_web.setStyleProperty)(_el$263, "color", _p$.a = _v$118);
												return _p$;
											}, {
												e: void 0,
												t: void 0,
												a: void 0
											});
											return _el$257;
										})();
									}
								}), null);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$124, sectionLabelStyle, _$p));
								return _el$122;
							}
						}), null);
						(0, solid_js_web.effect)((_p$) => {
							var _v$14 = isWideSplit() ? "row" : "column", _v$15 = isPanning() ? "grabbing" : "grab", _v$16 = guiIsLight() ? "var(--background-base, #f5f3ff)" : "var(--background-base, #0b1020)", _v$17 = guiIsLight() ? "radial-gradient(rgba(91, 70, 229, 0.12) 1px, transparent 1px)" : "radial-gradient(rgba(168, 150, 255, 0.10) 1px, transparent 1px)", _v$18 = `translate(${panX()}px, ${panY()}px) scale(${dagZoom()})`, _v$19 = isPanning() ? "none" : "transform 80ms ease-out", _v$20 = activeDagLayout().width, _v$21 = activeDagLayout().height, _v$22 = `0 0 ${activeDagLayout().width} ${activeDagLayout().height}`, _v$23 = isWideSplit() ? "340px" : "100%", _v$24 = isWideSplit() ? "100%" : `${Math.max(220, bottomHeight())}px`, _v$25 = isWideSplit() ? "0" : "220px", _v$26 = guiIsLight() ? "var(--surface-base, rgba(245, 243, 255, 0.92))" : "rgba(11, 16, 32, 0.78)", _v$27 = pillButtonStyle(bottomTab() === "summary"), _v$28 = pillButtonStyle(bottomTab() === "inspector"), _v$29 = pillButtonStyle(bottomTab() === "members");
							_v$14 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$86, "flex-direction", _p$.e = _v$14);
							_v$15 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$87, "cursor", _p$.t = _v$15);
							_v$16 !== _p$.a && (0, solid_js_web.setStyleProperty)(_el$87, "background-color", _p$.a = _v$16);
							_v$17 !== _p$.o && (0, solid_js_web.setStyleProperty)(_el$87, "background-image", _p$.o = _v$17);
							_v$18 !== _p$.i && (0, solid_js_web.setStyleProperty)(_el$88, "transform", _p$.i = _v$18);
							_v$19 !== _p$.n && (0, solid_js_web.setStyleProperty)(_el$88, "transition", _p$.n = _v$19);
							_v$20 !== _p$.s && (0, solid_js_web.setAttribute)(_el$89, "width", _p$.s = _v$20);
							_v$21 !== _p$.h && (0, solid_js_web.setAttribute)(_el$89, "height", _p$.h = _v$21);
							_v$22 !== _p$.r && (0, solid_js_web.setAttribute)(_el$89, "viewBox", _p$.r = _v$22);
							_v$23 !== _p$.d && (0, solid_js_web.setStyleProperty)(_el$93, "width", _p$.d = _v$23);
							_v$24 !== _p$.l && (0, solid_js_web.setStyleProperty)(_el$93, "height", _p$.l = _v$24);
							_v$25 !== _p$.u && (0, solid_js_web.setStyleProperty)(_el$93, "min-height", _p$.u = _v$25);
							_v$26 !== _p$.c && (0, solid_js_web.setStyleProperty)(_el$93, "background", _p$.c = _v$26);
							_p$.w = (0, solid_js_web.style)(_el$96, _v$27, _p$.w);
							_p$.m = (0, solid_js_web.style)(_el$97, _v$28, _p$.m);
							_p$.f = (0, solid_js_web.style)(_el$98, _v$29, _p$.f);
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
							c: void 0,
							w: void 0,
							m: void 0,
							f: void 0
						});
						return _el$86;
					}
				}), null);
				(0, solid_js_web.effect)((_p$) => {
					var _v$30 = pillButtonStyle(topoView() === "dag" && dagStyle() === "radial"), _v$31 = pillButtonStyle(topoView() === "dag" && dagStyle() === "tree"), _v$32 = pillButtonStyle(topoView() === "gantt"), _v$33 = tr("Agent handoffs and @mention flow", "Trocas e fluxo de @menções entre agentes"), _v$34 = pillButtonStyle(topoView() === "interactions");
					_p$.e = (0, solid_js_web.style)(_el$68, _v$30, _p$.e);
					_p$.t = (0, solid_js_web.style)(_el$69, _v$31, _p$.t);
					_p$.a = (0, solid_js_web.style)(_el$70, _v$32, _p$.a);
					_v$33 !== _p$.o && (0, solid_js_web.setAttribute)(_el$71, "title", _p$.o = _v$33);
					_p$.i = (0, solid_js_web.style)(_el$71, _v$34, _p$.i);
					return _p$;
				}, {
					e: void 0,
					t: void 0,
					a: void 0,
					o: void 0,
					i: void 0
				});
				return _el$64;
			}
		}), null);
		(0, solid_js_web.insert)(_el$47, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return subTab() === "board";
			},
			get children() {
				var _el$125 = _tmpl$40(), _el$126 = _el$125.firstChild, _el$127 = _el$126.firstChild, _el$128 = _el$127.nextSibling, _el$129 = _el$128.nextSibling, _el$130 = _el$126.nextSibling;
				_el$127.$$input = (e) => setDraftChannel(e.currentTarget.value);
				_el$128.$$keydown = (e) => {
					if (e.key === "Enter") sendBoardMsg();
				};
				_el$128.$$input = (e) => setDraftMsg(e.currentTarget.value);
				_el$129.$$click = () => void sendBoardMsg();
				(0, solid_js_web.insert)(_el$129, () => tr("Send", "Enviar"));
				(0, solid_js_web.insert)(_el$130, () => tr("Messages persist in .pantheon/board/messages.ndjson and are visible to active agents.", "As mensagens são salvas em .pantheon/board/messages.ndjson e compartilhadas com os agentes ativos."));
				(0, solid_js_web.insert)(_el$125, (0, solid_js_web.createComponent)(solid_js.For, {
					get each() {
						return [...visibleMessages()].reverse().slice(0, 20);
					},
					get fallback() {
						return (() => {
							var _el$264 = _tmpl$52();
							(0, solid_js_web.insert)(_el$264, () => tr("No board messages recorded yet.", "Nenhuma mensagem registrada no board ainda."));
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$264, { ...cardStyle }, _$p));
							return _el$264;
						})();
					},
					children: (msg) => (() => {
						var _el$265 = _tmpl$72(), _el$266 = _el$265.firstChild, _el$267 = _el$266.firstChild, _el$268 = _el$267.firstChild, _el$269 = _el$268.nextSibling, _el$271 = _el$267.nextSibling, _el$275 = _el$266.nextSibling;
						(0, solid_js_web.insert)(_el$268, () => `#${msg.seq}`);
						(0, solid_js_web.insert)(_el$269, () => `@${msg.from}`);
						(0, solid_js_web.insert)(_el$267, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return msg.mentions.length > 0;
							},
							get children() {
								var _el$270 = _tmpl$54();
								(0, solid_js_web.insert)(_el$270, () => `→ ${msg.mentions.join(", ")}`);
								return _el$270;
							}
						}), null);
						(0, solid_js_web.insert)(_el$271, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return msg.timestamp > 0;
							},
							get children() {
								var _el$272 = _tmpl$54();
								(0, solid_js_web.insert)(_el$272, () => formatGuiClock(msg.timestamp));
								return _el$272;
							}
						}), null);
						(0, solid_js_web.insert)(_el$271, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return (0, solid_js_web.memo)(() => !!msg.channel)() && msg.channel !== "default";
							},
							get children() {
								var _el$273 = _tmpl$13();
								(0, solid_js_web.insert)(_el$273, () => msg.channel);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$273, badgeStyle("muted"), _$p));
								return _el$273;
							}
						}), null);
						(0, solid_js_web.insert)(_el$271, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return msg.tag;
							},
							get children() {
								var _el$274 = _tmpl$13();
								(0, solid_js_web.insert)(_el$274, () => msg.tag);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$274, badgeStyle(msg.tag === "done" ? "ok" : msg.tag === "blocker" || msg.tag === "deadlock" ? "bad" : "warn"), _$p));
								return _el$274;
							}
						}), null);
						(0, solid_js_web.insert)(_el$275, () => msg.body);
						(0, solid_js_web.effect)((_p$) => {
							var _v$119 = cardStyle, _v$120 = badgeStyle("info2");
							_p$.e = (0, solid_js_web.style)(_el$265, _v$119, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$269, _v$120, _p$.t);
							return _p$;
						}, {
							e: void 0,
							t: void 0
						});
						return _el$265;
					})()
				}), null);
				(0, solid_js_web.effect)((_p$) => {
					var _v$35 = tr("Channel", "Canal"), _v$36 = tr("Post message to Team Board (@agent)...", "Enviar mensagem ao Mural da Equipe (@agente)..."), _v$37 = { ...pillButtonStyle(true) };
					_v$35 !== _p$.e && (0, solid_js_web.setAttribute)(_el$127, "placeholder", _p$.e = _v$35);
					_v$36 !== _p$.t && (0, solid_js_web.setAttribute)(_el$128, "placeholder", _p$.t = _v$36);
					_p$.a = (0, solid_js_web.style)(_el$129, _v$37, _p$.a);
					return _p$;
				}, {
					e: void 0,
					t: void 0,
					a: void 0
				});
				(0, solid_js_web.effect)(() => _el$127.value = draftChannel());
				(0, solid_js_web.effect)(() => _el$128.value = draftMsg());
				return _el$125;
			}
		}), null);
		(0, solid_js_web.insert)(_el$47, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return subTab() === "ephemeral";
			},
			get children() {
				var _el$131 = _tmpl$42(), _el$133 = _el$131.firstChild.firstChild, _el$134 = _el$133.nextSibling;
				(0, solid_js_web.insert)(_el$133, () => tr("Active & Recent Runs", "Execuções Ativas & Recentes"));
				(0, solid_js_web.insert)(_el$134, () => tr("Expand any run to inspect prompts, tool outputs, modified files, or open its session.", "Expanda qualquer execução para ver prompts, ferramentas, arquivos alterados ou abrir a sessão."));
				(0, solid_js_web.insert)(_el$131, (0, solid_js_web.createComponent)(solid_js.For, {
					get each() {
						return sharedSnapshot().activeJobs;
					},
					get fallback() {
						return (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return subagentEvents().length === 0;
							},
							get children() {
								var _el$276 = _tmpl$52();
								(0, solid_js_web.insert)(_el$276, () => tr("No active background jobs or subagent runs.", "Nenhum job em segundo plano ou subagente ativo."));
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$276, { ...cardStyle }, _$p));
								return _el$276;
							}
						});
					},
					children: (job) => {
						const isExpanded = () => expandedRunId() === job.id;
						return (() => {
							var _el$277 = _tmpl$74(), _el$278 = _el$277.firstChild, _el$279 = _el$278.firstChild, _el$280 = _el$279.firstChild, _el$281 = _el$280.nextSibling, _el$283 = _el$279.nextSibling, _el$284 = _el$283.firstChild, _el$287 = _el$278.nextSibling, _el$288 = _el$287.firstChild, _el$289 = _el$288.firstChild;
							_el$279.$$click = () => void toggleRunDrawer(job.id, job.agent);
							(0, solid_js_web.insert)(_el$280, () => isExpanded() ? "▾" : "▸");
							(0, solid_js_web.insert)(_el$281, () => job.title || job.agent);
							(0, solid_js_web.insert)(_el$279, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return (0, solid_js_web.memo)(() => !!job.title)() && job.title !== job.agent;
								},
								get children() {
									var _el$282 = _tmpl$73();
									(0, solid_js_web.insert)(_el$282, () => `@${job.agent}`);
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$282, { ...badgeStyle("info2") }, _$p));
									return _el$282;
								}
							}), null);
							(0, solid_js_web.insert)(_el$284, () => guiStatusLabel(job.status));
							(0, solid_js_web.insert)(_el$283, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return job.cost > 0;
								},
								get children() {
									var _el$285 = _tmpl$12();
									(0, solid_js_web.insert)(_el$285, () => `$${job.cost.toFixed(3)}`);
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$285, { ...badgeStyle("muted") }, _$p));
									return _el$285;
								}
							}), null);
							(0, solid_js_web.insert)(_el$283, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return job.id.startsWith("ses_");
								},
								get children() {
									var _el$286 = _tmpl$20();
									_el$286.$$click = () => openSessionTab(job.id);
									(0, solid_js_web.insert)(_el$286, () => tr("Open session ↗", "Abrir sessão ↗"));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$286, pillButtonStyle(false), _$p));
									return _el$286;
								}
							}), null);
							(0, solid_js_web.insert)(_el$289, () => job.id.slice(0, 12));
							(0, solid_js_web.insert)(_el$288, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return job.model;
								},
								get children() {
									var _el$290 = _tmpl$12();
									(0, solid_js_web.insert)(_el$290, () => job.model);
									return _el$290;
								}
							}), null);
							(0, solid_js_web.insert)(_el$288, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return (job.filesChanged ?? 0) > 0;
								},
								get children() {
									var _el$291 = _tmpl$13();
									(0, solid_js_web.insert)(_el$291, () => `${job.filesChanged} ${tr("files", "arquivos")}${job.additions || job.deletions ? ` (+${job.additions ?? 0}/-${job.deletions ?? 0})` : ""}`);
									return _el$291;
								}
							}), null);
							(0, solid_js_web.insert)(_el$287, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return job.updatedAt;
								},
								get children() {
									var _el$292 = _tmpl$13();
									(0, solid_js_web.insert)(_el$292, () => formatGuiRelativeTime(job.updatedAt));
									return _el$292;
								}
							}), null);
							(0, solid_js_web.insert)(_el$277, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return isExpanded();
								},
								get children() {
									return renderRunDetailDrawer(job.id);
								}
							}), null);
							(0, solid_js_web.effect)((_p$) => {
								var _v$121 = {
									...cardStyle,
									border: isExpanded() ? `1px solid ${guiAccents().info}` : "1px solid var(--border-weak-base, #2e2e32)"
								}, _v$122 = badgeStyle(job.status === "running" ? "info2" : job.status === "error" || job.status === "failed" ? "bad" : job.status === "completed" || job.status === "done" ? "ok" : "muted");
								_p$.e = (0, solid_js_web.style)(_el$277, _v$121, _p$.e);
								_p$.t = (0, solid_js_web.style)(_el$284, _v$122, _p$.t);
								return _p$;
							}, {
								e: void 0,
								t: void 0
							});
							return _el$277;
						})();
					}
				}), null);
				(0, solid_js_web.insert)(_el$131, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return ephemeralWorkers().length > 0;
					},
					get children() {
						return [(() => {
							var _el$135 = _tmpl$33();
							(0, solid_js_web.insert)(_el$135, () => tr("Subagents", "Subagentes"));
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$135, sectionLabelStyle, _$p));
							return _el$135;
						})(), (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return ephemeralWorkers().slice(-6);
							},
							children: (msg) => (() => {
								var _el$293 = _tmpl$75(), _el$294 = _el$293.firstChild, _el$295 = _el$294.firstChild, _el$296 = _el$295.nextSibling;
								(0, solid_js_web.insert)(_el$295, () => `◈ ${msg.ephemeral?.role ?? msg.from}`);
								(0, solid_js_web.insert)(_el$296, () => guiStatusLabel(msg.ephemeral?.status ?? "active"));
								(0, solid_js_web.effect)((_p$) => {
									var _v$123 = { ...cardStyle }, _v$124 = rowStyle, _v$125 = badgeStyle("info");
									_p$.e = (0, solid_js_web.style)(_el$293, _v$123, _p$.e);
									_p$.t = (0, solid_js_web.style)(_el$294, _v$124, _p$.t);
									_p$.a = (0, solid_js_web.style)(_el$296, _v$125, _p$.a);
									return _p$;
								}, {
									e: void 0,
									t: void 0,
									a: void 0
								});
								return _el$293;
							})()
						})];
					}
				}), null);
				(0, solid_js_web.insert)(_el$131, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return subagentEvents().length > 0;
					},
					get children() {
						return [(() => {
							var _el$136 = _tmpl$41(), _el$137 = _el$136.firstChild, _el$138 = _el$137.nextSibling;
							(0, solid_js_web.insert)(_el$137, () => tr("Subagent Activity", "Atividade de Subagentes"));
							(0, solid_js_web.insert)(_el$138, () => tr("Recent lifecycle events, execution receipts, and review verdicts.", "Eventos recentes de ciclo de vida, recibos de execução e vereditos de revisão."));
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$137, sectionLabelStyle, _$p));
							return _el$136;
						})(), (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return [...subagentEvents()].reverse().slice(0, 10);
							},
							children: (ev) => {
								const evKey = ev.stepKey || ev.threadId || "";
								const isClickable = Boolean(evKey);
								const isExpanded = () => Boolean(evKey && expandedRunId() === evKey);
								return (() => {
									var _el$297 = _tmpl$79(), _el$298 = _el$297.firstChild;
									(0, solid_js_web.insert)(_el$298, (0, solid_js_web.createComponent)(solid_js.Show, {
										when: isClickable,
										get fallback() {
											return (() => {
												var _el$305 = _tmpl$80(), _el$306 = _el$305.firstChild, _el$307 = _el$306.nextSibling;
												(0, solid_js_web.insert)(_el$306, () => ev.agent ?? "subagent");
												(0, solid_js_web.insert)(_el$307, () => ev.kind ?? ev.type ?? "event");
												(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$307, { ...badgeStyle(ev.severity === "error" ? "bad" : "muted") }, _$p));
												return _el$305;
											})();
										},
										get children() {
											var _el$299 = _tmpl$76(), _el$300 = _el$299.firstChild, _el$301 = _el$300.nextSibling, _el$302 = _el$301.nextSibling;
											_el$299.$$click = () => void toggleRunDrawer(evKey, ev.agent);
											(0, solid_js_web.insert)(_el$300, () => isExpanded() ? "▾" : "▸");
											(0, solid_js_web.insert)(_el$301, () => ev.agent ?? "subagent");
											(0, solid_js_web.insert)(_el$302, () => ev.kind ?? ev.type ?? "event");
											(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$302, { ...badgeStyle(ev.severity === "error" ? "bad" : "muted") }, _$p));
											return _el$299;
										}
									}), null);
									(0, solid_js_web.insert)(_el$298, (0, solid_js_web.createComponent)(solid_js.Show, {
										get when() {
											return ev.timestamp > 0;
										},
										get children() {
											var _el$303 = _tmpl$77();
											(0, solid_js_web.insert)(_el$303, () => formatGuiRelativeTime(ev.timestamp));
											return _el$303;
										}
									}), null);
									(0, solid_js_web.insert)(_el$297, (0, solid_js_web.createComponent)(solid_js.Show, {
										get when() {
											return ev.detail;
										},
										get children() {
											var _el$304 = _tmpl$78();
											(0, solid_js_web.insert)(_el$304, () => ev.detail);
											return _el$304;
										}
									}), null);
									(0, solid_js_web.insert)(_el$297, (0, solid_js_web.createComponent)(solid_js.Show, {
										get when() {
											return isExpanded() && evKey;
										},
										get children() {
											return renderRunDetailDrawer(evKey);
										}
									}), null);
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$297, {
										...cardStyle,
										border: isExpanded() ? `1px solid ${guiAccents().info}` : "1px solid var(--border-weak-base, #2e2e32)"
									}, _$p));
									return _el$297;
								})();
							}
						})];
					}
				}), null);
				(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$133, sectionLabelStyle, _$p));
				return _el$131;
			}
		}), null);
		(0, solid_js_web.insert)(_el$47, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return subTab() === "flightdeck";
			},
			get children() {
				var _el$139 = _tmpl$46(), _el$140 = _el$139.firstChild, _el$141 = _el$140.nextSibling, _el$142 = _el$141.firstChild, _el$143 = _el$142.firstChild, _el$144 = _el$143.firstChild, _el$145 = _el$144.nextSibling, _el$146 = _el$143.nextSibling, _el$147 = _el$142.nextSibling, _el$154 = _el$141.nextSibling, _el$155 = _el$154.nextSibling, _el$157 = _el$155.nextSibling, _el$158 = _el$157.nextSibling, _el$159 = _el$158.firstChild, _el$160 = _el$159.firstChild, _el$161 = _el$160.nextSibling, _el$164 = _el$158.nextSibling, _el$165 = _el$164.nextSibling, _el$166 = _el$165.firstChild, _el$167 = _el$166.firstChild, _el$168 = _el$167.nextSibling, _el$172 = _el$165.nextSibling, _el$173 = _el$172.nextSibling, _el$174 = _el$173.firstChild, _el$175 = _el$174.firstChild, _el$176 = _el$174.nextSibling, _el$177 = _el$176.nextSibling, _el$181 = _el$177.nextSibling, _el$184 = _el$181.nextSibling, _el$186 = _el$184.nextSibling, _el$187 = _el$186.nextSibling, _el$188 = _el$187.nextSibling;
				(0, solid_js_web.insert)(_el$140, () => tr("Review safety checks, session tasks, goals, and step checkpoints.", "Acompanhe verificações de segurança, tarefas da sessão, objetivos e checkpoints."));
				(0, solid_js_web.insert)(_el$144, () => tr("SAFETY", "SEGURANÇA"));
				(0, solid_js_web.insert)(_el$145, () => tr("Safety Checks & Guardrails", "Verificações de Segurança"));
				(0, solid_js_web.insert)(_el$146, () => sharedSnapshot().gateMode);
				(0, solid_js_web.insert)(_el$147, () => sharedSnapshot().gateSummary || "—");
				(0, solid_js_web.insert)(_el$141, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().surfaces.length > 0;
					},
					get children() {
						var _el$148 = _tmpl$43();
						(0, solid_js_web.insert)(_el$148, (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return sharedSnapshot().surfaces;
							},
							children: (surf) => (() => {
								var _el$308 = _tmpl$13();
								(0, solid_js_web.insert)(_el$308, () => `${surf.label} · ${surf.status}`);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$308, badgeStyle(guiSurfaceTone(surf.status)), _$p));
								return _el$308;
							})()
						}));
						return _el$148;
					}
				}), null);
				(0, solid_js_web.insert)(_el$139, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return (0, solid_js_web.memo)(() => sharedSnapshot().todos.length > 0)() && sharedSnapshot().cockpitShowTodo;
					},
					get children() {
						return (() => {
							const summary = () => summarizeTodos(sharedSnapshot().todos);
							return (() => {
								var _el$309 = _tmpl$81(), _el$310 = _el$309.firstChild, _el$311 = _el$310.firstChild, _el$312 = _el$311.firstChild, _el$313 = _el$312.nextSibling, _el$314 = _el$311.nextSibling, _el$315 = _el$310.nextSibling;
								(0, solid_js_web.insert)(_el$313, () => tr("Session Tasks", "Tarefas da Sessão"));
								(0, solid_js_web.insert)(_el$314, () => `${formatTodoProgressBar(summary().percent, 10)} ${summary().done}/${summary().total - summary().cancelled} (${summary().percent}%)`);
								(0, solid_js_web.insert)(_el$315, (0, solid_js_web.createComponent)(solid_js.For, {
									get each() {
										return sharedSnapshot().todos.slice(0, 6);
									},
									children: (item) => {
										const icon = item.status === "in_progress" ? "▸" : item.status === "completed" ? "✓" : item.status === "cancelled" ? "×" : "○";
										const color = item.status === "in_progress" ? guiAccents().info2 : item.status === "completed" ? guiAccents().ok : "var(--text-weak, #888)";
										return (() => {
											var _el$316 = _tmpl$82(), _el$317 = _el$316.firstChild, _el$318 = _el$317.nextSibling;
											(0, solid_js_web.setStyleProperty)(_el$317, "color", color);
											(0, solid_js_web.insert)(_el$317, icon);
											(0, solid_js_web.insert)(_el$318, () => item.content);
											(0, solid_js_web.effect)((_p$) => {
												var _v$130 = item.status === "cancelled" ? "var(--text-weak, #888)" : "inherit", _v$131 = item.status === "cancelled" ? "line-through" : "none";
												_v$130 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$316, "color", _p$.e = _v$130);
												_v$131 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$318, "text-decoration", _p$.t = _v$131);
												return _p$;
											}, {
												e: void 0,
												t: void 0
											});
											return _el$316;
										})();
									}
								}));
								(0, solid_js_web.effect)((_p$) => {
									var _v$126 = cardStyle, _v$127 = rowStyle, _v$128 = badgeStyle(summary().allDone ? "ok" : "info2"), _v$129 = { ...badgeStyle(summary().allDone ? "ok" : "muted") };
									_p$.e = (0, solid_js_web.style)(_el$309, _v$126, _p$.e);
									_p$.t = (0, solid_js_web.style)(_el$310, _v$127, _p$.t);
									_p$.a = (0, solid_js_web.style)(_el$312, _v$128, _p$.a);
									_p$.o = (0, solid_js_web.style)(_el$314, _v$129, _p$.o);
									return _p$;
								}, {
									e: void 0,
									t: void 0,
									a: void 0,
									o: void 0
								});
								return _el$309;
							})();
						})();
					}
				}), _el$154);
				(0, solid_js_web.insert)(_el$139, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().outcomeThreads.groups.length > 0;
					},
					get children() {
						var _el$149 = _tmpl$44(), _el$150 = _el$149.firstChild, _el$151 = _el$150.firstChild, _el$152 = _el$151.nextSibling, _el$153 = _el$150.nextSibling;
						(0, solid_js_web.insert)(_el$151, () => tr("Goals & Workstreams", "Objetivos & Frentes"));
						(0, solid_js_web.insert)(_el$152, () => `${sharedSnapshot().outcomeThreads.totalMessages} msgs · #${sharedSnapshot().outcomeThreads.headSeq}`);
						(0, solid_js_web.insert)(_el$153, (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return sharedSnapshot().outcomeThreads.groups.slice(0, 4);
							},
							children: (grp) => (() => {
								var _el$319 = _tmpl$84(), _el$320 = _el$319.firstChild, _el$321 = _el$320.nextSibling, _el$323 = _el$321.firstChild;
								(0, solid_js_web.insert)(_el$320, () => grp.goal);
								(0, solid_js_web.insert)(_el$321, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return grp.workstreams.length > 0;
									},
									get children() {
										var _el$322 = _tmpl$83();
										(0, solid_js_web.insert)(_el$322, () => grp.workstreams.slice(0, 2).join(", "));
										return _el$322;
									}
								}), _el$323);
								(0, solid_js_web.insert)(_el$323, () => `#${grp.latestSeq}`);
								(0, solid_js_web.effect)((_p$) => {
									var _v$132 = { ...rowStyle }, _v$133 = badgeStyle(grp.statusTag === "done" ? "ok" : "info2");
									_p$.e = (0, solid_js_web.style)(_el$319, _v$132, _p$.e);
									_p$.t = (0, solid_js_web.style)(_el$323, _v$133, _p$.t);
									return _p$;
								}, {
									e: void 0,
									t: void 0
								});
								return _el$319;
							})()
						}));
						(0, solid_js_web.effect)((_p$) => {
							var _v$38 = cardStyle, _v$39 = rowStyle;
							_p$.e = (0, solid_js_web.style)(_el$149, _v$38, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$150, _v$39, _p$.t);
							return _p$;
						}, {
							e: void 0,
							t: void 0
						});
						return _el$149;
					}
				}), _el$154);
				(0, solid_js_web.insert)(_el$154, () => tr("Needs Your Attention", "Precisa da sua atenção"));
				(0, solid_js_web.insert)(_el$139, (0, solid_js_web.createComponent)(solid_js.For, {
					get each() {
						return sharedSnapshot().attention;
					},
					get fallback() {
						return (() => {
							var _el$324 = _tmpl$52();
							(0, solid_js_web.insert)(_el$324, () => tr("Nothing pending.", "Nada pendente."));
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$324, { ...cardStyle }, _$p));
							return _el$324;
						})();
					},
					children: (item) => {
						const tone = item.category === "decision" || item.category === "failure" ? "bad" : "warn";
						return (() => {
							var _el$325 = _tmpl$85(), _el$326 = _el$325.firstChild, _el$327 = _el$326.firstChild, _el$328 = _el$327.firstChild, _el$329 = _el$328.nextSibling, _el$330 = _el$327.nextSibling, _el$331 = _el$330.firstChild, _el$333 = _el$326.nextSibling, _el$334 = _el$333.nextSibling, _el$335 = _el$334.firstChild, _el$336 = _el$335.nextSibling;
							(0, solid_js_web.insert)(_el$328, () => item.category);
							(0, solid_js_web.insert)(_el$329, () => item.title);
							(0, solid_js_web.insert)(_el$331, () => `@${item.agent}`);
							(0, solid_js_web.insert)(_el$330, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return item.seq !== void 0;
								},
								get children() {
									var _el$332 = _tmpl$12();
									(0, solid_js_web.insert)(_el$332, () => `#${item.seq}`);
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$332, { ...badgeStyle("muted") }, _$p));
									return _el$332;
								}
							}), null);
							(0, solid_js_web.insert)(_el$333, () => item.detail);
							_el$335.$$click = () => copyText(`[${item.category}] ${item.title}: ${item.detail}`);
							(0, solid_js_web.insert)(_el$335, () => tr("Copy", "Copiar"));
							_el$336.$$click = () => insertMentionInComposer(item.agent);
							(0, solid_js_web.insert)(_el$336, () => tr(`Insert @${item.agent}`, `Inserir @${item.agent}`));
							(0, solid_js_web.insert)(_el$334, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return item.seq !== void 0;
								},
								get children() {
									var _el$337 = _tmpl$20();
									_el$337.$$click = () => setSubTab("board");
									(0, solid_js_web.insert)(_el$337, () => tr(`View #${item.seq}`, `Ver #${item.seq}`));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$337, pillButtonStyle(false), _$p));
									return _el$337;
								}
							}), null);
							(0, solid_js_web.effect)((_p$) => {
								var _v$134 = {
									...cardStyle,
									"border-left": `3px solid ${guiAccents()[tone]}`
								}, _v$135 = badgeStyle(tone), _v$136 = badgeStyle("muted"), _v$137 = pillButtonStyle(false), _v$138 = pillButtonStyle(false);
								_p$.e = (0, solid_js_web.style)(_el$325, _v$134, _p$.e);
								_p$.t = (0, solid_js_web.style)(_el$328, _v$135, _p$.t);
								_p$.a = (0, solid_js_web.style)(_el$331, _v$136, _p$.a);
								_p$.o = (0, solid_js_web.style)(_el$335, _v$137, _p$.o);
								_p$.i = (0, solid_js_web.style)(_el$336, _v$138, _p$.i);
								return _p$;
							}, {
								e: void 0,
								t: void 0,
								a: void 0,
								o: void 0,
								i: void 0
							});
							return _el$325;
						})();
					}
				}), _el$155);
				(0, solid_js_web.insert)(_el$155, () => tr("Task Steps", "Etapas das Tarefas"));
				(0, solid_js_web.insert)(_el$139, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().stepsCorrupt;
					},
					get children() {
						var _el$156 = _tmpl$45();
						(0, solid_js_web.insert)(_el$156, () => tr("⚠ step-ledger.json is unreadable (corrupt) — step state is unknown, not empty. Inspect .pantheon/ledger/ before continuing.", "⚠ step-ledger.json está ilegível (corrompido) — estado dos passos desconhecido, não vazio. Inspecione .pantheon/ledger/ antes de continuar."));
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$156, {
							...cardStyle,
							"border-left": `3px solid ${guiAccents().bad}`,
							border: `1px solid ${guiAccents().bad}`,
							color: guiAccents().bad
						}, _$p));
						return _el$156;
					}
				}), _el$157);
				(0, solid_js_web.insert)(_el$139, (0, solid_js_web.createComponent)(solid_js.For, {
					get each() {
						return sharedSnapshot().steps;
					},
					get fallback() {
						return (() => {
							var _el$338 = _tmpl$87(), _el$339 = _el$338.firstChild;
							(0, solid_js_web.insert)(_el$339, () => tr("No active task steps recorded yet.", "Nenhuma etapa de tarefa ativa registrada ainda."));
							(0, solid_js_web.insert)(_el$338, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return sharedSnapshot().activeJobs.length > 0;
								},
								get children() {
									var _el$340 = _tmpl$86(), _el$341 = _el$340.firstChild, _el$342 = _el$341.nextSibling;
									(0, solid_js_web.insert)(_el$341, () => {
										const jobs = sharedSnapshot().activeJobs;
										const done = jobs.filter((j) => j.status === "completed" || j.status === "done").length;
										const err = jobs.filter((j) => j.status === "error" || j.status === "failed").length;
										const running = jobs.filter((j) => j.status === "running").length;
										return tr(`${jobs.length} subagent run(s): ${done} completed · ${running} running · ${err} error`, `${jobs.length} execução(ões) de subagentes: ${done} concluída(s) · ${running} em execução · ${err} erro(s)`);
									});
									_el$342.$$click = () => setSubTab("ephemeral");
									(0, solid_js_web.insert)(_el$342, () => tr("View runs in Runs & Subagents ›", "Ver execuções em Execuções & Subagentes ›"));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$342, pillButtonStyle(false), _$p));
									return _el$340;
								}
							}), null);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$338, { ...cardStyle }, _$p));
							return _el$338;
						})();
					},
					children: (st) => (() => {
						var _el$343 = _tmpl$88(), _el$344 = _el$343.firstChild, _el$345 = _el$344.firstChild, _el$346 = _el$345.firstChild, _el$347 = _el$346.nextSibling, _el$350 = _el$345.nextSibling, _el$351 = _el$344.nextSibling, _el$352 = _el$351.nextSibling, _el$353 = _el$352.firstChild, _el$354 = _el$353.nextSibling;
						(0, solid_js_web.insert)(_el$346, () => st.stepKey);
						(0, solid_js_web.insert)(_el$347, () => `@${st.agent}`);
						(0, solid_js_web.insert)(_el$345, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return (st.mutatedCount ?? 0) > 0;
							},
							get children() {
								var _el$348 = _tmpl$13();
								(0, solid_js_web.insert)(_el$348, () => `${st.mutatedCount} ${tr("files", "arquivos")}`);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$348, badgeStyle("info"), _$p));
								return _el$348;
							}
						}), null);
						(0, solid_js_web.insert)(_el$345, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return st.receiptId;
							},
							get children() {
								var _el$349 = _tmpl$12();
								(0, solid_js_web.insert)(_el$349, () => st.receiptId);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$349, { ...badgeStyle("ok") }, _$p));
								return _el$349;
							}
						}), null);
						(0, solid_js_web.insert)(_el$350, () => guiStatusLabel(st.state));
						(0, solid_js_web.insert)(_el$351, () => st.objective);
						(0, solid_js_web.insert)(_el$343, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return st.bestOfN;
							},
							children: (bon) => (() => {
								var _el$355 = _tmpl$89();
								(0, solid_js_web.insert)(_el$355, () => `best-of-n: ${formatBestOfNOutcome(bon())}`);
								return _el$355;
							})()
						}), _el$352);
						_el$353.$$click = () => copyText(`${st.stepKey} (${st.state}) @${st.agent}: ${st.objective}`);
						(0, solid_js_web.insert)(_el$353, () => tr("Copy", "Copiar"));
						_el$354.$$click = () => insertMentionInComposer(st.agent);
						(0, solid_js_web.insert)(_el$354, () => tr(`Insert @${st.agent}`, `Inserir @${st.agent}`));
						(0, solid_js_web.effect)((_p$) => {
							var _v$139 = { ...cardStyle }, _v$140 = badgeStyle("muted"), _v$141 = badgeStyle(st.state === "done" ? "ok" : st.state === "blocked" || st.state === "rolled_back" ? "bad" : "info2"), _v$142 = pillButtonStyle(false), _v$143 = pillButtonStyle(false);
							_p$.e = (0, solid_js_web.style)(_el$343, _v$139, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$347, _v$140, _p$.t);
							_p$.a = (0, solid_js_web.style)(_el$350, _v$141, _p$.a);
							_p$.o = (0, solid_js_web.style)(_el$353, _v$142, _p$.o);
							_p$.i = (0, solid_js_web.style)(_el$354, _v$143, _p$.i);
							return _p$;
						}, {
							e: void 0,
							t: void 0,
							a: void 0,
							o: void 0,
							i: void 0
						});
						return _el$343;
					})()
				}), _el$157);
				(0, solid_js_web.insert)(_el$157, () => tr("Deepwork Plans", "Planos Deepwork"));
				(0, solid_js_web.insert)(_el$160, () => tr("Deepwork Plans (read-only)", "Planos Deepwork (somente leitura)"));
				(0, solid_js_web.insert)(_el$161, () => sharedSnapshot().deepwork.totalPlans);
				(0, solid_js_web.insert)(_el$158, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().deepwork.corruptCount > 0;
					},
					get children() {
						var _el$162 = _tmpl$45();
						(0, solid_js_web.insert)(_el$162, () => tr(`⚠ ${sharedSnapshot().deepwork.corruptCount} corrupt deepwork plan(s) — plan.json unreadable, state unknown (not empty)`, `⚠ ${sharedSnapshot().deepwork.corruptCount} plano(s) deepwork corrompido(s) — plan.json ilegível, estado desconhecido (não vazio)`));
						(0, solid_js_web.effect)((_p$) => {
							var _v$40 = `3px solid ${guiAccents().bad}`, _v$41 = guiAccents().bad;
							_v$40 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$162, "border-left", _p$.e = _v$40);
							_v$41 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$162, "color", _p$.t = _v$41);
							return _p$;
						}, {
							e: void 0,
							t: void 0
						});
						return _el$162;
					}
				}), null);
				(0, solid_js_web.insert)(_el$158, (0, solid_js_web.createComponent)(solid_js.For, {
					get each() {
						return sharedSnapshot().deepwork.plans;
					},
					get fallback() {
						return (() => {
							var _el$356 = _tmpl$90();
							(0, solid_js_web.insert)(_el$356, () => tr("○ no deepwork plans (plan.json) yet", "○ nenhum plano deepwork (plan.json) ainda"));
							return _el$356;
						})();
					},
					children: (plan) => {
						const expanded = () => expandedDeepwork() === plan.slug;
						return (() => {
							var _el$357 = _tmpl$92(), _el$358 = _el$357.firstChild, _el$359 = _el$358.nextSibling, _el$360 = _el$359.firstChild, _el$361 = _el$360.nextSibling;
							_el$358.$$click = () => setExpandedDeepwork((cur) => cur === plan.slug ? null : plan.slug);
							(0, solid_js_web.insert)(_el$358, () => `${expanded() ? "▾" : "▸"} ${plan.slug} — ${plan.title}`);
							(0, solid_js_web.insert)(_el$360, () => `[${plan.tasksDone}/${plan.tasksTotal} ${tr("done", "concluídas")}]`);
							(0, solid_js_web.insert)(_el$361, (() => {
								var _c$4 = (0, solid_js_web.memo)(() => plan.pendingDecisionCount > 0);
								return () => _c$4() ? tr(`⚠ ${plan.pendingDecisionCount} decision(s) pending`, `⚠ ${plan.pendingDecisionCount} decisão(ões) pendente(s)`) : tr("✓ decisions clear", "✓ decisões em dia");
							})());
							(0, solid_js_web.insert)(_el$359, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return plan.tasksBlocked > 0;
								},
								get children() {
									var _el$362 = _tmpl$13();
									(0, solid_js_web.insert)(_el$362, () => tr(`[blocked/failed ${plan.tasksBlocked}]`, `[bloqueadas/falhas ${plan.tasksBlocked}]`));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$362, badgeStyle("bad"), _$p));
									return _el$362;
								}
							}), null);
							(0, solid_js_web.insert)(_el$359, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return plan.state === "corrupt";
								},
								get children() {
									var _el$363 = _tmpl$13();
									(0, solid_js_web.insert)(_el$363, () => tr("[corrupt]", "[corrompido]"));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$363, badgeStyle("bad"), _$p));
									return _el$363;
								}
							}), null);
							(0, solid_js_web.insert)(_el$359, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return plan.state === "empty";
								},
								get children() {
									var _el$364 = _tmpl$13();
									(0, solid_js_web.insert)(_el$364, () => tr("[empty]", "[vazio]"));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$364, badgeStyle("muted"), _$p));
									return _el$364;
								}
							}), null);
							(0, solid_js_web.insert)(_el$359, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return plan.updatedAt;
								},
								get children() {
									var _el$365 = _tmpl$13();
									(0, solid_js_web.insert)(_el$365, () => `updated=${plan.updatedAt}`);
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$365, badgeStyle("muted"), _$p));
									return _el$365;
								}
							}), null);
							(0, solid_js_web.insert)(_el$357, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return plan.state === "corrupt";
								},
								get children() {
									var _el$366 = _tmpl$45();
									(0, solid_js_web.insert)(_el$366, () => tr(`⚠ corrupt plan.json — state unknown${plan.error ? `: ${plan.error}` : ""}`, `⚠ plan.json corrompido — estado desconhecido${plan.error ? `: ${plan.error}` : ""}`));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$366, "color", guiAccents().bad));
									return _el$366;
								}
							}), null);
							(0, solid_js_web.insert)(_el$357, (0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return expanded();
								},
								get children() {
									var _el$367 = _tmpl$91(), _el$371 = _el$367.firstChild;
									(0, solid_js_web.insert)(_el$367, (0, solid_js_web.createComponent)(solid_js.For, {
										get each() {
											return plan.tasks;
										},
										children: (task) => (() => {
											var _el$372 = _tmpl$32();
											(0, solid_js_web.insert)(_el$372, () => `[${task.state}] ${task.id} ${task.title}`);
											return _el$372;
										})()
									}), _el$371);
									(0, solid_js_web.insert)(_el$367, (0, solid_js_web.createComponent)(solid_js.Show, {
										get when() {
											return plan.tasksTotal > plan.tasks.length;
										},
										get children() {
											var _el$368 = _tmpl$32();
											(0, solid_js_web.insert)(_el$368, () => tr(`+${plan.tasksTotal - plan.tasks.length} more task(s) (showing ${plan.tasks.length} of ${plan.tasksTotal})`, `+${plan.tasksTotal - plan.tasks.length} tarefa(s) a mais (mostrando ${plan.tasks.length} de ${plan.tasksTotal})`));
											return _el$368;
										}
									}), _el$371);
									(0, solid_js_web.insert)(_el$367, (0, solid_js_web.createComponent)(solid_js.Show, {
										get when() {
											return plan.tasksTruncated;
										},
										get children() {
											var _el$369 = _tmpl$32();
											(0, solid_js_web.insert)(_el$369, () => tr("tasks capped at 50 in state", "tarefas limitadas a 50 no estado"));
											return _el$369;
										}
									}), _el$371);
									(0, solid_js_web.insert)(_el$367, (0, solid_js_web.createComponent)(solid_js.Show, {
										get when() {
											return plan.pendingDecisions.length > 0;
										},
										get fallback() {
											return (() => {
												var _el$373 = _tmpl$32();
												(0, solid_js_web.insert)(_el$373, () => tr("✓ no pending decisions", "✓ nenhuma decisão pendente"));
												return _el$373;
											})();
										},
										get children() {
											return [(0, solid_js_web.createComponent)(solid_js.For, {
												get each() {
													return plan.pendingDecisions;
												},
												children: (dec) => (() => {
													var _el$374 = _tmpl$45();
													(0, solid_js_web.insert)(_el$374, () => `[pending ${dec.id}] ${dec.question}`);
													(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$374, "color", guiAccents().warn));
													return _el$374;
												})()
											}), (0, solid_js_web.createComponent)(solid_js.Show, {
												get when() {
													return plan.pendingDecisionCount > 5;
												},
												get children() {
													var _el$370 = _tmpl$32();
													(0, solid_js_web.insert)(_el$370, () => tr(`+${plan.pendingDecisionCount - 5} more pending decision(s) (showing 5 of ${plan.pendingDecisionCount})`, `+${plan.pendingDecisionCount - 5} mais decisão(ões) pendente(s) (mostrando 5 de ${plan.pendingDecisionCount})`));
													return _el$370;
												}
											})];
										}
									}), _el$371);
									(0, solid_js_web.insert)(_el$371, () => tr(`done_when: ${plan.doneWhenCount} completion criteria`, `done_when: ${plan.doneWhenCount} critério(s) de conclusão`));
									(0, solid_js_web.insert)(_el$367, (0, solid_js_web.createComponent)(solid_js.For, {
										get each() {
											return plan.journalTail;
										},
										children: (ev) => (() => {
											var _el$375 = _tmpl$93();
											(0, solid_js_web.insert)(_el$375, () => `journal: ${ev.type} @${ev.timestamp || "?"}${ev.taskId ? ` task=${ev.taskId}` : ""}`);
											return _el$375;
										})()
									}), null);
									return _el$367;
								}
							}), null);
							(0, solid_js_web.effect)((_p$) => {
								var _v$144 = expanded(), _v$145 = plan.slug, _v$146 = {
									...pillButtonStyle(expanded()),
									"text-align": "left"
								}, _v$147 = badgeStyle("info2"), _v$148 = badgeStyle(plan.pendingDecisionCount > 0 ? "warn" : "ok");
								_v$144 !== _p$.e && (0, solid_js_web.setAttribute)(_el$358, "aria-expanded", _p$.e = _v$144);
								_v$145 !== _p$.t && (0, solid_js_web.setAttribute)(_el$358, "aria-label", _p$.t = _v$145);
								_p$.a = (0, solid_js_web.style)(_el$358, _v$146, _p$.a);
								_p$.o = (0, solid_js_web.style)(_el$360, _v$147, _p$.o);
								_p$.i = (0, solid_js_web.style)(_el$361, _v$148, _p$.i);
								return _p$;
							}, {
								e: void 0,
								t: void 0,
								a: void 0,
								o: void 0,
								i: void 0
							});
							return _el$357;
						})();
					}
				}), null);
				(0, solid_js_web.insert)(_el$158, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().deepwork.overflowCount > 0;
					},
					get children() {
						var _el$163 = _tmpl$32();
						(0, solid_js_web.insert)(_el$163, () => tr(`+${sharedSnapshot().deepwork.overflowCount} more deepwork plan(s) not listed (cap 20)`, `+${sharedSnapshot().deepwork.overflowCount} plano(s) deepwork não listados (limite 20)`));
						return _el$163;
					}
				}), null);
				(0, solid_js_web.insert)(_el$164, () => tr("Waterfall / Traces", "Cascata / Rastros"));
				(0, solid_js_web.insert)(_el$167, () => tr("Waterfall spans (read-only)", "Spans da cascata (somente leitura)"));
				(0, solid_js_web.insert)(_el$168, () => sharedSnapshot().waterfall.spans.length);
				(0, solid_js_web.insert)(_el$165, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().waterfall.state === "corrupt";
					},
					get children() {
						var _el$169 = _tmpl$45();
						(0, solid_js_web.insert)(_el$169, () => tr(`⚠ waterfall.jsonl corrupt — no valid spans (corrupt lines skipped: ${sharedSnapshot().waterfall.corruptLines})`, `⚠ waterfall.jsonl corrompido — nenhum span válido (linhas corrompidas ignoradas: ${sharedSnapshot().waterfall.corruptLines})`));
						(0, solid_js_web.effect)((_p$) => {
							var _v$42 = `3px solid ${guiAccents().bad}`, _v$43 = guiAccents().bad;
							_v$42 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$169, "border-left", _p$.e = _v$42);
							_v$43 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$169, "color", _p$.t = _v$43);
							return _p$;
						}, {
							e: void 0,
							t: void 0
						});
						return _el$169;
					}
				}), null);
				(0, solid_js_web.insert)(_el$165, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().waterfall.spans.length > 0;
					},
					get fallback() {
						return (() => {
							var _el$376 = _tmpl$90();
							(0, solid_js_web.insert)(_el$376, () => tr("○ no waterfall spans yet", "○ nenhum span de cascata ainda"));
							return _el$376;
						})();
					},
					get children() {
						var _el$170 = _tmpl$34();
						(0, solid_js_web.insert)(_el$170, (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return sharedSnapshot().waterfall.spans;
							},
							children: (span) => (() => {
								var _el$377 = _tmpl$94(), _el$378 = _el$377.firstChild, _el$379 = _el$378.nextSibling;
								(0, solid_js_web.insert)(_el$378, () => `${span.status === "error" ? "✗" : "✓"} ${span.status}`);
								(0, solid_js_web.insert)(_el$379, () => `${span.operationName} trace=${span.traceId.slice(0, 8)} span=${span.spanId.slice(0, 8)} parent=${span.parentSpanId ? span.parentSpanId.slice(0, 8) : "root"} ${Math.round(span.durationMs)}ms`);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$378, badgeStyle(span.status === "error" ? "bad" : "ok"), _$p));
								return _el$377;
							})()
						}));
						return _el$170;
					}
				}), null);
				(0, solid_js_web.insert)(_el$165, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().waterfall.corruptLines > 0;
					},
					get children() {
						var _el$171 = _tmpl$32();
						(0, solid_js_web.insert)(_el$171, () => tr(`corrupt lines skipped: ${sharedSnapshot().waterfall.corruptLines}`, `linhas corrompidas ignoradas: ${sharedSnapshot().waterfall.corruptLines}`));
						return _el$171;
					}
				}), null);
				(0, solid_js_web.insert)(_el$172, () => t(I18N.cockpit.auditTitle, guiLang()));
				(0, solid_js_web.insert)(_el$175, () => `${t(I18N.cockpit.auditTitle, guiLang())} (${sharedSnapshot().audit.approvalsSummary.pendingCount} ${tr("pending", "pendentes")})`);
				(0, solid_js_web.insert)(_el$176, () => t(I18N.cockpit.auditReadOnlyNote, guiLang()));
				(0, solid_js_web.insert)(_el$177, () => t(I18N.cockpit.approvalsTitle, guiLang()));
				(0, solid_js_web.insert)(_el$173, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().audit.approvalsSummary.corrupt;
					},
					get children() {
						var _el$178 = _tmpl$45();
						(0, solid_js_web.insert)(_el$178, () => tr(`⚠ approval-checkpoints.json corrupt — state unknown (not empty) (${sharedSnapshot().audit.approvalsSummary.corruptEntries} corrupt entr(ies))${sharedSnapshot().audit.approvalsError ? `: ${sharedSnapshot().audit.approvalsError}` : ""}`, `⚠ approval-checkpoints.json corrompido — estado desconhecido (não vazio) (${sharedSnapshot().audit.approvalsSummary.corruptEntries} registro(s) corrompido(s))${sharedSnapshot().audit.approvalsError ? `: ${sharedSnapshot().audit.approvalsError}` : ""}`));
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$178, "color", guiAccents().bad));
						return _el$178;
					}
				}), _el$181);
				(0, solid_js_web.insert)(_el$173, (0, solid_js_web.createComponent)(solid_js.For, {
					get each() {
						return sharedSnapshot().audit.pending;
					},
					get fallback() {
						return (() => {
							var _el$380 = _tmpl$32();
							(0, solid_js_web.insert)(_el$380, () => t(I18N.cockpit.noPendingApprovals, guiLang()));
							return _el$380;
						})();
					},
					children: (cp) => (() => {
						var _el$381 = _tmpl$95(), _el$382 = _el$381.firstChild, _el$383 = _el$382.nextSibling;
						(0, solid_js_web.insert)(_el$382, () => `[${cp.status}] ${cp.id.slice(0, 16)} ${cp.tool ?? cp.stepKey ?? "approval"}${cp.stepKey && cp.tool ? ` · ${cp.stepKey}` : ""}`);
						(0, solid_js_web.insert)(_el$383, () => formatApprovalCountdown(cp.expiresInMs ?? 0, guiLang() === "pt-BR"));
						(0, solid_js_web.effect)((_p$) => {
							var _v$149 = { ...rowStyle }, _v$150 = badgeStyle("warn");
							_p$.e = (0, solid_js_web.style)(_el$381, _v$149, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$383, _v$150, _p$.t);
							return _p$;
						}, {
							e: void 0,
							t: void 0
						});
						return _el$381;
					})()
				}), _el$181);
				(0, solid_js_web.insert)(_el$173, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().audit.approvalsSummary.pendingCount > 5;
					},
					get children() {
						var _el$179 = _tmpl$32();
						(0, solid_js_web.insert)(_el$179, () => tr(`+${sharedSnapshot().audit.approvalsSummary.pendingCount - 5} more pending approval(s) not listed`, `+${sharedSnapshot().audit.approvalsSummary.pendingCount - 5} aprovação(ões) pendente(s) não listada(s)`));
						return _el$179;
					}
				}), _el$181);
				(0, solid_js_web.insert)(_el$173, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().audit.history.length > 0;
					},
					get children() {
						return [(() => {
							var _el$180 = _tmpl$32();
							(0, solid_js_web.insert)(_el$180, () => tr("History", "Histórico"));
							return _el$180;
						})(), (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return sharedSnapshot().audit.history;
							},
							children: (cp) => (() => {
								var _el$384 = _tmpl$93();
								(0, solid_js_web.insert)(_el$384, () => `[${cp.status}] ${cp.id.slice(0, 16)} ${cp.tool ?? cp.stepKey ?? "approval"}${cp.stepKey && cp.tool ? ` · ${cp.stepKey}` : ""}${cp.approver ? ` · ${cp.approver}` : ""}${cp.reason ? ` · ${cp.reason}` : ""}`);
								return _el$384;
							})()
						})];
					}
				}), _el$181);
				(0, solid_js_web.insert)(_el$181, () => `${t(I18N.cockpit.policyReceiptsTitle, guiLang())} (${sharedSnapshot().audit.decisionsTotal})`);
				(0, solid_js_web.insert)(_el$173, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().audit.decisionsInvalidHash > 0;
					},
					get children() {
						var _el$182 = _tmpl$45();
						(0, solid_js_web.insert)(_el$182, () => tr(`⚠ ${sharedSnapshot().audit.decisionsInvalidHash} receipt(s) with invalid hash — listed, not trusted`, `⚠ ${sharedSnapshot().audit.decisionsInvalidHash} recibo(s) com hash inválido — listados, não confiáveis`));
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$182, "color", guiAccents().bad));
						return _el$182;
					}
				}), _el$184);
				(0, solid_js_web.insert)(_el$173, (0, solid_js_web.createComponent)(solid_js.For, {
					get each() {
						return sharedSnapshot().audit.decisionsRecent;
					},
					get fallback() {
						return (() => {
							var _el$385 = _tmpl$32();
							(0, solid_js_web.insert)(_el$385, () => t(I18N.cockpit.noPolicyDecisions, guiLang()));
							return _el$385;
						})();
					},
					children: (d) => (() => {
						var _el$386 = _tmpl$96();
						(0, solid_js_web.insert)(_el$386, () => `✓/✗ ${d.decision} → ${d.effect} · policy v${d.policyVersion} · ses ${d.sessionID.slice(0, 12)} · hash ${d.hashValid ? "✓" : "✗"}`);
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$386, "color", d.hashValid ? "var(--text-weak, #888)" : guiAccents().bad));
						return _el$386;
					})()
				}), _el$184);
				(0, solid_js_web.insert)(_el$173, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().audit.decisionsTotal > sharedSnapshot().audit.decisionsRecent.length;
					},
					get children() {
						var _el$183 = _tmpl$32();
						(0, solid_js_web.insert)(_el$183, () => tr(`+${sharedSnapshot().audit.decisionsTotal - sharedSnapshot().audit.decisionsRecent.length} more receipt(s) not listed`, `+${sharedSnapshot().audit.decisionsTotal - sharedSnapshot().audit.decisionsRecent.length} recibo(s) não listados`));
						return _el$183;
					}
				}), _el$184);
				(0, solid_js_web.insert)(_el$184, () => `${t(I18N.cockpit.counselTitle, guiLang())} (${sharedSnapshot().audit.counselTotal})`);
				(0, solid_js_web.insert)(_el$173, (0, solid_js_web.createComponent)(solid_js.For, {
					get each() {
						return sharedSnapshot().audit.counselRecent;
					},
					get fallback() {
						return (() => {
							var _el$387 = _tmpl$32();
							(0, solid_js_web.insert)(_el$387, () => t(I18N.cockpit.noCounselReceipts, guiLang()));
							return _el$387;
						})();
					},
					children: (c) => (() => {
						var _el$388 = _tmpl$96();
						(0, solid_js_web.insert)(_el$388, () => `counsel ${c.tierLabel} · policy v${c.policyVersion} · ses ${c.sessionID.slice(0, 12)} · hash ${c.hashValid ? "✓" : "✗"}`);
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$388, "color", c.hashValid ? "var(--text-weak, #888)" : guiAccents().bad));
						return _el$388;
					})()
				}), _el$186);
				(0, solid_js_web.insert)(_el$173, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return sharedSnapshot().audit.teamwork !== void 0;
					},
					get children() {
						var _el$185 = _tmpl$32();
						(0, solid_js_web.insert)(_el$185, () => t(I18N.cockpit.teamworkSummary, guiLang()).replaceAll("{n}", String(sharedSnapshot().audit.teamwork?.boardMessageCount ?? 0)));
						return _el$185;
					}
				}), _el$186);
				(0, solid_js_web.insert)(_el$186, () => `${t(I18N.cockpit.reviewVerdictsTitle, guiLang())} (${sharedSnapshot().audit.verdictsRecent.length})`);
				(0, solid_js_web.insert)(_el$173, (0, solid_js_web.createComponent)(solid_js.For, {
					get each() {
						return sharedSnapshot().audit.verdictsRecent;
					},
					get fallback() {
						return (() => {
							var _el$389 = _tmpl$32();
							(0, solid_js_web.insert)(_el$389, () => t(I18N.cockpit.noReviewVerdicts, guiLang()));
							return _el$389;
						})();
					},
					children: (v) => (() => {
						var _el$390 = _tmpl$97(), _el$391 = _el$390.firstChild;
						(0, solid_js_web.insert)(_el$391, () => `[${v.verdict}] @${v.agent}: ${v.summary}`);
						(0, solid_js_web.insert)(_el$390, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return (v.lensBreakdown?.length ?? 0) > 0;
							},
							get fallback() {
								return (() => {
									var _el$392 = _tmpl$11();
									(0, solid_js_web.insert)(_el$392, () => t(I18N.cockpit.summaryOnlyNoLens, guiLang()));
									return _el$392;
								})();
							},
							get children() {
								return (0, solid_js_web.createComponent)(solid_js.For, {
									get each() {
										return v.lensBreakdown ?? [];
									},
									children: (lens) => (() => {
										var _el$393 = _tmpl$98();
										(0, solid_js_web.insert)(_el$393, () => `lens ${lens.lens}: ${lens.count} finding(s)${lens.ruleIds.length > 0 ? ` (${lens.ruleIds.join(", ")})` : ""}`);
										return _el$393;
									})()
								});
							}
						}), null);
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$391, "color", v.severity === "error" ? guiAccents().bad : "var(--text-weak, #888)"));
						return _el$390;
					})()
				}), _el$187);
				(0, solid_js_web.insert)(_el$187, () => t(I18N.cockpit.designEvidenceTitle, guiLang()));
				(0, solid_js_web.insert)(_el$188, () => t(I18N.cockpit.designEvidenceEmpty, guiLang()));
				(0, solid_js_web.effect)((_p$) => {
					var _v$44 = raisedCardStyle, _v$45 = rowStyle, _v$46 = badgeStyle("info"), _v$47 = { ...badgeStyle("muted") }, _v$48 = sectionLabelStyle, _v$49 = sectionLabelStyle, _v$50 = sectionLabelStyle, _v$51 = cardStyle, _v$52 = rowStyle, _v$53 = { ...badgeStyle("muted") }, _v$54 = sectionLabelStyle, _v$55 = cardStyle, _v$56 = rowStyle, _v$57 = { ...badgeStyle("muted") }, _v$58 = sectionLabelStyle, _v$59 = cardStyle, _v$60 = rowStyle;
					_p$.e = (0, solid_js_web.style)(_el$141, _v$44, _p$.e);
					_p$.t = (0, solid_js_web.style)(_el$142, _v$45, _p$.t);
					_p$.a = (0, solid_js_web.style)(_el$144, _v$46, _p$.a);
					_p$.o = (0, solid_js_web.style)(_el$146, _v$47, _p$.o);
					_p$.i = (0, solid_js_web.style)(_el$154, _v$48, _p$.i);
					_p$.n = (0, solid_js_web.style)(_el$155, _v$49, _p$.n);
					_p$.s = (0, solid_js_web.style)(_el$157, _v$50, _p$.s);
					_p$.h = (0, solid_js_web.style)(_el$158, _v$51, _p$.h);
					_p$.r = (0, solid_js_web.style)(_el$159, _v$52, _p$.r);
					_p$.d = (0, solid_js_web.style)(_el$161, _v$53, _p$.d);
					_p$.l = (0, solid_js_web.style)(_el$164, _v$54, _p$.l);
					_p$.u = (0, solid_js_web.style)(_el$165, _v$55, _p$.u);
					_p$.c = (0, solid_js_web.style)(_el$166, _v$56, _p$.c);
					_p$.w = (0, solid_js_web.style)(_el$168, _v$57, _p$.w);
					_p$.m = (0, solid_js_web.style)(_el$172, _v$58, _p$.m);
					_p$.f = (0, solid_js_web.style)(_el$173, _v$59, _p$.f);
					_p$.y = (0, solid_js_web.style)(_el$174, _v$60, _p$.y);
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
					c: void 0,
					w: void 0,
					m: void 0,
					f: void 0,
					y: void 0
				});
				return _el$139;
			}
		}), null);
		(0, solid_js_web.insert)(_el$47, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return subTab() === "artifacts";
			},
			get children() {
				var _el$189 = _tmpl$47();
				(0, solid_js_web.insert)(_el$189, (0, solid_js_web.createComponent)(solid_js.Show, {
					get when() {
						return openArtifact();
					},
					get fallback() {
						return [
							(() => {
								var _el$394 = _tmpl$11();
								(0, solid_js_web.insert)(_el$394, () => tr("Browse project plans, reports, and architecture decisions.", "Explore planos, relatórios e decisões de arquitetura do projeto."));
								return _el$394;
							})(),
							(() => {
								var _el$395 = _tmpl$99(), _el$396 = _el$395.firstChild, _el$397 = _el$396.nextSibling, _el$398 = _el$397.firstChild;
								(0, solid_js_web.insert)(_el$396, () => [
									"all",
									"plan",
									"report",
									"adr"
								].map((kind) => (() => {
									var _el$408 = _tmpl$20();
									_el$408.$$click = () => setArtifactFilter(kind);
									(0, solid_js_web.insert)(_el$408, () => `${guiArtifactKindLabel(kind)} (${kind === "all" ? sharedSnapshot().artifacts.length : sharedSnapshot().artifacts.filter((a) => a.kind === kind).length})`);
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$408, pillButtonStyle(artifactFilter() === kind), _$p));
									return _el$408;
								})()));
								_el$398.$$input = (e) => setArtifactQuery(e.currentTarget.value);
								(0, solid_js_web.insert)(_el$397, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return canPickFolder();
									},
									get children() {
										var _el$399 = _tmpl$20();
										_el$399.$$click = () => void pickWorkspaceFolder();
										(0, solid_js_web.insert)(_el$399, () => tr("Pick folder", "Trocar pasta"));
										(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$399, pillButtonStyle(false), _$p));
										return _el$399;
									}
								}), null);
								(0, solid_js_web.effect)(() => (0, solid_js_web.setAttribute)(_el$398, "placeholder", tr("Filter title or path…", "Filtrar título ou caminho…")));
								(0, solid_js_web.effect)(() => _el$398.value = artifactQuery());
								return _el$395;
							})(),
							(0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return sharedSnapshot().workspaceMissing;
								},
								get children() {
									var _el$400 = _tmpl$45();
									(0, solid_js_web.insert)(_el$400, () => tr(`No active workspace directory resolved (fallback: ${sharedSnapshot().workspaceDirectory || "cwd"}). Open a project session or pick a folder to discover .pantheon artifacts.`, `Nenhum diretório de workspace ativo detectado (fallback: ${sharedSnapshot().workspaceDirectory || "cwd"}). Abra uma sessão de projeto ou selecione uma pasta para descobrir artefatos .pantheon.`));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$400, {
										...cardStyle,
										"border-left": `3px solid ${guiAccents().warn}`,
										color: guiAccents().warn
									}, _$p));
									return _el$400;
								}
							}),
							(0, solid_js_web.createComponent)(solid_js.For, {
								get each() {
									return filteredArtifacts();
								},
								get fallback() {
									return (() => {
										var _el$409 = _tmpl$102(), _el$410 = _el$409.firstChild, _el$411 = _el$410.nextSibling, _el$412 = _el$411.nextSibling, _el$413 = _el$412.firstChild;
										(0, solid_js_web.insert)(_el$410, () => tr("No plans, reports or ADRs yet.", "Nenhum plano, relatório ou ADR ainda."));
										(0, solid_js_web.insert)(_el$411, () => `${tr("Scanned folder", "Pasta verificada")}: ${sharedSnapshot().workspaceDirectory || effectiveDirectory() || "—"}`);
										(0, solid_js_web.insert)(_el$412, () => tr("Scanned paths:", "Caminhos verificados:"), _el$413);
										(0, solid_js_web.insert)(_el$409, (0, solid_js_web.createComponent)(solid_js.Show, {
											get when() {
												return canPickFolder();
											},
											get children() {
												var _el$414 = _tmpl$101(), _el$415 = _el$414.firstChild;
												_el$415.$$click = () => void pickWorkspaceFolder();
												(0, solid_js_web.insert)(_el$415, () => tr("Pick folder", "Trocar pasta"));
												(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$415, pillButtonStyle(false), _$p));
												return _el$414;
											}
										}), null);
										(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$409, { ...cardStyle }, _$p));
										return _el$409;
									})();
								},
								children: (art) => (() => {
									var _el$416 = _tmpl$103(), _el$417 = _el$416.firstChild, _el$418 = _el$417.firstChild, _el$419 = _el$418.firstChild, _el$421 = _el$419.nextSibling;
									_el$418.nextSibling;
									var _el$424 = _el$417.nextSibling.firstChild, _el$425 = _el$424.nextSibling;
									_el$416.$$click = () => void loadArtifact(art.id);
									(0, solid_js_web.insert)(_el$419, () => guiArtifactKindLabel(art.kind));
									(0, solid_js_web.insert)(_el$418, (0, solid_js_web.createComponent)(solid_js.Show, {
										get when() {
											return (art.tasksTotal ?? 0) > 0;
										},
										get children() {
											var _el$420 = _tmpl$12();
											(0, solid_js_web.insert)(_el$420, () => `[${art.tasksDone ?? 0}/${art.tasksTotal}]`);
											(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$420, { ...badgeStyle((art.tasksDone ?? 0) >= (art.tasksTotal ?? 0) ? "ok" : "info2") }, _$p));
											return _el$420;
										}
									}), _el$421);
									(0, solid_js_web.insert)(_el$421, () => art.title);
									(0, solid_js_web.insert)(_el$424, () => art.relPath);
									(0, solid_js_web.insert)(_el$425, () => `${art.age} · ${art.lineCount}L${art.bytes !== void 0 ? ` · ${formatBytes(art.bytes)}` : ""}`);
									(0, solid_js_web.effect)((_p$) => {
										var _v$151 = { ...raisedCardStyle }, _v$152 = rowStyle, _v$153 = badgeStyle(art.kind === "plan" ? "warn" : art.kind === "report" ? "info" : "ok");
										_p$.e = (0, solid_js_web.style)(_el$416, _v$151, _p$.e);
										_p$.t = (0, solid_js_web.style)(_el$417, _v$152, _p$.t);
										_p$.a = (0, solid_js_web.style)(_el$419, _v$153, _p$.a);
										return _p$;
									}, {
										e: void 0,
										t: void 0,
										a: void 0
									});
									return _el$416;
								})()
							}),
							(0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return artifactError();
								},
								get children() {
									var _el$401 = _tmpl$33();
									(0, solid_js_web.insert)(_el$401, artifactError);
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$401, "color", guiAccents().bad));
									return _el$401;
								}
							}),
							(0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return memorySearchLines().length > 0 || sharedSnapshot().memorySectionLines.length > 0;
								},
								get children() {
									var _el$402 = _tmpl$100(), _el$403 = _el$402.firstChild, _el$404 = _el$403.nextSibling;
									(0, solid_js_web.insert)(_el$403, () => tr("Memory (read-only)", "Memória (somente leitura)"));
									(0, solid_js_web.insert)(_el$404, (0, solid_js_web.createComponent)(solid_js.For, {
										get each() {
											return (0, solid_js_web.memo)(() => memorySearchLines().length > 0)() ? memorySearchLines() : sharedSnapshot().memorySectionLines;
										},
										children: (line) => (() => {
											var _el$426 = _tmpl$104();
											(0, solid_js_web.insert)(_el$426, line);
											return _el$426;
										})()
									}));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$402, cardStyle, _$p));
									return _el$402;
								}
							}),
							(0, solid_js_web.createComponent)(solid_js.Show, {
								get when() {
									return sharedSnapshot().playbookSectionLines.length > 0;
								},
								get children() {
									var _el$405 = _tmpl$100(), _el$406 = _el$405.firstChild, _el$407 = _el$406.nextSibling;
									(0, solid_js_web.insert)(_el$406, () => tr("Playbooks (read-only)", "Playbooks (somente leitura)"));
									(0, solid_js_web.insert)(_el$407, (0, solid_js_web.createComponent)(solid_js.For, {
										get each() {
											return sharedSnapshot().playbookSectionLines.slice(0, 48);
										},
										children: (line) => (() => {
											var _el$427 = _tmpl$104();
											(0, solid_js_web.insert)(_el$427, line);
											return _el$427;
										})()
									}));
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$405, cardStyle, _$p));
									return _el$405;
								}
							})
						];
					},
					children: (art) => (() => {
						var _el$428 = _tmpl$106(), _el$429 = _el$428.firstChild, _el$430 = _el$429.firstChild, _el$431 = _el$430.nextSibling, _el$432 = _el$431.nextSibling, _el$437 = _el$429.nextSibling;
						_el$430.$$click = () => setOpenArtifact(null);
						(0, solid_js_web.insert)(_el$430, () => `‹ ${tr("List", "Lista")}`);
						(0, solid_js_web.insert)(_el$431, () => art().title);
						(0, solid_js_web.insert)(_el$432, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return (0, solid_js_web.memo)(() => !!art().path)() && props.ctx.desktop;
							},
							get children() {
								var _el$433 = _tmpl$20();
								_el$433.$$click = () => {
									const p = art().path;
									if (!p) return;
									if (typeof props.ctx.desktop?.launch === "function") props.ctx.desktop.launch(p);
									else props.ctx.desktop?.reveal?.(p);
								};
								(0, solid_js_web.insert)(_el$433, () => tr("Open", "Abrir"));
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$433, pillButtonStyle(false), _$p));
								return _el$433;
							}
						}), null);
						(0, solid_js_web.insert)(_el$432, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return art().path;
							},
							get children() {
								var _el$434 = _tmpl$20();
								_el$434.$$click = () => copyText(art().path ?? "");
								(0, solid_js_web.insert)(_el$434, () => tr("Copy path", "Copiar caminho"));
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$434, pillButtonStyle(false), _$p));
								return _el$434;
							}
						}), null);
						(0, solid_js_web.insert)(_el$432, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return art().content;
							},
							get children() {
								var _el$435 = _tmpl$20();
								_el$435.$$click = () => copyText(art().content ?? "");
								(0, solid_js_web.insert)(_el$435, () => tr("Copy Markdown", "Copiar Markdown"));
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$435, pillButtonStyle(false), _$p));
								return _el$435;
							}
						}), null);
						(0, solid_js_web.insert)(_el$428, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return art().tasksTotal !== void 0 || art().lineCount !== void 0 || art().bytes !== void 0 || art().age;
							},
							get children() {
								var _el$436 = _tmpl$105();
								(0, solid_js_web.insert)(_el$436, () => [
									(art().tasksTotal ?? 0) > 0 ? `${art().tasksDone ?? 0}/${art().tasksTotal} ${tr("tasks", "tarefas")}` : null,
									art().lineCount !== void 0 ? `${art().lineCount}L` : null,
									art().bytes !== void 0 ? formatBytes(art().bytes ?? 0) : null,
									art().age || null
								].filter(Boolean).join(" · "));
								return _el$436;
							}
						}), _el$437);
						(0, solid_js_web.insert)(_el$437, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return art().content;
							},
							get fallback() {
								return (0, solid_js_web.createComponent)(solid_js.For, {
									get each() {
										return art().lines;
									},
									children: (line) => (() => {
										var _el$438 = _tmpl$107();
										(0, solid_js_web.insert)(_el$438, (() => {
											var _c$5 = (0, solid_js_web.memo)(() => line.text === "");
											return () => _c$5() ? " " : line.text;
										})());
										(0, solid_js_web.effect)((_p$) => {
											var _v$154 = line.style === "blank" ? "inherit" : "var(--font-mono, monospace)", _v$155 = line.style === "table" || line.style === "table-header" || line.style === "diagram" ? "1.05" : "1.4", _v$156 = line.style === "h1" || line.style === "h2" || line.style === "table-header" ? 700 : 400, _v$157 = line.style === "h1" ? guiAccents().warn : line.style === "alert-warn" ? guiAccents().warn : line.style === "alert-info" || line.style === "diagram" || line.style === "diagram-label" || line.style === "code-label" ? guiAccents().info : line.style === "task-done" ? guiAccents().ok : line.style === "rule" || line.style === "quote" ? guiIsLight() ? "var(--text-weak, #52525b)" : "var(--text-weak, #a1a1aa)" : "inherit";
											_v$154 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$438, "font-family", _p$.e = _v$154);
											_v$155 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$438, "line-height", _p$.t = _v$155);
											_v$156 !== _p$.a && (0, solid_js_web.setStyleProperty)(_el$438, "font-weight", _p$.a = _v$156);
											_v$157 !== _p$.o && (0, solid_js_web.setStyleProperty)(_el$438, "color", _p$.o = _v$157);
											return _p$;
										}, {
											e: void 0,
											t: void 0,
											a: void 0,
											o: void 0
										});
										return _el$438;
									})()
								});
							},
							children: (md) => renderGuiMarkdownBlocks(md(), copyText)
						}));
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$430, pillButtonStyle(false), _$p));
						return _el$428;
					})()
				}));
				return _el$189;
			}
		}), null);
		(0, solid_js_web.insert)(_el$47, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return subTab() === "settings";
			},
			get children() {
				var _el$190 = _tmpl$48();
				(0, solid_js_web.insert)(_el$190, (0, solid_js_web.createComponent)(PantheonSettingsControls, {
					get ctx() {
						return props.ctx;
					},
					directory: effectiveDirectory,
					onSaved: refresh
				}));
				return _el$190;
			}
		}), null);
		(0, solid_js_web.effect)((_p$) => {
			var _v$61 = { ...badgeStyle("muted") }, _v$62 = sharedSnapshot().workspaceDirectory || effectiveDirectory() || "", _v$63 = { ...badgeStyle(sharedSnapshot().workspaceMissing ? "warn" : "muted") }, _v$64 = badgeStyle(unifiedActiveCount() > 0 ? "ok" : "muted"), _v$65 = pillButtonStyle(false);
			_p$.e = (0, solid_js_web.style)(_el$51, _v$61, _p$.e);
			_v$62 !== _p$.t && (0, solid_js_web.setAttribute)(_el$52, "title", _p$.t = _v$62);
			_p$.a = (0, solid_js_web.style)(_el$52, _v$63, _p$.a);
			_p$.o = (0, solid_js_web.style)(_el$56, _v$64, _p$.o);
			_p$.i = (0, solid_js_web.style)(_el$59, _v$65, _p$.i);
			return _p$;
		}, {
			e: void 0,
			t: void 0,
			a: void 0,
			o: void 0,
			i: void 0
		});
		return _el$47;
	})();
}
const cardStyle = {
	display: "flex",
	"flex-direction": "column",
	gap: "8px",
	padding: "12px",
	"border-radius": "8px",
	background: "var(--surface-base, transparent)",
	border: "1px solid var(--border-weak-base, #2e2e32)"
};
const raisedCardStyle = {
	display: "flex",
	"flex-direction": "column",
	gap: "8px",
	padding: "12px",
	"border-radius": "8px",
	background: "var(--surface-raised-base, var(--surface-base, transparent))",
	border: "1px solid var(--border-weak-base, #2e2e32)"
};
const sectionLabelStyle = {
	"font-size": "10.5px",
	"font-weight": 600,
	"letter-spacing": "0.05em",
	"text-transform": "uppercase",
	color: "var(--text-weak, #888)"
};
function badgeStyle(tone) {
	const a = guiAccents();
	return {
		display: "inline-flex",
		"align-items": "center",
		gap: "4px",
		padding: "2px 7px",
		"border-radius": "999px",
		"font-size": "10.5px",
		"font-weight": 600,
		background: (guiIsLight() ? {
			ok: "rgba(4, 120, 87, 0.10)",
			warn: "rgba(180, 83, 9, 0.10)",
			bad: "rgba(185, 28, 28, 0.10)",
			info: "rgba(91, 70, 229, 0.10)",
			info2: "rgba(29, 78, 216, 0.10)",
			muted: "rgba(71, 85, 105, 0.10)"
		} : {
			ok: "rgba(73, 217, 171, 0.14)",
			warn: "rgba(251, 191, 36, 0.14)",
			bad: "rgba(248, 113, 113, 0.14)",
			info: "rgba(168, 150, 255, 0.15)",
			info2: "rgba(125, 211, 252, 0.14)",
			muted: "rgba(102, 112, 133, 0.16)"
		})[tone],
		color: a[tone],
		"white-space": "nowrap"
	};
}
const rowStyle = {
	display: "flex",
	"justify-content": "space-between",
	"align-items": "center",
	gap: "8px"
};
/** Long settings values (model refs): CSS ellipsis clamp; the FULL text rides
*  the element `title` (F2 GUI mirror of the TUI middle-ellipsis). */
const ellipsisTitleStyle = {
	overflow: "hidden",
	"text-overflow": "ellipsis",
	"white-space": "nowrap",
	"min-width": "0px"
};
function pillButtonStyle(active) {
	const a = guiAccents();
	return {
		padding: "3px 9px",
		"border-radius": "6px",
		border: "1px solid var(--border-weak-base, #3f3f46)",
		background: active ? a.accentBg : "transparent",
		color: active ? a.accentFg : "inherit",
		"font-family": "inherit",
		"font-size": "11px",
		"font-weight": active ? 600 : 500,
		cursor: "pointer"
	};
}
function parseTableRow(line) {
	let trimmed = line.trim();
	if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
	if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
	return trimmed.split("|").map((cell) => cell.trim());
}
function isTableSeparatorLine(line) {
	return /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}
function parseMarkdownBlocks(markdown) {
	const rawLines = markdown.split(/\r?\n/);
	const blocks = [];
	let i = 0;
	while (i < rawLines.length) {
		const line = rawLines[i] ?? "";
		const trimmed = line.trim();
		if (!trimmed) {
			i += 1;
			continue;
		}
		const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
		if (fenceMatch) {
			const fenceChar = fenceMatch[1]?.[0] ?? "`";
			const fenceLen = fenceMatch[1]?.length ?? 3;
			const lang = (fenceMatch[2] ?? "").trim().toLowerCase();
			const codeLines = [];
			i += 1;
			while (i < rawLines.length) {
				const inner = rawLines[i] ?? "";
				if (new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`).test(inner)) {
					i += 1;
					break;
				}
				codeLines.push(inner);
				i += 1;
			}
			const code = codeLines.join("\n");
			if (lang === "mermaid") blocks.push({
				kind: "mermaid",
				code
			});
			else blocks.push({
				kind: "code",
				lang,
				code
			});
			continue;
		}
		const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
		if (headingMatch) {
			blocks.push({
				kind: "heading",
				level: headingMatch[1]?.length ?? 1,
				text: headingMatch[2]?.trim() ?? ""
			});
			i += 1;
			continue;
		}
		if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
			blocks.push({ kind: "hr" });
			i += 1;
			continue;
		}
		if (trimmed.includes("|") && i + 1 < rawLines.length && isTableSeparatorLine(rawLines[i + 1] ?? "")) {
			const headers = parseTableRow(line);
			i += 2;
			const rows = [];
			while (i < rawLines.length) {
				const rowLine = rawLines[i] ?? "";
				if (!rowLine.trim() || !rowLine.includes("|")) break;
				rows.push(parseTableRow(rowLine));
				i += 1;
			}
			blocks.push({
				kind: "table",
				headers,
				rows
			});
			continue;
		}
		if (/^>\s*/.test(trimmed)) {
			const quoteLines = [];
			while (i < rawLines.length && /^\s*>/.test(rawLines[i] ?? "")) {
				quoteLines.push((rawLines[i] ?? "").replace(/^\s*>\s?/, ""));
				i += 1;
			}
			const alertMatch = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec((quoteLines[0] ?? "").trim());
			if (alertMatch) {
				const rest = [alertMatch[2]?.trim() ?? "", ...quoteLines.slice(1)].filter((l) => l.length > 0);
				blocks.push({
					kind: "alert",
					alertType: (alertMatch[1] ?? "NOTE").toUpperCase(),
					lines: rest
				});
			} else blocks.push({
				kind: "quote",
				lines: quoteLines
			});
			continue;
		}
		const listMatch = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
		if (listMatch) {
			const ordered = /\d+[.)]/.test(listMatch[2] ?? "");
			const items = [];
			while (i < rawLines.length) {
				const cur = rawLines[i] ?? "";
				const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(cur);
				if (!m) break;
				const indent = Math.floor((m[1]?.length ?? 0) / 2);
				const rawText = m[3] ?? "";
				const taskMatch = /^\[([ xX])\]\s+(.*)$/.exec(rawText);
				if (taskMatch) items.push({
					text: taskMatch[2] ?? "",
					checked: (taskMatch[1] ?? "").toLowerCase() === "x",
					indent
				});
				else items.push({
					text: rawText,
					indent,
					marker: m[2]
				});
				i += 1;
			}
			blocks.push({
				kind: "list",
				ordered,
				items
			});
			continue;
		}
		const paraLines = [];
		while (i < rawLines.length) {
			const cur = rawLines[i] ?? "";
			const curTrim = cur.trim();
			if (!curTrim || /^(?:#{1,6}\s+|`{3,}|~{3,}|>\s*|---+|\*\*\*+|___+)/.test(curTrim) || /^\s*(?:[-*+]|\d+[.)])\s+/.test(cur) || curTrim.includes("|") && i + 1 < rawLines.length && isTableSeparatorLine(rawLines[i + 1] ?? "")) break;
			paraLines.push(curTrim);
			i += 1;
		}
		if (paraLines.length > 0) blocks.push({
			kind: "paragraph",
			text: paraLines.join(" ")
		});
		else i += 1;
	}
	return blocks;
}
function renderInlineMarkdown(text) {
	const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
	return (0, solid_js_web.memo)(() => parts.map((part) => {
		if (!part) return null;
		if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) return (() => {
			var _el$439 = _tmpl$108();
			(0, solid_js_web.insert)(_el$439, () => part.slice(1, -1));
			return _el$439;
		})();
		if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) return (() => {
			var _el$440 = _tmpl$109();
			(0, solid_js_web.insert)(_el$440, () => part.slice(2, -2));
			return _el$440;
		})();
		const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
		if (linkMatch) return (() => {
			var _el$441 = _tmpl$110();
			(0, solid_js_web.insert)(_el$441, () => linkMatch[1]);
			(0, solid_js_web.effect)((_p$) => {
				var _v$158 = linkMatch[2], _v$159 = guiAccents().info;
				_v$158 !== _p$.e && (0, solid_js_web.setAttribute)(_el$441, "title", _p$.e = _v$158);
				_v$159 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$441, "color", _p$.t = _v$159);
				return _p$;
			}, {
				e: void 0,
				t: void 0
			});
			return _el$441;
		})();
		return part;
	}));
}
function renderGuiMarkdownBlocks(markdown, onCopy) {
	const blocks = parseMarkdownBlocks(markdown);
	return (() => {
		var _el$442 = _tmpl$111();
		(0, solid_js_web.insert)(_el$442, (0, solid_js_web.createComponent)(solid_js.For, {
			each: blocks,
			children: (block) => {
				if (block.kind === "heading") {
					const size = block.level === 1 ? "15px" : block.level === 2 ? "13.5px" : block.level === 3 ? "12.5px" : "12px";
					return (() => {
						var _el$443 = _tmpl$112();
						(0, solid_js_web.setStyleProperty)(_el$443, "font-size", size);
						(0, solid_js_web.insert)(_el$443, () => renderInlineMarkdown(block.text));
						(0, solid_js_web.effect)((_p$) => {
							var _v$160 = block.level === 1 ? guiAccents().warn : "inherit", _v$161 = block.level <= 2 ? "1px solid var(--border-weak-base, #2e2e32)" : "none", _v$162 = block.level <= 2 ? "4px" : "0", _v$163 = block.level <= 2 ? "4px" : "2px";
							_v$160 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$443, "color", _p$.e = _v$160);
							_v$161 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$443, "border-bottom", _p$.t = _v$161);
							_v$162 !== _p$.a && (0, solid_js_web.setStyleProperty)(_el$443, "padding-bottom", _p$.a = _v$162);
							_v$163 !== _p$.o && (0, solid_js_web.setStyleProperty)(_el$443, "margin-top", _p$.o = _v$163);
							return _p$;
						}, {
							e: void 0,
							t: void 0,
							a: void 0,
							o: void 0
						});
						return _el$443;
					})();
				}
				if (block.kind === "hr") return _tmpl$113();
				if (block.kind === "alert") {
					const tone = block.alertType === "CAUTION" ? "bad" : block.alertType === "WARNING" ? "warn" : block.alertType === "TIP" ? "ok" : "info";
					return (() => {
						var _el$445 = _tmpl$114(), _el$447 = _el$445.firstChild.firstChild;
						(0, solid_js_web.insert)(_el$447, () => block.alertType);
						(0, solid_js_web.insert)(_el$445, (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return block.lines;
							},
							children: (l) => (() => {
								var _el$448 = _tmpl$115();
								(0, solid_js_web.insert)(_el$448, () => renderInlineMarkdown(l));
								return _el$448;
							})()
						}), null);
						(0, solid_js_web.effect)((_p$) => {
							var _v$164 = {
								...cardStyle,
								"border-left": `3px solid ${guiAccents()[tone]}`
							}, _v$165 = badgeStyle(tone);
							_p$.e = (0, solid_js_web.style)(_el$445, _v$164, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$447, _v$165, _p$.t);
							return _p$;
						}, {
							e: void 0,
							t: void 0
						});
						return _el$445;
					})();
				}
				if (block.kind === "quote") return (() => {
					var _el$449 = _tmpl$116();
					(0, solid_js_web.insert)(_el$449, (0, solid_js_web.createComponent)(solid_js.For, {
						get each() {
							return block.lines;
						},
						children: (l) => (() => {
							var _el$450 = _tmpl$33();
							(0, solid_js_web.insert)(_el$450, () => renderInlineMarkdown(l));
							return _el$450;
						})()
					}));
					return _el$449;
				})();
				if (block.kind === "table") return (() => {
					var _el$451 = _tmpl$117(), _el$453 = _el$451.firstChild.firstChild, _el$454 = _el$453.firstChild, _el$455 = _el$453.nextSibling;
					(0, solid_js_web.insert)(_el$454, (0, solid_js_web.createComponent)(solid_js.For, {
						get each() {
							return block.headers;
						},
						children: (h) => (() => {
							var _el$456 = _tmpl$118();
							(0, solid_js_web.insert)(_el$456, () => renderInlineMarkdown(h));
							return _el$456;
						})()
					}));
					(0, solid_js_web.insert)(_el$455, (0, solid_js_web.createComponent)(solid_js.For, {
						get each() {
							return block.rows;
						},
						children: (row) => (() => {
							var _el$457 = _tmpl$119();
							(0, solid_js_web.insert)(_el$457, (0, solid_js_web.createComponent)(solid_js.For, {
								get each() {
									return block.headers;
								},
								children: (_, idx) => (() => {
									var _el$458 = _tmpl$120();
									(0, solid_js_web.insert)(_el$458, () => renderInlineMarkdown(row[idx()] ?? ""));
									return _el$458;
								})()
							}));
							return _el$457;
						})()
					}));
					return _el$451;
				})();
				if (block.kind === "mermaid") {
					const rendered = renderMermaidToUnicode(block.code.split(/\r?\n/), 88);
					return (() => {
						var _el$459 = _tmpl$121(), _el$460 = _el$459.firstChild, _el$461 = _el$460.firstChild, _el$462 = _el$461.nextSibling, _el$463 = _el$460.nextSibling;
						(0, solid_js_web.insert)(_el$462, () => rendered.header);
						(0, solid_js_web.insert)(_el$463, () => rendered.lines.join("\n"));
						(0, solid_js_web.effect)((_p$) => {
							var _v$166 = cardStyle, _v$167 = rowStyle, _v$168 = badgeStyle("info");
							_p$.e = (0, solid_js_web.style)(_el$459, _v$166, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$460, _v$167, _p$.t);
							_p$.a = (0, solid_js_web.style)(_el$461, _v$168, _p$.a);
							return _p$;
						}, {
							e: void 0,
							t: void 0,
							a: void 0
						});
						return _el$459;
					})();
				}
				if (block.kind === "code") return (() => {
					var _el$464 = _tmpl$122(), _el$465 = _el$464.firstChild, _el$466 = _el$465.firstChild, _el$469 = _el$465.nextSibling.firstChild;
					(0, solid_js_web.insert)(_el$466, () => block.lang || "code");
					(0, solid_js_web.insert)(_el$465, (0, solid_js_web.createComponent)(solid_js.Show, {
						when: onCopy,
						get children() {
							var _el$467 = _tmpl$20();
							_el$467.$$click = () => onCopy?.(block.code);
							(0, solid_js_web.insert)(_el$467, () => tr("Copy", "Copiar"));
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$467, pillButtonStyle(false), _$p));
							return _el$467;
						}
					}), null);
					(0, solid_js_web.insert)(_el$469, () => block.code);
					(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$466, badgeStyle("muted"), _$p));
					return _el$464;
				})();
				if (block.kind === "list") return (() => {
					var _el$470 = _tmpl$34();
					(0, solid_js_web.insert)(_el$470, (0, solid_js_web.createComponent)(solid_js.For, {
						get each() {
							return block.items;
						},
						children: (item, idx) => (() => {
							var _el$471 = _tmpl$123(), _el$472 = _el$471.firstChild;
							(0, solid_js_web.insert)(_el$471, (() => {
								var _c$6 = (0, solid_js_web.memo)(() => item.checked !== void 0);
								return () => _c$6() ? (() => {
									var _el$473 = _tmpl$124();
									(0, solid_js_web.insert)(_el$473, () => item.checked ? "☑" : "☐");
									(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$473, "color", item.checked ? guiAccents().ok : "var(--text-weak, #888)"));
									return _el$473;
								})() : (() => {
									var _el$474 = _tmpl$125();
									(0, solid_js_web.insert)(_el$474, (() => {
										var _c$7 = (0, solid_js_web.memo)(() => !!block.ordered);
										return () => _c$7() ? item.marker ?? `${idx() + 1}.` : "•";
									})());
									return _el$474;
								})();
							})(), _el$472);
							(0, solid_js_web.insert)(_el$472, () => renderInlineMarkdown(item.text));
							(0, solid_js_web.effect)((_p$) => {
								var _v$169 = `${item.indent * 14}px`, _v$170 = item.checked ? .75 : 1, _v$171 = item.checked ? "line-through" : "none";
								_v$169 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$471, "padding-left", _p$.e = _v$169);
								_v$170 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$472, "opacity", _p$.t = _v$170);
								_v$171 !== _p$.a && (0, solid_js_web.setStyleProperty)(_el$472, "text-decoration", _p$.a = _v$171);
								return _p$;
							}, {
								e: void 0,
								t: void 0,
								a: void 0
							});
							return _el$471;
						})()
					}));
					return _el$470;
				})();
				return (() => {
					var _el$475 = _tmpl$126();
					(0, solid_js_web.insert)(_el$475, () => renderInlineMarkdown(block.text));
					return _el$475;
				})();
			}
		}));
		return _el$442;
	})();
}
function PantheonSettingsControls(props) {
	const [section, setSection] = (0, solid_js.createSignal)("overview");
	const [gateScope, setGateScope] = (0, solid_js.createSignal)("project");
	const [editingAgent, setEditingAgent] = (0, solid_js.createSignal)(null);
	const [agentModelInput, setAgentModelInput] = (0, solid_js.createSignal)("");
	const [agentVariantInput, setAgentVariantInput] = (0, solid_js.createSignal)("default");
	const [busyAction, setBusyAction] = (0, solid_js.createSignal)(null);
	const [confirmPurge, setConfirmPurge] = (0, solid_js.createSignal)(false);
	const savePatch = async (patch, notice) => {
		try {
			const raw = await props.ctx.main(PantheonBridge).saveSettings(JSON.stringify({
				directory: props.directory(),
				...patch
			}));
			const res = JSON.parse(raw);
			if (res.ok === false) {
				setUiError(res.error ?? tr("Failed to save settings", "Falha ao salvar configurações"));
				return;
			}
			setUiError(null);
			if (patch.tuiPref && typeof patch.tuiPref === "object") {
				const { id, value } = patch.tuiPref;
				setSharedSnapshot((prev) => {
					const copy = JSON.parse(JSON.stringify(prev));
					applyTuiRow(copy.tuiPrefs, id, value);
					return copy;
				});
			}
			if (notice) setUiNotice(notice);
			await props.onSaved();
		} catch (err) {
			setUiError(err instanceof Error ? err.message : tr("Settings IPC unavailable", "IPC de configurações indisponível"));
		}
	};
	const triggerAction = async (action) => {
		if (busyAction()) return;
		if (action === "legacy-purge" && !confirmPurge()) {
			setConfirmPurge(true);
			setUiNotice(tr("Armed: click \"Confirm Purge\" again to erase local .pantheon stores", "Armado: clique em \"Confirmar Limpeza Total\" novamente para apagar os dados locais de .pantheon"));
			return;
		}
		setConfirmPurge(false);
		setBusyAction(action);
		try {
			const raw = await props.ctx.main(PantheonBridge).runAction(JSON.stringify({
				directory: props.directory(),
				action,
				channel: sharedSnapshot().updateChannel
			}));
			const res = JSON.parse(raw);
			if (res.ok === false) setUiError(res.error ?? tr("Action failed", "Falha na ação"));
			else {
				setUiError(null);
				if (res.message) setUiNotice(res.message);
			}
			await props.onSaved();
		} catch (err) {
			setUiError(err instanceof Error ? err.message : tr("Action IPC unavailable", "IPC de ação indisponível"));
		} finally {
			setBusyAction(null);
		}
	};
	const scopedBehaviors = () => gateScope() === "project" ? sharedSnapshot().behaviorsProject : sharedSnapshot().behaviorsGlobal;
	const tui = () => sharedSnapshot().tuiPrefs;
	const renderTuiCycle = (id, label, current, options) => (() => {
		var _el$476 = _tmpl$127(), _el$477 = _el$476.firstChild, _el$478 = _el$477.firstChild, _el$479 = _el$478.nextSibling, _el$480 = _el$477.nextSibling;
		(0, solid_js_web.insert)(_el$478, label);
		(0, solid_js_web.insert)(_el$479, current);
		(0, solid_js_web.insert)(_el$480, () => options.map((opt) => (() => {
			var _el$481 = _tmpl$20();
			_el$481.$$click = () => void savePatch({ tuiPref: {
				id,
				value: opt
			} });
			(0, solid_js_web.insert)(_el$481, opt);
			(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$481, pillButtonStyle(current === opt), _$p));
			return _el$481;
		})()));
		(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$477, rowStyle, _$p));
		return _el$476;
	})();
	return (() => {
		var _el$482 = _tmpl$146(), _el$486 = _el$482.firstChild;
		(0, solid_js_web.insert)(_el$482, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return uiNotice() !== null;
			},
			get children() {
				var _el$483 = _tmpl$128(), _el$484 = _el$483.firstChild, _el$485 = _el$484.nextSibling;
				(0, solid_js_web.insert)(_el$484, uiNotice);
				_el$485.$$click = () => setUiNotice(null);
				(0, solid_js_web.effect)((_p$) => {
					var _v$172 = `1px solid ${guiAccents().warn}`, _v$173 = guiAccents().warn;
					_v$172 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$483, "border", _p$.e = _v$172);
					_v$173 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$483, "color", _p$.t = _v$173);
					return _p$;
				}, {
					e: void 0,
					t: void 0
				});
				return _el$483;
			}
		}), _el$486);
		(0, solid_js_web.insert)(_el$486, () => [
			["overview", tr("Overview & Costs", "Visão Geral & Custos")],
			["gates", tr("Safety Gates", "Portões de Segurança")],
			["preset", tr("Presets & Models", "Presets & Modelos")],
			["decision", tr("Smart Routing (Jev)", "Roteamento Inteligente (Jev)")],
			["ui", tr("UI & Cockpit", "UI & Cockpit")],
			["autonomy", tr("Autonomy & Risk Filter", "Autonomia & Filtro de Risco")],
			["updates", tr("Updates & Cleanup", "Atualizações & Limpeza")],
			["doctor", tr("Health & About", "Saúde & Sobre")]
		].map(([id, label]) => (() => {
			var _el$624 = _tmpl$20();
			_el$624.$$click = () => {
				setConfirmPurge(false);
				setSection(id);
			};
			(0, solid_js_web.insert)(_el$624, label);
			(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$624, pillButtonStyle(section() === id), _$p));
			return _el$624;
		})()));
		(0, solid_js_web.insert)(_el$482, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return section() === "overview";
			},
			get children() {
				return [
					(() => {
						var _el$487 = _tmpl$130(), _el$488 = _el$487.firstChild, _el$489 = _el$488.nextSibling, _el$490 = _el$489.firstChild, _el$491 = _el$490.nextSibling;
						(0, solid_js_web.insert)(_el$488, () => tr("OpenCode Spend (Today / 30d)", "Gastos OpenCode (Hoje / 30d)"));
						(0, solid_js_web.insert)(_el$490, () => tr("Total Cost", "Custo Total"));
						(0, solid_js_web.insert)(_el$491, () => `$${sharedSnapshot().todayCostUSD.toFixed(2)} / $${sharedSnapshot().monthCostUSD.toFixed(2)}`);
						(0, solid_js_web.insert)(_el$487, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return sharedSnapshot().modelSpend.length > 0;
							},
							get children() {
								var _el$492 = _tmpl$129(), _el$493 = _el$492.firstChild;
								(0, solid_js_web.insert)(_el$493, () => tr("30d Model Breakdown", "Detalhamento por Modelo (30d)"));
								(0, solid_js_web.insert)(_el$492, (0, solid_js_web.createComponent)(solid_js.For, {
									get each() {
										return sharedSnapshot().modelSpend;
									},
									children: (m) => (() => {
										var _el$625 = _tmpl$147(), _el$626 = _el$625.firstChild, _el$627 = _el$626.nextSibling;
										(0, solid_js_web.insert)(_el$626, () => `${m.providerID}/${m.modelID}`);
										(0, solid_js_web.insert)(_el$627, () => `${(m.tokens / 1e3).toFixed(1)}k tok · ${m.estimatedUsd !== void 0 ? `$${m.estimatedUsd.toFixed(2)}` : tr("unpriced", "sem preço")}`);
										(0, solid_js_web.effect)((_p$) => {
											var _v$243 = { ...rowStyle }, _v$244 = `${m.providerID}/${m.modelID}`, _v$245 = { ...ellipsisTitleStyle };
											_p$.e = (0, solid_js_web.style)(_el$625, _v$243, _p$.e);
											_v$244 !== _p$.t && (0, solid_js_web.setAttribute)(_el$626, "title", _p$.t = _v$244);
											_p$.a = (0, solid_js_web.style)(_el$626, _v$245, _p$.a);
											return _p$;
										}, {
											e: void 0,
											t: void 0,
											a: void 0
										});
										return _el$625;
									})()
								}), null);
								return _el$492;
							}
						}), null);
						(0, solid_js_web.effect)((_p$) => {
							var _v$174 = cardStyle, _v$175 = rowStyle;
							_p$.e = (0, solid_js_web.style)(_el$487, _v$174, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$489, _v$175, _p$.t);
							return _p$;
						}, {
							e: void 0,
							t: void 0
						});
						return _el$487;
					})(),
					(() => {
						var _el$494 = _tmpl$131(), _el$495 = _el$494.firstChild, _el$496 = _el$495.firstChild, _el$497 = _el$496.nextSibling, _el$498 = _el$495.nextSibling, _el$499 = _el$498.firstChild, _el$500 = _el$499.nextSibling;
						(0, solid_js_web.insert)(_el$496, () => tr("Auto-Permissions Gate", "Portão Auto-Permissões"));
						(0, solid_js_web.insert)(_el$497, () => [
							"shadow",
							"enforce",
							"off"
						].map((mode) => (() => {
							var _el$628 = _tmpl$20();
							_el$628.$$click = () => void savePatch({ gateMode: mode });
							(0, solid_js_web.insert)(_el$628, mode);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$628, pillButtonStyle(sharedSnapshot().gateMode === mode), _$p));
							return _el$628;
						})()));
						(0, solid_js_web.insert)(_el$499, () => tr("Risk Filter (J1 Startup Env)", "Filtro de Risco J1 (Startup Env)"));
						(0, solid_js_web.insert)(_el$500, () => `${guiJ1ModeLabel(sharedSnapshot().j1Mode)} (${sharedSnapshot().j1Threshold})`);
						(0, solid_js_web.effect)((_p$) => {
							var _v$176 = cardStyle, _v$177 = rowStyle, _v$178 = rowStyle;
							_p$.e = (0, solid_js_web.style)(_el$494, _v$176, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$495, _v$177, _p$.t);
							_p$.a = (0, solid_js_web.style)(_el$498, _v$178, _p$.a);
							return _p$;
						}, {
							e: void 0,
							t: void 0,
							a: void 0
						});
						return _el$494;
					})(),
					(() => {
						var _el$501 = _tmpl$132();
						(0, solid_js_web.insert)(_el$501, () => `Preset: ${sharedSnapshot().presetProjectOverride ?? sharedSnapshot().activePreset} · ${tr("Decision", "Decisão")}: ${sharedSnapshot().decisionEnabled ? sharedSnapshot().decisionMode : tr("off", "desligado")} · ${tr("Overrides", "Substituições")}: ${sharedSnapshot().overridesCount} · ${tr("Plans", "Planos")}: ${sharedSnapshot().artifactsCount} · Jobs: ${sharedSnapshot().activeJobs.length}`);
						(0, solid_js_web.effect)(() => (0, solid_js_web.setAttribute)(_el$501, "title", sharedSnapshot().presetProjectOverride ?? sharedSnapshot().activePreset));
						return _el$501;
					})()
				];
			}
		}), null);
		(0, solid_js_web.insert)(_el$482, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return section() === "ui";
			},
			get children() {
				return [(() => {
					var _el$502 = _tmpl$133(), _el$503 = _el$502.firstChild, _el$504 = _el$503.nextSibling, _el$505 = _el$504.firstChild, _el$506 = _el$505.nextSibling, _el$507 = _el$504.nextSibling, _el$508 = _el$507.firstChild, _el$509 = _el$508.nextSibling;
					(0, solid_js_web.insert)(_el$503, () => tr("Cockpit Behavior", "Comportamento do Cockpit"));
					(0, solid_js_web.insert)(_el$505, () => tr("Cockpit Auto-Open", "Abrir Cockpit Automaticamente"));
					_el$506.$$click = () => void savePatch({ cockpitAutoOpen: !sharedSnapshot().cockpitAutoOpen });
					(0, solid_js_web.insert)(_el$506, (() => {
						var _c$8 = (0, solid_js_web.memo)(() => !!sharedSnapshot().cockpitAutoOpen);
						return () => _c$8() ? tr("enabled", "ativado") : tr("disabled", "desativado");
					})());
					(0, solid_js_web.insert)(_el$508, () => tr("Show Todo Block in Cockpit", "Mostrar Bloco Todo no Cockpit"));
					_el$509.$$click = () => void savePatch({ cockpitShowTodo: !sharedSnapshot().cockpitShowTodo });
					(0, solid_js_web.insert)(_el$509, (() => {
						var _c$9 = (0, solid_js_web.memo)(() => !!sharedSnapshot().cockpitShowTodo);
						return () => _c$9() ? tr("enabled", "ativado") : tr("disabled", "desativado");
					})());
					(0, solid_js_web.effect)((_p$) => {
						var _v$179 = cardStyle, _v$180 = rowStyle, _v$181 = {
							...pillButtonStyle(false),
							color: sharedSnapshot().cockpitAutoOpen ? guiAccents().ok : guiAccents().bad
						}, _v$182 = rowStyle, _v$183 = {
							...pillButtonStyle(false),
							color: sharedSnapshot().cockpitShowTodo ? guiAccents().ok : guiAccents().bad
						};
						_p$.e = (0, solid_js_web.style)(_el$502, _v$179, _p$.e);
						_p$.t = (0, solid_js_web.style)(_el$504, _v$180, _p$.t);
						_p$.a = (0, solid_js_web.style)(_el$506, _v$181, _p$.a);
						_p$.o = (0, solid_js_web.style)(_el$507, _v$182, _p$.o);
						_p$.i = (0, solid_js_web.style)(_el$509, _v$183, _p$.i);
						return _p$;
					}, {
						e: void 0,
						t: void 0,
						a: void 0,
						o: void 0,
						i: void 0
					});
					return _el$502;
				})(), (() => {
					var _el$510 = _tmpl$134(), _el$511 = _el$510.firstChild;
					(0, solid_js_web.insert)(_el$511, () => tr("Language, Theme & Accent", "Idioma, Tema & Destaque"));
					(0, solid_js_web.insert)(_el$510, () => renderTuiCycle("tui.layout.language", tr("Language / Idioma", "Idioma / Language"), tui().layout.language ?? "auto", LANGUAGE_CYCLE), null);
					(0, solid_js_web.insert)(_el$510, () => renderTuiCycle("tui.theme.accent", tr("Accent Color", "Cor de Destaque"), tui().theme?.accent ?? "host", ACCENT_COLORS_CYCLE), null);
					(0, solid_js_web.insert)(_el$510, () => renderTuiCycle("tui.theme.mode", tr("Theme Mode", "Modo do Tema"), tui().theme?.mode ?? "auto", THEME_MODES_CYCLE), null);
					(0, solid_js_web.insert)(_el$510, () => renderTuiCycle("tui.layout.preset", tr("Layout Density", "Densidade do Layout"), tui().layout.preset ?? "comfortable", LAYOUT_PRESETS_CYCLE), null);
					(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$510, cardStyle, _$p));
					return _el$510;
				})()];
			}
		}), null);
		(0, solid_js_web.insert)(_el$482, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return section() === "gates";
			},
			get children() {
				return [(() => {
					var _el$512 = _tmpl$136(), _el$513 = _el$512.firstChild, _el$514 = _el$513.firstChild, _el$515 = _el$514.nextSibling;
					(0, solid_js_web.insert)(_el$514, () => tr("Overrides Scope", "Escopo de Substituições"));
					(0, solid_js_web.insert)(_el$515, () => ["project", "global"].map((sc) => (() => {
						var _el$629 = _tmpl$20();
						_el$629.$$click = () => setGateScope(sc);
						(0, solid_js_web.insert)(_el$629, () => sc === "project" ? tr("project (.pantheon)", "projeto (.pantheon)") : tr("global (~/.config)", "global (~/.config)"));
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$629, pillButtonStyle(gateScope() === sc), _$p));
						return _el$629;
					})()));
					(0, solid_js_web.insert)(_el$512, (0, solid_js_web.createComponent)(solid_js.Show, {
						get when() {
							return (0, solid_js_web.memo)(() => gateScope() === "global")() && sharedSnapshot().corruptGlobalOverrides;
						},
						get children() {
							var _el$516 = _tmpl$135();
							(0, solid_js_web.insert)(_el$516, () => tr("Global overrides file is unreadable — repair with `doctor --fix` before editing.", "Arquivo global de substituições ilegível — repare com `doctor --fix` antes de editar."));
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$516, "color", guiAccents().bad));
							return _el$516;
						}
					}), null);
					(0, solid_js_web.effect)((_p$) => {
						var _v$184 = cardStyle, _v$185 = rowStyle;
						_p$.e = (0, solid_js_web.style)(_el$512, _v$184, _p$.e);
						_p$.t = (0, solid_js_web.style)(_el$513, _v$185, _p$.t);
						return _p$;
					}, {
						e: void 0,
						t: void 0
					});
					return _el$512;
				})(), (0, solid_js_web.memo)(() => ["install", "runtime"].map((kind) => (() => {
					var _el$630 = _tmpl$134(), _el$631 = _el$630.firstChild;
					(0, solid_js_web.insert)(_el$631, () => kind === "install" ? tr("Install Skills", "Skills Instaladas") : tr("Runtime Gates", "Portões de Execução"));
					(0, solid_js_web.insert)(_el$630, (0, solid_js_web.createComponent)(solid_js.For, {
						get each() {
							return scopedBehaviors().filter((b) => b.kind === kind);
						},
						children: (beh) => {
							const blockedByProject = () => gateScope() === "global" && beh.projectOverride;
							return (() => {
								var _el$632 = _tmpl$149(), _el$633 = _el$632.firstChild, _el$634 = _el$633.firstChild, _el$636 = _el$634.nextSibling, _el$637 = _el$633.nextSibling;
								(0, solid_js_web.insert)(_el$634, () => beh.title, null);
								(0, solid_js_web.insert)(_el$634, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return beh.projectOverride;
									},
									get children() {
										var _el$635 = _tmpl$148();
										(0, solid_js_web.insert)(_el$635, () => tr(" (project)", " (projeto)"));
										return _el$635;
									}
								}), null);
								(0, solid_js_web.insert)(_el$636, () => beh.description);
								_el$637.$$click = () => void savePatch({ overrideToggle: {
									id: beh.id,
									scope: gateScope(),
									enabled: !beh.enabled
								} });
								(0, solid_js_web.insert)(_el$637, (() => {
									var _c$22 = (0, solid_js_web.memo)(() => !!beh.enabled);
									return () => _c$22() ? tr("enabled", "ativado") : tr("disabled", "desativado");
								})());
								(0, solid_js_web.effect)((_p$) => {
									var _v$246 = rowStyle, _v$247 = beh.title, _v$248 = blockedByProject(), _v$249 = {
										...pillButtonStyle(false),
										opacity: blockedByProject() ? .45 : 1,
										cursor: blockedByProject() ? "not-allowed" : "pointer",
										color: beh.enabled ? guiAccents().ok : guiAccents().bad
									};
									_p$.e = (0, solid_js_web.style)(_el$632, _v$246, _p$.e);
									_v$247 !== _p$.t && (0, solid_js_web.setAttribute)(_el$634, "title", _p$.t = _v$247);
									_v$248 !== _p$.a && (_el$637.disabled = _p$.a = _v$248);
									_p$.o = (0, solid_js_web.style)(_el$637, _v$249, _p$.o);
									return _p$;
								}, {
									e: void 0,
									t: void 0,
									a: void 0,
									o: void 0
								});
								return _el$632;
							})();
						}
					}), null);
					(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$630, cardStyle, _$p));
					return _el$630;
				})()))];
			}
		}), null);
		(0, solid_js_web.insert)(_el$482, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return section() === "preset";
			},
			get children() {
				return [
					(() => {
						var _el$517 = _tmpl$137(), _el$518 = _el$517.firstChild, _el$519 = _el$518.firstChild, _el$520 = _el$519.nextSibling, _el$521 = _el$518.nextSibling;
						(0, solid_js_web.insert)(_el$519, () => tr("Model Preset (Global)", "Preset de Modelo (Global)"));
						(0, solid_js_web.insert)(_el$520, (() => {
							var _c$0 = (0, solid_js_web.memo)(() => !!sharedSnapshot().presetProjectOverride);
							return () => _c$0() ? `${tr("project wins", "projeto prevalece")}: ${sharedSnapshot().presetProjectOverride}` : sharedSnapshot().activePreset;
						})());
						(0, solid_js_web.insert)(_el$521, () => [PRESET_NONE, ...PRESET_NAMES].map((preset) => (() => {
							var _el$638 = _tmpl$20();
							_el$638.$$click = () => void savePatch({ preset }, tr(`Global preset set to ${preset}`, `Preset global definido para ${preset}`));
							(0, solid_js_web.insert)(_el$638, preset);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$638, pillButtonStyle(sharedSnapshot().activePreset === preset), _$p));
							return _el$638;
						})()));
						(0, solid_js_web.effect)((_p$) => {
							var _v$186 = cardStyle, _v$187 = rowStyle, _v$188 = sharedSnapshot().presetProjectOverride ?? sharedSnapshot().activePreset, _v$189 = { ...ellipsisTitleStyle };
							_p$.e = (0, solid_js_web.style)(_el$517, _v$186, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$518, _v$187, _p$.t);
							_v$188 !== _p$.a && (0, solid_js_web.setAttribute)(_el$520, "title", _p$.a = _v$188);
							_p$.o = (0, solid_js_web.style)(_el$520, _v$189, _p$.o);
							return _p$;
						}, {
							e: void 0,
							t: void 0,
							a: void 0,
							o: void 0
						});
						return _el$517;
					})(),
					(() => {
						var _el$522 = _tmpl$137(), _el$523 = _el$522.firstChild, _el$524 = _el$523.firstChild, _el$525 = _el$524.nextSibling, _el$526 = _el$523.nextSibling;
						(0, solid_js_web.insert)(_el$524, () => tr("Vision Model (vision_describe)", "Modelo de Visão (vision_describe)"));
						(0, solid_js_web.insert)(_el$525, () => sharedSnapshot().visionModel);
						(0, solid_js_web.insert)(_el$526, () => VISION_MODEL_OPTIONS.map((vm) => (() => {
							var _el$639 = _tmpl$20();
							_el$639.$$click = () => void savePatch({ visionModel: vm }, tr(`Vision model set to ${vm}`, `Modelo de visão definido para ${vm}`));
							(0, solid_js_web.insert)(_el$639, vm);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$639, pillButtonStyle(sharedSnapshot().visionModel === vm), _$p));
							return _el$639;
						})()));
						(0, solid_js_web.effect)((_p$) => {
							var _v$190 = cardStyle, _v$191 = rowStyle, _v$192 = sharedSnapshot().visionModel, _v$193 = { ...ellipsisTitleStyle };
							_p$.e = (0, solid_js_web.style)(_el$522, _v$190, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$523, _v$191, _p$.t);
							_v$192 !== _p$.a && (0, solid_js_web.setAttribute)(_el$525, "title", _p$.a = _v$192);
							_p$.o = (0, solid_js_web.style)(_el$525, _v$193, _p$.o);
							return _p$;
						}, {
							e: void 0,
							t: void 0,
							a: void 0,
							o: void 0
						});
						return _el$522;
					})(),
					(() => {
						var _el$527 = _tmpl$134(), _el$528 = _el$527.firstChild;
						(0, solid_js_web.insert)(_el$528, () => tr("Per-Agent Model Overrides (.pantheon/active-preset.json)", "Modelos por Agente (.pantheon/active-preset.json)"));
						(0, solid_js_web.insert)(_el$527, (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return sharedSnapshot().agentModels;
							},
							children: (item) => (() => {
								var _el$640 = _tmpl$151(), _el$641 = _el$640.firstChild, _el$642 = _el$641.firstChild, _el$644 = _el$642.nextSibling.firstChild, _el$645 = _el$644.nextSibling;
								(0, solid_js_web.insert)(_el$642, () => item.agent);
								(0, solid_js_web.insert)(_el$644, (() => {
									var _c$23 = (0, solid_js_web.memo)(() => !!item.model);
									return () => _c$23() ? `${item.model} (${item.variant})` : tr("preset default", "padrão do preset");
								})());
								_el$645.$$click = () => {
									if (editingAgent() === item.agent) setEditingAgent(null);
									else {
										setEditingAgent(item.agent);
										setAgentModelInput(item.model);
										setAgentVariantInput(item.variant || "default");
									}
								};
								(0, solid_js_web.insert)(_el$645, (() => {
									var _c$24 = (0, solid_js_web.memo)(() => editingAgent() === item.agent);
									return () => _c$24() ? tr("Cancel", "Cancelar") : tr("Edit", "Editar");
								})());
								(0, solid_js_web.insert)(_el$640, (0, solid_js_web.createComponent)(solid_js.Show, {
									get when() {
										return editingAgent() === item.agent;
									},
									get children() {
										var _el$646 = _tmpl$150(), _el$647 = _el$646.firstChild, _el$648 = _el$647.nextSibling, _el$649 = _el$648.nextSibling;
										_el$647.$$input = (e) => setAgentModelInput(e.currentTarget.value);
										_el$648.addEventListener("change", (e) => setAgentVariantInput(e.currentTarget.value));
										_el$649.$$click = () => {
											const agent = item.agent;
											const model = agentModelInput();
											const variant = agentVariantInput();
											setEditingAgent(null);
											savePatch({ agentModel: {
												agent,
												model,
												variant
											} }, tr(`Updated ${agent} model override`, `Modelo de ${agent} atualizado`));
										};
										(0, solid_js_web.insert)(_el$649, () => tr("Save", "Salvar"));
										(0, solid_js_web.effect)((_p$) => {
											var _v$250 = tr("provider/model-id (empty = clear)", "provedor/id-modelo (vazio = limpar)"), _v$251 = guiIsLight() ? "var(--input-base, #ffffff)" : "var(--input-base, #18181b)", _v$252 = pillButtonStyle(true);
											_v$250 !== _p$.e && (0, solid_js_web.setAttribute)(_el$647, "placeholder", _p$.e = _v$250);
											_v$251 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$648, "background", _p$.t = _v$251);
											_p$.a = (0, solid_js_web.style)(_el$649, _v$252, _p$.a);
											return _p$;
										}, {
											e: void 0,
											t: void 0,
											a: void 0
										});
										(0, solid_js_web.effect)(() => _el$647.value = agentModelInput());
										(0, solid_js_web.effect)(() => _el$648.value = agentVariantInput());
										return _el$646;
									}
								}), null);
								(0, solid_js_web.effect)((_p$) => {
									var _v$253 = rowStyle, _v$254 = item.model ? `${item.model} (${item.variant})` : void 0, _v$255 = { ...ellipsisTitleStyle }, _v$256 = pillButtonStyle(editingAgent() === item.agent);
									_p$.e = (0, solid_js_web.style)(_el$641, _v$253, _p$.e);
									_v$254 !== _p$.t && (0, solid_js_web.setAttribute)(_el$644, "title", _p$.t = _v$254);
									_p$.a = (0, solid_js_web.style)(_el$644, _v$255, _p$.a);
									_p$.o = (0, solid_js_web.style)(_el$645, _v$256, _p$.o);
									return _p$;
								}, {
									e: void 0,
									t: void 0,
									a: void 0,
									o: void 0
								});
								return _el$640;
							})()
						}), null);
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$527, cardStyle, _$p));
						return _el$527;
					})()
				];
			}
		}), null);
		(0, solid_js_web.insert)(_el$482, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return section() === "decision";
			},
			get children() {
				return [(() => {
					var _el$529 = _tmpl$139(), _el$530 = _el$529.firstChild, _el$532 = _el$530.nextSibling, _el$533 = _el$532.firstChild, _el$534 = _el$533.nextSibling, _el$535 = _el$532.nextSibling, _el$536 = _el$535.firstChild, _el$537 = _el$536.nextSibling, _el$538 = _el$535.nextSibling, _el$539 = _el$538.firstChild, _el$540 = _el$539.firstChild, _el$541 = _el$540.nextSibling, _el$542 = _el$539.nextSibling, _el$543 = _el$538.nextSibling, _el$544 = _el$543.firstChild, _el$545 = _el$544.nextSibling;
					(0, solid_js_web.insert)(_el$530, () => tr("Decision Assistant (Jev)", "Assistente de Decisão (Jev)"));
					(0, solid_js_web.insert)(_el$529, (0, solid_js_web.createComponent)(solid_js.Show, {
						get when() {
							return sharedSnapshot().decisionCorrupt;
						},
						get children() {
							var _el$531 = _tmpl$135();
							(0, solid_js_web.insert)(_el$531, () => tr("decision-router.json is corrupt — repair via `decision-router setup-model`.", "decision-router.json está corrompido — repare via `decision-router setup-model`."));
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$531, "color", guiAccents().bad));
							return _el$531;
						}
					}), _el$532);
					(0, solid_js_web.insert)(_el$533, () => tr("Jev Assistant", "Assistente Jev"));
					_el$534.$$click = () => void savePatch({ decisionEnabled: !sharedSnapshot().decisionEnabled });
					(0, solid_js_web.insert)(_el$534, (() => {
						var _c$1 = (0, solid_js_web.memo)(() => !!sharedSnapshot().decisionEnabled);
						return () => _c$1() ? tr("enabled", "ativado") : tr("disabled", "desativado");
					})());
					(0, solid_js_web.insert)(_el$536, () => tr("Operation Mode", "Modo de Operação"));
					(0, solid_js_web.insert)(_el$537, () => DECISION_SELECTION_CYCLE.map((mode) => (() => {
						var _el$650 = _tmpl$20();
						_el$650.$$click = () => void savePatch({ decisionMode: mode });
						(0, solid_js_web.insert)(_el$650, mode);
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$650, pillButtonStyle(sharedSnapshot().decisionMode === mode), _$p));
						return _el$650;
					})()));
					(0, solid_js_web.insert)(_el$540, () => tr("Decision Model Target", "Modelo de Decisão Alvo"));
					(0, solid_js_web.insert)(_el$541, (() => {
						var _c$10 = (0, solid_js_web.memo)(() => sharedSnapshot().decisionMode === "local");
						return () => _c$10() ? tr("local (on-device)", "local (no dispositivo)") : sharedSnapshot().decisionTarget;
					})());
					(0, solid_js_web.insert)(_el$542, () => DECISION_TARGET_CYCLE.map((target) => (() => {
						var _el$651 = _tmpl$20();
						_el$651.$$click = () => void savePatch({ decisionTarget: target });
						(0, solid_js_web.insert)(_el$651, target);
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$651, pillButtonStyle(sharedSnapshot().decisionTarget === target), _$p));
						return _el$651;
					})()));
					(0, solid_js_web.insert)(_el$544, () => tr("Cloud API Egress Consent", "Consentimento de API na Nuvem (Egress)"));
					_el$545.$$click = () => void savePatch({ decisionConsent: !sharedSnapshot().decisionConsent });
					(0, solid_js_web.insert)(_el$545, (() => {
						var _c$11 = (0, solid_js_web.memo)(() => !!sharedSnapshot().decisionConsent);
						return () => _c$11() ? tr("granted", "permitido") : tr("not granted", "não permitido");
					})());
					(0, solid_js_web.insert)(_el$529, (0, solid_js_web.createComponent)(solid_js.Show, {
						get when() {
							return sharedSnapshot().decisionCandidates.length > 0;
						},
						get children() {
							var _el$546 = _tmpl$138();
							(0, solid_js_web.insert)(_el$546, () => `${tr("Candidates", "Candidatos")}: ${sharedSnapshot().decisionCandidates.map((c) => `${c.provider}/${c.model}`).join(", ")}`);
							(0, solid_js_web.effect)((_p$) => {
								var _v$194 = sharedSnapshot().decisionCandidates.map((c) => `${c.provider}/${c.model}`).join(", "), _v$195 = { ...ellipsisTitleStyle };
								_v$194 !== _p$.e && (0, solid_js_web.setAttribute)(_el$546, "title", _p$.e = _v$194);
								_p$.t = (0, solid_js_web.style)(_el$546, _v$195, _p$.t);
								return _p$;
							}, {
								e: void 0,
								t: void 0
							});
							return _el$546;
						}
					}), null);
					(0, solid_js_web.effect)((_p$) => {
						var _v$196 = cardStyle, _v$197 = rowStyle, _v$198 = pillButtonStyle(sharedSnapshot().decisionEnabled), _v$199 = rowStyle, _v$200 = rowStyle, _v$201 = sharedSnapshot().decisionTarget, _v$202 = { ...ellipsisTitleStyle }, _v$203 = rowStyle, _v$204 = {
							...pillButtonStyle(false),
							color: sharedSnapshot().decisionConsent ? guiAccents().ok : guiAccents().bad
						};
						_p$.e = (0, solid_js_web.style)(_el$529, _v$196, _p$.e);
						_p$.t = (0, solid_js_web.style)(_el$532, _v$197, _p$.t);
						_p$.a = (0, solid_js_web.style)(_el$534, _v$198, _p$.a);
						_p$.o = (0, solid_js_web.style)(_el$535, _v$199, _p$.o);
						_p$.i = (0, solid_js_web.style)(_el$539, _v$200, _p$.i);
						_v$201 !== _p$.n && (0, solid_js_web.setAttribute)(_el$541, "title", _p$.n = _v$201);
						_p$.s = (0, solid_js_web.style)(_el$541, _v$202, _p$.s);
						_p$.h = (0, solid_js_web.style)(_el$543, _v$203, _p$.h);
						_p$.r = (0, solid_js_web.style)(_el$545, _v$204, _p$.r);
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
					return _el$529;
				})(), (() => {
					var _el$547 = _tmpl$134(), _el$548 = _el$547.firstChild;
					(0, solid_js_web.insert)(_el$548, () => tr("Provider Credentials (Status Only)", "Credenciais de Provedores (Apenas Status)"));
					(0, solid_js_web.insert)(_el$547, (0, solid_js_web.createComponent)(solid_js.For, {
						get each() {
							return sharedSnapshot().credentials;
						},
						children: (cred) => (() => {
							var _el$652 = _tmpl$152(), _el$653 = _el$652.firstChild, _el$654 = _el$653.firstChild, _el$655 = _el$654.nextSibling, _el$656 = _el$653.nextSibling;
							(0, solid_js_web.insert)(_el$654, () => cred.provider);
							(0, solid_js_web.insert)(_el$655, () => cred.note);
							(0, solid_js_web.insert)(_el$656, () => cred.status);
							(0, solid_js_web.effect)((_p$) => {
								var _v$257 = rowStyle, _v$258 = cred.status === "MISSING" ? guiAccents().bad : guiAccents().ok;
								_p$.e = (0, solid_js_web.style)(_el$652, _v$257, _p$.e);
								_v$258 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$656, "color", _p$.t = _v$258);
								return _p$;
							}, {
								e: void 0,
								t: void 0
							});
							return _el$652;
						})()
					}), null);
					(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$547, cardStyle, _$p));
					return _el$547;
				})()];
			}
		}), null);
		(0, solid_js_web.insert)(_el$482, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return section() === "autonomy";
			},
			get children() {
				return [
					(() => {
						var _el$549 = _tmpl$140(), _el$550 = _el$549.firstChild, _el$551 = _el$550.firstChild, _el$553 = _el$550.nextSibling, _el$554 = _el$553.firstChild, _el$555 = _el$554.nextSibling, _el$556 = _el$553.nextSibling, _el$557 = _el$556.firstChild, _el$558 = _el$557.nextSibling, _el$559 = _el$556.nextSibling, _el$560 = _el$559.firstChild, _el$561 = _el$560.nextSibling;
						(0, solid_js_web.insert)(_el$551, () => tr("Auto-Continue Loop (goal_loop)", "Loop de Continuação Automática (goal_loop)"));
						(0, solid_js_web.insert)(_el$550, (0, solid_js_web.createComponent)(solid_js.Show, {
							get when() {
								return sharedSnapshot().goalLoopRestartPending;
							},
							get children() {
								var _el$552 = _tmpl$135();
								(0, solid_js_web.insert)(_el$552, () => tr("Restart OpenCode to apply", "Reinicie o OpenCode para aplicar"));
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.setStyleProperty)(_el$552, "color", guiAccents().warn));
								return _el$552;
							}
						}), null);
						(0, solid_js_web.insert)(_el$554, () => tr("Enabled", "Ativado"));
						_el$555.$$click = () => void savePatch({ goalLoop: { enabled: !sharedSnapshot().goalLoop.enabled } });
						(0, solid_js_web.insert)(_el$555, (() => {
							var _c$12 = (0, solid_js_web.memo)(() => !!sharedSnapshot().goalLoop.enabled);
							return () => _c$12() ? tr("enabled", "ativado") : tr("disabled", "desativado");
						})());
						(0, solid_js_web.insert)(_el$557, () => tr("Max Continuations", "Limite de Continuações"));
						(0, solid_js_web.insert)(_el$558, () => MAX_CONTINUATIONS_CYCLE.map((val) => (() => {
							var _el$657 = _tmpl$20();
							_el$657.$$click = () => void savePatch({ goalLoop: { maxContinuations: Number(val) } });
							(0, solid_js_web.insert)(_el$657, val);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$657, pillButtonStyle(String(sharedSnapshot().goalLoop.maxContinuations) === val), _$p));
							return _el$657;
						})()));
						(0, solid_js_web.insert)(_el$560, () => tr("Cooldown (ms)", "Intervalo (ms)"));
						(0, solid_js_web.insert)(_el$561, () => COOLDOWN_MS_CYCLE.map((val) => (() => {
							var _el$658 = _tmpl$20();
							_el$658.$$click = () => void savePatch({ goalLoop: { cooldownMs: Number(val) } });
							(0, solid_js_web.insert)(_el$658, val);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$658, pillButtonStyle(String(sharedSnapshot().goalLoop.cooldownMs) === val), _$p));
							return _el$658;
						})()));
						(0, solid_js_web.effect)((_p$) => {
							var _v$205 = cardStyle, _v$206 = rowStyle, _v$207 = rowStyle, _v$208 = {
								...pillButtonStyle(false),
								color: sharedSnapshot().goalLoop.enabled ? guiAccents().ok : guiAccents().bad
							}, _v$209 = rowStyle, _v$210 = rowStyle;
							_p$.e = (0, solid_js_web.style)(_el$549, _v$205, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$550, _v$206, _p$.t);
							_p$.a = (0, solid_js_web.style)(_el$553, _v$207, _p$.a);
							_p$.o = (0, solid_js_web.style)(_el$555, _v$208, _p$.o);
							_p$.i = (0, solid_js_web.style)(_el$556, _v$209, _p$.i);
							_p$.n = (0, solid_js_web.style)(_el$559, _v$210, _p$.n);
							return _p$;
						}, {
							e: void 0,
							t: void 0,
							a: void 0,
							o: void 0,
							i: void 0,
							n: void 0
						});
						return _el$549;
					})(),
					(() => {
						var _el$562 = _tmpl$141(), _el$563 = _el$562.firstChild, _el$564 = _el$563.nextSibling, _el$565 = _el$564.firstChild, _el$566 = _el$565.nextSibling, _el$567 = _el$564.nextSibling, _el$568 = _el$567.firstChild, _el$569 = _el$568.nextSibling;
						(0, solid_js_web.insert)(_el$563, () => tr("Decision Budgets (Jev)", "Orçamentos de Decisão (Jev)"));
						(0, solid_js_web.insert)(_el$565, () => tr("Monthly Cap (USD)", "Teto Mensal (USD)"));
						(0, solid_js_web.insert)(_el$566, () => MONTHLY_USD_CYCLE.map((val) => (() => {
							var _el$659 = _tmpl$20();
							_el$659.$$click = () => void savePatch({ budgetMonthly: val });
							(0, solid_js_web.insert)(_el$659, val);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$659, pillButtonStyle(formatUsd(sharedSnapshot().budgets.monthlyUsd) === val), _$p));
							return _el$659;
						})()));
						(0, solid_js_web.insert)(_el$568, () => tr("Per-Decision Cap", "Teto por Decisão"));
						(0, solid_js_web.insert)(_el$569, () => PER_DECISION_USD_CYCLE.map((val) => (() => {
							var _el$660 = _tmpl$20();
							_el$660.$$click = () => void savePatch({ budgetPerDecision: val });
							(0, solid_js_web.insert)(_el$660, val);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$660, pillButtonStyle(formatUsd(sharedSnapshot().budgets.perDecisionUsd) === val), _$p));
							return _el$660;
						})()));
						(0, solid_js_web.effect)((_p$) => {
							var _v$211 = cardStyle, _v$212 = rowStyle, _v$213 = rowStyle;
							_p$.e = (0, solid_js_web.style)(_el$562, _v$211, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$564, _v$212, _p$.t);
							_p$.a = (0, solid_js_web.style)(_el$567, _v$213, _p$.a);
							return _p$;
						}, {
							e: void 0,
							t: void 0,
							a: void 0
						});
						return _el$562;
					})(),
					(0, solid_js_web.createComponent)(solid_js.For, {
						get each() {
							return sharedSnapshot().autonomyReadOnlyGroups;
						},
						children: (grp) => (() => {
							var _el$661 = _tmpl$153(), _el$662 = _el$661.firstChild, _el$663 = _el$662.nextSibling;
							(0, solid_js_web.insert)(_el$662, () => grp.title);
							(0, solid_js_web.insert)(_el$663, () => tr("Read-only — persisted on disk; schedule/goal editing is not available here.", "Somente leitura — persistido em disco; editar metas/agendamentos não está disponível aqui."));
							(0, solid_js_web.insert)(_el$661, (0, solid_js_web.createComponent)(solid_js.For, {
								get each() {
									return grp.rows;
								},
								children: (row) => (() => {
									var _el$664 = _tmpl$154(), _el$665 = _el$664.firstChild, _el$666 = _el$665.firstChild, _el$667 = _el$666.nextSibling;
									(0, solid_js_web.insert)(_el$666, () => row.name);
									(0, solid_js_web.insert)(_el$667, () => row.value);
									(0, solid_js_web.insert)(_el$664, (0, solid_js_web.createComponent)(solid_js.Show, {
										get when() {
											return row.note;
										},
										get children() {
											var _el$668 = _tmpl$148();
											(0, solid_js_web.insert)(_el$668, () => row.note);
											(0, solid_js_web.effect)(() => (0, solid_js_web.setAttribute)(_el$668, "title", row.note));
											return _el$668;
										}
									}), null);
									(0, solid_js_web.effect)((_p$) => {
										var _v$259 = rowStyle, _v$260 = row.name, _v$261 = { ...ellipsisTitleStyle };
										_p$.e = (0, solid_js_web.style)(_el$665, _v$259, _p$.e);
										_v$260 !== _p$.t && (0, solid_js_web.setAttribute)(_el$666, "title", _p$.t = _v$260);
										_p$.a = (0, solid_js_web.style)(_el$666, _v$261, _p$.a);
										return _p$;
									}, {
										e: void 0,
										t: void 0,
										a: void 0
									});
									return _el$664;
								})()
							}), null);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$661, cardStyle, _$p));
							return _el$661;
						})()
					}),
					(() => {
						var _el$570 = _tmpl$142(), _el$571 = _el$570.firstChild, _el$572 = _el$571.firstChild, _el$573 = _el$572.nextSibling, _el$574 = _el$571.nextSibling, _el$575 = _el$574.firstChild, _el$576 = _el$575.nextSibling, _el$577 = _el$574.nextSibling, _el$578 = _el$577.firstChild, _el$579 = _el$578.nextSibling, _el$580 = _el$577.nextSibling, _el$581 = _el$580.firstChild, _el$582 = _el$581.nextSibling, _el$583 = _el$580.nextSibling, _el$584 = _el$583.firstChild, _el$585 = _el$584.nextSibling;
						(0, solid_js_web.insert)(_el$572, () => tr("Risk Filter (J1)", "Filtro de Risco (J1)"));
						_el$573.$$click = () => void savePatch({ overrideToggle: {
							id: "gate-j1-risk-gate",
							scope: gateScope(),
							enabled: sharedSnapshot().j1DisabledByOverride
						} });
						(0, solid_js_web.insert)(_el$573, (() => {
							var _c$13 = (0, solid_js_web.memo)(() => !!sharedSnapshot().j1DisabledByOverride);
							return () => _c$13() ? tr(`disabled (${gateScope()})`, `desativado (${gateScope()})`) : tr(`enabled (${gateScope()})`, `ativado (${gateScope()})`);
						})());
						(0, solid_js_web.insert)(_el$575, () => tr("Mode", "Modo"));
						(0, solid_js_web.insert)(_el$576, () => [
							"off",
							"shadow",
							"warn",
							"enforce"
						].map((mode) => (() => {
							var _el$669 = _tmpl$13();
							(0, solid_js_web.insert)(_el$669, () => guiJ1ModeLabel(mode));
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$669, badgeStyle(sharedSnapshot().j1Mode === mode ? "info2" : "muted"), _$p));
							return _el$669;
						})()));
						(0, solid_js_web.insert)(_el$578, () => tr("Enforce Threshold", "Limite de Bloqueio"));
						(0, solid_js_web.insert)(_el$579, () => sharedSnapshot().j1Threshold);
						(0, solid_js_web.insert)(_el$581, () => tr("Gate Status", "Status do Portão"));
						(0, solid_js_web.insert)(_el$582, (() => {
							var _c$14 = (0, solid_js_web.memo)(() => !!sharedSnapshot().j1DisabledByOverride);
							return () => _c$14() ? tr("disabled via overrides", "desativado via substituições") : (0, solid_js_web.memo)(() => sharedSnapshot().j1Mode === "off")() ? tr("off (env unset)", "desligado (env não definida)") : tr("active", "ativo");
						})());
						(0, solid_js_web.insert)(_el$584, () => `${J1_FLAG_ENV} / ${J1_THRESHOLD_ENV} · ${tr("read once at startup", "lido uma vez na inicialização")}`);
						_el$585.$$click = () => {
							const cmd = `${J1_FLAG_ENV}=enforce ${J1_THRESHOLD_ENV}=${sharedSnapshot().j1Threshold}`;
							try {
								if (typeof props.ctx.system?.copy === "function") props.ctx.system.copy(cmd);
								else if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) navigator.clipboard.writeText(cmd);
								setUiNotice(tr("Copied J1 env vars", "Variáveis J1 copiadas"));
							} catch {}
						};
						(0, solid_js_web.insert)(_el$585, () => tr("Copy env", "Copiar env"));
						(0, solid_js_web.effect)((_p$) => {
							var _v$214 = cardStyle, _v$215 = rowStyle, _v$216 = {
								...pillButtonStyle(false),
								color: sharedSnapshot().j1DisabledByOverride ? guiAccents().bad : guiAccents().ok
							}, _v$217 = rowStyle, _v$218 = rowStyle, _v$219 = rowStyle, _v$220 = rowStyle, _v$221 = pillButtonStyle(false);
							_p$.e = (0, solid_js_web.style)(_el$570, _v$214, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$571, _v$215, _p$.t);
							_p$.a = (0, solid_js_web.style)(_el$573, _v$216, _p$.a);
							_p$.o = (0, solid_js_web.style)(_el$574, _v$217, _p$.o);
							_p$.i = (0, solid_js_web.style)(_el$577, _v$218, _p$.i);
							_p$.n = (0, solid_js_web.style)(_el$580, _v$219, _p$.n);
							_p$.s = (0, solid_js_web.style)(_el$583, _v$220, _p$.s);
							_p$.h = (0, solid_js_web.style)(_el$585, _v$221, _p$.h);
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
						return _el$570;
					})()
				];
			}
		}), null);
		(0, solid_js_web.insert)(_el$482, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return section() === "updates";
			},
			get children() {
				return [(() => {
					var _el$586 = _tmpl$143(), _el$587 = _el$586.firstChild, _el$588 = _el$587.nextSibling, _el$589 = _el$588.firstChild, _el$590 = _el$589.nextSibling, _el$591 = _el$588.nextSibling, _el$592 = _el$591.firstChild, _el$593 = _el$592.nextSibling, _el$595 = _el$591.nextSibling.firstChild, _el$596 = _el$595.nextSibling;
					(0, solid_js_web.insert)(_el$587, () => tr("Plugin Updates", "Atualizações do Plugin"));
					(0, solid_js_web.insert)(_el$589, () => tr("Channel", "Canal"));
					(0, solid_js_web.insert)(_el$590, () => ["stable", "beta"].map((ch) => (() => {
						var _el$670 = _tmpl$20();
						_el$670.$$click = () => void savePatch({ updateChannel: ch });
						(0, solid_js_web.insert)(_el$670, ch);
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$670, pillButtonStyle(sharedSnapshot().updateChannel === ch), _$p));
						return _el$670;
					})()));
					(0, solid_js_web.insert)(_el$592, () => tr("Latest Registry Version", "Última Versão no Registro"));
					(0, solid_js_web.insert)(_el$593, (() => {
						var _c$15 = (0, solid_js_web.memo)(() => !!sharedSnapshot().latestVersion);
						return () => _c$15() ? `v${sharedSnapshot().latestVersion}` : tr("not checked", "não verificado");
					})());
					_el$595.$$click = () => void triggerAction("update-check");
					(0, solid_js_web.insert)(_el$595, (() => {
						var _c$16 = (0, solid_js_web.memo)(() => busyAction() === "update-check");
						return () => _c$16() ? tr("Checking…", "Verificando…") : tr("Check Now", "Verificar Agora");
					})());
					_el$596.$$click = () => void triggerAction("update-run");
					(0, solid_js_web.insert)(_el$596, (() => {
						var _c$17 = (0, solid_js_web.memo)(() => busyAction() === "update-run");
						return () => _c$17() ? tr("Updating…", "Atualizando…") : tr("Update / Refresh Plugin", "Atualizar / Recarregar Plugin");
					})());
					(0, solid_js_web.effect)((_p$) => {
						var _v$222 = cardStyle, _v$223 = rowStyle, _v$224 = rowStyle, _v$225 = busyAction() !== null, _v$226 = pillButtonStyle(false), _v$227 = busyAction() !== null, _v$228 = pillButtonStyle(true);
						_p$.e = (0, solid_js_web.style)(_el$586, _v$222, _p$.e);
						_p$.t = (0, solid_js_web.style)(_el$588, _v$223, _p$.t);
						_p$.a = (0, solid_js_web.style)(_el$591, _v$224, _p$.a);
						_v$225 !== _p$.o && (_el$595.disabled = _p$.o = _v$225);
						_p$.i = (0, solid_js_web.style)(_el$595, _v$226, _p$.i);
						_v$227 !== _p$.n && (_el$596.disabled = _p$.n = _v$227);
						_p$.s = (0, solid_js_web.style)(_el$596, _v$228, _p$.s);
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
					return _el$586;
				})(), (() => {
					var _el$597 = _tmpl$144(), _el$598 = _el$597.firstChild, _el$599 = _el$598.nextSibling, _el$600 = _el$599.firstChild, _el$601 = _el$600.nextSibling, _el$603 = _el$599.nextSibling.firstChild, _el$604 = _el$603.nextSibling, _el$605 = _el$604.nextSibling;
					(0, solid_js_web.insert)(_el$598, () => tr("Legacy, Drift & Cleanup", "Legado, Drift & Limpeza"));
					(0, solid_js_web.insert)(_el$600, () => tr("Audit Status", "Status da Auditoria"));
					(0, solid_js_web.insert)(_el$601, (() => {
						var _c$18 = (0, solid_js_web.memo)(() => !!sharedSnapshot().legacyAudit);
						return () => _c$18() ? (0, solid_js_web.memo)(() => sharedSnapshot().legacyAudit?.total === 0)() ? tr("clean (0 obsolete)", "limpo (0 obsoletos)") : `${sharedSnapshot().legacyAudit?.total ?? 0} ${tr("item(s)", "item(ns)")} (${formatBytes(sharedSnapshot().legacyAudit?.totalBytes ?? 0)})` : tr("not scanned", "não verificado");
					})());
					_el$603.$$click = () => void triggerAction("legacy-scan");
					(0, solid_js_web.insert)(_el$603, (() => {
						var _c$19 = (0, solid_js_web.memo)(() => busyAction() === "legacy-scan");
						return () => _c$19() ? tr("Scanning…", "Verificando…") : tr("Scan Legacy & Drift", "Verificar Legado & Drift");
					})());
					_el$604.$$click = () => void triggerAction("legacy-clean");
					(0, solid_js_web.insert)(_el$604, (() => {
						var _c$20 = (0, solid_js_web.memo)(() => busyAction() === "legacy-clean");
						return () => _c$20() ? tr("Cleaning…", "Limpando…") : tr("Migrate & Clean Obsolete", "Migrar & Limpar Obsoletos");
					})());
					_el$605.$$click = () => void triggerAction("legacy-purge");
					(0, solid_js_web.insert)(_el$605, (() => {
						var _c$21 = (0, solid_js_web.memo)(() => busyAction() === "legacy-purge");
						return () => _c$21() ? tr("Purging…", "Apagando…") : (0, solid_js_web.memo)(() => !!confirmPurge())() ? tr("Confirm Purge (.pantheon)", "Confirmar Limpeza Total (.pantheon)") : tr("Purge Pantheon Data", "Apagar Dados do Pantheon");
					})());
					(0, solid_js_web.effect)((_p$) => {
						var _v$229 = cardStyle, _v$230 = rowStyle, _v$231 = busyAction() !== null, _v$232 = pillButtonStyle(false), _v$233 = busyAction() !== null, _v$234 = pillButtonStyle(false), _v$235 = busyAction() !== null, _v$236 = {
							...pillButtonStyle(confirmPurge()),
							border: `1px solid ${guiAccents().bad}`,
							color: confirmPurge() ? guiAccents().accentFg : guiAccents().bad,
							background: confirmPurge() ? guiAccents().bad : "transparent"
						};
						_p$.e = (0, solid_js_web.style)(_el$597, _v$229, _p$.e);
						_p$.t = (0, solid_js_web.style)(_el$599, _v$230, _p$.t);
						_v$231 !== _p$.a && (_el$603.disabled = _p$.a = _v$231);
						_p$.o = (0, solid_js_web.style)(_el$603, _v$232, _p$.o);
						_v$233 !== _p$.i && (_el$604.disabled = _p$.i = _v$233);
						_p$.n = (0, solid_js_web.style)(_el$604, _v$234, _p$.n);
						_v$235 !== _p$.s && (_el$605.disabled = _p$.s = _v$235);
						_p$.h = (0, solid_js_web.style)(_el$605, _v$236, _p$.h);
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
					return _el$597;
				})()];
			}
		}), null);
		(0, solid_js_web.insert)(_el$482, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return section() === "doctor";
			},
			get children() {
				return [
					(() => {
						var _el$606 = _tmpl$145(), _el$607 = _el$606.firstChild, _el$608 = _el$607.nextSibling, _el$609 = _el$608.firstChild, _el$610 = _el$609.nextSibling, _el$611 = _el$608.nextSibling, _el$612 = _el$611.firstChild, _el$613 = _el$612.nextSibling, _el$614 = _el$611.nextSibling, _el$615 = _el$614.firstChild, _el$616 = _el$615.nextSibling, _el$617 = _el$614.nextSibling, _el$618 = _el$617.firstChild, _el$619 = _el$618.nextSibling;
						(0, solid_js_web.insert)(_el$607, () => tr("Doctor Health (File-Derived)", "Saúde Doctor (Baseado em Arquivos)"));
						(0, solid_js_web.insert)(_el$609, () => tr("Install Version", "Versão Instalada"));
						(0, solid_js_web.insert)(_el$610, () => `${sharedSnapshot().doctor.installVersion} (${sharedSnapshot().doctor.installStatus})`);
						(0, solid_js_web.insert)(_el$612, () => `${tr("Node Runtime", "Runtime Node")} (>= ${MIN_SUPPORTED_NODE_VERSION})`);
						(0, solid_js_web.insert)(_el$613, () => `v${sharedSnapshot().doctor.nodeVersion}`);
						(0, solid_js_web.insert)(_el$615, () => tr("Overrides Health", "Saúde das Substituições"));
						(0, solid_js_web.insert)(_el$616, () => sharedSnapshot().doctor.overridesStatus);
						(0, solid_js_web.insert)(_el$618, () => tr("Decision Config", "Configuração de Decisão"));
						(0, solid_js_web.insert)(_el$619, () => sharedSnapshot().doctor.decisionStatus);
						(0, solid_js_web.effect)((_p$) => {
							var _v$237 = cardStyle, _v$238 = rowStyle, _v$239 = rowStyle, _v$240 = sharedSnapshot().doctor.nodeSupported ? guiAccents().ok : guiAccents().bad, _v$241 = rowStyle, _v$242 = rowStyle;
							_p$.e = (0, solid_js_web.style)(_el$606, _v$237, _p$.e);
							_p$.t = (0, solid_js_web.style)(_el$608, _v$238, _p$.t);
							_p$.a = (0, solid_js_web.style)(_el$611, _v$239, _p$.a);
							_v$240 !== _p$.o && (0, solid_js_web.setStyleProperty)(_el$613, "color", _p$.o = _v$240);
							_p$.i = (0, solid_js_web.style)(_el$614, _v$241, _p$.i);
							_p$.n = (0, solid_js_web.style)(_el$617, _v$242, _p$.n);
							return _p$;
						}, {
							e: void 0,
							t: void 0,
							a: void 0,
							o: void 0,
							i: void 0,
							n: void 0
						});
						return _el$606;
					})(),
					(0, solid_js_web.createComponent)(solid_js.Show, {
						get when() {
							return sharedSnapshot().changelogHighlights.length > 0;
						},
						get children() {
							var _el$620 = _tmpl$134(), _el$621 = _el$620.firstChild;
							(0, solid_js_web.insert)(_el$621, () => `${tr("What's New in v", "Novidades na v")}${resolveRunningVersion()}`);
							(0, solid_js_web.insert)(_el$620, (0, solid_js_web.createComponent)(solid_js.For, {
								get each() {
									return sharedSnapshot().changelogHighlights.slice(0, 8);
								},
								children: (hl) => (() => {
									var _el$671 = _tmpl$155(), _el$672 = _el$671.firstChild, _el$673 = _el$672.nextSibling;
									(0, solid_js_web.insert)(_el$672, () => hl.title);
									(0, solid_js_web.insert)(_el$673, () => `: ${hl.detail}`);
									(0, solid_js_web.effect)((_p$) => {
										var _v$262 = hl.title, _v$263 = { ...ellipsisTitleStyle };
										_v$262 !== _p$.e && (0, solid_js_web.setAttribute)(_el$672, "title", _p$.e = _v$262);
										_p$.t = (0, solid_js_web.style)(_el$672, _v$263, _p$.t);
										return _p$;
									}, {
										e: void 0,
										t: void 0
									});
									return _el$671;
								})()
							}), null);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$620, cardStyle, _$p));
							return _el$620;
						}
					}),
					(() => {
						var _el$622 = _tmpl$134(), _el$623 = _el$622.firstChild;
						(0, solid_js_web.insert)(_el$623, () => sharedSnapshot().aboutToolsTitle || tr("Native tools", "Ferramentas nativas"));
						(0, solid_js_web.insert)(_el$622, (0, solid_js_web.createComponent)(solid_js.For, {
							get each() {
								return sharedSnapshot().aboutToolGroups;
							},
							children: (grp) => (() => {
								var _el$674 = _tmpl$156(), _el$675 = _el$674.firstChild, _el$676 = _el$675.firstChild, _el$677 = _el$676.nextSibling, _el$678 = _el$675.nextSibling;
								(0, solid_js_web.insert)(_el$676, () => grp.name);
								(0, solid_js_web.insert)(_el$677, () => grp.value);
								(0, solid_js_web.insert)(_el$678, () => grp.note);
								(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$675, rowStyle, _$p));
								return _el$674;
							})()
						}), null);
						(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$622, cardStyle, _$p));
						return _el$622;
					})(),
					(0, solid_js_web.createComponent)(solid_js.For, {
						get each() {
							return sharedSnapshot().aboutCommandGroups;
						},
						children: (grp) => (() => {
							var _el$679 = _tmpl$134(), _el$680 = _el$679.firstChild;
							(0, solid_js_web.insert)(_el$680, () => grp.title);
							(0, solid_js_web.insert)(_el$679, (0, solid_js_web.createComponent)(solid_js.For, {
								get each() {
									return grp.rows;
								},
								children: (row) => (() => {
									var _el$681 = _tmpl$158(), _el$682 = _el$681.firstChild, _el$683 = _el$682.firstChild, _el$684 = _el$683.nextSibling;
									(0, solid_js_web.insert)(_el$683, () => row.name);
									(0, solid_js_web.insert)(_el$684, () => row.value);
									(0, solid_js_web.insert)(_el$681, (0, solid_js_web.createComponent)(solid_js.Show, {
										get when() {
											return row.note;
										},
										get children() {
											var _el$685 = _tmpl$157();
											(0, solid_js_web.insert)(_el$685, () => row.note);
											(0, solid_js_web.effect)(() => (0, solid_js_web.setAttribute)(_el$685, "title", row.note));
											return _el$685;
										}
									}), null);
									(0, solid_js_web.effect)((_p$) => {
										var _v$264 = rowStyle, _v$265 = row.name, _v$266 = { ...ellipsisTitleStyle }, _v$267 = row.value, _v$268 = { ...ellipsisTitleStyle };
										_p$.e = (0, solid_js_web.style)(_el$682, _v$264, _p$.e);
										_v$265 !== _p$.t && (0, solid_js_web.setAttribute)(_el$683, "title", _p$.t = _v$265);
										_p$.a = (0, solid_js_web.style)(_el$683, _v$266, _p$.a);
										_v$267 !== _p$.o && (0, solid_js_web.setAttribute)(_el$684, "title", _p$.o = _v$267);
										_p$.i = (0, solid_js_web.style)(_el$684, _v$268, _p$.i);
										return _p$;
									}, {
										e: void 0,
										t: void 0,
										a: void 0,
										o: void 0,
										i: void 0
									});
									return _el$681;
								})()
							}), null);
							(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$679, cardStyle, _$p));
							return _el$679;
						})()
					})
				];
			}
		}), null);
		return _el$482;
	})();
}
function PantheonSettingsView(props) {
	(0, solid_js.onCleanup)(attachGuiThemeListeners());
	const effectiveDirectory = () => resolveActiveDirectory(props.ctx);
	const refresh = async () => {
		try {
			const dir = effectiveDirectory();
			if (dir) setActiveDirectory(dir);
			const raw = await props.ctx.main(PantheonBridge).snapshot(dir);
			setSharedSnapshot(JSON.parse(raw));
		} catch (err) {
			setUiError(err instanceof Error ? err.message : "Settings IPC unavailable");
		}
	};
	(0, solid_js.createEffect)(() => {
		effectiveDirectory();
		refresh();
	});
	return (() => {
		var _el$686 = _tmpl$160(), _el$687 = _el$686.firstChild, _el$688 = _el$687.firstChild, _el$689 = _el$688.nextSibling, _el$691 = _el$687.nextSibling;
		(0, solid_js_web.insert)(_el$688, () => `Pantheon v${resolveRunningVersion()}`);
		_el$689.$$click = () => void refresh();
		(0, solid_js_web.insert)(_el$689, () => tr("Refresh", "Atualizar"));
		(0, solid_js_web.insert)(_el$686, (0, solid_js_web.createComponent)(solid_js.Show, {
			get when() {
				return uiError() !== null;
			},
			get children() {
				var _el$690 = _tmpl$159();
				(0, solid_js_web.insert)(_el$690, uiError);
				(0, solid_js_web.effect)((_p$) => {
					var _v$269 = `1px solid ${guiAccents().bad}`, _v$270 = guiAccents().bad;
					_v$269 !== _p$.e && (0, solid_js_web.setStyleProperty)(_el$690, "border", _p$.e = _v$269);
					_v$270 !== _p$.t && (0, solid_js_web.setStyleProperty)(_el$690, "color", _p$.t = _v$270);
					return _p$;
				}, {
					e: void 0,
					t: void 0
				});
				return _el$690;
			}
		}), _el$691);
		(0, solid_js_web.insert)(_el$686, (0, solid_js_web.createComponent)(PantheonSettingsControls, {
			get ctx() {
				return props.ctx;
			},
			directory: effectiveDirectory,
			onSaved: refresh
		}), _el$691);
		(0, solid_js_web.insert)(_el$691, () => tr("Olympus Topology, interactive Agora Board, and Ephemeral Worker telemetry are active in the Pantheon side panel.", "Topologia Olympus, Board Agora interativo e telemetria de Workers Efêmeros estão ativos no painel lateral do Pantheon."));
		(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$689, pillButtonStyle(false), _$p));
		return _el$686;
	})();
}
var gui_default = _opencode_plugin_gui.Plugin.define({
	main(ctx) {
		ctx.provide(PantheonBridge, {
			snapshot: async (directory) => JSON.stringify(await readSnapshotFromDisk(directory)),
			postBoardMessage: (payload) => appendBoardMessageToDisk(payload),
			saveSettings: (payload) => saveSettingsToDisk(payload),
			runAction: async (payload) => await runActionOnDisk(payload)
		});
	},
	setup(ctx) {
		(0, solid_js.onCleanup)(attachGuiThemeListeners());
		(0, solid_js.createEffect)(() => {
			try {
				const mode = ctx.appearance?.mode?.();
				setHostAppearanceMode(mode === "light" || mode === "dark" ? mode : null);
			} catch {
				setHostAppearanceMode(null);
			}
		});
		const cockpitTab = {
			id: "pantheon-cockpit",
			title: "Pantheon",
			pinned: true
		};
		const openCockpit = (targetTab) => {
			if (targetTab) setRequestedSubTab(targetTab);
			const session = ctx.sessions.current();
			if (session) ctx.layout.open(`${ctx.id}:pantheon-cockpit`, session, { tab: "open" });
			else ctx.dialogs.open((dialog) => (() => {
				var _el$692 = _tmpl$161(), _el$693 = _el$692.firstChild, _el$695 = _el$693.firstChild.nextSibling, _el$696 = _el$693.nextSibling;
				_el$695.$$click = () => dialog.close();
				(0, solid_js_web.insert)(_el$695, () => tr("Close", "Fechar"));
				(0, solid_js_web.insert)(_el$696, (0, solid_js_web.createComponent)(PantheonCockpitView, {
					ctx,
					directory: () => resolveActiveDirectory(ctx)
				}));
				(0, solid_js_web.effect)((_$p) => (0, solid_js_web.style)(_el$695, pillButtonStyle(false), _$p));
				return _el$692;
			})());
		};
		ctx.add(_opencode_plugin_gui.TitlebarItem, () => ({
			id: "pantheon.cockpit",
			label: "Pantheon",
			title: tr("Open Pantheon Cockpit", "Abrir Cockpit Pantheon"),
			busy: sharedSnapshot().activeJobs.some((j) => j.status === "running"),
			run: () => openCockpit()
		}));
		ctx.add(_opencode_plugin_gui.Panel, () => ({
			id: "cockpit",
			region: "side",
			wide: true,
			list: () => [cockpitTab],
			render: (props) => (0, solid_js_web.createComponent)(PantheonCockpitView, {
				ctx,
				directory: () => pickNonEmptyDir(props.session?.directory, props.session?.location?.directory, props.screen?.file?.root, props.session?.listedProject?.worktree, props.session?.project?.worktree)
			})
		}));
		ctx.add(_opencode_plugin_gui.ComposerPill, () => ({
			id: "pantheon.status",
			show: () => {
				const running = sharedSnapshot().activeJobs.filter((j) => j.status === "running").length;
				return {
					label: running > 0 ? `Pantheon · ${running} ${tr("active", "ativos")}` : `Pantheon · ${tr("ready", "pronto")}`,
					tone: running > 0 ? "success" : void 0,
					rows: [
						{
							id: "open-cockpit",
							label: tr("Open Pantheon Cockpit", "Abrir Cockpit Pantheon"),
							detail: `${sharedSnapshot().messages.length} msgs`,
							run: () => openCockpit()
						},
						{
							id: "open-artifacts",
							label: tr("Open Pantheon Docs & Plans", "Abrir Docs & Planos Pantheon"),
							detail: `${sharedSnapshot().artifactsCount}`,
							run: () => openCockpit("artifacts")
						},
						{
							id: "open-settings",
							label: tr("Open Pantheon Settings", "Abrir Configurações Pantheon"),
							detail: sharedSnapshot().gateMode,
							run: () => ctx.layout.settings("pantheon")
						}
					]
				};
			}
		}));
		ctx.add(_opencode_plugin_gui.SettingsPage, () => ({
			id: "pantheon",
			title: "Pantheon",
			entries: [{
				id: "pantheon.overview",
				title: "Pantheon",
				description: "Team & Flow, Team Board, Safety & Steps, Docs & Plans, and Settings",
				keywords: "pantheon cockpit team board runs safety plans docs todo"
			}],
			render: () => (0, solid_js_web.createComponent)(PantheonSettingsView, { ctx })
		}));
		ctx.add(_opencode_plugin_gui.Command, () => ({
			id: "cockpit",
			title: "Open Pantheon Cockpit",
			description: "Open Team & Flow, Team Board, Runs, Safety & Docs",
			slash: { name: "pantheon-cockpit" },
			run: () => openCockpit()
		}));
		ctx.add(_opencode_plugin_gui.Command, () => ({
			id: "artifacts",
			title: "Open Pantheon Docs & Plans",
			description: "Browse plans, reports, and architecture decisions in Cockpit",
			slash: { name: "pantheon-artifacts" },
			run: () => openCockpit("artifacts")
		}));
		ctx.add(_opencode_plugin_gui.Command, () => ({
			id: "settings",
			title: "Open Pantheon Settings",
			description: "Open Pantheon safety, routing, and UI preferences",
			slash: { name: "pantheon-settings" },
			run: () => {
				ctx.layout.settings("pantheon");
			}
		}));
	}
});
(0, solid_js_web.delegateEvents)([
	"click",
	"input",
	"mousedown",
	"mousemove",
	"mouseup",
	"keydown"
]);
//#endregion
module.exports = gui_default;
