import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { deviceCopies, DEVICE_KEY, DEVICE_OWNER, preserveDeviceCopy } from '../src/cloud/deviceRecovery'
import { migrateDevice } from '../src/cloud/migration'
import type { SessionRepository } from '../src/cloud/repository'
import type { CloudState } from '../src/cloud/useCloudStore'
import { DeviceRecovery } from '../src/components/DeviceRecovery'
import { parseImport } from '../src/dataio'

let storage: Map<string, string>
const original = (id: string) => JSON.stringify({ version: 1, active: null, sessions: [{
  id, date: '2026-09-12', strain: { name: 'Recovery test', type: 'hybrid' }, grams: 0.5,
  startedAt: 1000, endedAt: 2000, puffs: [{ n: 1, startedAt: 1000, endedAt: 2000,
    events: [{ id: 'note', at: 1500, kind: 'note', text: 'Preserve this note' }] }],
}] })
const succeed = { importData: async () => ({ added: 1, skipped: 0, closedActive: false }) } as unknown as SessionRepository

beforeEach(() => {
  storage = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    get length() { return storage.size },
    key: (index: number) => [...storage.keys()][index] ?? null,
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) },
    removeItem: (key: string) => { storage.delete(key) },
  } })
})

test('an empty first device does not import or change a saved account backup', async () => {
  const saved = original('other-device')
  storage.set(`${DEVICE_KEY}.backup.alice`, saved)
  let calls = 0
  const repository = { importData: async () => { calls++; return {} } } as unknown as SessionRepository
  assert.equal(await migrateDevice(repository, 'alice'), '')
  assert.equal(calls, 0)
  assert.equal(storage.get(`${DEVICE_KEY}.backup.alice`), saved)
})

test('failed imports preserve the exact original and create a backup before any network write', async () => {
  const raw = original('phone')
  storage.set(DEVICE_KEY, raw)
  const denied = { importData: async () => {
    assert.equal(storage.get(`${DEVICE_KEY}.backup.alice`), raw)
    throw Object.assign(new Error('permission denied'), { code: 'permission-denied' })
  } } as unknown as SessionRepository
  await assert.rejects(migrateDevice(denied, 'alice'), /permission denied/)
  assert.equal(storage.get(DEVICE_KEY), raw)
  assert.equal(storage.get(DEVICE_OWNER), 'alice')
  const copies = deviceCopies('alice')
  assert.equal(copies[0].kind, 'pending')
  assert.deepEqual(parseImport(copies[0].raw), parseImport(raw))
  assert.deepEqual(deviceCopies('bob'), [])
})

test('later migrations retain every distinct backup and retries do not duplicate copies', async () => {
  const first = original('first'), second = original('second')
  preserveDeviceCopy('alice', first)
  storage.set(DEVICE_KEY, second)
  await migrateDevice(succeed, 'alice')
  preserveDeviceCopy('alice', second)
  assert.equal(storage.has(DEVICE_KEY), false)
  assert.equal(storage.get(`${DEVICE_KEY}.backup.alice`), first)
  assert.deepEqual(deviceCopies('alice').map(c => c.data!.sessions[0].id).sort(), ['first', 'second'])
  assert.deepEqual(deviceCopies('bob'), [])
})

test('malformed and legacy device copies remain recoverable without silent empty-store fallback', async () => {
  const raw = '{broken JSON'
  storage.set(DEVICE_KEY, raw)
  await assert.rejects(migrateDevice(succeed, 'alice'), /could not be imported/)
  assert.equal(storage.get(DEVICE_KEY), raw)
  assert.equal(storage.get(`${DEVICE_KEY}.backup.alice`), raw)
  assert.equal(deviceCopies('alice')[0].data, null)
  storage.delete(DEVICE_KEY)
  const legacy = original('legacy')
  storage.set('sesh.v1', legacy)
  await migrateDevice(succeed, 'alice')
  assert.equal(storage.has('sesh.v1'), false)
  assert.ok(deviceCopies('alice').some(c => c.raw === legacy))
})

test('a device changed during migration keeps both the original snapshot and the new device data', async () => {
  const first = original('before'), second = original('after')
  storage.set(DEVICE_KEY, first)
  const changed = { importData: async () => {
    storage.set(DEVICE_KEY, second)
    return { added: 1, skipped: 0, closedActive: false }
  } } as unknown as SessionRepository
  await assert.rejects(migrateDevice(changed, 'alice'), /changed during import/)
  assert.equal(storage.get(DEVICE_KEY), second)
  assert.equal(storage.get(`${DEVICE_KEY}.backup.alice`), first)
})

test('backup storage failure stops migration before uploading or removing the device data', async () => {
  storage.set(DEVICE_KEY, original('full-storage'))
  const setItem = localStorage.setItem
  localStorage.setItem = (key, value) => {
    if (key.includes('.backup.')) throw new Error('Storage full')
    setItem(key, value)
  }
  let called = false
  const repository = { importData: async () => { called = true } } as unknown as SessionRepository
  await assert.rejects(migrateDevice(repository, 'alice'), /Storage full/)
  assert.equal(called, false)
  assert.equal(storage.get(DEVICE_KEY), original('full-storage'))
})

test('recovery remains visible and downloadable when cloud sync is denied, scoped to the current account', () => {
  storage.set(DEVICE_KEY, original('phone'))
  storage.set(DEVICE_OWNER, 'alice')
  storage.set(`${DEVICE_KEY}.backup.bob`, original('private-bob'))
  const cloud = { ready: false, busy: false, pending: false, error: 'Permission denied' } as CloudState
  const html = renderToStaticMarkup(createElement(DeviceRecovery, { userId: 'alice', cloud }))
  assert.match(html, /history waiting to upload/)
  assert.match(html, /Recovery test/)
  assert.match(html, /1 session/)
  assert.match(html, /<button[^>]*>Download device copy<\/button>/)
  assert.doesNotMatch(html, /<button[^>]*disabled[^>]*>Download device copy/)
  assert.doesNotMatch(html, /private-bob/)
  assert.equal(renderToStaticMarkup(createElement(DeviceRecovery, { userId: 'charlie', cloud })), '')
})
