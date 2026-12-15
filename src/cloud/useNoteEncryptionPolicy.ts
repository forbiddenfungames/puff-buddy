import { useEffect, useState } from 'react'
import { doc, onSnapshot, type Firestore } from 'firebase/firestore'
import { notePolicyCacheKey } from './deviceNoteKey'
import { isDisabledNotePolicy, parseNotePolicy, type NotePolicy } from './noteVault'

// A cached document miss can also mean Firestore has never loaded the policy.
// Only a previously confirmed absence lets the unencrypted journal open offline.
type KnownPolicy = NotePolicy | null | undefined
export function readPolicySnapshot(
  data: unknown,
  cached: boolean,
  previous: KnownPolicy,
  verifyAbsence = true,
): KnownPolicy {
  if (cached && (data === undefined || isDisabledNotePolicy(data))) {
    // While online, check for enrollment on another device before displaying
    // old plaintext from this browser. Cached encrypted policies remain safe.
    return previous === null && verifyAbsence ? undefined : previous
  }
  return parseNotePolicy(data)
}

export function useNoteEncryptionPolicy(db: Firestore, uid: string) {
  const [policy, setPolicy] = useState<KnownPolicy>()
  const [disabledKeyId, setDisabledKeyId] = useState<string>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let last: KnownPolicy
    const cacheKey = notePolicyCacheKey(uid)
    try {
      const stored = localStorage.getItem(cacheKey)
      if (stored) last = readPolicySnapshot(JSON.parse(stored) ?? undefined, false, undefined)
    } catch {
      /* Wait for Firestore if browser storage is unavailable or invalid. */
    }
    setError('')
    setPolicy(undefined)
    let cachedMiss = false
    let confirmedThisVisit = false
    const offline = () => {
      if (cachedMiss) setPolicy(last)
    }
    window.addEventListener('offline', offline)
    const stop = onSnapshot(
      doc(db, 'users', uid, 'security', 'notes'),
      { includeMetadataChanges: true },
      snapshot => {
        if (snapshot.metadata.hasPendingWrites) return
        try {
          const data = snapshot.data()
          cachedMiss = snapshot.metadata.fromCache && (!snapshot.exists() || isDisabledNotePolicy(data))
          if (!snapshot.metadata.fromCache) confirmedThisVisit = true
          const current = readPolicySnapshot(
            data,
            snapshot.metadata.fromCache,
            last,
            navigator.onLine && !confirmedThisVisit,
          )
          if (current !== undefined) last = current
          if (!snapshot.metadata.fromCache) {
            setDisabledKeyId(isDisabledNotePolicy(data) ? data.keyId : undefined)
            try {
              localStorage.setItem(cacheKey, JSON.stringify(last))
            } catch {
              /* Online use still works. */
            }
          }
          setPolicy(current)
          setError('')
        } catch (e) {
          setPolicy(undefined)
          setError((e as Error).message)
        }
      },
      () => {
        cachedMiss = false
        setPolicy(undefined)
        setError(
          'Could not verify journal encryption. Check your connection and that the current database rules are published, then retry.',
        )
      },
    )
    return () => {
      stop()
      window.removeEventListener('offline', offline)
    }
  }, [db, uid, attempt])
  return { policy, disabledKeyId, error, retry: () => setAttempt(n => n + 1) }
}
