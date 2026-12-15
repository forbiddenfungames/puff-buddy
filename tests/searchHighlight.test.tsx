import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { SearchHighlight } from '../src/components/SearchHighlight'
import { searchTerms } from '../src/historySearch'

const highlight = (text: string, query: string) =>
  renderToStaticMarkup(<SearchHighlight text={text} terms={searchTerms(query)} />)

test('highlights every accent-insensitive occurrence with its original spelling', () => {
  assert.equal(highlight('Café and CAFE\u0301', 'cafe'), '<mark>Café</mark> and <mark>CAFE\u0301</mark>')
  assert.equal(highlight('ΟΣ', 'ος'), '<mark>ΟΣ</mark>')
})

test('preserves the full displayed grapheme when only part of it matches', () => {
  assert.equal(
    highlight('🗣️ 👩🏽‍💻 ☀︎ ready', '🗣 👩 ☀️ ready'),
    '<mark>🗣️</mark> <mark>👩🏽‍💻</mark> <mark>☀︎</mark> <mark>ready</mark>',
  )
})

test('highlights after a standalone mark that search normalization removes', () => {
  assert.equal(highlight('a\u102b blue', 'blue'), 'a\u102b <mark>blue</mark>')
})

test('highlights all original graphemes that compose into a matching letter', () => {
  assert.equal(highlight('\u1100\uFE0F\u1161!', '가'), '<mark>\u1100\uFE0F\u1161</mark>!')
})

test('treats punctuation in query terms literally', () => {
  assert.equal(
    highlight('Use ([x].*) twice: ([x].*)', '([x].*)'),
    'Use <mark>([x].*)</mark> twice: <mark>([x].*)</mark>',
  )
})

test('merges overlapping matches without discarding either span', () => {
  assert.equal(highlight('bananana', 'ana nan'), 'b<mark>ananana</mark>')
})

test('matches quantities across whitespace while preserving the original text', () => {
  assert.equal(highlight('  3\n\t NOTES  ', '3 notes'), '  <mark>3\n\t NOTES</mark>  ')
})

test('matches both grams formats as whole quantities', () => {
  const text = '0.1 g · 11g · 1 g · 1g · 1 grams'
  for (const query of ['1g', '1 g']) {
    assert.equal(highlight(text, query), '0.1 g · 11g · <mark>1 g</mark> · <mark>1g</mark> · 1 grams')
  }
})

test('counts never highlight digits inside other counts', () => {
  assert.equal(
    highlight('Puff 12 · Puff 2 · 12 puffs · 2 Puffs · ×12 · ×2', 'puff 2 2 puffs ×2'),
    'Puff 12 · <mark>Puff 2</mark> · 12 puffs · <mark>2 Puffs</mark> · ×12 · <mark>×2</mark>',
  )
})

test('returns the original text without marks or wrapper when no term matches', () => {
  assert.equal(SearchHighlight({ text: ' CAFE\u0301\n' }), ' CAFE\u0301\n')
  assert.equal(highlight(' CAFE\u0301\n', 'missing'), ' CAFE\u0301\n')
})
