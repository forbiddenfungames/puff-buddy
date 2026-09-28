import { useEffect, useMemo, useRef, useState } from 'react'
import { closeSession, type ImportedData } from './dataio'
import { endTimeError, latestActivityAt } from './sessionTiming'
import { discardSessionPuff, lastPuffNumber } from './sessionPuffs'
import type { Puff, PuffEvent, Session, SessionStrain, Store } from './types'

const KEY = 'puff-tracker.v1'
/** Key used before the app was renamed; migrated on first load. */
const LEGACY_KEY = 'sesh.v1'

function emptyStore(): Store {
  return { version: 1, sessions: [], active: null }
}

export function loadStore(): Store {
  try {
    let raw = localStorage.getItem(KEY)
    if (!raw) {
      raw = localStorage.getItem(LEGACY_KEY)
      if (raw) {
        localStorage.setItem(KEY, raw)
        localStorage.removeItem(LEGACY_KEY)
      }
    }
    if (!raw) return emptyStore()
    const parsed = JSON.parse(raw) as Partial<Store>
    return {
      version: 1,
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      active: parsed.active ?? null,
    }
  } catch {
    return emptyStore()
  }
}

export function saveStore(store: Store): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(store))
  } catch {
    // Storage full or unavailable; the in-memory state still works for this page load.
  }
}

export function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

export interface StartInput {
  date: string
  strain: SessionStrain
  grams: number
}

export function useStore() {
  const [store, setStore] = useState<Store>(loadStore)
  const ref = useRef(store)
  ref.current = store

  useEffect(() => {
    saveStore(store)
  }, [store])

  const actions = useMemo(() => {
    const setActive = (fn: (a: Session) => Session) =>
      setStore(s => (s.active ? { ...s, active: fn(s.active) } : s))

    const withLastPuff = (a: Session, fn: (p: Puff) => Puff): Session => {
      const puffs = a.puffs.slice()
      puffs[puffs.length - 1] = fn(puffs[puffs.length - 1])
      return { ...a, puffs }
    }

    const pushEvent = (ev: PuffEvent) =>
      setActive(a => withLastPuff(a, p => ({ ...p, events: [...p.events, ev] })))

    return {
      startSession(input: StartInput) {
        const now = Date.now()
        const session: Session = {
          id: uid(),
          date: input.date,
          strain: input.strain,
          grams: input.grams,
          startedAt: now,
          puffs: [{ n: 1, startedAt: now, events: [] }],
        }
        setStore(s => ({ ...s, active: session }))
      },

      addMood(emoji: string, label: string, groupId?: string) {
        pushEvent({ id: uid(), at: Date.now(), kind: 'mood', emoji, label, ...(groupId ? { groupId } : {}) })
      },

      addNote(text: string, groupId?: string) {
        pushEvent({ id: uid(), at: Date.now(), kind: 'note', text, ...(groupId ? { groupId } : {}) })
      },

      removeEvent(id: string) {
        setActive(a => withLastPuff(a, p => ({ ...p, events: p.events.filter(e => e.id !== id) })))
      },

      /** Closes the current puff and opens the next one. */
      anotherPuff() {
        const now = Date.now()
        setActive(a => {
          const ended = withLastPuff(a, p => ({ ...p, endedAt: now }))
          const n = lastPuffNumber(a) + 1
          return { ...ended, lastPuff: n, puffs: [...ended.puffs, { n, startedAt: now, events: [] }] }
        })
      },

      /** Ends the session and files it under history. Returns its id. */
      finishSession(endedAt?: number): string | null {
        const active = ref.current.active
        if (!active) return null
        const now = Date.now()
        const end = endedAt ?? now
        const error = endTimeError(end, latestActivityAt(active), now)
        if (error) throw new Error(error)
        setStore(s => {
          if (!s.active || s.active.id !== active.id) return s
          const finished: Session = { ...withLastPuff(s.active, p => ({ ...p, endedAt: end })), endedAt: end }
          return { ...s, active: null, sessions: [finished, ...s.sessions.filter(x => x.id !== finished.id)] }
        })
        return active.id
      },

      /** Undo for an accidental "I am done!": reopens the session and its last puff. */
      resumeSession(id: string) {
        if (ref.current.active || !ref.current.sessions.some(s => s.id === id)) return false
        setStore(s => {
          if (s.active) return s
          const sess = s.sessions.find(x => x.id === id)
          if (!sess) return s
          const puffs = sess.puffs.slice()
          const last = puffs[puffs.length - 1]
          if (last) puffs[puffs.length - 1] = { ...last, endedAt: undefined }
          else puffs.push({ n: lastPuffNumber(sess) + 1, startedAt: Date.now(), events: [] })
          return { ...s, active: { ...sess, lastPuff: lastPuffNumber({ ...sess, puffs }), endedAt: undefined, puffs }, sessions: s.sessions.filter(x => x.id !== id) }
        })
        return true
      },

      removePuffs(id: string, numbers: number[]) {
        if (!ref.current.sessions.some(s => s.id === id)) return false
        const removed = new Set(numbers)
        setStore(s => ({ ...s, sessions: s.sessions.map(session => session.id === id
          ? { ...session, lastPuff: lastPuffNumber(session), puffs: session.puffs.filter(p => !removed.has(p.n)) }
          : session) }))
        return true
      },

      discardPuff(n: number) {
        const active = ref.current.active
        if (!active) return false
        const updated = discardSessionPuff(active, n)
        setStore(s => s.active === active ? { ...s, active: updated } : s)
        return true
      },

      deleteSession(id: string) {
        setStore(s => ({ ...s, sessions: s.sessions.filter(x => x.id !== id) }))
      },

      /**
       * Merges a backup in: sessions already here are kept, new ones are added.
       * A session that was in progress when the file was exported is filed as finished.
       */
      importData(data: ImportedData): { added: number; skipped: number; closedActive: boolean } {
        // Ids already present here, counting the session in progress so it is never duplicated.
        const have = new Set(ref.current.sessions.map(x => x.id))
        if (ref.current.active) have.add(ref.current.active.id)
        const incoming = data.sessions.slice()
        let closedActive = false
        if (data.active && !have.has(data.active.id) && !incoming.some(x => x.id === data.active!.id)) {
          incoming.push(closeSession(data.active))
          closedActive = true
        }
        const fresh = incoming.filter(x => !have.has(x.id))
        setStore(s => {
          const byId = new Map(s.sessions.map(x => [x.id, x]))
          for (const x of incoming) if (!byId.has(x.id) && s.active?.id !== x.id) byId.set(x.id, x)
          const sessions = [...byId.values()].sort((a, b) => b.startedAt - a.startedAt)
          return { ...s, sessions }
        })
        return { added: fresh.length, skipped: incoming.length - fresh.length, closedActive }
      },
    }
  }, [])

  return { store, actions }
}

export type Actions = ReturnType<typeof useStore>['actions']
