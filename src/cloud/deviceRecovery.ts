import { parseStoredData, type ImportedData } from '../dataio'
import { clearSetupDraft } from '../setupDraft'
import { clearOfflineSessions } from './offlineSessions'

export const DEVICE_KEY = 'puff-tracker.v1'
export const DEVICE_OWNER = DEVICE_KEY + '.owner'
const guestKeys = [DEVICE_KEY, 'sesh.v1']

export interface DeviceCopy {
  key: string
  kind: 'guest' | 'pending' | 'backup'
  raw: string
  data: ImportedData | null
}

function copy(key: string, kind: DeviceCopy['kind'], raw: string): DeviceCopy {
  try {
    return { key, kind, raw, data: parseStoredData(raw) }
  } catch {
    return { key, kind, raw, data: null }
  }
}

// Older versions kept backups under the plain UID, then optional timestamp suffixes.
function accountKeys(userId: string, kind: 'pending' | 'backup') {
  const base = `${DEVICE_KEY}.${kind}.${userId}`
  const keys: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key && (key === base || (key.startsWith(base + '.') && /^\d+$/.test(key.slice(base.length + 1)))))
      keys.push(key)
  }
  return keys
}

function savePending(userId: string, raw: string) {
  const keys = accountKeys(userId, 'pending')
  if (keys.some(key => localStorage.getItem(key) === raw)) return
  const base = `${DEVICE_KEY}.pending.${userId}`
  let key = base,
    suffix = Date.now()
  while (localStorage.getItem(key) !== null) key = `${base}.${suffix++}`
  localStorage.setItem(key, raw)
}

/**
 * Old failed migrations left account-owned data at the guest key. Call before
 * every guest read/write. If storage is full, throw without touching the source
 * or owner marker so a guest can neither see nor overwrite the pending copy.
 */
export function prepareGuestStorage() {
  const owner = localStorage.getItem(DEVICE_OWNER)
  if (!owner) return
  // The old setup form can still reveal the owner's strain even if moving
  // their journal fails because storage is full.
  clearSetupDraft()
  for (const key of guestKeys) {
    const raw = localStorage.getItem(key)
    if (raw === null) continue
    savePending(owner, raw)
    if (localStorage.getItem(key) !== raw || localStorage.getItem(DEVICE_OWNER) !== owner)
      throw new Error('Device data changed. Close other Puff Buddy tabs and try again.')
    localStorage.removeItem(key)
  }
  if (localStorage.getItem(DEVICE_OWNER) === owner) localStorage.removeItem(DEVICE_OWNER)
}

/** Viewing Settings never claims, uploads or alters a guest recording. */
export function deviceCopies(userId: string): DeviceCopy[] {
  const owner = localStorage.getItem(DEVICE_OWNER)
  const copies: DeviceCopy[] = []
  if (!owner || owner === userId) {
    for (const key of guestKeys) {
      const raw = localStorage.getItem(key)
      if (raw !== null) copies.push(copy(key, owner ? 'pending' : 'guest', raw))
    }
  }
  for (const kind of ['pending', 'backup'] as const) {
    for (const key of accountKeys(userId, kind)) {
      const raw = localStorage.getItem(key)
      if (raw !== null && !copies.some(c => c.kind !== 'guest' && c.raw === raw)) copies.push(copy(key, kind, raw))
    }
  }
  return copies.filter(c => !c.data || c.data.active || c.data.sessions.length)
}

/** Only the exact selection shown to the user can move into account storage. */
export function claimDeviceCopy(userId: string, selected: DeviceCopy) {
  const current = deviceCopies(userId).find(
    c => c.key === selected.key && c.kind === selected.kind && c.raw === selected.raw,
  )
  if (!current) throw new Error('Device history changed. Review the current sessions before uploading.')
  if (!current.data) throw new Error('This copy needs repair. Keep the original data for recovery.')
  if (current.kind === 'guest') {
    savePending(userId, current.raw)
    if (localStorage.getItem(current.key) !== current.raw || localStorage.getItem(DEVICE_OWNER))
      throw new Error('Device history changed. Review the current sessions before uploading.')
    // A guest may start a new draft while this upload or a retry is in flight.
    clearSetupDraft()
    localStorage.removeItem(current.key)
  } else if (guestKeys.includes(current.key)) {
    prepareGuestStorage()
  }
  return current.data
}

/** Remove only the confirmed snapshot. A new guest may already be using the same browser. */
export function finishDeviceUpload(userId: string, raw: string) {
  for (const kind of ['pending', 'backup'] as const) {
    for (const key of accountKeys(userId, kind)) {
      if (localStorage.getItem(key) === raw) localStorage.removeItem(key)
    }
  }
}

export function clearAccountDeviceCopies(userId: string) {
  clearOfflineSessions(userId)
  if (localStorage.getItem(DEVICE_OWNER) === userId) {
    clearSetupDraft()
    for (const key of guestKeys) localStorage.removeItem(key)
    localStorage.removeItem(DEVICE_OWNER)
  }
  for (const kind of ['pending', 'backup'] as const) {
    for (const key of accountKeys(userId, kind)) localStorage.removeItem(key)
  }
}
