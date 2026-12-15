import { getDoc, runTransaction } from 'firebase/firestore'
import { closeSession, isSession, type ImportedData } from '../dataio'
import { lastPuffNumber } from '../sessionPuffs'
import type { EventStore } from './eventStore'
import { parent, type JournalRefs } from './journalRefs'
import { currentPuff } from './model'
import { readActiveId, readSession } from './records'

/** Retry-safe migration. Existing lifecycle state and deleted records always win. */
export async function importJournal(refs: JournalRefs, events: EventStore, data: ImportedData, keepActive: boolean) {
  if (!data.sessions.every(isSession) || (data.active !== null && !isSession(data.active)))
    throw new Error('Device data contains an invalid session. Your original copy has been kept for recovery.')
  let added = 0,
    skipped = 0,
    closedActive = false
  const unique = new Map(data.sessions.map(s => [s.id, { session: closeSession(s), active: false }]))
  if (data.active) unique.set(data.active.id, { session: data.active, active: keepActive })
  for (const entry of unique.values()) {
    let { session: original, active } = entry
    const found = await getDoc(refs.session(original.id))
    const existingSession = found.exists() ? readSession(found.data()) : undefined
    // A damaged session in the account is neither overwritten nor added to.
    if (existingSession === null) {
      skipped++
      continue
    }
    if (existingSession && !existingSession.deleted) {
      const existingPuffs = await Promise.all(original.puffs.map(p => getDoc(refs.puff(original.id, p.n))))
      const diverged =
        original.puffs.some(p => p.n > existingSession.lastPuff) ||
        existingPuffs.some((p, i) => p.exists() && p.data().startedAt !== original.puffs[i].startedAt)
      if (diverged) {
        // Older device-only copies can have different puff timelines for the same ID.
        // Preserve that timeline in history instead of silently dropping/reassigning puffs.
        const digest = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(JSON.stringify([original.id, original.puffs.map(p => p.startedAt)])),
        )
        const suffix = Array.from(new Uint8Array(digest))
          .map(n => n.toString(16).padStart(2, '0'))
          .join('')
        original = closeSession({ ...original, id: `recovered-${suffix}` })
        if (active) closedActive = true
        active = false
      }
    }
    const result = await runTransaction(refs.db, async tx => {
      const [state, existing] = await Promise.all([tx.get(refs.active()), tx.get(refs.session(original.id))])
      const old = existing.exists() ? readSession(existing.data()) : undefined
      if (old === null || old?.deleted) return { added: false, closed: false, deleted: true }
      const useActive = active && readActiveId(state) === null && !old
      const session = useActive ? original : closeSession(original)
      const { puffs, ...rest } = session
      if (!old) {
        tx.set(refs.session(session.id), {
          ...rest,
          endedAt: useActive ? null : session.endedAt,
          lastPuff: lastPuffNumber(session),
          puffNumbers: puffs.map(p => p.n),
          deleted: false,
        })
        if (useActive) tx.set(refs.active(), { sessionId: session.id })
      }
      return { added: !old, closed: active && !useActive && !old, deleted: false }
    })
    if (result.deleted) {
      skipped++
      continue
    }
    // Import records individually to avoid Firestore's transaction/document-size limits.
    // Missing records are filled on retry; existing events and tombstones are untouched.
    for (const p of original.puffs) {
      await runTransaction(refs.db, async tx => {
        const [existing, session] = await Promise.all([
          tx.get(refs.puff(original.id, p.n)),
          tx.get(refs.session(original.id)),
        ])
        const s = readSession(session.data())
        if (!s || s.deleted || p.n > s.lastPuff || (s.puffNumbers && !s.puffNumbers.includes(p.n)) || existing.exists())
          return
        tx.set(refs.puff(original.id, p.n), {
          ...parent(original.id),
          n: p.n,
          startedAt: p.startedAt,
          endedAt: s.endedAt === null && p.n === currentPuff(s) ? null : (p.endedAt ?? s.endedAt ?? p.startedAt),
        })
      })
      for (const event of p.events) {
        await runTransaction(refs.db, async tx => {
          const [existing, session] = await Promise.all([
            tx.get(refs.event(original.id, p.n, event.id)),
            tx.get(refs.session(original.id)),
          ])
          const s = readSession(session.data())
          if (
            !s ||
            s.deleted ||
            p.n > s.lastPuff ||
            (s.puffNumbers && !s.puffNumbers.includes(p.n)) ||
            existing.exists()
          )
            return
          tx.set(refs.event(original.id, p.n, event.id), await events.storedEvent(original.id, p.n, event))
        })
      }
    }
    if (result.added) added++
    else skipped++
    closedActive ||= result.closed
  }
  return { added, skipped, closedActive: closedActive || (!!data.active && !keepActive) }
}
