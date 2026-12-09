import type { PuffEvent, Session, Store } from '../types'
import { uid, type StartInput } from '../useStore'
import { discardSessionPuff, lastPuffNumber } from '../sessionPuffs'
import { endTimeError, latestActivityAt } from '../sessionTiming'
import type { SessionRepository } from './repository'
import type { OptimisticQueue } from './optimisticQueue'

const sessionIn = (store: Store, id: string) => store.active?.id === id ? store.active : store.sessions.find(s => s.id === id)
const update = (store: Store, id: string, fn: (s: Session) => Session): Store => ({
  ...store, active: store.active?.id === id ? fn(store.active) : store.active,
  sessions: store.sessions.map(s => s.id === id ? fn(s) : s),
})

export function optimisticActions(repository: SessionRepository, queue: OptimisticQueue, allowed: (online: boolean) => boolean,
  offline?: { needed: () => boolean; record: (kind: 'start' | 'finish', session: Session) => boolean }) {
  const eventChange = (id: string, event?: PuffEvent) => {
    const s = queue.store.active
    if (!s || !allowed(false)) return
    const n = s.puffs[s.puffs.length - 1].n
    queue.enqueue({
      independentEvent: !!event,
      apply: store => update(store, s.id, session => ({ ...session, puffs: session.puffs.map(p => p.n !== n ? p : {
        ...p, events: [...p.events.filter(e => e.id !== id), ...(event ? [event] : [])],
      }) })),
      confirmed: store => {
        const exists = sessionIn(store, s.id)?.puffs.find(p => p.n === n)?.events.some(e => e.id === id)
        return event ? !!exists : !exists
      },
      save: () => event ? repository.addEvent(s.id, n, event) : repository.removeEvent(s.id, n, id),
    })
  }
  return {
    startSession(input: StartInput) {
      const local = offline?.needed() ? offline : undefined
      if (queue.store.active || !allowed(!local)) return false
      const now = Date.now()
      const session: Session = { ...input, id: uid(), startedAt: now, puffs: [{ n: 1, startedAt: now, events: [] }] }
      if (local) return local.record('start', session)
      queue.enqueue({ apply: store => ({ ...store, active: session }),
        confirmed: store => store.active?.id === session.id, save: () => repository.start(session) })
      return true
    },
    addMood(emoji: string, label: string, groupId?: string) {
      const event: PuffEvent = { id: uid(), at: Date.now(), kind: 'mood', emoji, label, ...(groupId ? { groupId } : {}) }
      eventChange(event.id, event)
    },
    addNote(text: string, groupId?: string) {
      const event: PuffEvent = { id: uid(), at: Date.now(), kind: 'note', text, ...(groupId ? { groupId } : {}) }
      eventChange(event.id, event)
    },
    removeEvent(id: string) { eventChange(id) },
    anotherPuff() {
      const s = queue.store.active
      if (!s || !allowed(true)) return
      const previous = s.puffs[s.puffs.length - 1].n
      const n = lastPuffNumber(s) + 1, now = Date.now()
      queue.enqueue({
        apply: store => update(store, s.id, session => ({ ...session, lastPuff: n, puffs: [
          ...session.puffs.filter(p => p.n !== n).map(p => p.n === previous ? { ...p, endedAt: now } : p),
          { n, startedAt: now, events: [] },
        ] })),
        confirmed: store => sessionIn(store, s.id)?.puffs.some(p => p.n === n && p.startedAt === now) ?? false,
        save: () => repository.another(s.id, previous, now, n),
      })
    },
    finishSession(endedAt?: number) {
      const s = queue.store.active
      const local = offline?.needed() ? offline : undefined
      if (!s || !allowed(!local)) return null
      const now = Date.now(), end = endedAt ?? now
      const error = endTimeError(end, latestActivityAt(s), now)
      if (error) throw new Error(error)
      const n = s.puffs[s.puffs.length - 1].n
      const finish = (session: Session): Session => ({ ...session, endedAt: end,
        puffs: session.puffs.map(p => p.n === n ? { ...p, endedAt: end } : p) })
      if (local) return local.record('finish', finish(s)) ? s.id : null
      queue.enqueue({
        apply: store => {
          const finished = finish(sessionIn(store, s.id) ?? s)
          return { ...store, active: store.active?.id === s.id ? null : store.active,
            sessions: [finished, ...store.sessions.filter(x => x.id !== s.id)] }
        },
        confirmed: store => store.sessions.some(x => x.id === s.id && x.endedAt === end),
        save: () => repository.finish(s.id, n, end),
      })
      return s.id
    },
    resumeSession(id: string) {
      const s = queue.store.sessions.find(x => x.id === id)
      if (!s || queue.store.active || !allowed(true)) return false
      const now = Date.now()
      queue.enqueue({
        apply: store => {
          const session = sessionIn(store, id) ?? s
          const puffs = session.puffs.length ? session.puffs.map((p, i) => i === session.puffs.length - 1 ? { ...p, endedAt: undefined } : p)
            : [{ n: lastPuffNumber(session) + 1, startedAt: now, events: [] }]
          return { ...store, active: { ...session, endedAt: undefined, puffs }, sessions: store.sessions.filter(x => x.id !== id) }
        },
        confirmed: store => store.active?.id === id,
        save: () => repository.resume(id),
      })
      return true
    },
    removePuffs(id: string, numbers: number[]) {
      if (!queue.store.sessions.some(s => s.id === id) || !allowed(true)) return false
      queue.enqueue({
        apply: store => update(store, id, s => ({ ...s, lastPuff: lastPuffNumber(s), puffs: s.puffs.filter(p => !numbers.includes(p.n)) })),
        confirmed: store => !!sessionIn(store, id) && !sessionIn(store, id)!.puffs.some(p => numbers.includes(p.n)),
        save: () => repository.removePuffs(id, numbers),
      })
      return true
    },
    discardPuff(n: number) {
      const s = queue.store.active
      if (!s || !allowed(true)) return false
      discardSessionPuff(s, n) // Validate before accepting the action.
      queue.enqueue({
        apply: store => update(store, s.id, session => session.endedAt === undefined && session.puffs.length > 1 && session.puffs.some(p => p.n === n) ? discardSessionPuff(session, n) : session),
        confirmed: store => !!sessionIn(store, s.id) && !sessionIn(store, s.id)!.puffs.some(p => p.n === n),
        save: () => repository.discardPuff(s.id, n),
      })
      return true
    },
    deleteSession(id: string) {
      if (!allowed(true)) return
      queue.enqueue({ apply: store => ({ ...store, sessions: store.sessions.filter(s => s.id !== id) }),
        confirmed: store => !sessionIn(store, id), save: () => repository.removeSession(id) })
    },
  }
}
