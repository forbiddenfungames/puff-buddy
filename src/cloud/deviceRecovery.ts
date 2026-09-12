import { parseImport, type ImportedData } from '../dataio'

export const DEVICE_KEY = 'puff-tracker.v1'
export const DEVICE_OWNER = DEVICE_KEY + '.owner'
const LEGACY_KEY = 'sesh.v1'

export interface DeviceCopy {
  key: string
  kind: 'pending' | 'backup'
  raw: string
  data: ImportedData | null
}

function copy(key: string, kind: DeviceCopy['kind'], raw: string): DeviceCopy {
  try { return { key, kind, raw, data: parseImport(raw) } }
  catch { return { key, kind, raw, data: null } }
}

/** Reads without migrating, clearing, or replacing any browser data. */
export function pendingDeviceCopy(userId: string): DeviceCopy | null {
  const owner = localStorage.getItem(DEVICE_OWNER)
  if (owner && owner !== userId) return null
  for (const key of [DEVICE_KEY, LEGACY_KEY]) {
    const raw = localStorage.getItem(key)
    if (raw !== null) return copy(key, 'pending', raw)
  }
  return null
}

export function deviceCopies(userId: string): DeviceCopy[] {
  const pending = pendingDeviceCopy(userId)
  const copies: DeviceCopy[] = pending ? [pending] : []
  const base = `${DEVICE_KEY}.backup.${userId}`
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key !== base && !key?.startsWith(base + '.')) continue
    const raw = localStorage.getItem(key)
    if (raw !== null && !copies.some(c => c.raw === raw)) copies.push(copy(key, 'backup', raw))
  }
  return copies.filter(c => !c.data || c.data.active || c.data.sessions.length)
}

/** Keep each distinct migration input, including older recovery copies. */
export function preserveDeviceCopy(userId: string, raw: string): void {
  const base = `${DEVICE_KEY}.backup.${userId}`
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if ((key === base || key?.startsWith(base + '.')) && localStorage.getItem(key) === raw) return
  }
  let key = base
  let suffix = Date.now()
  while (localStorage.getItem(key) !== null) key = `${base}.${suffix++}`
  localStorage.setItem(key, raw)
}
