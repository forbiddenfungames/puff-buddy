import { recordId } from './cloud/model'
import { pad2 } from './time'
import type { Session, Store } from './types'

export const MAX_IMPORT_BYTES = 16 * 1024 * 1024
export const MAX_STRAIN_LENGTH = 4096
export const MAX_NOTE_LENGTH = 256 * 1024
const MAX_SESSIONS = 10_000
const MAX_TIMELINE_POINTS = 10_000
// recordId returns ASCII, so its length equals its byte length.
const MAX_DOCUMENT_ID_BYTES = 1500

export interface ImportedData {
  sessions: Session[]
  /** A session that was still in progress when the file was exported, if any. */
  active: Session | null
}

/** Full backup: finished sessions plus any session in progress. This is the file Import reads. */
export function exportJSON(store: Store): string {
  // Keep the file compact so indentation never consumes the import budget.
  return JSON.stringify(
    {
      app: 'puff-tracker',
      version: 1,
      exportedAt: new Date().toISOString(),
      sessions: store.sessions,
      active: store.active,
    },
    (key, value: unknown) => (key === 'lifecycleRevision' ? undefined : value),
  )
}

function onlyFields(value: unknown, keys: string[]) {
  return (
    !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key))
  )
}

function validId(value: unknown): value is string {
  // Keep old Unicode and slash-containing IDs, but reject unpaired surrogates
  // (encodeURIComponent throws on them) and control characters.
  return typeof value === 'string' && value.length <= 200 && !!value.trim() && !/[\p{Cc}\p{Cs}]/u.test(value)
}

function validDate(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  return new Date(value).toJSON()?.slice(0, 10) === value
}

const timestamp = (value: unknown) => typeof value === 'number' && Number.isFinite(new Date(value).getTime())

export function isSession(x: unknown): x is Session {
  return validSession(x, true)
}

function validSession(x: unknown, enforceLimits: boolean): x is Session {
  if (
    !onlyFields(x, ['id', 'date', 'strain', 'grams', 'startedAt', 'endedAt', 'lastPuff', 'lifecycleRevision', 'puffs'])
  )
    return false
  const s = x as Partial<Session>
  if (s.lifecycleRevision !== undefined && (!Number.isSafeInteger(s.lifecycleRevision) || s.lifecycleRevision < 0))
    return false
  if (
    !validId(s.id) ||
    !validDate(s.date) ||
    !timestamp(s.startedAt) ||
    (s.endedAt !== undefined && !timestamp(s.endedAt)) ||
    typeof s.grams !== 'number' ||
    !Number.isFinite(s.grams) ||
    s.grams <= 0
  )
    return false
  if (enforceLimits && recordId(s.id).length > MAX_DOCUMENT_ID_BYTES) return false
  const strain = s.strain
  if (
    !strain ||
    !onlyFields(strain, ['name', 'type', 'custom']) ||
    typeof strain.name !== 'string' ||
    !strain.name.trim() ||
    (enforceLimits && strain.name.length > MAX_STRAIN_LENGTH) ||
    !['indica', 'sativa', 'hybrid', 'unknown'].includes(strain.type) ||
    (strain.custom !== undefined && typeof strain.custom !== 'boolean')
  )
    return false
  if (!Array.isArray(s.puffs) || (!s.puffs.length && s.endedAt === undefined)) return false

  let last = 0,
    points = s.puffs.length
  for (const p of s.puffs) {
    if (
      !onlyFields(p, ['n', 'startedAt', 'endedAt', 'events']) ||
      !Number.isSafeInteger(p.n) ||
      p.n <= last ||
      p.n >= Number.MAX_SAFE_INTEGER ||
      !timestamp(p.startedAt) ||
      (p.endedAt !== undefined && !timestamp(p.endedAt)) ||
      !Array.isArray(p.events)
    )
      return false
    if (enforceLimits && recordId(s.id, p.n).length > MAX_DOCUMENT_ID_BYTES) return false
    last = p.n
    points += p.events.length
    if (enforceLimits && points > MAX_TIMELINE_POINTS) return false
    const ids = new Set<string>()
    for (const e of p.events) {
      if (!e || !validId(e.id) || ids.has(e.id) || !timestamp(e.at) || (e.groupId !== undefined && !validId(e.groupId)))
        return false
      if (enforceLimits && recordId(s.id, p.n, e.id).length > MAX_DOCUMENT_ID_BYTES) return false
      ids.add(e.id)
      if (e.kind === 'note') {
        if (
          !onlyFields(e, ['id', 'groupId', 'at', 'kind', 'text']) ||
          typeof e.text !== 'string' ||
          (enforceLimits && e.text.length > MAX_NOTE_LENGTH)
        )
          return false
      } else if (
        e.kind !== 'mood' ||
        !onlyFields(e, ['id', 'groupId', 'at', 'kind', 'emoji', 'label']) ||
        typeof e.emoji !== 'string' ||
        !e.emoji ||
        e.emoji.length > 128 ||
        typeof e.label !== 'string' ||
        !e.label ||
        e.label.length > 1024
      )
        return false
    }
  }
  return (
    s.lastPuff === undefined ||
    (Number.isSafeInteger(s.lastPuff) && s.lastPuff >= last && s.lastPuff < Number.MAX_SAFE_INTEGER)
  )
}

/** Accepts a Puff Buddy export ({ sessions, active }) or a bare array of sessions. */
export function parseImport(text: string): ImportedData {
  if (text.length > MAX_IMPORT_BYTES || new Blob([text]).size > MAX_IMPORT_BYTES)
    throw new Error('This backup is too large. Import files up to 16 MiB.')
  return parseData(text, true)
}

/** Existing journals may predate the file limits. They must still open for recovery. */
export function parseStoredData(text: string): ImportedData {
  return parseData(text, false)
}

function parseData(text: string, enforceLimits: boolean): ImportedData {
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
    const o = data as { sessions?: unknown; active?: unknown; app?: unknown; version?: unknown }
    if (
      (o.version !== undefined && o.version !== 1) ||
      (o.app !== undefined && o.app !== 'puff-tracker' && o.app !== 'sesh')
    )
      throw new Error('Expected a Puff Buddy version 1 backup.')
    if (Array.isArray(o.sessions)) {
      list = o.sessions
      active = o.active ?? null
    }
  }
  if (!list) throw new Error('Expected a Puff Buddy JSON backup.')
  if (enforceLimits && list.length + Number(active !== null) > MAX_SESSIONS)
    throw new Error('This backup is too large. Import up to 10,000 sessions at once.')
  const valid = (value: unknown) => validSession(value, enforceLimits)
  if (!list.every(valid) || (active !== null && (!valid(active) || active.endedAt !== undefined)))
    throw new Error('This backup contains an invalid session. Nothing was imported. Keep the file for recovery.')
  const ids = new Set(list.map(s => s.id))
  if (ids.size !== list.length || (active && ids.has(active.id)))
    throw new Error('This backup contains duplicate session IDs. Nothing was imported.')
  return { sessions: list, active }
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
  // CSV quotes alone don't stop spreadsheets from evaluating text as formulas.
  const formula = typeof v === 'string' && /^(?:[\t\r\n]|[\s\p{Cc}\p{Cf}]*[=+@＝＋－＠-])/u.test(v)
  const s = formula ? "'" + v : String(v)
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
    const base = [
      s.id,
      s.date,
      s.strain.name,
      s.strain.type,
      s.grams,
      fmtLocal(s.startedAt),
      s.endedAt ? fmtLocal(s.endedAt) : '',
    ]
    for (const [index, p] of s.puffs.entries()) {
      const puffBase = [...base, index + 1, fmtLocal(p.startedAt), p.endedAt ? fmtLocal(p.endedAt) : '']
      if (p.events.length === 0) {
        rows.push([...puffBase, fmtLocal(p.startedAt), 0, 'puff', '', '', ''].map(cell).join(','))
        continue
      }
      for (const ev of p.events) {
        const secs = Math.round((ev.at - p.startedAt) / 1000)
        const tail =
          ev.kind === 'mood'
            ? [fmtLocal(ev.at), secs, 'mood', ev.emoji, ev.label, '']
            : [fmtLocal(ev.at), secs, 'note', '', '', ev.text]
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
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
