export const pad2 = (n: number): string => (n < 10 ? `0${n}` : `${n}`)

/** Stopwatch style: "04:12" or "1:04:12". */
export function fmtTimer(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return h > 0 ? `${h}:${pad2(m)}:${pad2(sec)}` : `${pad2(m)}:${pad2(sec)}`
}

/** Offset from a reference moment: "+1:05" or "+1:04:12". */
export function fmtOffset(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return h > 0 ? `+${h}:${pad2(m)}:${pad2(sec)}` : `+${m}:${pad2(sec)}`
}

/** Human duration: "45s", "12m 04s", "1h 12m". */
export function fmtWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${pad2(s % 60)}s`
  const h = Math.floor(m / 60)
  return `${h}h ${pad2(m % 60)}m`
}

export function fmtClock(ts: number, showSeconds = false): string {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return '—'
  const clock = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  return showSeconds ? `${clock}:${pad2(d.getSeconds())}` : clock
}

/** Local calendar date as YYYY-MM-DD (not UTC). */
export function todayISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function fmtDate(iso: string, opts?: { year?: boolean }): string {
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d) return iso
  const o: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }
  if (opts?.year) o.year = 'numeric'
  return new Date(y, m - 1, d).toLocaleDateString(undefined, o)
}

/** History durations at minute precision. */
export function fmtMinutes(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes === 0) return '<1m'
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${pad2(minutes % 60)}m`
}
