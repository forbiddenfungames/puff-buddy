import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import * as recovery from '../src/cloud/deviceRecovery'
import { migrateDevice } from '../src/cloud/migration'
import type { SessionRepository } from '../src/cloud/repository'
import type { CloudState } from '../src/cloud/useCloudStore'
import { DeviceRecovery } from '../src/components/DeviceRecovery'
import { parseImport } from '../src/dataio'
import { loadSetupDraft, saveSetupDraft } from '../src/setupDraft'

const { clearAccountDeviceCopies, deviceCopies, DEVICE_KEY, DEVICE_OWNER, prepareGuestStorage } = recovery
let storage: Map<string, string>
const original = (id: string) =>
  JSON.stringify({
    version: 1,
    active: null,
    sessions: [
      {
        id,
        date: '2026-09-12',
        strain: { name: 'Recovery test', type: 'hybrid' },
        grams: 0.5,
        startedAt: 1000,
        endedAt: 2000,
        puffs: [
          {
            n: 1,
            startedAt: 1000,
            endedAt: 2000,
            events: [{ id: 'note', at: 1500, kind: 'note', text: 'Preserve this note' }],
          },
        ],
      },
    ],
  })
const succeed = {
  importData: async () => ({ added: 1, skipped: 0, closedActive: false }),
} as unknown as SessionRepository

beforeEach(() => {
  storage = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return storage.size
      },
      key: (index: number) => [...storage.keys()][index] ?? null,
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value)
      },
      removeItem: (key: string) => {
        storage.delete(key)
      },
    },
  })
})

const cloud = { ready: true, busy: false, pending: false, error: '' } as CloudState
const render = (userId: string, state = cloud) =>
  renderToStaticMarkup(
    createElement(DeviceRecovery, {
      userId,
      email: userId + '@example.test',
      cloud: state,
    }),
  )

test('an unclaimed guest copy stays local until a specific snapshot is chosen', async () => {
  const raw = original('guest')
  storage.set(DEVICE_KEY, raw)
  let calls = 0
  const repository = {
    importData: async () => {
      calls++
      return {}
    },
  } as unknown as SessionRepository
  const choice = deviceCopies('alice')[0]
  assert.equal(choice.kind, 'guest')
  const html = render('alice')
  assert.match(html, /alice@example.test/)
  assert.match(html, /1 session/)
  assert.match(html, /Upload guest history/)
  assert.match(html, /Keep on this device/)
  assert.doesNotMatch(html, /Recovery test|Preserve this note|Download device copy/)
  assert.deepEqual([...storage], [[DEVICE_KEY, raw]])
  storage.set(DEVICE_KEY, original('replaced-after-preview'))
  await assert.rejects(migrateDevice(repository, 'alice', choice), /changed/)
  assert.equal(calls, 0)
  assert.equal(storage.get(DEVICE_KEY), original('replaced-after-preview'))
})

test('failed uploads isolate the exact original from guest use and other accounts before any network write', async () => {
  const raw = original('phone')
  storage.set(DEVICE_KEY, raw)
  const denied = {
    importData: async () => {
      assert.equal(storage.has(DEVICE_KEY), false)
      assert.equal(deviceCopies('alice')[0].raw, raw)
      throw new Error('permission denied')
    },
  } as unknown as SessionRepository
  await assert.rejects(migrateDevice(denied, 'alice', deviceCopies('alice')[0]), /permission denied/)
  assert.equal(storage.has(DEVICE_OWNER), false)
  const copies = deviceCopies('alice')
  assert.equal(copies.length, 1)
  assert.equal(copies[0].kind, 'pending')
  assert.deepEqual(copies[0].data, parseImport(raw))
  assert.deepEqual(deviceCopies('bob'), [])
  await assert.rejects(migrateDevice(succeed, 'bob', copies[0]), /changed/)
  storage.set(DEVICE_KEY, original('next-guest'))
  await migrateDevice(succeed, 'alice', copies[0])
  assert.equal(storage.get(DEVICE_KEY), original('next-guest'))
  assert.deepEqual([...storage.keys()], [DEVICE_KEY])
})

test('successful upload removes only the chosen copy and any identical old account backup', async () => {
  const first = original('first'),
    second = original('second')
  storage.set(DEVICE_KEY + '.backup.alice', first)
  storage.set(DEVICE_KEY + '.backup.alice.123', second)
  storage.set(DEVICE_KEY + '.backup.bob', second)
  storage.set(DEVICE_KEY, second)
  await migrateDevice(
    succeed,
    'alice',
    deviceCopies('alice').find(c => c.kind === 'guest')!,
  )
  assert.equal(storage.has(DEVICE_KEY), false)
  assert.deepEqual(
    deviceCopies('alice').map(c => c.raw),
    [first],
  )
  assert.deepEqual(
    deviceCopies('bob').map(c => c.raw),
    [second],
  )
})

test('legacy owner is isolated before signed-out access, including malformed and distinct legacy data', () => {
  const raw = '{broken JSON'
  storage.set(DEVICE_KEY, raw)
  storage.set('sesh.v1', original('legacy'))
  storage.set(DEVICE_OWNER, 'alice')
  prepareGuestStorage()
  prepareGuestStorage()
  assert.equal(storage.has(DEVICE_KEY), false)
  assert.equal(storage.has('sesh.v1'), false)
  assert.equal(storage.has(DEVICE_OWNER), false)
  assert.deepEqual(deviceCopies('bob'), [])
  const copies = deviceCopies('alice')
  assert.equal(copies.length, 2)
  assert.ok(copies.every(c => c.kind === 'pending'))
  assert.ok(copies.some(c => c.raw === raw && c.data === null))
  assert.ok(copies.some(c => c.raw === original('legacy')))
})

test('a guest recording made during upload is not deleted or included in the upload', async () => {
  const first = original('before'),
    second = original('after')
  storage.set(DEVICE_KEY, first)
  const changed = {
    importData: async (data: unknown) => {
      assert.deepEqual(data, parseImport(first))
      storage.set(DEVICE_KEY, second)
      return { added: 1, skipped: 0, closedActive: false }
    },
  } as unknown as SessionRepository
  await migrateDevice(changed, 'alice', deviceCopies('alice')[0])
  assert.deepEqual([...storage], [[DEVICE_KEY, second]])
})

test('claim clears the guest draft before uploading and leaves later edits and account drafts alone', async () => {
  storage.set(DEVICE_KEY, original('claimed'))
  saveSetupDraft({ strain: { name: 'Recovery test', type: 'hybrid' }, grams: '0.5', query: 'private' })
  saveSetupDraft({ query: 'account' }, 'alice')
  const choice = deviceCopies('alice')[0]
  assert.equal(loadSetupDraft().query, 'private')
  const interrupted = {
    importData: async () => {
      assert.deepEqual(loadSetupDraft(), { strain: null, grams: '', query: null })
      saveSetupDraft({ query: 'new input' })
      throw new Error('interrupted')
    },
  } as unknown as SessionRepository
  await assert.rejects(migrateDevice(interrupted, 'alice', choice), /interrupted/)
  await migrateDevice(succeed, 'alice', deviceCopies('alice')[0])
  assert.equal(loadSetupDraft().query, 'new input')
  assert.equal(loadSetupDraft('alice').query, 'account')
})

test('isolating or clearing a legacy owner also removes that guest draft, but never a subsequent guest draft', () => {
  for (const clear of [prepareGuestStorage, () => clearAccountDeviceCopies('alice')]) {
    storage.set('sesh.v1', original('owner'))
    storage.set(DEVICE_OWNER, 'alice')
    saveSetupDraft({ query: 'previous owner' })
    clear()
    assert.equal(loadSetupDraft().query, null)
    saveSetupDraft({ query: 'later guest' })
    clear()
    assert.equal(loadSetupDraft().query, 'later guest')
  }
})

test('a full device blocks upload and protects legacy owner data from guest reads and writes', async () => {
  storage.set(DEVICE_KEY, original('full-storage'))
  saveSetupDraft({ query: 'private' })
  localStorage.setItem = () => {
    throw new Error('Storage full')
  }
  let called = false
  const repository = {
    importData: async () => {
      called = true
    },
  } as unknown as SessionRepository
  await assert.rejects(migrateDevice(repository, 'alice', deviceCopies('alice')[0]), /Storage full/)
  assert.equal(called, false)
  assert.equal(loadSetupDraft().query, 'private')
  storage.set(DEVICE_OWNER, 'alice')
  assert.throws(prepareGuestStorage, /Storage full/)
  assert.equal(loadSetupDraft().query, null)
  assert.equal(storage.get(DEVICE_KEY), original('full-storage'))
  assert.equal(storage.get(DEVICE_OWNER), 'alice')
  assert.deepEqual(deviceCopies('bob'), [])
})

test('recovery remains downloadable when cloud sync is denied, scoped to the current account', () => {
  storage.set(DEVICE_KEY, original('phone'))
  storage.set(DEVICE_OWNER, 'alice')
  storage.set(DEVICE_KEY + '.backup.bob', original('private-bob'))
  const html = render('alice', { ...cloud, ready: false, error: 'Permission denied' })
  assert.match(html, /Retry device upload/)
  assert.match(html, /Recovery test/)
  assert.match(html, /1 session/)
  assert.match(html, /<button[^>]*>Download device copy<\/button>/)
  assert.doesNotMatch(html, /<button[^>]*disabled[^>]*>Download device copy/)
  assert.doesNotMatch(html, /private-bob/)
  assert.equal(render('charlie'), '')
})

test('clearing one account removes its pending, backups and legacy owner copies, preserving guests and other accounts', () => {
  storage.set(DEVICE_KEY, original('one'))
  storage.set(DEVICE_OWNER, 'alice')
  storage.set(DEVICE_KEY + '.backup.alice.123', original('two'))
  storage.set(DEVICE_KEY + '.backup.alice2', original('three'))
  storage.set(DEVICE_KEY + '.backup.bob', original('four'))
  prepareGuestStorage()
  const pending = deviceCopies('alice').find(c => c.kind === 'pending')!
  storage.set(DEVICE_KEY, original('guest'))
  clearAccountDeviceCopies('alice')
  assert.equal(storage.has(pending.key), false)
  assert.equal(storage.get(DEVICE_KEY), original('guest'))
  assert.equal(storage.size, 3)
  storage.set(DEVICE_OWNER, 'bob')
  clearAccountDeviceCopies('alice')
  assert.equal(storage.get(DEVICE_OWNER), 'bob')
  clearAccountDeviceCopies('bob')
  assert.deepEqual([...storage], [[DEVICE_KEY + '.backup.alice2', original('three')]])
})
