import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Feed, groupEvents } from '../src/components/Feed'
import type { PuffEvent } from '../src/types'

const mood = (id: string, at: number, emoji = '😊', label = 'Happy'): PuffEvent => ({
  id,
  at,
  kind: 'mood',
  emoji,
  label,
})
const note = (id: string, at: number, text: string): PuffEvent => ({ id, at, kind: 'note', text })

test('groups emotions from one popup without modifying events', () => {
  const events = [mood('a', 1000), mood('b', 20000, '😌', 'Relaxed'), mood('c', 61000)].map(e => ({
    ...e,
    groupId: 'popup-1',
  }))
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

test('ungrouped emotions never merge by time', () => {
  const rows = groupEvents([mood('a', 1000), mood('b', 60000), mood('c', 61001)])
  assert.deepEqual(
    rows.map(r => r.ids),
    [['a'], ['b'], ['c']],
  )
})

test('only consecutive main-screen notes merge within a minute', () => {
  const rows = groupEvents([
    note('a', 0, 'First\nline'),
    note('b', 60000, 'Second'),
    note('c', 60001, 'Third'),
    mood('d', 60002),
    note('e', 60003, 'Fourth'),
    mood('f', 60004),
  ])
  assert.deepEqual(
    rows.map(r => r.ids),
    [['a', 'b'], ['c'], ['d'], ['e'], ['f']],
  )
  assert.equal(rows[0].text, 'First\nline\nSecond')
  assert.deepEqual(groupEvents([]), [])
})

test('feed renders grouped mood tags and multiline notes in newest row order', () => {
  const html = renderToStaticMarkup(
    createElement(Feed, {
      events: [
        mood('a', 0),
        mood('b', 1, '😌', 'Relaxed'),
        mood('c', 2),
        note('d', 3, 'First'),
        note('e', 4, 'Second'),
      ].map(e => ({ ...e, groupId: 'popup-1' })),
      since: 0,
      emptyText: 'Empty',
      onRemove: () => {},
    }),
  )
  assert.equal((html.match(/<li /g) ?? []).length, 1)
  assert.match(html, /feed-moods/)
  assert.match(html, /×2/)
  assert.match(html, /First\nSecond/)
  assert.match(html, /Remove Happy, Relaxed and note/)
  assert.ok(html.indexOf('feed-moods') < html.indexOf('First'))
})

test('separate popup notes remain separate even with identical timestamps', () => {
  const rows = groupEvents([
    { ...mood('a', 1000), groupId: 'one' },
    { ...note('b', 1000, 'First popup'), groupId: 'one' },
    { ...mood('c', 1000), groupId: 'two' },
    { ...note('d', 1000, 'Second popup'), groupId: 'two' },
    { ...note('e', 1000, 'Text-only popup'), groupId: 'three' },
    note('f', 1000, 'Main screen'),
    note('g', 1001, 'Follow-up'),
  ])
  assert.deepEqual(
    rows.map(r => r.ids),
    [['a', 'b'], ['c', 'd'], ['e'], ['f', 'g']],
  )
})

test('popup note identity survives cloud reordering of simultaneous events', () => {
  const events = [
    { ...mood('z', 1000), groupId: 'submission' },
    { ...mood('b', 1000, '😌', 'Relaxed'), groupId: 'submission' },
    { ...note('a', 1000, 'Feeling better'), groupId: 'submission' },
  ]
  const immediate = groupEvents(events)[0]
  const synced = groupEvents([...events].sort((a, b) => a.id.localeCompare(b.id)))[0]
  assert.equal(immediate.key, synced.key)
  assert.deepEqual(immediate.moods, synced.moods)
  assert.equal(immediate.text, synced.text)
})
