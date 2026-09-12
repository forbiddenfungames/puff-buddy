import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ImportedData } from '../dataio'
import type { PuffEvent, Session } from '../types'
import { uid, type StartInput } from '../useStore'
import { endTimeError, latestActivityAt } from '../sessionTiming'
import { syncError } from './firebase'
import { db } from './database'
import { emptyStore } from './model'
import { migrateDevice } from './migration'
import { deviceCopies } from './deviceRecovery'
import { SessionRepository, type CloudSnapshot } from './repository'

export function useCloudStore(userId: string) {
  const repository = useMemo(() => new SessionRepository(db!, userId), [userId])
  const [snapshot, setSnapshot] = useState<CloudSnapshot>({ store: emptyStore(), pending: false, cached: true })
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [writes, setWrites] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [retry, setRetry] = useState(0)
  const mounted = useRef(true)
  const working = useRef(false)
  const current = useRef(snapshot.store)
  current.current = snapshot.store

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    let cancelled = false
    setError(''); setReady(false)
    const stop = repository.subscribe(next => {
      if (cancelled) return
      setSnapshot(next); setReady(true)
    }, e => { if (!cancelled) { setError(syncError(e)); setReady(false) } })
    return () => { cancelled = true; stop() }
  }, [repository, retry])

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
    if (!navigator.onLine) {
      setError('Connect to start, change, or end a shared session. You can still add moods and notes to the current puff while offline.')
      return undefined
    }
    working.current = true; setBusy(true); setError('')
    try { return await operation() }
    catch (e) { if (mounted.current) setError(syncError(e)); return undefined }
    finally { working.current = false; if (mounted.current) setBusy(false) }
  }, [])

  const queue = useCallback((operation: () => Promise<void>) => {
    setWrites(n => n + 1)
    operation().catch(e => { if (mounted.current) setError(syncError(e)) }).finally(() => {
      if (mounted.current) setWrites(n => n - 1)
    })
  }, [])

  const restoreDeviceCopy = async (key: string) => {
    const result = await perform(async () => {
      const saved = deviceCopies(userId).find(c => c.kind === 'backup' && c.key === key)
      if (!saved?.data) throw new Error('This recovery copy could not be read. Download it to keep it for recovery.')
      return repository.importData(saved.data, false)
    })
    if (result) setNotice(`Recovery checked: ${result.added} session${result.added === 1 ? '' : 's'} added. Existing sessions and intentional deletions were kept. Your device backup is still available.`)
  }

  const actions = useMemo(() => {
    const active = () => current.current.active
    const addEvent = (event: PuffEvent) => {
      const s = active()
      if (s) queue(() => repository.addEvent(s.id, s.puffs[s.puffs.length - 1].n, event))
    }
    return {
      startSession(input: StartInput) {
        const now = Date.now()
        const session: Session = { ...input, id: uid(), startedAt: now, puffs: [{ n: 1, startedAt: now, events: [] }] }
        return perform(() => repository.start(session))
      },
      addMood(emoji: string, label: string) { addEvent({ id: uid(), at: Date.now(), kind: 'mood', emoji, label }) },
      addNote(text: string) { addEvent({ id: uid(), at: Date.now(), kind: 'note', text }) },
      removeEvent(id: string) {
        const s = active()
        if (s) queue(() => repository.removeEvent(s.id, s.puffs[s.puffs.length - 1].n, id))
      },
      anotherPuff() {
        const s = active()
        return s ? perform(() => repository.another(s.id, s.puffs[s.puffs.length - 1].n, Date.now())) : undefined
      },
      async finishSession(endedAt?: number) {
        const s = active()
        if (!s) return null
        const now = Date.now()
        const end = endedAt ?? now
        const error = endTimeError(end, latestActivityAt(s), now)
        if (error) throw new Error(error)
        return (await perform(async () => { await repository.finish(s.id, s.puffs[s.puffs.length - 1].n, end); return s.id })) ?? null
      },
      async resumeSession(id: string) { return (await perform(async () => { await repository.resume(id); return true })) ?? false },
      async removePuffs(id: string, numbers: number[]) {
        return (await perform(async () => { await repository.removePuffs(id, numbers); return true })) ?? false
      },
      async discardPuff(n: number) {
        const s = active()
        if (!s) return false
        return (await perform(async () => { await repository.discardPuff(s.id, n); return true })) ?? false
      },
      deleteSession(id: string) { return perform(() => repository.removeSession(id)) },
      async importData(data: ImportedData) {
        const result = await perform(() => repository.importData(data, false))
        if (!result) throw new Error('Import did not finish. Your backup is unchanged; reconnect and try again.')
        return result
      },
    }
  }, [repository, perform, queue])

  return {
    store: snapshot.store, actions, ready, busy, error, notice,
    pending: snapshot.pending || writes > 0, cached: snapshot.cached,
    retry: () => setRetry(n => n + 1), restoreDeviceCopy,
  }
}

export type CloudState = ReturnType<typeof useCloudStore>
