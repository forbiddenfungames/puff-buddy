import { useEffect, useReducer } from 'react'

/** Schedule the next change of the displayed unit relative to this timer's start. */
export function watchElapsedTime(startedAt: number, precision: number, refresh: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  function schedule() {
    clearTimeout(timer)
    if (document.hidden) return
    const elapsed = Date.now() - startedAt
    const next = (Math.floor(elapsed / precision) + 1) * precision
    timer = setTimeout(() => {
      refresh()
      schedule()
    }, next - elapsed)
  }
  function onVisibilityChange() {
    if (!document.hidden) refresh()
    schedule()
  }
  schedule()
  document.addEventListener('visibilitychange', onVisibilityChange)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
}

export function useElapsedTime(startedAt: number, precision = 1000, endedAt?: number) {
  const [, refresh] = useReducer((version: number) => version + 1, 0)
  useEffect(() => {
    if (endedAt === undefined) return watchElapsedTime(startedAt, precision, refresh)
  }, [startedAt, precision, endedAt])
  return (endedAt ?? Date.now()) - startedAt
}
