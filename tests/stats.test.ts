import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultStrainSort, historyStats, nextStrainSort, sortStrains } from '../src/stats'
import type { Session } from '../src/types'

function session(id: string, name: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    date: '2026-09-11',
    strain: { name, type: 'hybrid' },
    grams: 0.125,
    startedAt: 1_000,
    endedAt: 1_600,
    puffs: [],
    ...overrides,
  }
}

test('empty history has zero totals and no strains', () => {
  assert.deepEqual(historyStats([]), {
    total: { sessions: 0, puffs: 0, durationMs: 0, grams: 0, positive: 0, negative: 0, notes: 0 },
    strains: [],
  })
})

test('totals use elapsed session time, unrounded grams and the remaining puff count', () => {
  const sessions = [
    session('1', '  Blue   Dream ', {
      lastPuff: 12,
      puffs: [
        { n: 2, startedAt: 1_100, endedAt: 1_200, events: [] },
        { n: 9, startedAt: 1_300, endedAt: 1_400, events: [] },
      ],
    }),
    session('2', 'Amber', { grams: 0.5, endedAt: 63_000 }),
    session('3', 'BLUE dream'),
  ]
  const before = structuredClone(sessions)
  assert.deepEqual(historyStats(sessions), {
    total: { sessions: 3, puffs: 2, durationMs: 63_200, grams: 0.75, positive: 0, negative: 0, notes: 0 },
    strains: [
      { name: 'Blue Dream', sessions: 2, puffs: 2, durationMs: 1_200, grams: 0.25, positive: 0, negative: 0, notes: 0 },
      { name: 'Amber', sessions: 1, puffs: 0, durationMs: 62_000, grams: 0.5, positive: 0, negative: 0, notes: 0 },
    ],
  })
  assert.deepEqual(sessions, before)
})

test('saved sessions with missing or reversed end times contribute zero time and keep their other totals', () => {
  const stats = historyStats([
    session('1', ' ', { endedAt: undefined, puffs: [{ n: 1, startedAt: 1_000, events: [] }] }),
    session('2', '', { endedAt: 900 }),
  ])
  assert.deepEqual(stats.total, {
    sessions: 2,
    puffs: 1,
    durationMs: 0,
    grams: 0.25,
    positive: 0,
    negative: 0,
    notes: 0,
  })
  assert.deepEqual(stats.strains, [{ name: 'Unknown strain', ...stats.total }])
})

test('default sorting puts frequent strains first without changing the order of the groups', () => {
  const { strains } = historyStats([
    session('1', 'Zebra'),
    session('2', 'Amber'),
    session('3', 'Blue'),
    session('4', 'Blue'),
  ])
  assert.deepEqual(
    strains.map(s => s.name),
    ['Zebra', 'Amber', 'Blue'],
  )
  const before = structuredClone(strains)
  const sorted = sortStrains(strains, defaultStrainSort)
  assert.deepEqual(
    sorted.map(s => s.name),
    ['Blue', 'Amber', 'Zebra'],
  )
  assert.deepEqual(strains, before)
  const reversed = nextStrainSort(defaultStrainSort, 'sessions')
  assert.deepEqual(
    sortStrains(strains, reversed).map(s => s.name),
    ['Amber', 'Zebra', 'Blue'],
  )
})

const rows = [
  { name: 'amber', sessions: 1, puffs: 12, grams: 0.125, durationMs: 62_000, positive: 10, negative: 2, notes: 2 },
  { name: 'Blue', sessions: 2, puffs: 2, grams: 10.01, durationMs: 59_999, positive: 2, negative: 10, notes: 0 },
  { name: 'Zebra', sessions: 10, puffs: 3, grams: 2.01, durationMs: 62_001, positive: 0, negative: 1, notes: 10 },
]

for (const [key, expected] of [
  ['name', ['amber', 'Blue', 'Zebra']],
  ['sessions', ['Zebra', 'Blue', 'amber']],
  ['puffs', ['amber', 'Zebra', 'Blue']],
  ['grams', ['Blue', 'Zebra', 'amber']],
  ['durationMs', ['Zebra', 'amber', 'Blue']],
  ['positive', ['amber', 'Blue', 'Zebra']],
  ['negative', ['Blue', 'amber', 'Zebra']],
  ['notes', ['Zebra', 'amber', 'Blue']],
] as const) {
  test(`selecting ${key} orders by its raw values and selecting it again reverses the order`, () => {
    const previous = key === 'sessions' ? nextStrainSort(defaultStrainSort, 'name') : defaultStrainSort
    const first = nextStrainSort(previous, key)
    assert.deepEqual(
      sortStrains(rows, first).map(s => s.name),
      expected,
    )
    const reversed = nextStrainSort(first, key)
    assert.deepEqual(
      sortStrains(rows, reversed).map(s => s.name),
      [...expected].reverse(),
    )
  })
}

test('strain totals match picker grouping and keep the latest spelling', () => {
  const { strains } = historyStats([
    session('1', 'Garden Blend'),
    session('2', 'GARDEN-BLEND'),
    session('3', 'Été 🌿'),
    session('4', 'E\u0301te\u0301 🌿'),
  ])
  assert.equal(strains.length, 2)
  assert.deepEqual(
    new Map(strains.map(s => [s.name, s.sessions])),
    new Map([
      ['Garden Blend', 2],
      ['Été 🌿', 2],
    ]),
  )
})

test('each note event counts once per strain and overall, including grouped, repeated and multiline notes', () => {
  const { total, strains } = historyStats([
    session('1', 'Amber', {
      puffs: [
        {
          n: 1,
          startedAt: 1_000,
          events: [
            { id: '1', groupId: 'a', at: 1_100, kind: 'mood', emoji: '😄', label: 'Happy' },
            { id: '2', groupId: 'a', at: 1_100, kind: 'note', text: 'Same' },
            { id: '3', groupId: 'a', at: 1_100, kind: 'note', text: 'Same' },
          ],
        },
      ],
    }),
    session('2', 'AMBER', {
      puffs: [
        { n: 1, startedAt: 1_000, events: [{ id: '4', at: 1_200, kind: 'note', text: 'First line\nSecond line' }] },
      ],
    }),
    session('3', 'Blue', {
      puffs: [{ n: 1, startedAt: 1_000, events: [{ id: '5', at: 1_300, kind: 'note', text: 'Anxious' }] }],
    }),
    session('4', 'Zebra'),
  ])
  assert.equal(total.notes, 4)
  assert.deepEqual(
    strains.map(s => [s.name, s.notes]),
    [
      ['Amber', 3],
      ['Blue', 1],
      ['Zebra', 0],
    ],
  )
  assert.equal(total.positive, 1)
  assert.equal(total.negative, 0)
})

test('each mood tap counts by label, including repeats and legacy labels, but notes and unknowns do not', () => {
  const { total, strains } = historyStats([
    session('1', 'Amber', {
      puffs: [
        {
          n: 1,
          startedAt: 1_000,
          events: [
            { id: '1', groupId: 'a', at: 1_100, kind: 'mood', emoji: '😄', label: 'Happy' },
            { id: '2', groupId: 'a', at: 1_100, kind: 'mood', emoji: '😄', label: 'Happy' },
            { id: '3', at: 1_200, kind: 'mood', emoji: '😄', label: 'Unknown' },
            { id: '4', at: 1_200, kind: 'note', text: 'Anxious' },
          ],
        },
        { n: 2, startedAt: 1_300, events: [{ id: '5', at: 1_400, kind: 'mood', emoji: '😰', label: 'Anxious' }] },
      ],
    }),
    session('2', 'Zebra', {
      puffs: [
        {
          n: 1,
          startedAt: 1_000,
          events: [
            { id: '6', at: 1_100, kind: 'mood', emoji: '😶', label: 'Withdrawn' },
            { id: '7', at: 1_200, kind: 'mood', emoji: '💭', label: 'Forgetfulness' },
            { id: '8', at: 1_300, kind: 'mood', emoji: '💭', label: 'Forgetfull' },
            { id: '9', at: 1_400, kind: 'mood', emoji: '🥀', label: 'Impotence' },
          ],
        },
      ],
    }),
  ])
  assert.equal(total.positive, 2)
  assert.equal(total.negative, 5)
  assert.deepEqual(
    strains.map(s => [s.name, s.positive, s.negative]),
    [
      ['Amber', 2, 1],
      ['Zebra', 0, 4],
    ],
  )
})
