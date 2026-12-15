import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OptimisticQueue } from '../src/cloud/optimisticQueue'
import { optimisticActions } from '../src/cloud/optimisticActions'
import type { SessionRepository } from '../src/cloud/repository'
import type { Session, Store } from '../src/types'

const initial = (): Store => ({
  version: 1,
  sessions: [],
  active: {
    id: 'session',
    date: '2026-09-28',
    strain: { name: 'Test', type: 'hybrid' },
    grams: 1,
    startedAt: 1,
    puffs: [{ n: 1, startedAt: 1, events: [] }],
  },
})
const tick = () => new Promise(resolve => setImmediate(resolve))
function harness(store = initial()) {
  const calls: { name: string; args: any[]; resolve: () => void; reject: (e: Error) => void }[] = []
  const errors: unknown[] = []
  let visible = store,
    pending = false
  const queue = new OptimisticQueue(
    store,
    (next, saving) => {
      visible = next
      pending = saving
    },
    e => errors.push(e),
  )
  const repository = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args: any[]) =>
          new Promise<void>((resolve, reject) => {
            calls.push({ name: String(name), args, resolve, reject })
          }),
    },
  ) as SessionRepository
  const actions = optimisticActions(repository, queue, () => true)
  return {
    queue,
    actions,
    calls,
    errors,
    get visible() {
      return visible
    },
    get pending() {
      return pending
    },
  }
}

test('only an accepted start counts as a new journal session', () => {
  const h = harness({ version: 1, sessions: [], active: null })
  const input = { date: '2026-09-28', strain: { name: 'Test', type: 'hybrid' as const }, grams: 1 }
  assert.equal(h.actions.startSession(input), true)
  assert.ok(h.visible.active)
  assert.equal(h.actions.startSession(input), false)
})

test('a disconnected start and finish persist the same session and user-selected times', async t => {
  const h = harness({ version: 1, active: null, sessions: [] })
  t.mock.method(Date, 'now', () => 200)
  const saved: Session[] = []
  const actions = optimisticActions({} as SessionRepository, h.queue, requiresNetwork => !requiresNetwork, {
    needed: () => true,
    record: (kind, session) => {
      saved.push(session)
      h.queue.receive(
        kind === 'start'
          ? { version: 1, active: session, sessions: [] }
          : { version: 1, active: null, sessions: [session] },
      )
      return true
    },
  })
  const input = { date: '2026-07-12', strain: { name: 'Test', type: 'hybrid' as const }, grams: 1 }
  assert.equal(actions.startSession(input), true)
  assert.equal(actions.startSession(input), false)
  assert.throws(() => actions.finishSession(199), /last puff/)
  assert.equal(actions.finishSession(200), saved[0].id)
  assert.equal(actions.finishSession(), null)
  assert.equal(saved.length, 2)
  assert.deepEqual(saved[1], {
    ...input,
    id: saved[0].id,
    startedAt: 200,
    endedAt: 200,
    puffs: [{ n: 1, startedAt: 200, endedAt: 200, events: [] }],
  })
  await tick()
  assert.deepEqual(h.errors, [])
})

test('an offline save failure keeps the start form or live session open', () => {
  const live = initial()
  const h = harness(live)
  const actions = optimisticActions({} as SessionRepository, h.queue, () => true, {
    needed: () => true,
    record: () => false,
  })
  assert.equal(actions.finishSession(), null)
  assert.deepEqual(h.visible.active, live.active)
  h.queue.receive({ version: 1, sessions: [], active: null })
  assert.equal(actions.startSession(live.active!), false)
  assert.equal(h.visible.active, null)
})

test('rapid puff taps render immediately and save in order, preserving tap timestamps', async () => {
  const h = harness()
  h.actions.anotherPuff()
  const first = h.visible
  h.actions.anotherPuff()
  const second = h.visible
  assert.deepEqual(
    second.active!.puffs.map(p => p.n),
    [1, 2, 3],
  )
  assert.equal(h.pending, true)
  await tick()
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].args[1], 1)
  h.queue.receive(initial()) // Stale listener must not undo either tap.
  assert.equal(h.visible.active!.puffs.length, 3)
  h.calls[0].resolve()
  await tick()
  assert.equal(h.calls.length, 1) // Wait for the committed snapshot too.
  h.queue.receive(first)
  await tick()
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[1].args[1], 2)
  assert.equal(h.calls[1].args[2], second.active!.puffs[2].startedAt)
  h.queue.receive(second) // Snapshot before promise must also work.
  assert.equal(h.visible.active!.puffs.length, 3)
  h.calls[1].resolve()
  await tick()
  assert.equal(h.pending, false)
})

test('notes and finish after a puff target the new puff and remain instant', async () => {
  const h = harness()
  h.actions.anotherPuff()
  const puff = h.visible
  h.actions.addNote('new puff note')
  const note = h.visible
  assert.equal(note.active!.puffs[1].events[0].kind, 'note')
  assert.equal(h.actions.finishSession(), 'session')
  const finished = h.visible
  assert.equal(finished.active, null)
  assert.equal(finished.sessions.length, 1)
  await tick()
  h.queue.receive(puff)
  h.calls[0].resolve()
  await tick()
  assert.equal(h.calls[1].name, 'addEvent')
  assert.equal(h.calls[1].args[1], 2)
  h.queue.receive(note)
  h.calls[1].resolve()
  await tick()
  assert.equal(h.calls[2].name, 'finish')
  assert.equal(h.calls[2].args[1], 2)
  h.queue.receive(finished)
  h.calls[2].resolve()
  await tick()
  assert.equal(h.pending, false)
})

test('failure restores latest cloud state and cancels dependent notes and lifecycle writes', async () => {
  const h = harness()
  h.actions.anotherPuff()
  h.actions.addNote('dependent')
  h.actions.finishSession()
  await tick()
  const remote = initial()
  remote.active!.puffs[0].events.push({ id: 'remote', at: 2, kind: 'note', text: 'another device' })
  h.queue.receive(remote)
  h.calls[0].reject(new Error('conflict'))
  await tick()
  assert.deepEqual(h.visible, remote)
  assert.equal(h.calls.length, 1)
  assert.equal(h.errors.length, 1)
  assert.equal(h.pending, false)
  h.actions.anotherPuff()
  await tick()
  assert.equal(h.calls.length, 2) // A failure does not poison the queue.
})

test('discard then another puff preserves monotonically increasing storage identities', async () => {
  const base = initial()
  base.active!.puffs.push({ n: 2, startedAt: 2, events: [] })
  const h = harness(base)
  assert.equal(h.actions.discardPuff(2), true)
  const discarded = h.visible
  h.actions.anotherPuff()
  assert.deepEqual(
    h.visible.active!.puffs.map(p => p.n),
    [1, 3],
  )
  await tick()
  h.queue.receive(discarded)
  h.calls[0].resolve()
  await tick()
  assert.equal(h.calls[1].args[1], 1)
})

test('no-op saves can complete without a new snapshot', async () => {
  const h = harness()
  h.actions.removeEvent('already-absent')
  await tick()
  h.calls[0].resolve()
  await tick()
  assert.equal(h.pending, false)
})

test('start, finish, resume, history edits and delete update before any network response', () => {
  const h = harness({ version: 1, active: null, sessions: [] })
  h.actions.startSession({ date: '2026-09-28', strain: { name: 'Test', type: 'hybrid' }, grams: 1 })
  const id = h.visible.active!.id
  h.actions.anotherPuff()
  assert.equal(h.actions.finishSession(), id)
  assert.equal(h.actions.removePuffs(id, [1]), true)
  assert.equal(h.visible.sessions[0].puffs.length, 1)
  assert.equal(h.actions.resumeSession(id), true)
  assert.equal(h.visible.active!.id, id)
  h.actions.finishSession()
  h.actions.deleteSession(id)
  assert.equal(h.visible.sessions.length, 0)
  assert.equal(h.calls.length, 0)
})

test('independent notes reach Firestore even while an earlier note is offline', async () => {
  const h = harness()
  h.actions.addNote('one')
  h.actions.addNote('two')
  const both = h.visible
  h.actions.finishSession()
  await tick()
  assert.deepEqual(
    h.calls.map(c => c.name),
    ['addEvent', 'addEvent'],
  )
  h.queue.receive(both)
  h.calls[1].resolve()
  await tick()
  assert.equal(h.calls.length, 2)
  h.calls[0].resolve()
  await tick()
  assert.equal(h.calls[2].name, 'finish')
})

test('a stale allocation after a remote discard is guarded by expected new puff number', async () => {
  const h = harness()
  h.actions.anotherPuff()
  await tick()
  assert.equal(h.calls[0].args[3], 2)
})
