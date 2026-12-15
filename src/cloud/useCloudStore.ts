import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ImportedData } from '../dataio'
import type { View } from '../navigation'
import type { JournalActions } from '../sessionRules'
import type { Session } from '../types'
import { useUnloadWarning } from '../useUnloadWarning'
import { journalDatabase } from './database'
import type { DeviceCopy } from './deviceRecovery'
import { syncError } from './firebase'
import { migrateDevice } from './migration'
import { emptyStore } from './model'
import type { NoteKey } from './noteCrypto'
import { OfflineSessionJournal } from './offlineSessionJournal'
import { optimisticActions } from './optimisticActions'
import { OptimisticQueue } from './optimisticQueue'
import { damageMessage } from './records'
import { SessionRepository } from './repository'
import { useHistoryPages } from './useHistoryPages'
import { useJournalConnection } from './useJournalConnection'

/**
 * One account's journal: the server's data with this device's unsaved changes
 * on top. The account and key are fixed for the life of the component, because
 * queued changes belong to them. Mount it with a new React key to change either.
 */
export function useCloudStore(userId: string, view: View, key?: NoteKey) {
  const [store, setStore] = useState(emptyStore)
  const [pending, setPending] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [offlineError, setOfflineError] = useState('')
  const [notice, setNotice] = useState('')
  const working = useRef(false)
  const reconcileOnRetry = useRef(false)

  const [{ repository, mutations, offline }] = useState(() => {
    const repository = new SessionRepository(journalDatabase(), userId, key)
    const mutations = new OptimisticQueue(
      emptyStore(),
      (next, saving) => {
        setStore(next)
        setPending(saving)
      },
      e => {
        reconcileOnRetry.current = true
        setError(
          'Sync was interrupted. Some changes may already be saved. Choose Retry sync to check the latest data and finish any interrupted cleanup. ' +
            syncError(e),
        )
      },
    )
    const offline = new OfflineSessionJournal(
      userId,
      repository,
      next => mutations.receive(next),
      e => setOfflineError(syncError(e)),
      setNotice,
      () => !mutations.pendingBarrier,
    )
    return { repository, mutations, offline }
  })
  useEffect(() => offline.connect(), [offline])
  useEffect(() => {
    if (!pending) offline.retry()
  }, [offline, pending])
  useUnloadWarning(pending)

  const connection = useJournalConnection(repository, view, mutations, offline, pending)
  const { snapshot, reconnect, loadAll } = connection
  const [visitedHistory, setVisitedHistory] = useState(false)
  useEffect(() => {
    if (connection.browsing) setVisitedHistory(true)
  }, [connection.browsing])
  const historyPage = useHistoryPages(repository, (connection.browsing || visitedHistory) && connection.needsPages)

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
        setError(syncError(e))
        return undefined
      } finally {
        working.current = false
        setBusy(false)
      }
    },
    [mutations, snapshot.pending, offline],
  )

  const uploadDeviceCopy = async (copy: DeviceCopy) => {
    const message = await perform(() => migrateDevice(repository, userId, copy))
    if (message) setNotice(message)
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

  // Sessions recorded here open before the server has seen them.
  const pendingIds = new Set(offline.entries.map(entry => entry.session.id))
  const offlinePending = pendingIds.size > 0
  const locallyReady =
    (view.name === 'detail' && pendingIds.has(view.id)) ||
    (view.name === 'session' && (offlinePending || (!!snapshot.incomplete && !navigator.onLine)))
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
  const localHistory = store.sessions.filter(s => pendingIds.has(s.id))
  const page = localHistory.length
    ? {
        ...historyPage,
        sessions: [...localHistory, ...historyPage.sessions.filter(s => !pendingIds.has(s.id))].sort(
          (a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id),
        ),
      }
    : historyPage
  const damaged = damageMessage({
    sessions: [...new Set([...(snapshot.damage?.sessions ?? []), ...(historyPage.damaged ?? [])])],
    entries: snapshot.damage?.entries ?? 0,
  })
  return {
    store,
    actions,
    ready: !connection.error && (locallyReady || connection.ready),
    busy,
    error: connection.error || offlineError || error,
    loadFailed: !!connection.error,
    notice,
    damaged,
    historyLoaded: connection.complete,
    historyRequested: connection.scope === 'all',
    requestJournal: loadAll,
    historyPage: page,
    watchSession,
    loadStrainHistory,
    pending: snapshot.pending || pending || offlinePending,
    offlinePending,
    canSignOutWithPending: offlinePending && !snapshot.pending && !pending,
    cached: snapshot.cached,
    incomplete: !locallyReady && connection.scope !== 'all' && !!snapshot.incomplete,
    retry: () => {
      // Reconcile edits even if their session was finished or deleted while disconnected.
      if (reconcileOnRetry.current || mutations.pending) loadAll()
      reconcileOnRetry.current = false
      setError('')
      setOfflineError('')
      offline.reload()
      reconnect()
    },
    uploadDeviceCopy,
    eraseAccountData,
  }
}

export type CloudState = ReturnType<typeof useCloudStore>
