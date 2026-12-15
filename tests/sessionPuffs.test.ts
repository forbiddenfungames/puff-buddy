import assert from 'node:assert/strict'
import { test } from 'node:test'
import { discardSessionPuff, lastPuffNumber } from '../src/sessionPuffs'
import { exportJSON, parseImport } from '../src/dataio'
import type { Session } from '../src/types'

const session = (): Session => ({
  id: 'active',
  date: '2026-09-12',
  strain: { name: 'Test', type: 'hybrid' },
  grams: 0.5,
  startedAt: 1000,
  puffs: [1, 2, 3].map(n => ({
    n,
    startedAt: n * 1000,
    ...(n < 3 ? { endedAt: (n + 1) * 1000 } : {}),
    events: [{ id: `note-${n}`, at: n * 1000 + 100, kind: 'note', text: `Puff ${n}` }],
  })),
})

test('discarding a selected earlier puff preserves the current puff and other activity', () => {
  const original = session()
  const updated = discardSessionPuff(original, 2)
  assert.deepEqual(
    updated.puffs.map(p => p.n),
    [1, 3],
  )
  assert.deepEqual(updated.puffs, [original.puffs[0], original.puffs[2]])
  assert.equal(updated.id, original.id)
  assert.equal(updated.startedAt, original.startedAt)
  assert.equal(updated.endedAt, undefined)
  assert.equal(original.puffs.length, 3)
})

test('discarding the current puff reopens the last remaining puff with its original notes and start', () => {
  const original = session()
  const updated = discardSessionPuff(discardSessionPuff(original, 2), 3)
  assert.deepEqual(updated.puffs, [{ ...original.puffs[0], endedAt: undefined }])
  assert.equal(original.puffs[0].endedAt, 2000)
  assert.equal(lastPuffNumber(updated) + 1, 4)
})

test('the last puff, missing puffs and finished sessions cannot be discarded', () => {
  const original = session()
  const only = discardSessionPuff(discardSessionPuff(original, 3), 2)
  assert.throws(() => discardSessionPuff(only, 1), /at least one puff/)
  assert.throws(() => discardSessionPuff(only, 3), /already been discarded/)
  assert.throws(() => discardSessionPuff({ ...original, endedAt: 4000 }, 1), /ended/)
  assert.deepEqual(
    only.puffs.map(p => p.n),
    [1],
  )
})

test('backup round trips preserve discarded identities and reject invalid allocation counters', () => {
  const active = discardSessionPuff(session(), 3)
  const backup = parseImport(exportJSON({ version: 1, sessions: [], active }))
  assert.equal(lastPuffNumber(backup.active!) + 1, 4)
  assert.deepEqual(
    backup.active?.puffs.map(p => p.n),
    [1, 2],
  )
  for (const lastPuff of [-1, 1, 2.5, '3']) {
    assert.throws(
      () => parseImport(JSON.stringify({ sessions: [], active: { ...active, lastPuff } })),
      /invalid session/,
    )
  }
})
