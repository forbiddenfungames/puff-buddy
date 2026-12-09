import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ImportedData } from '../dataio'
import type { View } from '../navigation'
import type { Session } from '../types'
import { syncError } from './firebase'
import { databaseForUser } from './database'
import { emptyStore } from './model'
import { migrateDevice } from './migration'
import type { DeviceCopy } from './deviceRecovery'
import { SessionRepository, type CloudSnapshot, type JournalScope } from './repository'
import { OptimisticQueue } from './optimisticQueue'
import { optimisticActions } from './optimisticActions'
import { useHistoryPages } from './useHistoryPages'

export function useCloudStore(userId: string, view: View) {
  const repository = useMemo(() => new SessionRepository(databaseForUser(userId), userId), [userId])
  const needsHistory = view.name === 'history' && (view.tab === 'statistics' || !!view.strain)
  const detailId = view.name === 'detail' ? view.id : undefined
  const requested = useMemo<JournalScope>(() => needsHistory ? 'all' : detailId ? { sessionId: detailId } : 'active', [needsHistory, detailId])
  const [scope, setScope] = useState(requested)
  const requestJournal = useCallback(() => setScope('all'), [])
  const browse = view.name === 'history' && !needsHistory
  const [visitedHistory, setVisitedHistory] = useState(false)
  useEffect(() => { if (browse) setVisitedHistory(true) }, [browse])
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
  const mutations = useMemo(() => new OptimisticQueue(emptyStore(), (next, saving) => {
    if (mounted.current) { setStore(next); setPending(saving) }
  }, e => {
    reconcileOnRetry.current = true
    if (mounted.current) setError('Sync was interrupted. Some changes may already be saved. Choose Retry sync to check the latest data and finish any interrupted cleanup. ' + syncError(e))
  }), [repository])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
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
      setScope(previous => previous === 'all' ? previous : requested)
    }
  }, [requested, pending, mutations])

  useEffect(() => {
    let cancelled = false
    setLoadError(''); setLoaded(null)
    const stop = repository.subscribe(next => {
      if (cancelled) return
      setSnapshot(next)
      if (next.incomplete) {
        setLoaded(null)
        return
      }
      mutations.receive(next.store); setLoaded(scope)
    }, e => {
      if (cancelled) return
      cancelled = true
      stop()
      setLoadError(syncError(e))
    }, scope)
    return () => { cancelled = true; stop() }
  }, [repository, mutations, retry, scope])

  const perform = useCallback(async <T,>(operation: () => Promise<T>): Promise<T | undefined> => {
    if (working.current) return undefined
    if (mutations.pending || snapshot.pending) { setError('Wait for pending changes to sync before continuing.'); return undefined }
    if (!navigator.onLine) {
      setError('Connect to the internet to continue.')
      return undefined
    }
    working.current = true; setBusy(true); setError(''); setNotice('')
    try { return await operation() }
    catch (e) { if (mounted.current) setError(syncError(e)); return undefined }
    finally { working.current = false; if (mounted.current) setBusy(false) }
  }, [mutations, snapshot.pending])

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

  const actions = useMemo(() => ({
    ...optimisticActions(repository, mutations, online => {
      if (working.current) return false
      if (online && !navigator.onLine) {
        setError('Connect to start, change, or end a shared session. You can still add moods and notes to the current puff while offline.')
        return false
      }
      setError('')
      return true
    }),
    async importData(data: ImportedData) {
      const result = await perform(() => repository.importData(data, false))
      if (!result) throw new Error('Import did not finish. Your backup is unchanged; reconnect and try again.')
      return result
    },
  }), [repository, mutations, perform])

  const ready = !loadError && loaded !== null && (loaded === 'all' || requested === 'active' || loaded === requested)
  const loadStrainHistory = useCallback(() => repository.customStrains(), [repository])
  const watchSession = useCallback((id: string, receive: (session: Session | undefined, cached: boolean) => void,
    fail: (message: string) => void) => repository.subscribe(({ store, cached }) => {
      receive(store.sessions.find(s => s.id === id), cached)
    }, e => fail(syncError(e)), { sessionId: id }), [repository])
  return {
    store, actions, ready, busy, error: loadError || error, loadFailed: !!loadError, notice,
    historyLoaded: loaded === 'all', historyRequested: scope === 'all', requestJournal, historyPage, watchSession, loadStrainHistory,
    pending: snapshot.pending || pending, cached: snapshot.cached, incomplete: scope !== 'all' && !!snapshot.incomplete,
    retry: () => {
      // Reconcile edits even if their session was finished or deleted while disconnected.
      if (reconcileOnRetry.current || mutations.pending) setScope('all')
      reconcileOnRetry.current = false
      setError(''); setRetry(n => n + 1)
    }, uploadDeviceCopy, eraseAccountData,
  }
}

export type CloudState = ReturnType<typeof useCloudStore>
