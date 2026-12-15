import assert from 'node:assert/strict'
import { test } from 'node:test'
import { layoutTimeline } from '../src/sessionTimeline'
import type { Session } from '../src/types'

const sample: Session = {
  id: 'sample',
  date: '2026-12-07',
  strain: { name: 'Sample', type: 'hybrid' },
  grams: 1,
  startedAt: 1000,
  endedAt: 101000,
  puffs: [
    {
      n: 3,
      startedAt: 1000,
      events: [
        { id: 'same', at: 11000, kind: 'mood', emoji: '😄', label: 'Happy' },
        { id: 'n', at: 11000, kind: 'note', text: 'Same time' },
        { id: 'm', at: 17000, kind: 'mood', emoji: '😌', label: 'Relaxed' },
      ],
    },
    { n: 6, startedAt: 26000, events: [{ id: 'same', at: 76000, kind: 'note', text: 'Late note' }] },
    { n: 7, startedAt: 81000, events: [] },
  ],
}

test('puffs and individual events use the same elapsed time scale with display numbers', () => {
  const original = structuredClone(sample)
  const { marks } = layoutTimeline(sample, 500, 201000)
  assert.deepEqual(
    marks.filter(m => !m.event).map(m => [m.puff, m.position]),
    [
      [1, 0],
      [2, 0.25],
      [3, 0.8],
    ],
  )
  assert.deepEqual(
    marks.filter(m => m.event).map(m => [m.event?.kind, m.position]),
    [
      ['mood', 0.1],
      ['note', 0.1],
      ['mood', 0.16],
      ['note', 0.75],
    ],
  )
  assert.equal(new Set(marks.map(m => m.key)).size, marks.length)
  assert.deepEqual(sample, original)
})

test('nearby marks stack vertically at their true times and can share a row after resizing', () => {
  const narrow = layoutTimeline(sample, 250, 201000)
  const wide = layoutTimeline(sample, 550, 201000)
  assert.deepEqual(
    narrow.marks.filter(m => m.event).map(m => m.row),
    [0, 1, 2, 0],
  )
  assert.deepEqual(
    wide.marks.filter(m => m.event).map(m => m.row),
    [0, 1, 0, 0],
  )
  assert.equal(narrow.eventRows, 3)
  assert.equal(wide.eventRows, 2)
  assert.equal(wide.puffRows, 1)
})

test('an active session ends at now, while zero duration and empty sessions stay well-defined', () => {
  const live = layoutTimeline({ ...sample, endedAt: undefined }, 500, 201000)
  assert.equal(live.marks.find(m => m.puff === 2 && !m.event)?.position, 0.125)
  const instant = layoutTimeline(
    {
      ...sample,
      endedAt: sample.startedAt,
      puffs: sample.puffs.map(p => ({ ...p, startedAt: sample.startedAt, events: [] })),
    },
    300,
    201000,
  )
  assert.ok(instant.marks.every(m => Number.isFinite(m.position) && m.position >= 0 && m.position <= 1))
  assert.equal(instant.puffRows, 3)
  assert.deepEqual(layoutTimeline({ ...sample, puffs: [] }, 400, 201000).marks, [])
})

test('outlying records extend the scale, while an unrepresentable date cannot distort it', () => {
  const input = structuredClone(sample)
  input.startedAt = 26000
  input.endedAt = 26000
  input.puffs[2].events.push({ kind: 'mood', id: 'late', at: 101000, emoji: '🥱', label: 'Tired' })
  input.puffs[2].events.push({ kind: 'note', id: 'bad', at: 1e20, text: 'Invalid timestamp' })
  const { marks } = layoutTimeline(input, 350, 201000)
  assert.deepEqual(
    marks.filter(m => !m.event).map(m => m.position),
    [0, 0.25, 0.8],
  )
  assert.equal(marks.find(m => m.event?.id === 'late')?.position, 1)
})

test('two imported events sharing an ID within one puff can be selected independently', () => {
  const input = structuredClone(sample)
  input.puffs[0].events[1].id = input.puffs[0].events[0].id
  const { marks } = layoutTimeline(input, 350, 201000)
  assert.equal(new Set(marks.map(mark => mark.key)).size, marks.length)
})

test('each emoji and notes group independently for one minute from the first occurrence', () => {
  const input = structuredClone(sample)
  input.puffs[1].events.push(
    { id: 'c', at: 71001, kind: 'mood', emoji: '😄', label: 'Happy' },
    { id: 'b', at: 71000, kind: 'mood', emoji: '😄', label: 'Happy' },
    { id: 'a', at: 45000, kind: 'mood', emoji: '😄', label: 'Happy' },
    { id: 'f', at: 45000, kind: 'note', text: 'Another note' },
  )
  const original = structuredClone(input)
  const { marks } = layoutTimeline(input, 380, 201000)
  const groups = marks.filter(m => m.event)
  assert.deepEqual(
    groups.map(m => [m.event?.id, m.members.length]),
    [
      ['same', 3],
      ['n', 2],
      ['m', 1],
      ['c', 1],
      ['same', 1],
    ],
  )
  assert.equal(groups[0].position, 0.1)
  assert.deepEqual(
    groups[0].members.map(m => [m.puff, m.at]),
    [
      [1, 11000],
      [2, 45000],
      [2, 71000],
    ],
  )
  assert.deepEqual(
    groups[1].members.map(m => m.event?.id),
    ['n', 'f'],
  )
  assert.deepEqual(input, original)
})

test('wide counted markers reserve room for their full badges without moving along the axis', () => {
  const input = structuredClone(sample)
  const events = input.puffs[0].events
  events.push(...Array.from({ length: 12 }, (_, i) => ({ ...events[0], id: 'extra-' + i })))
  const { marks } = layoutTimeline(input, 550, 201000)
  const [happy, note, relaxed] = marks.filter(m => m.event)
  assert.ok(happy.width > note.width)
  assert.equal(happy.position, 0.1)
  assert.equal(relaxed.position, 0.16)
  assert.notEqual(happy.row, relaxed.row)
})
