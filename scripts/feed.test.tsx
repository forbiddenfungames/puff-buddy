import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Feed, groupEvents } from '../src/components/Feed'
import type { PuffEvent } from '../src/types'

const mood = (id: string, at: number, emoji = '😊', label = 'Happy'): PuffEvent => ({ id, at, kind: 'mood', emoji, label })
const note = (id: string, at: number, text: string): PuffEvent => ({ id, at, kind: 'note', text })

test('groups different moods and counts repeats within a minute without modifying events', () => {
  const events = [mood('a', 1000), mood('b', 20000, '😌', 'Relaxed'), mood('c', 61000)]
  const original = structuredClone(events)
  const rows = groupEvents(events)
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].moods, [
    { emoji: '😊', label: 'Happy', count: 2 },
    { emoji: '😌', label: 'Relaxed', count: 1 },
  ])
  assert.deepEqual(rows[0].ids, ['a', 'b', 'c'])
  assert.equal(rows[0].at, 1000)
  assert.deepEqual(events, original)
})

test('the minute starts at the first entry, even when later taps are close together', () => {
  const rows = groupEvents([mood('a', 1000), mood('b', 60000), mood('c', 61001)])
  assert.deepEqual(rows.map(r => r.ids), [['a', 'b'], ['c']])
})

test('consecutive notes preserve lines and split after a minute or an intervening mood', () => {
  const rows = groupEvents([
    note('a', 0, 'First\nline'), note('b', 60000, 'Second'), note('c', 60001, 'Third'),
    mood('d', 60002), note('e', 60003, 'Fourth'), mood('f', 60004),
  ])
  assert.deepEqual(rows.map(r => r.ids), [['a', 'b'], ['c'], ['d'], ['e'], ['f']])
  assert.equal(rows[0].text, 'First\nline\nSecond')
  assert.deepEqual(groupEvents([]), [])
})

test('feed renders grouped mood tags and multiline notes in newest row order', () => {
  const html = renderToStaticMarkup(createElement(Feed, {
    events: [mood('a', 0), mood('b', 1, '😌', 'Relaxed'), mood('c', 2), note('d', 3, 'First'), note('e', 4, 'Second')],
    since: 0, emptyText: 'Empty', onRemove: () => {},
  }))
  assert.equal((html.match(/<li /g) ?? []).length, 2)
  assert.match(html, /feed-moods/)
  assert.match(html, /×2/)
  assert.match(html, /First\nSecond/)
  assert.match(html, /Remove grouped notes/)
  assert.match(html, /Remove Happy, Relaxed/)
  assert.ok(html.indexOf('First') < html.indexOf('feed-moods'))
})
