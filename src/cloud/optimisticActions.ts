import type { PuffEvent, Session } from '../types'
import { discardSessionPuff } from '../sessionPuffs'
import {
  activateSession,
  checkedEnd,
  currentPuffNumber,
  fileSession,
  findSession,
  finished,
  newMood,
  newNote,
  newSession,
  nextPuff,
  reopened,
  updateSession,
  withDiscardedPuff,
  withEvent,
  withNextPuff,
  withoutEvent,
  withoutPuffs,
  withoutSession,
  type JournalActions,
} from '../sessionRules'
import type { SessionRepository } from './repository'
import type { OptimisticQueue } from './optimisticQueue'

/**
 * Shows each change at once and queues its write. `confirmed` recognizes the
 * change in a server snapshot, after which it is no longer applied on top.
 */
export function optimisticActions(
  repository: SessionRepository,
  queue: OptimisticQueue,
  allowed: (online: boolean) => boolean,
  offline?: { needed: () => boolean; record: (kind: 'start' | 'finish', session: Session) => boolean },
) {
  const addEvent = (event: PuffEvent) => {
    const s = queue.store.active
    if (!s || !allowed(false)) return
    const n = currentPuffNumber(s)
    queue.enqueue({
      independentEvent: true,
      apply: store => updateSession(store, s.id, session => withEvent(session, n, event)),
      confirmed: store =>
        !!findSession(store, s.id)
          ?.puffs.find(p => p.n === n)
          ?.events.some(e => e.id === event.id),
      save: () => repository.addEvent(s.id, n, event),
    })
  }
  return {
    startSession(input) {
      const local = offline?.needed() ? offline : undefined
      if (queue.store.active || !allowed(!local)) return false
      const session = newSession(input)
      if (local) return local.record('start', session)
      queue.enqueue({
        apply: store => activateSession(store, session),
        confirmed: store => store.active?.id === session.id,
        save: () => repository.start(session),
      })
      return true
    },
    addMood(emoji: string, label: string, groupId?: string) {
      addEvent(newMood(emoji, label, groupId))
    },
    addNote(text: string, groupId?: string) {
      addEvent(newNote(text, groupId))
    },
    removeEvent(id) {
      const s = queue.store.active
      if (!s || !allowed(false)) return
      const n = currentPuffNumber(s)
      queue.enqueue({
        apply: store => updateSession(store, s.id, session => withoutEvent(session, n, id)),
        confirmed: store =>
          !findSession(store, s.id)
            ?.puffs.find(p => p.n === n)
            ?.events.some(e => e.id === id),
        save: () => repository.removeEvent(s.id, n, id),
      })
    },
    anotherPuff() {
      const s = queue.store.active
      if (!s || !allowed(true)) return
      const next = nextPuff(s)
      queue.enqueue({
        apply: store => updateSession(store, s.id, session => withNextPuff(session, next)),
        confirmed: store =>
          findSession(store, s.id)?.puffs.some(p => p.n === next.n && p.startedAt === next.at) ?? false,
        save: () => repository.another(s.id, next.previous, next.at, next.n),
      })
    },
    finishSession(endedAt?: number) {
      const s = queue.store.active
      const local = offline?.needed() ? offline : undefined
      if (!s || !allowed(!local)) return null
      const end = checkedEnd(s, endedAt)
      const n = currentPuffNumber(s)
      if (local) return local.record('finish', finished(s, n, end)) ? s.id : null
      queue.enqueue({
        apply: store => fileSession(store, finished(findSession(store, s.id) ?? s, n, end)),
        confirmed: store => store.sessions.some(x => x.id === s.id && x.endedAt === end),
        save: () => repository.finish(s.id, n, end),
      })
      return s.id
    },
    resumeSession(id) {
      const s = queue.store.sessions.find(x => x.id === id)
      if (!s || queue.store.active || !allowed(true)) return false
      const now = Date.now()
      queue.enqueue({
        apply: store => activateSession(store, reopened(findSession(store, id) ?? s, now)),
        confirmed: store => store.active?.id === id,
        save: () => repository.resume(id),
      })
      return true
    },
    removePuffs(id, numbers) {
      if (!queue.store.sessions.some(s => s.id === id) || !allowed(true)) return false
      queue.enqueue({
        apply: store => updateSession(store, id, session => withoutPuffs(session, numbers)),
        confirmed: store => {
          const session = findSession(store, id)
          return !!session && !session.puffs.some(p => numbers.includes(p.n))
        },
        save: () => repository.removePuffs(id, numbers),
      })
      return true
    },
    discardPuff(n) {
      const s = queue.store.active
      if (!s || !allowed(true)) return false
      discardSessionPuff(s, n) // Validate before accepting the action.
      queue.enqueue({
        apply: store => updateSession(store, s.id, session => withDiscardedPuff(session, n)),
        confirmed: store => {
          const session = findSession(store, s.id)
          return !!session && !session.puffs.some(p => p.n === n)
        },
        save: () => repository.discardPuff(s.id, n),
      })
      return true
    },
    deleteSession(id) {
      if (!allowed(true)) return
      queue.enqueue({
        apply: store => withoutSession(store, id),
        confirmed: store => !findSession(store, id),
        save: () => repository.removeSession(id),
      })
    },
  } satisfies Omit<JournalActions, 'importData'>
}
