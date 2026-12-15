import { useCallback, useEffect, useMemo, useReducer, useState } from 'react'
import type { View } from '../navigation'
import { syncError } from './firebase'
import { emptyStore } from './model'
import type { OfflineSessionJournal } from './offlineSessionJournal'
import type { OptimisticQueue } from './optimisticQueue'
import type { CloudSnapshot, JournalScope, SessionRepository } from './repository'

interface Connection {
  /** The last snapshot, kept on screen while another scope loads. */
  snapshot: CloudSnapshot
  /** What the snapshot covers. Null until the current subscription delivers complete data. */
  loaded: JournalScope | null
  error: string
}
type ConnectionEvent =
  | { type: 'connecting' }
  | { type: 'received'; snapshot: CloudSnapshot; scope: JournalScope }
  | { type: 'failed'; error: string }

const disconnected: Connection = {
  snapshot: { store: emptyStore(), pending: false, cached: true },
  loaded: null,
  error: '',
}

function reduce(state: Connection, event: ConnectionEvent): Connection {
  switch (event.type) {
    case 'connecting':
      return { ...state, loaded: null, error: '' }
    case 'received':
      return { ...state, snapshot: event.snapshot, loaded: event.snapshot.incomplete ? null : event.scope }
    case 'failed':
      return { ...state, error: event.error }
  }
}

/** History pages load their own summaries, so only totals and strain filters need every session. */
const isBrowsing = (view: View) => view.name === 'history' && view.tab !== 'statistics' && !view.strain

/** Subscribes to the part of the journal that the current screen needs. */
export function useJournalConnection(
  repository: SessionRepository,
  view: View,
  mutations: OptimisticQueue,
  offline: OfflineSessionJournal,
  pending: boolean,
) {
  const browsing = isBrowsing(view)
  const needsAll = view.name === 'history' && !browsing
  const detailId = view.name === 'detail' ? view.id : undefined
  const requested = useMemo<JournalScope>(
    () => (needsAll ? 'all' : detailId ? { sessionId: detailId } : 'active'),
    [needsAll, detailId],
  )
  const [scope, setScope] = useState(requested)
  const [attempt, setAttempt] = useState(0)
  const [connection, dispatch] = useReducer(reduce, disconnected)

  useEffect(() => {
    // The full journal can acknowledge every queued edit. Keep a narrower
    // subscription until its edits settle, and reuse a full one across screens.
    if (requested === 'all' || !mutations.pending) {
      setScope(previous => (previous === 'all' ? previous : requested))
    }
  }, [requested, pending, mutations])

  useEffect(() => {
    let cancelled = false
    dispatch({ type: 'connecting' })
    const stop = repository.subscribe(
      snapshot => {
        if (cancelled) return
        dispatch({ type: 'received', snapshot, scope })
        if (!snapshot.incomplete) offline.receive(snapshot.store)
      },
      e => {
        if (cancelled) return
        cancelled = true
        stop()
        dispatch({ type: 'failed', error: syncError(e) })
      },
      scope,
    )
    return () => {
      cancelled = true
      stop()
    }
  }, [repository, offline, attempt, scope])

  const { snapshot, loaded, error } = connection
  return {
    snapshot,
    error,
    scope,
    /** Every session is loaded, so History can show totals and search. */
    complete: loaded === 'all',
    /** The server has answered for this screen. */
    ready: !error && loaded !== null && (loaded === 'all' || requested === 'active' || loaded === requested),
    browsing,
    /** The whole journal is neither loaded nor loading, so History needs its pages of summaries. */
    needsPages: requested !== 'all' && scope !== 'all',
    loadAll: useCallback(() => setScope('all'), []),
    reconnect: useCallback(() => setAttempt(n => n + 1), []),
  }
}
