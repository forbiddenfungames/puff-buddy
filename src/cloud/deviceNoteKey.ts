import type { NoteKey } from './noteCrypto'

type TrustedBrowserKey = NoteKey & { rememberAfterSignOut: true }

export const notePolicyCacheKey = (uid: string) => `puff-buddy.note-policy.${uid}`

// IndexedDB can structured-clone a non-extractable CryptoKey. Only remember it
// when requested, scoped to this account. The password stays out of app storage.
function withDeviceKeys<T>(mode: IDBTransactionMode, access: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('puff-buddy-note-keys', 1)
    let blocked = false
    open.onblocked = () => {
      blocked = true
      reject(new Error('Close other Puff Buddy tabs and try again.'))
    }
    open.onupgradeneeded = () => open.result.createObjectStore('keys')
    open.onerror = () => reject(open.error ?? new Error('Could not open device keys.'))
    open.onsuccess = () => {
      const db = open.result
      if (blocked) {
        db.close()
        return
      }
      try {
        const tx = db.transaction('keys', mode)
        const request = access(tx.objectStore('keys'))
        tx.oncomplete = () => {
          db.close()
          resolve(request.result)
        }
        tx.onabort = () => {
          db.close()
          reject(tx.error ?? new Error('Could not access device keys.'))
        }
      } catch (error) {
        db.close()
        reject(error)
      }
    }
  })
}

export async function savedNoteKey(uid: string): Promise<NoteKey | undefined> {
  const saved = (await withDeviceKeys('readonly', store => store.get(uid))) as Partial<TrustedBrowserKey> | undefined
  if (
    saved?.rememberAfterSignOut === true &&
    typeof saved.keyId === 'string' &&
    saved.key?.type === 'secret' &&
    !saved.key.extractable &&
    saved.key.algorithm.name === 'AES-GCM'
  ) {
    return { key: saved.key, keyId: saved.keyId }
  }
}

export function rememberNoteKey(uid: string, { key, keyId }: NoteKey) {
  return withDeviceKeys('readwrite', store =>
    store.put({ key, keyId, rememberAfterSignOut: true } satisfies TrustedBrowserKey, uid),
  )
}

export async function forgetNoteKey(uid: string, keyId?: string) {
  if (typeof indexedDB === 'undefined') return
  await withDeviceKeys('readwrite', store => {
    if (keyId === undefined) return store.delete(uid)
    // A different tab may already have saved trust for a newer enrollment.
    const read = store.get(uid)
    read.onsuccess = () => {
      const saved = read.result as Partial<TrustedBrowserKey> | undefined
      if (saved?.keyId === keyId) store.delete(uid)
    }
    return read
  })
}
