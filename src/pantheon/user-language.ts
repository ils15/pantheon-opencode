/**
 * The language the user chose in the Pantheon settings, for texts the server
 * writes for people: plans, approval windows, image notes.
 *
 * The choice (`auto`, `pt-BR` or `en`) lives in the same preferences file the
 * settings panel saves. `auto` follows the system, with English as fallback.
 *
 * @module user-language
 */

import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { resolveLanguage } from '../plugins/tui/src/settings-i18n.ts'

export type UserLanguage = 'pt-BR' | 'en'

type Env = Readonly<Record<string, string | undefined>>

const cache = new Map<string, { readonly mtimeMs: number; readonly preference: string }>()

function preferencesPath(env: Env): string {
  const absolute = (value: string | undefined): string | undefined =>
    value && isAbsolute(value) ? value : undefined
  const home = absolute(env.HOME) ?? absolute(env.USERPROFILE) ?? homedir()
  return join(absolute(env.XDG_CONFIG_HOME) ?? join(home, '.config'), 'pantheon', 'tui-prefs.json')
}

function savedPreference(env: Env): string {
  const path = preferencesPath(env)
  try {
    const { mtimeMs } = statSync(path)
    const cached = cache.get(path)
    if (cached?.mtimeMs === mtimeMs) return cached.preference
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { layout?: { language?: unknown } }
    const language = parsed.layout?.language
    const preference = typeof language === 'string' ? language : 'auto'
    cache.set(path, { mtimeMs, preference })
    return preference
  } catch {
    return 'auto'
  }
}

/** The language to write in now. Never throws. */
export function userLanguage(env: Env = process.env): UserLanguage {
  return resolveLanguage(savedPreference(env), { ...env })
}
