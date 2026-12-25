import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cellWidth,
  clipToCellWidth,
  resolveThemeIsLight,
  SIDEBAR_CONTENT_WIDTH,
} from '../src/plugins/tui/src/sidebar-width.ts'

test('SIDEBAR_CONTENT_WIDTH matches 32-col sidebar slot inner budget (28 cells)', () => {
  assert.equal(SIDEBAR_CONTENT_WIDTH, 28)
})

test('cellWidth counts ASCII, combining marks, CJK wide, and emoji accurately', () => {
  assert.equal(cellWidth('abc'), 3)
  assert.equal(cellWidth('e\u0301'), 1) // combining acute accent
  assert.equal(cellWidth('日本語'), 6) // 3 wide CJK chars = 6 cells
  assert.equal(cellWidth('🚀'), 2)
  assert.equal(cellWidth('▸ Plano:'), 8)
  assert.equal(cellWidth('↑ v2.11.1'), 9)
})

test('clipToCellWidth preserves short strings and clips wide glyphs cleanly', () => {
  assert.equal(clipToCellWidth('short', 10), 'short')
  assert.equal(clipToCellWidth('', 10), '')
  assert.equal(clipToCellWidth('hello', 0), '')

  const clippedAscii = clipToCellWidth('↑ v2.11.1 disponível · /pantheon-settings', 28)
  assert.ok(cellWidth(clippedAscii) <= 28, `expected <= 28 cells, got ${cellWidth(clippedAscii)}`)
  assert.ok(clippedAscii.endsWith('…'))

  const clippedCjk = clipToCellWidth('日本語テスト文字列', 7)
  assert.ok(cellWidth(clippedCjk) <= 7, `expected <= 7 cells, got ${cellWidth(clippedCjk)}`)
  assert.equal(clippedCjk, '日本語…')

  const clippedEmoji = clipToCellWidth('🚀🔥✨🌟', 5)
  assert.ok(cellWidth(clippedEmoji) <= 5, `expected <= 5 cells, got ${cellWidth(clippedEmoji)}`)
  assert.equal(clippedEmoji, '🚀🔥…')
})

test('resolveThemeIsLight honors tui.theme.mode over host themeMode', () => {
  assert.equal(resolveThemeIsLight('light', false), true)
  assert.equal(resolveThemeIsLight('light', true), true)
  assert.equal(resolveThemeIsLight('dark', true), false)
  assert.equal(resolveThemeIsLight('dark', false), false)
  assert.equal(resolveThemeIsLight('auto', true), true)
  assert.equal(resolveThemeIsLight('auto', false), false)
  assert.equal(resolveThemeIsLight(undefined, true), true)
  assert.equal(resolveThemeIsLight(undefined, false), false)
})
