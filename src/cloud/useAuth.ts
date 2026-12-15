import { useEffect, useRef, useState } from 'react'
import {
  deleteUser,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth'
import { auth, syncError } from './firebase'
import { eraseWithReauthentication } from './accountPrivacy'
import { clearAccountDeviceCopies } from './deviceRecovery'
import { forgetNoteKey, notePolicyCacheKey } from './deviceNoteKey'
import { clearSetupDraft } from '../setupDraft'
import { isSignInExpected, setSignInExpected } from './signInMemory'

function google() {
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  return provider
}

export function useAuth() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [signedOut, setSignedOut] = useState(false)
  const changing = useRef(false)
  const previous = useRef<string>()
  useEffect(
    () =>
      onAuthStateChanged(
        auth,
        next => {
          if (changing.current) return
          if (previous.current && previous.current !== next?.uid) {
            // The login can end outside the sign-out button, or change in another
            // tab. Drop the old SDK instance before showing another account.
            try {
              clearSetupDraft(previous.current)
            } catch {
              /* Storage is unavailable. */
            }
            setLoading(true)
            window.location.reload()
            return
          }
          previous.current = next?.uid
          if (next) setSignInExpected(true)
          setSignedOut(!next && isSignInExpected())
          setUser(next)
          setLoading(false)
        },
        e => {
          setError(syncError(e))
          setLoading(false)
        },
      ),
    [],
  )

  const login = async () => {
    if (changing.current) return
    changing.current = true
    setBusy(true)
    setError('')
    try {
      await signInWithPopup(auth, google())
      setSignInExpected(true)
      setSignedOut(false)
    } catch (e) {
      setError(syncError(e))
    } finally {
      previous.current = auth.currentUser?.uid
      changing.current = false
      setUser(auth.currentUser)
      setBusy(false)
    }
  }

  const leave = async (forget: boolean, erase?: () => Promise<boolean>) => {
    if (!user || busy || changing.current || auth.currentUser?.uid !== user.uid) return
    changing.current = true
    setBusy(true)
    setError('')
    // Other tabs reload as soon as the login ends, so they must already know it was on purpose.
    setSignInExpected(false)
    try {
      if (erase) {
        await eraseWithReauthentication({
          verify: () => reauthenticateWithPopup(user, google()),
          sameUser: () => auth.currentUser?.uid === user.uid,
          erase,
          removeLogin: () => deleteUser(user),
        })
      } else await signOut(auth)
      const cleanup = await Promise.allSettled([
        ...(forget ? [forgetNoteKey(user.uid)] : []),
        import('./database')
          .then(({ closeDatabase }) => closeDatabase(forget))
          .finally(() => {
            if (forget) localStorage.removeItem(notePolicyCacheKey(user.uid))
          }),
        Promise.resolve().then(() => {
          clearSetupDraft(user.uid)
          if (forget) clearAccountDeviceCopies(user.uid)
        }),
      ])
      if (cleanup.some(result => result.status === 'rejected')) {
        setError(
          'Signed out, but some browser data could not be cleared. Close other tabs and clear this site’s data after backing up any guest history.',
        )
      }
    } catch (e) {
      setError(syncError(e))
    } finally {
      if (auth.currentUser) setSignInExpected(true)
      previous.current = auth.currentUser?.uid
      changing.current = false
      setUser(auth.currentUser)
      setBusy(false)
    }
  }
  return {
    user,
    loading,
    busy,
    error,
    /** The last login here ended without the user signing out. */
    signedOut,
    dismissSignedOut: () => {
      setSignInExpected(false)
      setSignedOut(false)
    },
    login,
    confirmAccount: async () => {
      if (!user || auth.currentUser?.uid !== user.uid) throw new Error('Sign in again to confirm your account.')
      await reauthenticateWithPopup(user, google())
      if (auth.currentUser?.uid !== user.uid) throw new Error('Your account changed. Please sign in again.')
    },
    logout: () => leave(false),
    forgetDevice: () => leave(true),
    deleteAccount: (erase: () => Promise<boolean>) => leave(true, erase),
  }
}

export type AuthState = ReturnType<typeof useAuth>
