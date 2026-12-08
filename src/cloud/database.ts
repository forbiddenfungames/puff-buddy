import {
  clearIndexedDbPersistence, initializeFirestore, memoryLocalCache,
  persistentLocalCache, persistentMultipleTabManager, terminate, type Firestore,
} from 'firebase/firestore'
import { app } from './firebase'
import { trustedDevice } from './accountPrivacy'

let current: Firestore | undefined

export function databaseForUser(userId: string) {
  if (!app) throw new Error('Sync is disabled.')
  return current ??= initializeFirestore(app, {
    localCache: trustedDevice(userId)
      ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
      : memoryLocalCache(),
  })
}

// Firestore persistence belongs to the project in this browser. Never drop it
// without confirmation as it may also contain queued writes from another tab.
export async function closeDatabase(forget: boolean) {
  const db = current
  if (!db) return
  await terminate(db)
  current = undefined
  if (forget && typeof indexedDB !== 'undefined') await clearIndexedDbPersistence(db)
}
