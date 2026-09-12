import { useCallback, useEffect, useState } from 'react'
import { backTo, navigate, readView, type View } from './navigation'

export function useNavigation() {
  const [view, setView] = useState(() => readView(window))

  useEffect(() => {
    const restore = () => setView(readView(window))
    window.addEventListener('popstate', restore)
    window.addEventListener('hashchange', restore)
    setView(navigate(window, readView(window), true))
    return () => {
      window.removeEventListener('popstate', restore)
      window.removeEventListener('hashchange', restore)
    }
  }, [])

  const go = useCallback((next: View, replace = false) => setView(navigate(window, next, replace)), [])
  const back = useCallback((fallback: View) => {
    const next = backTo(window, fallback)
    if (next) setView(next)
  }, [])

  return { view, navigate: go, back }
}
