import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ImportedData } from '../dataio'
import type { View } from '../navigation'
import type { Session } from '../types'
import { syncError } from './firebase'
import { journalDatabase } from './database'
import { emptyStore } from './model'
import { migrateDevice } from './migration'
import type { DeviceCopy } from './deviceRecovery'
import { SessionRepository, type CloudSnapshot, type JournalScope } from './repository'
import { OptimisticQueue } from './optimisticQueue'
import { damageMessage } from './records'
import { OfflineSessionJournal } from './offlineSessionJournal'
import { optimisticActions } from './optimisticActions'
import type { JournalActions } from '../sessionRules'
import type { NoteKey } from './noteCrypto'
import { useHistoryPages } from './useHistoryPages'

export function useCloudStore(userId: string, view: View, key?: NoteKey) {
  const repository = useMemo(() => new SessionRepository(journalDatabase(), userId, key), [userId, key])
  const needsHistory = view.name === 'history' && (view.tab === 'statistics' || !!view.strain)
  const detailId = view.name === 'detail' ? view.id : undefined
  const requested = useMemo<JournalScope>(
    () => (needsHistory ? 'all' : detailId ? { sessionId: detailId } : 'active'),
    [needsHistory, detailId],
  )
  const [scope, setScope] = useState(requested)
  const requestJournal = useCallback(() => setScope('all'), [])
  const browse = view.name === 'history' && !needsHistory
  const [visitedHistory, setVisitedHistory] = useState(false)
  useEffect(() => {
    if (browse) setVisitedHistory(true)
  }, [browse])
  const historyPage = useHistoryPages(repository, (browse || visitedHistory) && requested !== 'all' && scope !== 'all')
  const [loaded, setLoaded] = useState<JournalScope | null>(null)
  const [snapshot, setSnapshot] = useState<CloudSnapshot>({ store: emptyStore(), pending: false, cached: true })
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState(false)
  const [store, setStore] = useState(emptyStore)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [retry, setRetry] = useState(0)
  const mounted = useRef(true)
  const working = useRef(false)
  const reconcileOnRetry = useRef(false)
  const mutations = useMemo(
    () =>
      new OptimisticQueue(
        emptyStore(),
        (next, saving) => {
          if (mounted.current) {
            setStore(next)
            setPending(saving)
          }
        },
        e => {
          reconcileOnRetry.current = true
          if (mounted.current)
            setError(
              'Sync was interrupted. Some changes may already be saved. Choose Retry sync to check the latest data and finish any interrupted cleanup. ' +
                syncError(e),
            )
        },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each repository needs its own queue with no pending changes
    [repository],
  )
  const [offlineError, setOfflineError] = useState('')
  const offline = useMemo(
    () =>
      new OfflineSessionJournal(
        userId,
        repository,
        next => mutations.receive(next),
        e => setOfflineError(syncError(e)),
        setNotice,
        () => !mutations.pendingBarrier,
      ),
    [userId, repository, mutations],
  )
  useEffect(() => offline.connect(), [offline])
  useEffect(() => {
    if (!pending) offline.retry()
  }, [offline, pending])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    if (!pending) return
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!mutations.pending) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [mutations, pending])

  useEffect(() => {
    // The full journal can acknowledge every queued edit. Keep a narrower
    // subscription until its edits settle, and reuse a full one across screens.
    if (requested === 'all' || !mutations.pending) {
      setScope(previous => (previous === 'all' ? previous : requested))
    }
  }, [requested, pending, mutations])

  useEffect(() => {
    let cancelled = false
    setLoadError('')
    setLoaded(null)
    const stop = repository.subscribe(
      next => {
        if (cancelled) return
        setSnapshot(next)
        if (next.incomplete) {
          setLoaded(null)
          return
        }
        offline.receive(next.store)
        setLoaded(scope)
      },
      e => {
        if (cancelled) return
        cancelled = true
        stop()
        setLoadError(syncError(e))
      },
      scope,
    )
    return () => {
      cancelled = true
      stop()
    }
  }, [repository, offline, retry, scope])

  const perform = useCallback(
    async <T>(operation: () => Promise<T>): Promise<T | undefined> => {
      if (working.current) return undefined
      if (mutations.pending || snapshot.pending || offline.entries.length) {
        setError('Wait for pending changes to sync before continuing.')
        return undefined
      }
      if (!navigator.onLine) {
        setError('Connect to the internet to continue.')
        return undefined
      }
      working.current = true
      setBusy(true)
      setError('')
      setNotice('')
      try {
        return await operation()
      } catch (e) {
        if (mounted.current) setError(syncError(e))
        return undefined
      } finally {
        working.current = false
        if (mounted.current) setBusy(false)
      }
    },
    [mutations, snapshot.pending, offline],
  )

  const uploadDeviceCopy = async (copy: DeviceCopy) => {
    const message = await perform(() => migrateDevice(repository, userId, copy))
    if (message && mounted.current) setNotice(message)
  }

  const eraseAccountData = async () => {
    const erased = await perform(async () => {
      await repository.eraseAccountData()
      return true
    })
    return erased === true
  }

  const actions = useMemo(
    () =>
      ({
        ...optimisticActions(
          repository,
          mutations,
          online => {
            if (working.current) return false
            if (online && !navigator.onLine) {
              setError(
                'This change needs a connection. You can start and finish sessions and record moods and notes offline.',
              )
              return false
            }
            if (online && offline.entries.length) {
              setError('Wait for your session to sync before making this change.')
              return false
            }
            setError('')
            return true
          },
          {
            // A browser that blocks local storage can still transact while connected.
            needed: () => offline.storageAvailable || !navigator.onLine || snapshot.cached,
            record: offline.record,
          },
        ),
        async importData(data: ImportedData) {
          const result = await perform(() => repository.importData(data, false))
          if (!result) throw new Error('Import did not finish. Your backup is unchanged; reconnect and try again.')
          return result
        },
      }) satisfies JournalActions,
    [repository, mutations, perform, snapshot.cached, offline],
  )

  const localDetail = detailId !== undefined && offline.entries.some(e => e.session.id === detailId)
  const locallyReady =
    localDetail ||
    (view.name === 'session' && (offline.entries.length > 0 || (snapshot.incomplete && !navigator.onLine)))
  const ready =
    !loadError &&
    (!!locallyReady || (loaded !== null && (loaded === 'all' || requested === 'active' || loaded === requested)))
  const loadStrainHistory = useCallback(() => repository.customStrains(), [repository])
  const watchSession = useCallback(
    (id: string, receive: (session: Session | undefined, cached: boolean) => void, fail: (message: string) => void) =>
      repository.subscribe(
        ({ store, cached }) => {
          receive(
            store.sessions.find(s => s.id === id),
            cached,
          )
        },
        e => fail(syncError(e)),
        { sessionId: id },
      ),
    [repository],
  )
  const pendingIds = new Set(offline.entries.map(entry => entry.session.id))
  const localHistory = store.sessions.filter(s => pendingIds.has(s.id))
  const page = localHistory.length
    ? {
        ...historyPage,
        sessions: [...localHistory, ...historyPage.sessions.filter(s => !pendingIds.has(s.id))].sort(
          (a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id),
        ),
      }
    : historyPage
  const offlinePending = pendingIds.size > 0
  const damaged = damageMessage({
    sessions: [...new Set([...(snapshot.damage?.sessions ?? []), ...(historyPage.damaged ?? [])])],
    entries: snapshot.damage?.entries ?? 0,
  })
  return {
    store,
    actions,
    ready,
    busy,
    error: loadError || offlineError || error,
    loadFailed: !!loadError,
    notice,
    damaged,
    historyLoaded: loaded === 'all',
    historyRequested: scope === 'all',
    requestJournal,
    historyPage: page,
    watchSession,
    loadStrainHistory,
    pending: snapshot.pending || pending || offlinePending,
    offlinePending,
    canSignOutWithPending: offlinePending && !snapshot.pending && !pending,
    cached: snapshot.cached,
    incomplete: !locallyReady && scope !== 'all' && !!snapshot.incomplete,
    retry: () => {
      // Reconcile edits even if their session was finished or deleted while disconnected.
      if (reconcileOnRetry.current || mutations.pending) setScope('all')
      reconcileOnRetry.current = false
      setError('')
      setOfflineError('')
      offline.reload()
      setRetry(n => n + 1)
    },
    uploadDeviceCopy,
    eraseAccountData,
  }
}

export type CloudState = ReturnType<typeof useCloudStore>
