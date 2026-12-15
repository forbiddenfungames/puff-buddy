import {
  clearIndexedDbPersistence,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  terminate,
  type Firestore,
} from 'firebase/firestore'
import { app } from './firebase'

let current: Firestore | undefined

export function journalDatabase() {
  return (current ??= initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  }))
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
