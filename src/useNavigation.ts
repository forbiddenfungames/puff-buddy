import { useCallback, useEffect, useState } from 'react'
import { backTo, navigate, readView, type View } from './navigation'

export function useNavigation() {
  const [browser] = useState(() => ({
    location: window.location,
    history: window.history,
    filters: new Map<string, string>(),
  }))
  const [view, setView] = useState(() => readView(browser))

  useEffect(() => {
    // Replace any legacy URLs and history state containing a strain on arrival.
    const restore = () => setView(navigate(browser, readView(browser), true))
    window.addEventListener('popstate', restore)
    window.addEventListener('hashchange', restore)
    restore()
    return () => {
      window.removeEventListener('popstate', restore)
      window.removeEventListener('hashchange', restore)
    }
  }, [browser])

  const go = useCallback((next: View, replace = false) => setView(navigate(browser, next, replace)), [browser])
  const back = useCallback(
    (fallback: View) => {
      const next = backTo(browser, fallback)
      if (next) setView(next)
    },
    [browser],
  )

  return { view, navigate: go, back }
}
