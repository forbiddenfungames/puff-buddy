import { useEffect, useState } from 'react'
import { todayISO } from './time'

/** Today's local date, kept current while the app stays open. */
export function useToday(): string {
  const [today, setToday] = useState(todayISO)
  useEffect(() => {
    const refresh = () => setToday(todayISO())
    // Polling also recovers after sleep and clock changes, unlike one timer set for midnight.
    const timer = setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return today
}
