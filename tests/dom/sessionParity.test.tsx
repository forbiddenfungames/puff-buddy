import './register'
import assert from 'node:assert/strict'
import { afterEach, test, type TestContext } from 'node:test'
import { act, renderHook } from '@testing-library/react'
import type { Store } from '../../src/types'
import { useStore } from '../../src/useStore'
import { OptimisticQueue } from '../../src/cloud/optimisticQueue'
import { optimisticActions } from '../../src/cloud/optimisticActions'
import type { SessionRepository } from '../../src/cloud/repository'
import { resetBrowser } from './helpers'

afterEach(resetBrowser)

/** The same journal kept by a guest and by an account whose server never answers. */
function bothModes(t: TestContext) {
  let now = 1_790_000_000_000,
    random = 0
  t.mock.method(Date, 'now', () => now)
  t.mock.method(crypto, 'getRandomValues', (bytes: Uint8Array) =>
    bytes.fill(0).map((_, i) => (random >> (8 * i)) & 255),
  )
  const { result } = renderHook(() => useStore())
  let cloud: Store = { version: 1, active: null, sessions: [] }
  const queue = new OptimisticQueue(
    cloud,
    next => {
      cloud = next
    },
    assert.ifError,
  )
  const repository = new Proxy({}, { get: () => () => new Promise(() => {}) }) as SessionRepository
  const account = optimisticActions(repository, queue, () => true)
  type Shared = keyof typeof account

  return {
    get store() {
      return result.current.store
    },
    /** Runs one action in both modes and checks that they agree on the outcome. */
    run<Name extends Shared>(name: Name, ...args: Parameters<(typeof account)[Name]>) {
      now += 1000
      random++
      const attempt = (actions: object) => {
        try {
          return { value: (actions as Record<string, (...a: unknown[]) => unknown>)[name](...args) }
        } catch (error) {
          return { error: (error as Error).message }
        }
      }
      let guest!: ReturnType<typeof attempt>
      act(() => {
        guest = attempt(result.current.actions)
      })
      const step = `${name}(${JSON.stringify(args)})`
      assert.deepEqual(guest, attempt(account), step + ' had a different result')
      // JSON drops undefined fields, as storage does.
      const plain = (store: Store) => JSON.parse(JSON.stringify(store)) as unknown
      assert.deepEqual(plain(result.current.store), plain(cloud), step + ' left different journals')
      return guest
    },
  }
}

const input = { date: '2026-09-21', strain: { name: 'Garden Mix', type: 'unknown' as const, custom: true }, grams: 1 }

test('every session step has the same outcome for a guest and an account', t => {
  const journal = bothModes(t)
  const active = () => journal.store.active!
  journal.run('finishSession')
  journal.run('startSession', input)
  journal.run('startSession', input)
  journal.run('addMood', '😄', 'Happy', 'popup')
  journal.run('addNote', 'ears feel warm', 'popup')
  journal.run('removeEvent', active().puffs[0].events[0].id)
  journal.run('discardPuff', 1)
  journal.run('anotherPuff')
  journal.run('anotherPuff')
  journal.run('discardPuff', 2)
  journal.run('discardPuff', 2)
  journal.run('discardPuff', 3)
  journal.run('anotherPuff')
  const { id } = active()
  journal.run('finishSession', 1)
  journal.run('finishSession', Number.MAX_SAFE_INTEGER)
  journal.run('finishSession')
  journal.run('removePuffs', id, [4])
  journal.run('resumeSession', id)
  journal.run('finishSession')
  journal.run('removePuffs', id, [1, 4])
  journal.run('resumeSession', id)
  assert.deepEqual(
    active().puffs.map(p => p.n),
    [5],
    'a removed puff’s number is never used again',
  )
  journal.run('finishSession')
  journal.run('resumeSession', 'missing')
  journal.run('removePuffs', 'missing', [1])
  journal.run('deleteSession', id)
  assert.equal(journal.store.sessions.length, 0)
})

for (const seed of [1, 2, 3, 4]) {
  test(`random steps keep both modes in agreement (seed ${seed})`, t => {
    const journal = bothModes(t)
    let state = seed
    const pick = (n: number) => {
      state = (state * 48271) % 2147483647
      return state % n
    }
    for (let i = 0; i < 80; i++) {
      const { active, sessions } = journal.store
      const id = sessions.length ? sessions[pick(sessions.length)].id : 'missing'
      const puffs = active?.puffs ?? []
      const events = puffs.at(-1)?.events ?? []
      const steps = [
        () => journal.run('startSession', input),
        () => journal.run('startSession', input),
        () => journal.run('addMood', '😌', 'Relaxed'),
        () => journal.run('addNote', 'note ' + i, 'group ' + i),
        () => journal.run('removeEvent', events.length ? events[pick(events.length)].id : 'missing'),
        () => journal.run('anotherPuff'),
        () => journal.run('anotherPuff'),
        () => journal.run('discardPuff', puffs.length ? puffs[pick(puffs.length)].n : 1),
        () => journal.run('finishSession'),
        () => journal.run('resumeSession', id),
        () => journal.run('removePuffs', id, [1 + pick(4), 1 + pick(4)]),
        () => {
          if (pick(3) === 0) journal.run('deleteSession', id)
        },
      ]
      steps[pick(steps.length)]()
    }
  })
}
