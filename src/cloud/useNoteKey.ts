import { useCallback, useEffect, useRef, useState } from 'react'
import { waitForPendingWrites } from 'firebase/firestore'
import { journalDatabase } from './database'
import { forgetNoteKey, rememberNoteKey, savedNoteKey } from './deviceNoteKey'
import { encryptionView, type EncryptionWork } from './encryptionView'
import { syncError } from './firebase'
import { deriveNoteKey, generateNoteSalt, type NoteKey } from './noteCrypto'
import { disablePasswordEncryption, enablePasswordEncryption, migrateEncryptedNotes } from './noteVault'
import type { AuthState } from './useAuth'
import { useNoteEncryptionPolicy } from './useNoteEncryptionPolicy'

/** Holds this tab's key to one account's notes and runs every change to its encryption. */
export function useNoteKey(uid: string, confirmAccount: AuthState['confirmAccount']) {
  const db = journalDatabase()
  const { policy, disabledKeyId, error: policyError, retry } = useNoteEncryptionPolicy(db, uid)
  const keyId = policy?.keyId
  const [key, setKey] = useState<NoteKey>()
  const [rememberedKeyId, setRememberedKeyId] = useState<string>()
  const [finishedDecryption, setFinishedDecryption] = useState<string>()
  const [checked, setChecked] = useState<string>()
  const [working, setWorking] = useState<EncryptionWork | null>(null)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const migrationAttempt = useRef<string>()
  const newEnrollment = useRef<string>()

  useEffect(() => {
    if (keyId && newEnrollment.current === keyId) newEnrollment.current = undefined
  }, [keyId, key])

  useEffect(() => {
    if (!disabledKeyId) return
    // The listener can deliver the previous off marker after a fresh enrollment.
    setKey(current =>
      current && current.keyId === newEnrollment.current && current.keyId !== disabledKeyId ? current : undefined,
    )
    setRememberedKeyId(current => (current === disabledKeyId ? undefined : current))
    void forgetNoteKey(uid, disabledKeyId).catch(() => {
      setError('This browser could not remove its old trusted key. It cannot unlock a new enrollment.')
    })
  }, [uid, disabledKeyId])

  useEffect(() => {
    if (!keyId) return
    let cancelled = false
    void savedNoteKey(uid)
      .then(saved => {
        if (!cancelled && saved?.keyId === keyId) {
          setKey(saved)
          setRememberedKeyId(saved.keyId)
        }
      })
      .catch(() => {
        /* Private browsing can still unlock in memory. */
      })
      .finally(() => {
        if (!cancelled) setChecked(keyId)
      })
    return () => {
      cancelled = true
    }
  }, [uid, keyId])

  const run = useCallback(async (action: EncryptionWork, operation: () => Promise<void>) => {
    if (inFlight.current) return
    inFlight.current = true
    setWorking(action)
    setError('')
    try {
      await operation()
    } catch (e) {
      setError(syncError(e))
    } finally {
      inFlight.current = false
      setWorking(null)
    }
  }, [])
  const setBrowserTrust = async (candidate: NoteKey, remember: boolean) => {
    try {
      if (remember) await rememberNoteKey(uid, candidate)
      else await forgetNoteKey(uid, candidate.keyId)
      setRememberedKeyId(remember ? candidate.keyId : undefined)
    } catch {
      throw new Error('This browser could not save your trust preference.')
    }
  }
  const keep = async (candidate: NoteKey, remember: boolean) => {
    setKey(candidate)
    if (remember) {
      try {
        await setBrowserTrust(candidate, true)
      } catch {
        setError('Your notes are unlocked for this visit. This browser could not save your trust preference.')
      }
    }
  }
  const enable = (password: string, remember: boolean) =>
    run('encrypt', async () => {
      if (policy !== null) throw new Error('Review the current encryption setting before continuing.')
      if (!navigator.onLine) throw new Error('Connect to the internet to turn on encryption.')
      const salt = generateNoteSalt()
      const candidate = await deriveNoteKey(uid, password, salt)
      await waitForPendingWrites(db)
      await enablePasswordEncryption(db, uid, candidate, salt, async () => {
        migrationAttempt.current = candidate.keyId
        newEnrollment.current = candidate.keyId
        await keep(candidate, remember)
      })
    })
  const keyFromPassword = async (password: string) => {
    if (!policy) throw new Error('Could not verify the encryption settings for this journal.')
    const candidate = await deriveNoteKey(uid, password, policy.salt)
    if (candidate.keyId !== policy.keyId) throw new Error('Incorrect journal password. Please try again.')
    return candidate
  }
  const unlock = (password: string, remember: boolean) =>
    run('unlock', async () => {
      await keep(await keyFromPassword(password), remember)
    })
  const lock = () =>
    run('lock', async () => {
      setKey(undefined)
      setRememberedKeyId(undefined)
      try {
        await forgetNoteKey(uid, keyId)
      } catch {
        throw new Error('This tab is locked. Clear the site’s data to remove trust from this browser.')
      }
    })

  const matched = key && key.keyId === keyId ? key : undefined
  const remembered = !!matched && rememberedKeyId === matched.keyId
  const disable = (remember?: boolean) =>
    run('decrypt', async () => {
      if (!matched || (policy?.status !== 'ready' && policy?.status !== 'decrypting')) {
        throw new Error('Unlock this journal before turning off encryption.')
      }
      if (!navigator.onLine) throw new Error('Connect to the internet to turn off encryption.')
      if (policy.status === 'ready') await confirmAccount()
      await waitForPendingWrites(db)
      await disablePasswordEncryption(db, uid, matched, async () => {
        if (remember === undefined || remember === remembered) return
        // Local storage can be unavailable after the cloud transition has started.
        // Finishing decryption retires the trusted key on every device.
        try {
          await setBrowserTrust(matched, remember)
        } catch {
          setError('This browser could not save your trust preference during decryption.')
        }
      })
      setFinishedDecryption(matched.keyId)
    })
  useEffect(() => {
    if (policy?.status !== 'migrating' || !matched || policyError || working) return
    const resume = () => {
      if (inFlight.current || !navigator.onLine || migrationAttempt.current === matched.keyId) return
      migrationAttempt.current = matched.keyId
      void run('encrypt', () => migrateEncryptedNotes(db, uid, matched))
    }
    const reconnect = () => {
      migrationAttempt.current = undefined
      resume()
    }
    resume()
    window.addEventListener('online', reconnect)
    return () => window.removeEventListener('online', reconnect)
  }, [db, uid, matched, policy?.status, policyError, working, run])

  const view = encryptionView({
    policy,
    policyFailed: !!policyError,
    hasKey: !!key,
    unlocked: !!matched,
    trustChecked: checked === keyId,
    work: working,
    decrypted: !!matched && finishedDecryption === matched.keyId,
    failed: !!error,
    online: navigator.onLine,
  })
  return {
    view,
    /** Present only while it fits the account's current encryption setting. */
    key: matched,
    encrypted: !!policy,
    remembered,
    working,
    error,
    policyError,
    retryPolicy: retry,
    enable,
    unlock,
    lock,
    disable,
    async verifyPassword(password: string) {
      await keyFromPassword(password)
    },
    async setTrust(remember: boolean) {
      if (!matched) throw new Error('Unlock your journal to update browser trust.')
      await setBrowserTrust(matched, remember)
    },
    resumeEncryption: async () => {
      if (matched) await run('encrypt', () => migrateEncryptedNotes(db, uid, matched))
    },
  }
}
