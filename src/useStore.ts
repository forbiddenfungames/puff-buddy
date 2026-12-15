import { useEffect, useMemo, useRef, useState } from 'react'
import { closeSession, parseStoredData, type ImportedData } from './dataio'
import { discardSessionPuff } from './sessionPuffs'
import {
  activateSession,
  checkedEnd,
  currentPuffNumber,
  fileSession,
  finished,
  newMood,
  newNote,
  newSession,
  nextPuff,
  reopened,
  updateSession,
  withDiscardedPuff,
  withEvent,
  withNextPuff,
  withoutEvent,
  withoutPuffs,
  withoutSession,
  type JournalActions,
} from './sessionRules'
import type { PuffEvent, Session, Store } from './types'
import { DEVICE_KEY as KEY, prepareGuestStorage } from './cloud/deviceRecovery'
import { clearSetupDraft } from './setupDraft'

const saveWarning =
  'Changes are only in this tab. Storage may be full, blocked or changed in another tab. Download a backup before leaving.'
/** Key used before the app was renamed; migrated on first load. */
const LEGACY_KEY = 'sesh.v1'

function emptyStore(): Store {
  return { version: 1, sessions: [], active: null }
}

export function readGuest() {
  let raw: string | null = null
  try {
    prepareGuestStorage()
    raw = localStorage.getItem(KEY)
    if (raw === null) {
      raw = localStorage.getItem(LEGACY_KEY)
      if (raw !== null) {
        localStorage.setItem(KEY, raw)
        localStorage.removeItem(LEGACY_KEY)
      }
    }
    const store: Store = raw === null ? emptyStore() : { version: 1, ...parseStoredData(raw) }
    return { store, raw, error: '' }
  } catch {
    return {
      store: emptyStore(),
      raw,
      error:
        raw === null
          ? 'This browser could not open device storage. New entries will only last in this tab.'
          : 'The saved journal could not be opened. Download the original before clearing this browser. New entries will only last in this tab.',
    }
  }
}

export function loadStore(): Store {
  return readGuest().store
}

export function saveStore(store: Store, expected?: string | null): boolean {
  try {
    prepareGuestStorage()
    if (expected !== undefined && localStorage.getItem(KEY) !== expected) return false
    localStorage.setItem(KEY, JSON.stringify(store))
    return true
  } catch {
    return false
  }
}

export function clearGuest(expected?: string | null) {
  prepareGuestStorage()
  if (expected !== undefined && localStorage.getItem(KEY) !== expected)
    throw new Error('Device history changed in another tab. Reload and review it before clearing.')
  clearSetupDraft()
  localStorage.removeItem(LEGACY_KEY)
  localStorage.removeItem(KEY)
}

export function useStore() {
  const [saved, setSaved] = useState(readGuest)
  const [store, setStore] = useState<Store>(saved.store)
  const [journalKey, setJournalKey] = useState(0)
  const [saveError, setSaveError] = useState(saved.error)
  const unsaved = !!saveError && store !== saved.store
  const ref = useRef(store)
  ref.current = store

  // Never rewrite the fallback on mount, or stale data after another tab
  // has cleared the journal or moved it into an account.
  useEffect(() => {
    if (store === saved.store || saved.error) return
    if (saveStore(store, saved.raw)) {
      setSaved({ store, raw: JSON.stringify(store), error: '' })
      setSaveError('')
    } else setSaveError(saveWarning)
  }, [store, saved])

  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key !== KEY && event.key !== null) return
      if (ref.current !== saved.store) return
      if (event.newValue === null) setJournalKey(key => key + 1)
      const current = readGuest()
      setSaved(current)
      setStore(current.store)
      setSaveError(current.error)
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [saved])

  useEffect(() => {
    if (!unsaved) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])

  const eraseGuest = () => {
    clearGuest(saved.raw)
    setJournalKey(key => key + 1)
    const empty = emptyStore()
    setSaved({ store: empty, raw: null, error: '' })
    setStore(empty)
    setSaveError('')
  }

  const actions = useMemo(() => {
    const changeActive = (change: (active: Session) => Session) =>
      setStore(s => (s.active ? { ...s, active: change(s.active) } : s))
    const addEvent = (event: PuffEvent) => changeActive(a => withEvent(a, currentPuffNumber(a), event))

    return {
      startSession(input) {
        if (ref.current.active) return false
        const session = newSession(input)
        setStore(s => activateSession(s, session))
        return true
      },
      addMood(emoji: string, label: string, groupId?: string) {
        addEvent(newMood(emoji, label, groupId))
      },
      addNote(text: string, groupId?: string) {
        addEvent(newNote(text, groupId))
      },
      removeEvent(id) {
        changeActive(a => withoutEvent(a, currentPuffNumber(a), id))
      },
      anotherPuff() {
        changeActive(a => withNextPuff(a, nextPuff(a)))
      },
      finishSession(endedAt?: number) {
        const active = ref.current.active
        if (!active) return null
        const end = checkedEnd(active, endedAt)
        setStore(s =>
          s.active?.id === active.id ? fileSession(s, finished(s.active, currentPuffNumber(s.active), end)) : s,
        )
        return active.id
      },
      resumeSession(id) {
        if (ref.current.active || !ref.current.sessions.some(s => s.id === id)) return false
        const now = Date.now()
        setStore(s => {
          const session = s.sessions.find(x => x.id === id)
          return s.active || !session ? s : activateSession(s, reopened(session, now))
        })
        return true
      },
      removePuffs(id, numbers) {
        if (!ref.current.sessions.some(s => s.id === id)) return false
        setStore(s => updateSession(s, id, session => withoutPuffs(session, numbers)))
        return true
      },
      discardPuff(n) {
        const active = ref.current.active
        if (!active) return false
        discardSessionPuff(active, n) // Validate before accepting the action.
        setStore(s => updateSession(s, active.id, session => withDiscardedPuff(session, n)))
        return true
      },
      deleteSession(id) {
        setStore(s => withoutSession(s, id))
      },

      /**
       * Merges a backup in: sessions already here are kept, new ones are added.
       * A session that was in progress when the file was exported is filed as finished.
       */
      importData(data: ImportedData) {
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
    } satisfies JournalActions
  }, [])

  return { store, actions, saveError, unsaved, eraseGuest, journalKey, unreadable: saved.error ? saved.raw : null }
}
