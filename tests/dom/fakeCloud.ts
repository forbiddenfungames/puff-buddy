import './register'
/**
 * In-memory stand-ins for Firebase, installed with Node's module mocks. Import
 * this module right after ./register, then load the code under test with a
 * dynamic import so that it resolves to these fakes. The emulator suite covers
 * the real repository, note vault and security rules.
 */
import { mock } from 'node:test'
import { act } from '@testing-library/react'
import type { User } from 'firebase/auth'
import type { CloudSnapshot, HistoryPage, JournalScope } from '../../src/cloud/repository'
import type { NoteKey } from '../../src/cloud/noteCrypto'
import type { Session, Store } from '../../src/types'
import { syncError } from '../../src/cloud/syncError'
import { resetBrowser } from './helpers'

const source = (path: string) => new URL('../../src/' + path, import.meta.url).href

/** Lets promise chains and the React updates they cause finish. */
export const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  })
export const failure = (code: string) => Object.assign(new Error(code), { code })

/** Every fake records its calls here, so tests can check their order. */
export const calls: string[] = []

// --- Connection ---------------------------------------------------------
let online = true
Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
export function goOffline() {
  online = false
  act(() => {
    window.dispatchEvent(new Event('offline'))
  })
}
export async function goOnline() {
  online = true
  act(() => {
    window.dispatchEvent(new Event('online'))
  })
  await settle()
}

// --- Firebase Auth ------------------------------------------------------
export const person = (uid: string) => ({ uid, email: `${uid}@example.test`, displayName: uid, photoURL: null }) as User

type AuthListener = (user: User | null) => void
export const google = {
  client: { currentUser: null as User | null },
  listeners: new Set<AuthListener>(),
  /** Who the next popup returns, or the error it ends with. */
  popup: (): User => person('alice'),
  persistence: async () => {},
  deleteUser: async () => {},
  /** Changes the signed-in account and tells listeners, as the SDK does. */
  become(user: User | null) {
    google.client.currentUser = user
    for (const listener of google.listeners) listener(user)
  },
}
class GoogleAuthProvider {
  parameters: Record<string, string> = {}
  setCustomParameters(parameters: Record<string, string>) {
    this.parameters = parameters
  }
}
mock.module('firebase/auth', {
  namedExports: {
    GoogleAuthProvider,
    onAuthStateChanged: (_client: unknown, next: AuthListener) => {
      google.listeners.add(next)
      queueMicrotask(() => {
        if (google.listeners.has(next)) next(google.client.currentUser)
      })
      return () => {
        google.listeners.delete(next)
      }
    },
    signInWithPopup: async (_client: unknown, provider: GoogleAuthProvider) => {
      calls.push('sign in: ' + provider.parameters.prompt)
      google.become(google.popup())
    },
    reauthenticateWithPopup: async (user: User) => {
      calls.push('verify ' + user.uid)
      google.popup()
    },
    signOut: async () => {
      calls.push('sign out')
      google.become(null)
    },
    deleteUser: async (user: User) => {
      calls.push('delete login ' + user.uid)
      await google.deleteUser()
      google.become(null)
    },
  },
})
mock.module(source('cloud/firebase.ts'), {
  namedExports: {
    auth: google.client,
    syncError,
    applyTabPersistence: () => google.persistence(),
  },
})

// --- Firestore: the encryption policy document --------------------------
interface PolicyWatch {
  receive: (snapshot: unknown) => void
  fail: () => void
}
export const policyServer = {
  data: undefined as unknown,
  watches: new Set<PolicyWatch>(),
  /** False holds back the server's first answer, as on a slow connection. */
  answers: true,
  send(data: unknown, fromCache = false) {
    const snapshot = {
      data: () => data,
      exists: () => data !== undefined,
      metadata: { fromCache, hasPendingWrites: false },
    }
    for (const watch of policyServer.watches) watch.receive(snapshot)
  },
  set(data: unknown) {
    policyServer.data = data
    policyServer.send(data)
  },
}
const firestore = await import('firebase/firestore')
mock.module('firebase/firestore', {
  namedExports: {
    ...firestore,
    doc: () => ({}),
    waitForPendingWrites: async () => {
      calls.push('wait for writes')
    },
    onSnapshot: (_ref: unknown, _options: unknown, receive: PolicyWatch['receive'], fail: PolicyWatch['fail']) => {
      const watch = { receive, fail }
      policyServer.watches.add(watch)
      queueMicrotask(() => {
        if (policyServer.answers && policyServer.watches.has(watch)) policyServer.send(policyServer.data)
      })
      return () => {
        policyServer.watches.delete(watch)
      }
    },
  },
})
export const database = { close: async () => {} }
mock.module(source('cloud/database.ts'), {
  namedExports: {
    journalDatabase: () => database,
    closeDatabase: async (forget: boolean) => {
      calls.push(forget ? 'close and clear database' : 'close database')
      await database.close()
    },
  },
})

// --- The note vault's long-running migrations ---------------------------
export const vault = {
  /** Replaced by tests to pause or fail the work between two policy states. */
  work: async (_phase: 'encrypt' | 'decrypt') => {},
}
const realVault = await import('../../src/cloud/noteVault')
const migrate = async (_db: unknown, _uid: string, key: NoteKey) => {
  calls.push('encrypt notes')
  await vault.work('encrypt')
  policyServer.set({ ...(policyServer.data as object), keyId: key.keyId, status: 'ready' })
}
mock.module(source('cloud/noteVault.ts'), {
  namedExports: {
    ...realVault,
    migrateEncryptedNotes: migrate,
    enablePasswordEncryption: async (
      db: unknown,
      uid: string,
      key: NoteKey,
      salt: string,
      registered?: () => Promise<void>,
    ) => {
      policyServer.set({ version: 2, keyId: key.keyId, salt, status: 'migrating' })
      await registered?.()
      await migrate(db, uid, key)
    },
    disablePasswordEncryption: async (_db: unknown, _uid: string, key: NoteKey, started?: () => Promise<void>) => {
      calls.push('decrypt notes')
      policyServer.set({ ...(policyServer.data as object), status: 'decrypting' })
      await started?.()
      await vault.work('decrypt')
      policyServer.set({ version: 2, keyId: key.keyId, status: 'off' })
    },
  },
})

// --- The session repository ---------------------------------------------
interface Subscription {
  next: (snapshot: CloudSnapshot) => void
  error: (e: Error) => void
  scope: JournalScope
}
interface Pages {
  next: (page: HistoryPage) => void
  error: (e: Error) => void
}
interface Write {
  name: string
  args: unknown[]
  resolve: (value?: unknown) => void
  reject: (e: Error) => void
}
export const server = {
  subscriptions: new Set<Subscription>(),
  pages: new Set<Pages>(),
  /** Writes wait here until the test resolves or rejects them. */
  writes: [] as Write[],
  strains: [] as Pick<Session, 'strain'>[],
  keys: [] as (NoteKey | undefined)[],
  /** The journal's own subscription, not the ones that follow offline sessions. */
  get journal() {
    const open = [...server.subscriptions].filter(s => !(typeof s.scope === 'object' && s.scope.localActive))
    if (open.length !== 1) throw new Error(`Expected one journal subscription, found ${open.length}`)
    return open[0]
  },
  send(store: Partial<Store>, details: Partial<CloudSnapshot> = {}) {
    act(() =>
      server.journal.next({
        store: { version: 1, active: null, sessions: [], ...store },
        pending: false,
        cached: false,
        ...details,
      }),
    )
  },
  write(name: string) {
    const index = server.writes.findIndex(write => write.name === name)
    if (index < 0)
      throw new Error(`No ${name} write is waiting; found: ${server.writes.map(w => w.name).join(', ') || 'none'}`)
    return server.writes.splice(index, 1)[0]
  },
}
class FakeRepository {
  constructor(_db: unknown, _uid: string, key?: NoteKey) {
    server.keys.push(key)
  }
  subscribe(next: Subscription['next'], error: Subscription['error'], scope: JournalScope = 'all') {
    const subscription = { next, error, scope }
    server.subscriptions.add(subscription)
    return () => {
      server.subscriptions.delete(subscription)
    }
  }
  subscribeHistory(next: Pages['next'], error: Pages['error']) {
    const pages = { next, error }
    server.pages.add(pages)
    return {
      loadMore: () => {
        calls.push('load more')
      },
      stop: () => {
        server.pages.delete(pages)
      },
    }
  }
  async customStrains() {
    return server.strains
  }
}
for (const name of [
  'start',
  'another',
  'finish',
  'resume',
  'removePuffs',
  'discardPuff',
  'removeSession',
  'addEvent',
  'removeEvent',
  'importData',
  'eraseAccountData',
  'stageOfflineStart',
  'reconcileOfflineSession',
]) {
  Object.defineProperty(FakeRepository.prototype, name, {
    value: (...args: unknown[]) =>
      new Promise((resolve, reject) => {
        calls.push(name)
        server.writes.push({ name, args, resolve, reject })
      }),
  })
}
mock.module(source('cloud/repository.ts'), { namedExports: { SessionRepository: FakeRepository } })

// --- IndexedDB, limited to what deviceNoteKey.ts uses -------------------
export const trustedKeys = new Map<string, unknown>()
export const keyStorage = { available: true }
const request = <T>(result: T) => {
  const pending = { result, onsuccess: null as (() => void) | null }
  queueMicrotask(() => pending.onsuccess?.())
  return pending
}
Object.defineProperty(globalThis, 'indexedDB', {
  configurable: true,
  value: {
    open() {
      const objectStore = () => ({
        get: (uid: string) => request(trustedKeys.get(uid)),
        put: (value: unknown, uid: string) => {
          trustedKeys.set(uid, structuredClone(value))
          return request(uid)
        },
        delete: (uid: string) => {
          trustedKeys.delete(uid)
          return request(undefined)
        },
      })
      const opening = {
        error: null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        result: {
          close() {},
          transaction() {
            const tx = { objectStore, oncomplete: null as (() => void) | null }
            setImmediate(() => tx.oncomplete?.())
            return tx
          },
        },
      }
      queueMicrotask(() => {
        if (keyStorage.available) opening.onsuccess?.()
        else opening.onerror?.()
      })
      return opening
    },
  },
})

/** Unmounts everything and returns every fake to a first, connected visit. */
export function resetCloud() {
  resetBrowser()
  online = true
  calls.length = 0
  google.client.currentUser = null
  google.listeners.clear()
  google.popup = () => person('alice')
  google.persistence = async () => {}
  google.deleteUser = async () => {}
  database.close = async () => {}
  policyServer.data = undefined
  policyServer.answers = true
  policyServer.watches.clear()
  vault.work = async () => {}
  server.subscriptions.clear()
  server.pages.clear()
  server.writes.length = 0
  server.strains = []
  server.keys.length = 0
  trustedKeys.clear()
  keyStorage.available = true
}
