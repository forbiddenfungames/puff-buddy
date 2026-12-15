import assert from 'node:assert/strict'
import { test } from 'node:test'
import { endTimeError, firstPuffAt, isLongSession, latestActivityAt, localDateTime } from '../src/sessionTiming'
import type { Session } from '../src/types'

const first = new Date(2026, 8, 11, 23, 15).getTime()
const session = (): Session => ({
  id: 'forgotten',
  date: '2026-09-11',
  strain: { name: 'Test', type: 'hybrid' },
  grams: 0.5,
  startedAt: first,
  puffs: [{ n: 1, startedAt: first, events: [] }],
})

test('reminder starts at two hours since the first puff, even with a recent puff', () => {
  const s = session()
  assert.equal(isLongSession(s, first + 2 * 60 * 60 * 1000 - 1), false)
  s.puffs.push({ n: 2, startedAt: first + 110 * 60 * 1000, events: [] })
  assert.equal(isLongSession(s, first + 2 * 60 * 60 * 1000), true)
  assert.equal(isLongSession(s, first + 24 * 60 * 60 * 1000), true)
})

test('a resumed session with removed puffs uses its first remaining puff', () => {
  const s = session()
  s.puffs = [{ n: 4, startedAt: first + 3 * 60 * 60 * 1000, events: [] }]
  assert.equal(firstPuffAt(s), s.puffs[0].startedAt)
  assert.equal(isLongSession(s, s.puffs[0].startedAt + 60 * 1000), false)
})

test('end bounds preserve all recorded activity, including a later note on an earlier puff', () => {
  const s = session()
  s.puffs[0].endedAt = first + 10_000
  s.puffs[0].events.push({ id: 'note', at: first + 50_999, kind: 'note', text: 'Late note' })
  s.puffs.push({
    n: 3,
    startedAt: first + 20_000,
    events: [{ id: 'mood', at: first + 40_000, kind: 'mood', emoji: '🙂', label: 'Happy' }],
  })
  assert.equal(latestActivityAt(s), first + 50_999)
  assert.match(endTimeError(first + 50_000, latestActivityAt(s), first + 60_000), /last puff, mood or note/)
  assert.equal(endTimeError(first + 50_999, latestActivityAt(s), first + 60_000), '')
  assert.equal(endTimeError(first + 60_000, latestActivityAt(s), first + 60_000), '')
})

test('invalid and future end times are rejected', () => {
  for (const value of [NaN, Infinity, -Infinity]) assert.match(endTimeError(value, first, first + 1_000), /valid/)
  assert.match(endTimeError(first + 1_001, first, first + 1_000), /future/)
  assert.match(endTimeError(first - 1, first, first + 1_000), /last puff/)
})

test('local end date and time round-trip across midnight without using the session date', () => {
  const nextDay = new Date(2026, 8, 12, 1, 5, 6).getTime()
  assert.equal(localDateTime(first), '2026-09-11T23:15:00')
  assert.equal(localDateTime(nextDay), '2026-09-12T01:05:06')
  assert.equal(new Date(localDateTime(nextDay)).getTime(), nextDay)
  assert.equal(endTimeError(nextDay, first, nextDay + 1_000), '')
})
