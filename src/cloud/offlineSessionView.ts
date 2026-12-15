import type { Session, Store } from '../types'
import type { OfflineSessionEntry } from './offlineSessions'

export function projectOfflineSessions(
  base: Store,
  entries: OfflineSessionEntry[],
  details: ReadonlyMap<string, Session>,
): Store {
  if (!entries.length) return base
  const history = new Map(base.sessions.map(session => [session.id, session]))
  let active = base.active
  for (const entry of entries) {
    const saved = entry.session
    const source = details.get(saved.id) ?? (base.active?.id === saved.id ? base.active : history.get(saved.id))
    const events = new Map(source?.puffs.map(puff => [puff.n, puff.events]))
    const session = {
      ...saved,
      puffs: saved.puffs.map(puff => ({ ...puff, events: events.get(puff.n) ?? puff.events })),
    }
    if (entry.kind === 'start') {
      active = session
      history.delete(session.id)
    } else {
      history.set(session.id, session)
      if (active?.id === session.id) active = null
    }
  }
  // An unrelated active session can be present on the server when this device reconnects.
  if (!active && base.active && !history.has(base.active.id)) active = base.active
  return {
    ...base,
    active,
    sessions: [...history.values()].sort((a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id)),
  }
}
