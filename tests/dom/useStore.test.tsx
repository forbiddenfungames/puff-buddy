import './register'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, renderHook } from '@testing-library/react'
import type { Session, Store } from '../../src/types'
import { useStore } from '../../src/useStore'
import { resetBrowser } from './helpers'

afterEach(resetBrowser)

const KEY = 'puff-tracker.v1'
const input = { date: '2026-10-10', strain: { name: 'Blue Dream', type: 'hybrid' as const }, grams: 0.5 }
const saved = (): Store => JSON.parse(localStorage.getItem(KEY) ?? 'null') as Store

function journal() {
  const { result, unmount } = renderHook(() => useStore())
  return {
    unmount,
    get store() {
      return result.current.store
    },
    get state() {
      return result.current
    },
    /** Runs one action and returns what it returned. */
    run<T>(action: (actions: ReturnType<typeof useStore>['actions']) => T): T {
      let value!: T
      act(() => {
        value = action(result.current.actions)
      })
      return value
    },
  }
}

function active(store: Store): Session {
  assert.ok(store.active, 'expected a session in progress')
  return store.active
}

function finished(overrides: Partial<Session> & { id: string }): Session {
  return {
    date: '2026-09-01',
    strain: { name: 'Northern Lights', type: 'indica' },
    grams: 1,
    startedAt: 1_000,
    endedAt: 2_000,
    puffs: [{ n: 1, startedAt: 1_000, endedAt: 2_000, events: [] }],
    ...overrides,
  }
}

test('starting opens puff 1, saves it, and refuses a second session', () => {
  const j = journal()
  assert.equal(
    j.run(a => a.startSession(input)),
    true,
  )
  const session = active(j.store)
  assert.match(session.id, /^[0-9a-f]{32}$/)
  assert.deepEqual(
    session.puffs.map(p => [p.n, p.endedAt, p.events.length]),
    [[1, undefined, 0]],
  )
  assert.equal(session.startedAt, session.puffs[0].startedAt)
  assert.deepEqual(saved(), j.store)

  assert.equal(
    j.run(a => a.startSession({ ...input, grams: 2 })),
    false,
  )
  assert.equal(active(j.store).id, session.id)
  assert.equal(active(j.store).grams, 0.5)
})

test('moods and notes land on the current puff, and another puff closes the previous one', () => {
  const j = journal()
  j.run(a => a.startSession(input))
  j.run(a => {
    a.addMood('😄', 'Happy', 'group-1')
    a.addNote('first note', 'group-1')
    a.addMood('😌', 'Relaxed')
  })
  const first = active(j.store).puffs[0]
  assert.deepEqual(
    first.events.map(e => (e.kind === 'mood' ? e.label : e.text)),
    ['Happy', 'first note', 'Relaxed'],
  )
  assert.deepEqual(
    first.events.map(e => e.groupId),
    ['group-1', 'group-1', undefined],
  )
  assert.equal(new Set(first.events.map(e => e.id)).size, 3)

  j.run(a => a.removeEvent(first.events[1].id))
  assert.deepEqual(
    active(j.store).puffs[0].events.map(e => e.kind),
    ['mood', 'mood'],
  )

  j.run(a => a.anotherPuff())
  j.run(a => a.addNote('second puff'))
  const [closed, open] = active(j.store).puffs
  assert.equal(closed.endedAt, open.startedAt)
  assert.deepEqual([open.n, open.endedAt, open.events.length], [2, undefined, 1])
  assert.equal(closed.events.length, 2, 'later events stay out of the closed puff')
  assert.equal(active(j.store).lastPuff, 2)
})

test('a discarded puff never lends its number to a later one', () => {
  const j = journal()
  j.run(a => a.startSession(input))
  assert.throws(() => j.run(a => a.discardPuff(1)), /Keep at least one puff/)

  j.run(a => a.anotherPuff())
  assert.equal(
    j.run(a => a.discardPuff(2)),
    true,
  )
  assert.deepEqual(
    active(j.store).puffs.map(p => [p.n, p.endedAt]),
    [[1, undefined]],
    'the previous puff reopens',
  )
  assert.throws(() => j.run(a => a.discardPuff(2)), /already been discarded/)

  j.run(a => a.anotherPuff())
  assert.deepEqual(
    active(j.store).puffs.map(p => p.n),
    [1, 3],
  )

  j.run(a => a.anotherPuff())
  assert.equal(
    j.run(a => a.discardPuff(3)),
    true,
  )
  const [first, running] = active(j.store).puffs
  assert.deepEqual([first.n, running.n], [1, 4])
  assert.equal(typeof first.endedAt, 'number', 'discarding an earlier puff leaves the others as they were')
  assert.equal(running.endedAt, undefined)
})

test('finishing files the session first in History and validates an adjusted end time', () => {
  const j = journal()
  assert.equal(
    j.run(a => a.finishSession()),
    null,
  )

  j.run(a => a.importData({ sessions: [finished({ id: 'older' })], active: null }))
  j.run(a => a.startSession(input))
  j.run(a => a.addNote('last activity'))
  const session = active(j.store)
  const latest = session.puffs[0].events[0].at
  assert.throws(() => j.run(a => a.finishSession(latest - 1)), /at or after your last puff, mood or note/)
  assert.throws(() => j.run(a => a.finishSession(Date.now() + 60_000)), /cannot be in the future/)
  assert.throws(() => j.run(a => a.finishSession(Number.NaN)), /valid end date and time/)
  assert.equal(active(j.store).id, session.id, 'a rejected end time leaves the session running')

  assert.equal(
    j.run(a => a.finishSession(latest)),
    session.id,
  )
  assert.equal(j.store.active, null)
  assert.deepEqual(
    j.store.sessions.map(s => s.id),
    [session.id, 'older'],
  )
  assert.equal(j.store.sessions[0].endedAt, latest)
  assert.equal(j.store.sessions[0].puffs[0].endedAt, latest)
  assert.deepEqual(saved(), j.store)
})

test('resuming reopens the last puff, or starts a new one when every puff was removed', () => {
  const j = journal()
  j.run(a => a.startSession(input))
  j.run(a => a.anotherPuff())
  const id = j.run(a => a.finishSession())
  assert.ok(id)
  assert.equal(
    j.run(a => a.resumeSession('missing')),
    false,
  )

  assert.equal(
    j.run(a => a.resumeSession(id)),
    true,
  )
  assert.equal(j.store.sessions.length, 0)
  assert.equal(active(j.store).endedAt, undefined)
  assert.deepEqual(
    active(j.store).puffs.map(p => [p.n, typeof p.endedAt]),
    [
      [1, 'number'],
      [2, 'undefined'],
    ],
  )

  j.run(a => a.finishSession())
  assert.equal(
    j.run(a => a.removePuffs('missing', [1])),
    false,
  )
  assert.equal(
    j.run(a => a.removePuffs(id, [1, 2])),
    true,
  )
  assert.deepEqual(j.store.sessions[0].puffs, [])
  assert.equal(j.store.sessions[0].lastPuff, 2)

  j.run(a => a.startSession(input))
  assert.equal(
    j.run(a => a.resumeSession(id)),
    false,
    'one session at a time',
  )
  j.run(a => a.finishSession())

  assert.equal(
    j.run(a => a.resumeSession(id)),
    true,
  )
  assert.deepEqual(
    active(j.store).puffs.map(p => [p.n, p.endedAt, p.events.length]),
    [[3, undefined, 0]],
  )
})

test('editing removes only the chosen puffs, and deleting removes the session', () => {
  const j = journal()
  j.run(a =>
    a.importData({
      sessions: [
        finished({
          id: 'edited',
          puffs: [1, 2, 3].map(n => ({ n, startedAt: n * 100, endedAt: n * 100 + 50, events: [] })),
        }),
        finished({ id: 'kept' }),
      ],
      active: null,
    }),
  )
  j.run(a => a.removePuffs('edited', [2]))
  const edited = j.store.sessions.find(s => s.id === 'edited')
  assert.deepEqual(
    edited?.puffs.map(p => p.n),
    [1, 3],
  )
  assert.equal(edited?.lastPuff, 3)

  j.run(a => a.deleteSession('edited'))
  assert.deepEqual(
    j.store.sessions.map(s => s.id),
    ['kept'],
  )
  assert.deepEqual(
    saved().sessions.map(s => s.id),
    ['kept'],
  )
})

test('importing merges by id, keeps newest first, and files an unfinished session as finished', () => {
  const j = journal()
  j.run(a => a.importData({ sessions: [finished({ id: 'a', startedAt: 5_000, endedAt: 6_000 })], active: null }))
  const unfinished: Session = {
    id: 'live',
    date: '2026-09-03',
    strain: { name: 'Haze', type: 'sativa' },
    grams: 0.25,
    startedAt: 9_000,
    puffs: [{ n: 1, startedAt: 9_000, events: [{ id: 'note', at: 9_500, kind: 'note', text: 'still going' }] }],
  }
  const result = j.run(a =>
    a.importData({
      sessions: [finished({ id: 'a', grams: 99 }), finished({ id: 'b', startedAt: 7_000, endedAt: 8_000 })],
      active: unfinished,
    }),
  )
  assert.deepEqual(result, { added: 2, skipped: 1, closedActive: true })
  assert.deepEqual(
    j.store.sessions.map(s => s.id),
    ['live', 'b', 'a'],
  )
  assert.equal(j.store.sessions.find(s => s.id === 'a')?.grams, 1, 'the copy already here wins')
  const filed = j.store.sessions[0]
  assert.deepEqual([filed.endedAt, filed.puffs[0].endedAt], [9_500, 9_500], 'ends at its last recorded activity')
  assert.equal(j.store.active, null)

  j.run(a => a.startSession(input))
  const running = active(j.store)
  const again = j.run(a => a.importData({ sessions: [], active: { ...unfinished, id: running.id } }))
  assert.deepEqual(again, { added: 0, skipped: 0, closedActive: false }, 'the session in progress is never duplicated')
  assert.equal(j.store.sessions.filter(s => s.id === running.id).length, 0)
})

test('a journal changed by another tab is never overwritten', () => {
  const j = journal()
  j.run(a => a.startSession(input))
  assert.equal(j.state.saveError, '')

  const other: Store = { version: 1, active: null, sessions: [finished({ id: 'from-another-tab' })] }
  localStorage.setItem(KEY, JSON.stringify(other))
  j.run(a => a.addNote('typed in this tab'))
  assert.match(j.state.saveError, /Changes are only in this tab/)
  assert.equal(j.state.unsaved, true)
  assert.deepEqual(saved(), other, 'the other tab’s journal is intact')
  assert.equal(active(j.store).puffs[0].events.length, 1, 'this tab keeps its own changes in memory')
})

test('a clean tab follows changes saved by another tab', () => {
  const j = journal()
  assert.equal(j.store.sessions.length, 0)
  const other: Store = { version: 1, active: null, sessions: [finished({ id: 'from-another-tab' })] }
  const raw = JSON.stringify(other)
  localStorage.setItem(KEY, raw)
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: raw }))
  })
  assert.deepEqual(
    j.store.sessions.map(s => s.id),
    ['from-another-tab'],
  )
  assert.equal(j.state.saveError, '')

  j.run(a => a.deleteSession('from-another-tab'))
  assert.deepEqual(saved().sessions, [], 'later edits save against the reloaded journal')
})

test('the journal reopens from storage, including the legacy key', () => {
  const first = journal()
  first.run(a => a.startSession(input))
  first.run(a => a.addMood('😄', 'Happy'))
  const before = first.store
  first.unmount()
  assert.deepEqual(journal().store, before)

  resetBrowser()
  localStorage.setItem('sesh.v1', JSON.stringify({ version: 1, active: null, sessions: [finished({ id: 'legacy' })] }))
  assert.deepEqual(
    journal().store.sessions.map(s => s.id),
    ['legacy'],
  )
  assert.equal(localStorage.getItem('sesh.v1'), null)
  assert.deepEqual(
    saved().sessions.map(s => s.id),
    ['legacy'],
  )
})

test('an unreadable journal is kept for recovery and new entries stay in the tab', () => {
  localStorage.setItem(KEY, '{truncated')
  const j = journal()
  assert.match(j.state.saveError, /could not be opened/)
  assert.equal(j.state.unreadable, '{truncated')
  j.run(a => a.startSession(input))
  assert.equal(localStorage.getItem(KEY), '{truncated', 'the original is never overwritten')
  assert.equal(j.state.unsaved, true)
})

test('clearing device history empties storage and the open journal', () => {
  const j = journal()
  j.run(a => a.startSession(input))
  const key = j.state.journalKey
  act(() => {
    j.state.eraseGuest()
  })
  assert.equal(localStorage.getItem(KEY), null)
  assert.deepEqual(j.store, { version: 1, sessions: [], active: null })
  assert.notEqual(j.state.journalKey, key, 'the journal view remounts')
})
