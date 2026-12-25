/** The server writes in the language saved by the settings panel. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { userLanguage } from '../../src/pantheon/user-language.ts'

test('the saved choice wins, `auto` follows the locale, and a broken file is ignored', () => {
  const config = mkdtempSync(join(tmpdir(), 'pantheon-language-'))
  try {
    const path = join(config, 'pantheon', 'tui-prefs.json')
    const env = (extra: Record<string, string>) => ({ XDG_CONFIG_HOME: config, ...extra })
    let second = 1
    const save = (content: string) => {
      writeFileSync(path, content)
      utimesSync(path, second, second++)
    }
    const portuguese = env({ LANG: 'pt_BR.UTF-8' })

    assert.equal(userLanguage(portuguese), 'pt-BR', 'no file: follow the locale')
    mkdirSync(join(config, 'pantheon'))
    save(JSON.stringify({ layout: { language: 'en' } }))
    assert.equal(userLanguage(portuguese), 'en')
    save(JSON.stringify({ layout: { language: 'pt-BR' } }))
    assert.equal(userLanguage(env({ LANG: 'en_US.UTF-8' })), 'pt-BR')
    save(JSON.stringify({ layout: { language: 'auto' } }))
    assert.equal(userLanguage(portuguese), 'pt-BR')
    save('{ not json')
    assert.equal(userLanguage(portuguese), 'pt-BR')
  } finally {
    rmSync(config, { recursive: true, force: true })
  }
})
