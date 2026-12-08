import { useEffect, useRef, useState } from 'react'
import { deleteUser, GoogleAuthProvider, onAuthStateChanged, reauthenticateWithPopup, signInWithPopup, signOut, type User } from 'firebase/auth'
import { auth, firebaseConfigured, syncError, useTabPersistence } from './firebase'
import { eraseWithReauthentication, trustDevice } from './accountPrivacy'
import { clearAccountDeviceCopies } from './deviceRecovery'
import { clearSetupDraft } from '../setupDraft'

function google() {
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  return provider
}

export function useAuth() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(firebaseConfigured)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const changing = useRef(false)
  const previous = useRef<string>()
  useEffect(() => {
    const client = auth
    if (!client) return
    let cancelled = false
    let stop: (() => void) | undefined
    const fail = (e: unknown) => {
      if (!cancelled) { setError(syncError(e)); setLoading(false) }
    }
    void useTabPersistence(client).then(() => {
      if (cancelled) return
      stop = onAuthStateChanged(client, next => {
        if (changing.current) return
        if (previous.current && previous.current !== next?.uid) {
          // A revoked session can end outside the sign-out button. Drop the
          // old SDK instance and its cache setting before another login.
          trustDevice(previous.current, false)
          try { clearSetupDraft(previous.current) } catch { /* Storage is unavailable. */ }
          setLoading(true)
          window.location.reload()
          return
        }
        previous.current = next?.uid
        setUser(next)
        setLoading(false)
      }, fail)
    }).catch(fail)
    return () => { cancelled = true; stop?.() }
  }, [])

  const login = async (trusted = false) => {
    if (!auth || changing.current) return
    changing.current = true
    setBusy(true); setError('')
    try {
      const result = await signInWithPopup(auth, google())
      trustDevice(result.user.uid, trusted)
    } catch (e) { setError(syncError(e)) }
    finally {
      previous.current = auth.currentUser?.uid
      changing.current = false
      setUser(auth.currentUser)
      setBusy(false)
    }
  }

  const leave = async (forget: boolean, erase?: () => Promise<boolean>) => {
    if (!auth || !user || busy || changing.current || auth.currentUser?.uid !== user.uid) return
    changing.current = true
    setBusy(true); setError('')
    try {
      if (erase) {
        await eraseWithReauthentication({
          verify: () => reauthenticateWithPopup(user, google()),
          sameUser: () => auth?.currentUser?.uid === user.uid,
          erase,
          removeLogin: () => deleteUser(user),
        })
      } else await signOut(auth)
      trustDevice(user.uid, false)
      const cleanup = await Promise.allSettled([
        import('./database').then(({ closeDatabase }) => closeDatabase(forget)),
        Promise.resolve().then(() => {
          clearSetupDraft(user.uid)
          if (forget) clearAccountDeviceCopies(user.uid)
        }),
      ])
      if (cleanup.some(result => result.status === 'rejected')) {
        setError('Signed out, but some browser data could not be cleared. Close other tabs and clear this site’s data after backing up any guest history.')
      }
    } catch (e) { setError(syncError(e)) }
    finally {
      previous.current = auth.currentUser?.uid
      changing.current = false
      setUser(auth.currentUser)
      setBusy(false)
    }
  }
  return {
    user, loading, busy, error, login, configured: firebaseConfigured,
    logout: () => leave(false),
    forgetDevice: () => leave(true),
    deleteAccount: (erase: () => Promise<boolean>) => leave(true, erase),
  }
}

export type AuthState = ReturnType<typeof useAuth>
