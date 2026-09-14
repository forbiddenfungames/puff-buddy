import { pad2 } from './time'
import type { Session, Store } from './types'

export interface ImportedData {
  sessions: Session[]
  /** A session that was still in progress when the file was exported, if any. */
  active: Session | null
}

/** Full backup: finished sessions plus any session in progress. This is the file Import reads. */
export function exportJSON(store: Store): string {
  return JSON.stringify(
    {
      app: 'puff-tracker',
      version: 1,
      exportedAt: new Date().toISOString(),
      sessions: store.sessions,
      active: store.active,
    },
    null,
    2,
  )
}

export function isSession(x: unknown): x is Session {
  if (!x || typeof x !== 'object') return false
  const s = x as Partial<Session>
  return (
    typeof s.id === 'string' &&
    s.id.length > 0 && s.id.length <= 200 &&
    typeof s.date === 'string' &&
    typeof s.grams === 'number' && Number.isFinite(s.grams) && s.grams > 0 &&
    typeof s.startedAt === 'number' && Number.isFinite(s.startedAt) &&
    (s.endedAt === undefined || (typeof s.endedAt === 'number' && Number.isFinite(s.endedAt))) &&
    Array.isArray(s.puffs) && (s.puffs.length > 0 || s.endedAt !== undefined) &&
    (s.lastPuff === undefined || (Number.isSafeInteger(s.lastPuff) && s.lastPuff >= (s.puffs[s.puffs.length - 1]?.n ?? 0))) &&
    s.puffs.every((p, index) => p && Number.isSafeInteger(p.n) && p.n > (index === 0 ? 0 : s.puffs![index - 1].n) && Number.isFinite(p.startedAt) &&
      (p.endedAt === undefined || Number.isFinite(p.endedAt)) && Array.isArray(p.events) &&
      p.events.every(e => e && typeof e.id === 'string' && e.id.length > 0 && e.id.length <= 200 &&
        Number.isFinite(e.at) && (e.kind === 'note' ? typeof e.text === 'string' :
          e.kind === 'mood' && typeof e.emoji === 'string' && typeof e.label === 'string'))) &&
    !!s.strain &&
    typeof s.strain === 'object' &&
    typeof s.strain.name === 'string' &&
    ['indica', 'sativa', 'hybrid', 'unknown'].includes(s.strain.type)
  )
}

/** Accepts a Puff Tracker export ({ sessions, active }) or a bare array of sessions. */
export function parseImport(text: string): ImportedData {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('That file is not valid JSON.')
  }
  let list: unknown[] | null = null
  let active: unknown = null
  if (Array.isArray(data)) {
    list = data
  } else if (data && typeof data === 'object') {
    const o = data as { sessions?: unknown; active?: unknown }
    if (Array.isArray(o.sessions)) {
      list = o.sessions
      active = o.active ?? null
    }
  }
  if (!list) throw new Error('Expected a Puff Tracker JSON backup.')
  if (!list.every(isSession) || (active !== null && !isSession(active)))
    throw new Error('This backup contains an invalid session. Nothing was imported; keep the file for recovery.')
  return { sessions: list, active: active as Session | null }
}

/** Marks an in-progress session as finished at the last moment it was touched. */
export function closeSession(s: Session): Session {
  let last = s.startedAt
  const puffs = s.puffs.map(p => {
    const lastEvent = p.events.reduce((m, e) => Math.max(m, e.at), p.startedAt)
    const endedAt = p.endedAt ?? lastEvent
    last = Math.max(last, endedAt)
    return { ...p, endedAt }
  })
  return { ...s, puffs, endedAt: s.endedAt ?? last }
}

function fmtLocal(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

function cell(v: string | number | undefined | null): string {
  if (v === undefined || v === null) return ''
  const s = String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const CSV_COLUMNS = [
  'session_id',
  'date',
  'strain',
  'strain_type',
  'grams',
  'session_started',
  'session_ended',
  'puff',
  'puff_started',
  'puff_ended',
  'event_time',
  'seconds_into_puff',
  'kind',
  'emoji',
  'mood',
  'note',
] as const

/**
 * Spreadsheet export: one row per mood tap or note, oldest first.
 * A puff with nothing logged still gets one row (kind "puff") so no puff goes missing.
 */
export function sessionsToCSV(sessions: Session[]): string {
  const rows: string[] = [CSV_COLUMNS.join(',')]
  const ordered = [...sessions].sort((a, b) => a.startedAt - b.startedAt)
  for (const s of ordered) {
    const base = [s.id, s.date, s.strain.name, s.strain.type, s.grams, fmtLocal(s.startedAt), s.endedAt ? fmtLocal(s.endedAt) : '']
    for (const [index, p] of s.puffs.entries()) {
      const puffBase = [...base, index + 1, fmtLocal(p.startedAt), p.endedAt ? fmtLocal(p.endedAt) : '']
      if (p.events.length === 0) {
        rows.push([...puffBase, fmtLocal(p.startedAt), 0, 'puff', '', '', ''].map(cell).join(','))
        continue
      }
      for (const ev of p.events) {
        const secs = Math.round((ev.at - p.startedAt) / 1000)
        const tail = ev.kind === 'mood' ? [fmtLocal(ev.at), secs, 'mood', ev.emoji, ev.label, ''] : [fmtLocal(ev.at), secs, 'note', '', '', ev.text]
        rows.push([...puffBase, ...tail].map(cell).join(','))
      }
    }
  }
  // Byte-order mark so Excel opens the emoji column as UTF-8.
  return '﻿' + rows.join('\r\n') + '\r\n'
}

export function downloadFile(name: string, content: string, type: string): void {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function dateStamp(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** Approximate size of what's stored, e.g. "12 KB". */
export function storeSize(store: Store): string {
  const bytes = new Blob([JSON.stringify(store)]).size
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
