import { parseStoredData } from '../dataio'
import type { Session } from '../types'
import type { SessionRepository } from './repository'

export type OfflineSessionChange =
  { kind: 'start'; session: Session } | { kind: 'finish'; session: Session; origin: 'local' | 'cloud' }

export type OfflineSessionEntry = OfflineSessionChange & { id: string; order: number }

function prefix(uid: string) {
  return 'puff-buddy.offline-sessions.v1:' + encodeURIComponent(uid) + ':'
}

export function isOfflineSessionStorageKey(uid: string, key: string | null) {
  return key === null || key.startsWith(prefix(uid))
}

function keysFor(uid: string) {
  const keys: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key !== null && isOfflineSessionStorageKey(uid, key)) keys.push(key)
  }
  return keys
}

export function readOfflineSessions(uid: string): OfflineSessionEntry[] {
  const entries: OfflineSessionEntry[] = []
  for (const key of keysFor(uid)) {
    const raw = localStorage.getItem(key)
    if (raw === null) continue // Another tab acknowledged it.
    try {
      const entry = JSON.parse(raw) as OfflineSessionEntry
      if (
        !entry ||
        !Number.isSafeInteger(entry.order) ||
        typeof entry.id !== 'string' ||
        key !== prefix(uid) + entry.id ||
        !(
          (entry.kind === 'start' && entry.session?.endedAt === undefined) ||
          (entry.kind === 'finish' &&
            entry.session?.endedAt !== undefined &&
            (entry.origin === 'local' || entry.origin === 'cloud'))
        )
      ) {
        throw new Error()
      }
      parseStoredData(JSON.stringify([entry.session]))
      entries.push(entry)
    } catch {
      throw new Error('This browser could not read a saved offline session. The local copy has been kept.')
    }
  }
  return entries.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
}

// Each action owns one immutable key. A late acknowledgement can never remove
// a finish or subsequent start that a second tab saved during reconciliation.
export function appendOfflineSession(uid: string, change: OfflineSessionChange): OfflineSessionEntry {
  const existing = readOfflineSessions(uid)
  const last = existing[existing.length - 1]
  const entry = {
    ...change,
    id: crypto.getRandomValues(new Uint32Array(4)).join('-'),
    order: Math.max(Date.now(), (last?.order ?? -1) + 1),
    // Firestore stores and reconciles events independently, including encrypted notes.
    session: { ...change.session, puffs: change.session.puffs.map(puff => ({ ...puff, events: [] })) },
  }
  localStorage.setItem(prefix(uid) + entry.id, JSON.stringify(entry))
  return entry
}

export function acknowledgeOfflineSession(uid: string, entry: OfflineSessionEntry) {
  localStorage.removeItem(prefix(uid) + entry.id)
}

export function clearOfflineSessions(uid: string) {
  for (const key of keysFor(uid)) localStorage.removeItem(key)
}

export async function replayOfflineSessions(
  uid: string,
  repository: Pick<SessionRepository, 'reconcileOfflineSession'>,
  current: () => boolean,
  acknowledged: (result: Awaited<ReturnType<SessionRepository['reconcileOfflineSession']>>, session: Session) => void,
): Promise<void> {
  const replay = async () => {
    while (current()) {
      const entries = readOfflineSessions(uid)
      // Finish the previous session before claiming the account's active slot.
      const first = entries.find(entry => entry.kind === 'finish') ?? entries[0]
      if (!first) return
      const group = entries.filter(entry => entry.session.id === first.session.id)
      const starts = group.filter(entry => entry.kind === 'start')
      const finishes = group.filter(entry => entry.kind === 'finish')
      const latest = finishes[finishes.length - 1] ?? starts[0]
      const result = await repository.reconcileOfflineSession(
        latest.session,
        latest.kind === 'finish' ? latest.origin : 'local',
      )
      if (!current()) return
      // A crash mid-cleanup leaves the last finish available to reconcile again.
      // New entries written during the network call belong to the next iteration.
      for (const entry of [...starts, ...finishes]) acknowledgeOfflineSession(uid, entry)
      acknowledged(result, latest.session)
    }
  }
  if (globalThis.navigator?.locks) await navigator.locks.request(prefix(uid), replay)
  else await replay()
}
