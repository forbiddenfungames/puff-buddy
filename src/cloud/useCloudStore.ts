import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ImportedData } from '../dataio'
import { syncError } from './firebase'
import { db } from './database'
import { emptyStore } from './model'
import { migrateDevice } from './migration'
import { deviceCopies } from './deviceRecovery'
import { SessionRepository, type CloudSnapshot } from './repository'
import { OptimisticQueue } from './optimisticQueue'
import { optimisticActions } from './optimisticActions'

export function useCloudStore(userId: string) {
  const repository = useMemo(() => new SessionRepository(db!, userId), [userId])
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
    if (mounted.current) setError('Changes could not be saved. Unsaved actions were rolled back; please try again. ' + syncError(e))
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

  useEffect(() => {
    let cancelled = false
    working.current = true; setBusy(true)
    migrateDevice(repository, userId).then(message => {
      if (!cancelled && message) setNotice(message)
    }).catch(e => { if (!cancelled) setError('Your device history has not finished uploading. ' + syncError(e)) }).finally(() => {
      if (!cancelled) { working.current = false; setBusy(false) }
    })
    return () => { cancelled = true }
  }, [repository, userId, retry])

  const perform = useCallback(async <T,>(operation: () => Promise<T>): Promise<T | undefined> => {
    if (working.current) return undefined
    if (mutations.pending) { setError('Wait for pending changes to sync before importing or restoring history.'); return undefined }
    if (!navigator.onLine) {
      setError('Connect to start, change, or end a shared session. You can still add moods and notes to the current puff while offline.')
      return undefined
    }
    working.current = true; setBusy(true); setError('')
    try { return await operation() }
    catch (e) { if (mounted.current) setError(syncError(e)); return undefined }
    finally { working.current = false; if (mounted.current) setBusy(false) }
  }, [mutations])

  const restoreDeviceCopy = async (key: string) => {
    const result = await perform(async () => {
      const saved = deviceCopies(userId).find(c => c.kind === 'backup' && c.key === key)
      if (!saved?.data) throw new Error('This recovery copy could not be read. Download it to keep it for recovery.')
      return repository.importData(saved.data, false)
    })
    if (result) setNotice(`Recovery checked: ${result.added} session${result.added === 1 ? '' : 's'} added. Existing sessions and intentional deletions were kept. Your device backup is still available.`)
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
    retry: () => setRetry(n => n + 1), restoreDeviceCopy,
  }
}

export type CloudState = ReturnType<typeof useCloudStore>
