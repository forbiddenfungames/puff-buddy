import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ImportedData } from '../dataio'
import { syncError } from './firebase'
import { databaseForUser } from './database'
import { emptyStore } from './model'
import { migrateDevice } from './migration'
import type { DeviceCopy } from './deviceRecovery'
import { SessionRepository, type CloudSnapshot } from './repository'
import { OptimisticQueue } from './optimisticQueue'
import { optimisticActions } from './optimisticActions'

export function useCloudStore(userId: string) {
  const repository = useMemo(() => new SessionRepository(databaseForUser(userId), userId), [userId])
  const [snapshot, setSnapshot] = useState<CloudSnapshot>({ store: emptyStore(), pending: false, cached: true })
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState(false)
  const [store, setStore] = useState(emptyStore)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [retry, setRetry] = useState(0)
  const mounted = useRef(true)
  const working = useRef(false)
  const mutations = useMemo(() => new OptimisticQueue(emptyStore(), (next, saving) => {
    if (mounted.current) { setStore(next); setPending(saving) }
  }, e => {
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
    let cancelled = false
    setError(''); setReady(false)
    const stop = repository.subscribe(next => {
      if (cancelled) return
      setSnapshot(next); mutations.receive(next.store); setReady(true)
    }, e => { if (!cancelled) { setError(syncError(e)); setReady(false) } })
    return () => { cancelled = true; stop() }
  }, [repository, mutations, retry])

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

  return {
    store, actions, ready, busy, error, notice,
    pending: snapshot.pending || pending, cached: snapshot.cached,
    retry: () => setRetry(n => n + 1), uploadDeviceCopy, eraseAccountData,
  }
}

export type CloudState = ReturnType<typeof useCloudStore>
