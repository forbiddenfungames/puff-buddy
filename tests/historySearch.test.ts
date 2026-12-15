import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commitHistorySearch, matchSession, searchHistory, searchTerms, sessionSearchIndex } from '../src/historySearch'
import type { Session } from '../src/types'

const start = new Date(2026, 8, 12, 14, 20).getTime()
const session: Session = {
  id: 'hidden-session-id',
  date: '2026-09-12',
  strain: { name: 'Crème Brûlée', type: 'hybrid' },
  grams: 0.4,
  startedAt: start,
  endedAt: start + 7 * 60_000,
  lastPuff: 731,
  puffs: [
    {
      n: 17,
      startedAt: start,
      endedAt: start + 43_000,
      events: [
        { id: 'hidden-event-id', at: start + 10_000, kind: 'mood', emoji: '🗣️', label: 'Talkative' },
        { id: 'another-id', at: start + 20_000, kind: 'mood', emoji: '🗣️', label: 'Talkative' },
        { id: 'note-id', groupId: 'hidden-group-id', at: start + 23_000, kind: 'note', text: 'Evening walk' },
      ],
    },
    {
      n: 731,
      startedAt: start + 5 * 60_000,
      events: [
        { id: 'imported-mood', at: start + 6 * 60_000, kind: 'mood', emoji: '🗣️', label: 'Chatty' },
        { id: 'another-note', at: start + 6 * 60_000, kind: 'note', text: 'Açaí\nSmoothie' },
      ],
    },
  ],
}

test('Enter moves the whole search into one filter and keeps selected emotions', () => {
  const emotions = [{ label: 'Talkative', emoji: '🗣️' }]
  const first = commitHistorySearch({ query: '  Crème   Brûlée ', filters: [], emotions })
  assert.deepEqual(first, { query: '', filters: ['Crème Brûlée'], emotions })
  assert.deepEqual(commitHistorySearch({ ...first, query: '2 puffs' }), {
    query: '',
    filters: ['Crème Brûlée', '2 puffs'],
    emotions,
  })
  for (const query of ['   ', '', 'CREME BRULEE']) {
    assert.deepEqual(commitHistorySearch({ ...first, query }), first)
  }
})

test('emotion suggestions keep distinct recorded labels even when they share an emoji', () => {
  const talkativeOnly = { ...session, id: 'one', puffs: session.puffs.slice(0, 1) }
  const index = new Map([session, talkativeOnly].map(s => [s, sessionSearchIndex(s)]))
  const { emotionSuggestions } = searchHistory(index, [], searchTerms('🗣'), [])
  assert.deepEqual(
    emotionSuggestions.map(m => m.label),
    ['Talkative', 'Chatty'],
  )
  const selected = searchHistory(index, [], searchTerms('🗣'), [emotionSuggestions[1]])
  assert.deepEqual([...selected.matches.keys()], [session])
  assert.deepEqual(
    selected.emotionSuggestions.map(m => m.label),
    ['Talkative'],
  )
})

test('matches session metadata in displayed and compact formats', () => {
  const index = sessionSearchIndex(session)
  const date = new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(start))
  for (const query of ['Creme BRULEE', 'HYBRID', date, '2026-09-12', '14:20', '14:27', '7m', '0.4 g', '0.4g']) {
    assert.ok(matchSession(index, searchTerms(query)) !== null, `Expected a match for ${query}`)
  }
})

test('matches details from each puff including saved mood labels and multiline notes', () => {
  const index = sessionSearchIndex(session)
  assert.ok(matchSession(index, searchTerms('puff 2')))
  assert.ok(matchSession(index, searchTerms('2 puffs')))
  assert.ok(matchSession(index, searchTerms('2 notes')))
  for (const query of [
    'TALKATIVE 🗣',
    'Chatty ×3',
    '14:25 43s',
    '14:26 +1:00',
    'evening walk',
    'hybrid   SMOOTHIE  acai',
  ]) {
    assert.ok(matchSession(index, searchTerms(query)) !== null, `Expected a match for ${query}`)
  }
  assert.equal(matchSession(index, searchTerms('smoothie headache')), null)
  assert.equal(matchSession(index, searchTerms('puff 3')), null)
  assert.equal(matchSession(index, searchTerms('3 puffs')), null)
})

test('supports empty queries and incomplete sessions without indexing storage identities', () => {
  assert.deepEqual(searchTerms(' \n\t '), [])
  assert.deepEqual(searchTerms(''), [])
  const active = { ...session, endedAt: undefined }
  const saved = structuredClone(active)
  const index = sessionSearchIndex(active)
  assert.ok(matchSession(index, searchTerms('active session')))
  assert.ok(matchSession(index, searchTerms('smoothie')))
  for (const value of ['14:27', 'hidden-session-id', 'hidden-event-id', 'hidden-group-id', '731']) {
    assert.equal(matchSession(index, searchTerms(value)), null)
  }
  assert.deepEqual(active, saved)
  assert.ok(matchSession(sessionSearchIndex({ ...active, puffs: [] }), searchTerms('0 puffs')))
})

test('quantities and counts do not match the final digits of larger or fractional values', () => {
  const index = sessionSearchIndex({ ...session, grams: 0.1, puffs: Array(12).fill(session.puffs[0]) })
  for (const query of ['1 g', '1g', '2 puffs', '2 notes', '×2']) {
    assert.equal(matchSession(index, searchTerms(query)), null, query)
  }
  for (const query of ['0.1 g', '0.1g', '12 puffs', '12 notes', '×24']) {
    assert.ok(matchSession(index, searchTerms(query)), query)
  }
})
