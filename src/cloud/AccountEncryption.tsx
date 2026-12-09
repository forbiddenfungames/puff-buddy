import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { waitForPendingWrites } from 'firebase/firestore'
import { EncryptionSetting, UnlockNotes } from '../components/NoteEncryption'
import { PrivacySettings } from '../components/PrivacySettings'
import { journalDatabase } from './database'
import { forgetNoteKey, rememberNoteKey, savedNoteKey } from './deviceNoteKey'
import { deriveNoteKey, generateNoteSalt, type NoteKey } from './noteCrypto'
import { enablePasswordEncryption, migrateEncryptedNotes } from './noteVault'
import { useNoteEncryptionPolicy } from './useNoteEncryptionPolicy'
import { syncError } from './firebase'
import { SessionRepository } from './repository'
import type { AuthState } from './useAuth'

const progress = {
  encrypt: 'Encrypting your notes…', unlock: 'Unlocking your notes…',
  lock: 'Locking this tab…', trust: 'Trusting this browser…',
}

export function AccountEncryption({ auth, children }: {
  auth: AuthState
  children: (key: NoteKey | undefined, setting: (busy: boolean) => ReactNode) => ReactNode
}) {
  const uid = auth.user!.uid
  const email = auth.user!.email ?? uid
  const db = journalDatabase()
  const { policy, error: policyError, retry } = useNoteEncryptionPolicy(db, uid)
  const keyId = policy?.keyId
  const [key, setKey] = useState<NoteKey>()
  const [remembered, setRemembered] = useState(false)
  const [checked, setChecked] = useState<string>()
  const [working, setWorking] = useState<keyof typeof progress | null>(null)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const migrationAttempt = useRef<string>()

  useEffect(() => {
    if (!keyId) return
    let cancelled = false
    void savedNoteKey(uid).then(saved => {
      if (!cancelled && saved?.keyId === keyId) {
        setKey(saved)
        setRemembered(true)
      }
    }).catch(() => { /* Private browsing can still unlock in memory. */ }).finally(() => {
      if (!cancelled) setChecked(keyId)
    })
    return () => { cancelled = true }
  }, [uid, keyId])

  const run = useCallback(async (action: keyof typeof progress, operation: () => Promise<void>) => {
    if (inFlight.current) return
    inFlight.current = true; setWorking(action); setError('')
    try { await operation() }
    catch (e) { setError(syncError(e)) }
    finally { inFlight.current = false; setWorking(null) }
  }, [])
  const keep = async (candidate: NoteKey, remember: boolean) => {
    setKey(candidate)
    if (remember) {
      try { await rememberNoteKey(uid, candidate); setRemembered(true) }
      catch { setError('Your notes are unlocked for this visit. This browser could not save your trust preference.') }
    }
  }
  const enable = (password: string, remember: boolean) => run('encrypt', async () => {
    if (policy !== null) throw new Error('Review the current encryption setting before continuing.')
    if (!navigator.onLine) throw new Error('Connect to the internet to turn on encryption.')
    const salt = generateNoteSalt()
    const candidate = await deriveNoteKey(uid, password, salt)
    await waitForPendingWrites(db)
    await enablePasswordEncryption(db, uid, candidate, salt, async () => {
      migrationAttempt.current = candidate.keyId
      await keep(candidate, remember)
    })
  })
  const unlock = (password: string, remember: boolean) => run('unlock', async () => {
    if (!policy) throw new Error('Could not verify the encryption settings for this journal.')
    const candidate = await deriveNoteKey(uid, password, policy.salt)
    if (candidate.keyId !== policy.keyId) throw new Error('Incorrect notes password. Please try again.')
    await keep(candidate, remember)
  })
  const lock = () => run('lock', async () => {
    setKey(undefined)
    setRemembered(false)
    try { await forgetNoteKey(uid) }
    catch { throw new Error('This tab is locked. Clear the site’s data to remove trust from this browser.') }
  })

  const matched = key && key.keyId === keyId ? key : undefined
  useEffect(() => {
    if (policy?.status !== 'migrating' || !matched || policyError || working) return
    const resume = () => {
      if (inFlight.current || !navigator.onLine || migrationAttempt.current === matched.keyId) return
      migrationAttempt.current = matched.keyId
      void run('encrypt', () => migrateEncryptedNotes(db, uid, matched))
    }
    const reconnect = () => { migrationAttempt.current = undefined; resume() }
    resume()
    window.addEventListener('online', reconnect)
    return () => window.removeEventListener('online', reconnect)
  }, [db, uid, matched, policy?.status, policyError, working, run])

  if (!working && !policyError && ((policy === null && !key) || (policy?.status === 'ready' && matched))) {
    const rememberCurrent = () => run('trust', async () => {
      if (matched) await keep(matched, true)
    })
    return <>{error && <p className="sync-error" role="alert">{error}</p>}
      {children(matched, busy => <EncryptionSetting enabled={!!policy} busy={busy} remembered={remembered} email={email}
        onEnable={enable} onRemember={rememberCurrent} onLock={lock} />)}</>
  }

  const loadingKey = keyId && !matched && checked !== keyId
  const erase = () => auth.deleteAccount(async () => { await new SessionRepository(db, uid).eraseAccountData(); return true })
  return <main className="app note-gate"><section className="block data">
    {working && (working !== 'unlock' || matched) ? <p role="status">{progress[working]} Keep this tab open.</p>
      : policyError ? <><p className="sync-error" role="alert">{policyError}</p><button className="btn btn-ghost btn-sm" onClick={retry}>Retry</button></>
      : policy === undefined || (policy === null && key) || loadingKey ? <p role="status">Checking journal encryption… Connect to the internet if this is your first visit on this device.</p>
      : !matched ? <UnlockNotes email={email} busy={auth.busy || !!working} onUnlock={unlock} />
      : !error && navigator.onLine ? <p role="status">{progress.encrypt} Keep this tab open.</p>
      : <><h1>Finish encrypting your notes</h1><p className="data-copy">Some earlier notes may still be readable in the cloud. Reconnect and resume encryption.</p>
        <button className="btn btn-primary btn-sm" onClick={() => void run('encrypt', () => migrateEncryptedNotes(db, uid, matched))}>Resume encryption</button></>}
    {(error || auth.error) && <p className="sync-error" role="alert">{error || auth.error}</p>}
    <div className="data-actions"><button type="button" className="btn btn-ghost btn-sm" disabled={!!working || auth.busy} onClick={() => void auth.logout()}>Sign out</button></div>
  </section>
    {!working && policy && <details><summary>Privacy &amp; storage</summary><PrivacySettings busy={auth.busy}
      options={{ account: { email, pending: auth.busy, forget: auth.forgetDevice, erase } }} /></details>}
  </main>
}
