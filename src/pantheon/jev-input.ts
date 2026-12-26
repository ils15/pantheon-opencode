/**
 * What a model writes when it asks the decision model something, turned into the one shape the
 * request builders accept.
 *
 * The builders are strict on purpose, but a model that wrote `"options": ["a",
 * "b"]` or left `schemaVersion` out asked a perfectly clear question. Refusing
 * it costs a turn and teaches the model to stop asking. Nothing is guessed
 * here: a form with two readings is passed on as it came and refused there.
 *
 * The check for secrets lives here too, shared by every text field a caller
 * fills in. A file path is not a secret: the questions are about code.
 *
 * @module jev-input
 */

const QUESTION_KINDS: Readonly<Record<string, 'choice' | 'score' | 'predicate'>> = {
  bool: 'predicate',
  boolean: 'predicate',
  noul: 'predicate',
  predicate: 'predicate',
  probability: 'predicate',
  'yes-no': 'predicate',
  'yes/no': 'predicate',
  yes_no: 'predicate',
  yesno: 'predicate',
  choice: 'choice',
  enum: 'choice',
  options: 'choice',
  select: 'choice',
  rating: 'score',
  scale: 'score',
  score: 'score',
}

/** Modes a model invents for a plain question. */
const QUESTION_MODES = new Set([
  ...Object.keys(QUESTION_KINDS),
  'ask',
  'custom',
  'decide',
  'decision',
  'explicit',
  'question',
  'questions',
])

const QUESTION_FIELDS = ['choices', 'options', 'levels', 'type', 'name', 'instructions'] as const

type Fields = Record<string, unknown>

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function firstText(record: Fields, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim() !== '') return value
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return undefined
}

/** Line breaks and tabs inside a one-line field. */
function oneLine(text: string): string {
  return text.replace(/[\r\n\t]+/g, ' ').trim()
}

function slug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_.-]+/g, '_')
    .replace(/^[^A-Za-z0-9]+|_+$/g, '')
    .slice(0, 64)
}

/** `"small"`, `{ name: "small" }` or `{ value: "small" }` as `{ [key]: "small", description? }`. */
function readOption(raw: unknown, key: string, aliases: readonly string[]): unknown {
  if (typeof raw === 'string' || typeof raw === 'number') return { [key]: String(raw) }
  if (!isFields(raw)) return raw
  const value = firstText(raw, [key, ...aliases])
  if (value === undefined) return raw
  const description = firstText(raw, ['description', 'details', 'reason', 'text'])
  return {
    [key]: value,
    ...(description === undefined || description === value
      ? {}
      : { description: oneLine(description) }),
  }
}

function readOptions(raw: unknown, key: string, aliases: readonly string[]): unknown {
  if (Array.isArray(raw)) return raw.map((item) => readOption(item, key, aliases))
  // `{ small: "one file", large: "many" }`
  if (isFields(raw) && Object.values(raw).every((text) => typeof text === 'string')) {
    return Object.entries(raw).map(([value, description]) => ({
      [key]: value,
      ...(description === '' ? {} : { description: oneLine(String(description)) }),
    }))
  }
  return raw
}

function isYesNo(raw: unknown): boolean {
  if (!Array.isArray(raw)) return false
  if (raw.length === 0) return true
  const values = raw.map((item) =>
    String(isFields(item) ? (item.value ?? item.label ?? '') : item).toLowerCase(),
  )
  return values.length === 2 && /^(yes,no|no,yes|true,false|false,true)$/.test(values.join())
}

function readQuestion(raw: unknown, index: number): unknown {
  if (typeof raw === 'string') {
    return { type: 'predicate', name: `question_${index + 1}`, instructions: raw }
  }
  if (!isFields(raw)) return raw
  const instructions = firstText(raw, ['instructions', 'question', 'prompt', 'text', 'description'])
  const choices = raw.choices ?? raw.options
  const levels = raw.levels ?? raw.scale
  const type =
    typeof raw.type === 'string'
      ? (QUESTION_KINDS[raw.type.toLowerCase()] ?? raw.type)
      : raw.type !== undefined
        ? raw.type
        : choices !== undefined
          ? 'choice'
          : levels !== undefined
            ? 'score'
            : 'predicate'
  const given = firstText(raw, ['name', 'id', 'key'])
  const name = given === undefined ? '' : slug(given)
  return {
    type,
    name: name === '' ? `question_${index + 1}` : name,
    ...(instructions === undefined ? {} : { instructions }),
    ...(type === 'choice'
      ? { choices: readOptions(choices, 'value', ['label', 'name', 'id']) }
      : type === 'score'
        ? { levels: readOptions(levels ?? choices, 'label', ['value', 'name', 'id']) }
        : {
            ...(choices === undefined || isYesNo(choices) ? {} : { choices }),
            ...(levels === undefined || isYesNo(levels) ? {} : { levels }),
          }),
  }
}

function readCandidate(raw: unknown): unknown {
  const option = readOption(raw, 'id', ['name', 'value', 'label'])
  if (!isFields(option) || typeof option.id !== 'string') return option
  const id = option.id
  // Ids travel as short tokens; a longer name stays readable in the description.
  const token = slug(id)
  if (token === id || token === '' || /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(id)) return option
  return { ...option, id: token, description: option.description ?? oneLine(id) }
}

function readClaim(raw: unknown, index: number): unknown {
  if (typeof raw === 'string') return { name: `claim_${index + 1}`, claim: oneLine(raw) }
  if (!isFields(raw)) return raw
  const claim = firstText(raw, ['claim', 'text', 'statement', 'description'])
  const name = slug(firstText(raw, ['name', 'id', 'key']) ?? '')
  return {
    name: name === '' ? `claim_${index + 1}` : name,
    ...(claim === undefined ? {} : { claim: oneLine(claim) }),
  }
}

/** The caller's input in the documented shape. Anything unclear is left as it came. */
export function normalizeJevInput(input: unknown): unknown {
  if (!isFields(input)) return input
  const {
    schemaVersion,
    mode: rawMode,
    state: rawState,
    context,
    question,
    questions: rawQuestions,
    ...rest
  } = input
  const asked = rawQuestions ?? question
  const invented = typeof rawMode === 'string' && QUESTION_MODES.has(rawMode.toLowerCase())
  // A choice among candidates, without a question of its own, is what `rank` answers.
  const ranked = invented && asked === undefined && Array.isArray(rest.candidates)
  const mode = ranked ? 'rank' : invented ? undefined : rawMode

  const state = rawState ?? context
  const out: Fields = {
    schemaVersion: schemaVersion === undefined || schemaVersion === '1' ? 1 : schemaVersion,
    ...(mode === undefined || mode === null ? {} : { mode }),
    ...(state === undefined
      ? {}
      : { state: isFields(state) || Array.isArray(state) ? JSON.stringify(state) : state }),
    ...rest,
  }

  if (asked !== undefined) {
    let list: readonly unknown[]
    if (Array.isArray(asked)) list = asked
    else if (typeof asked === 'string') {
      // One question written at the top level, with its fields beside it.
      const beside = Object.fromEntries(
        QUESTION_FIELDS.filter((key) => key in rest).map((key) => [key, rest[key]]),
      )
      for (const key of QUESTION_FIELDS) delete out[key]
      const kind =
        typeof rawMode === 'string' && rawMode.toLowerCase() in QUESTION_KINDS
          ? { type: rawMode }
          : {}
      list = [{ ...kind, ...beside, instructions: beside.instructions ?? asked }]
    } else list = [asked]
    out.questions = list.map(readQuestion)
  }
  if (Array.isArray(out.candidates)) out.candidates = out.candidates.map(readCandidate)
  if (typeof out.claims === 'string') out.claims = [out.claims]
  if (Array.isArray(out.claims)) out.claims = out.claims.map(readClaim)
  return out
}

/** Key material: PEM headers, AWS, SDK and Git tokens, key files, a login in an address. */
const KEY_MATERIAL: readonly RegExp[] = [
  /-----BEGIN/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/,
  /\b[a-z0-9._-]+\.(?:key|pem|p12|pfx|kdbx)\b/i,
  /:\/\/[^\s/:@]+:[^\s/@]+@/,
]

/**
 * Naming a concept is prose ("handles secrets without echoing them"); binding a
 * value to it ("password=hunter2") is a credential.
 */
const CREDENTIAL_ASSIGNMENT =
  /\b(?:password|passwd|secret|token|api[-_]?key|credential)s?\s*[:=]\s*\S+/i

/** Whether a text a caller wrote carries a secret. */
export function carriesSecret(text: string): boolean {
  return KEY_MATERIAL.some((pattern) => pattern.test(text)) || CREDENTIAL_ASSIGNMENT.test(text)
}

/** Whether a one-line field carries a secret or a control character (line breaks included). */
export function isUnsafeLine(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return carriesSecret(text)
}
