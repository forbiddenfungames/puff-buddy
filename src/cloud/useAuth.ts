import { useEffect, useState } from 'react'
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth'
import { auth, firebaseConfigured, syncError } from './firebase'

export function useAuth() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(firebaseConfigured)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!auth) return
    return onAuthStateChanged(auth, next => { setUser(next); setLoading(false) }, e => {
      setError(syncError(e)); setLoading(false)
    })
  }, [])
  const login = async () => {
    if (!auth) return
    setBusy(true); setError('')
    try {
      const provider = new GoogleAuthProvider()
      provider.setCustomParameters({ prompt: 'select_account' })
      await signInWithPopup(auth, provider)
    } catch (e) { setError(syncError(e)) }
    finally { setBusy(false) }
  }
  const logout = async () => {
    if (!auth) return
    setBusy(true); setError('')
    try { await signOut(auth) }
    catch (e) { setError(syncError(e)) }
    finally { setBusy(false) }
  }
  return { user, loading, busy, error, login, logout, configured: firebaseConfigured }
}

export type AuthState = ReturnType<typeof useAuth>
