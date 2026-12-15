import { useCallback, useEffect, useRef, useState } from 'react'
import { syncError } from './firebase'
import type { HistoryPage, SessionRepository } from './repository'

const firstPage: HistoryPage = { sessions: [], hasMore: false, cached: true, loading: true }

export function useHistoryPages(repository: SessionRepository, enabled: boolean) {
  const [page, setPage] = useState(firstPage)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const current = useRef<ReturnType<SessionRepository['subscribeHistory']>>()
  useEffect(() => {
    if (!enabled) return
    let active = true
    setPage(firstPage)
    setError('')
    const subscription = repository.subscribeHistory(
      next => {
        if (active) setPage(next)
      },
      reason => {
        if (active) setError(syncError(reason))
      },
    )
    current.current = subscription
    return () => {
      active = false
      subscription.stop()
      current.current = undefined
    }
  }, [repository, enabled, attempt])
  const loadMore = useCallback(() => current.current?.loadMore(), [])
  const retry = useCallback(() => setAttempt(n => n + 1), [])
  return { ...page, error, loadMore, retry }
}
