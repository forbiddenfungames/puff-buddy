import type { Session, Store } from '../types'
import { emptyStore } from './model'
import {
  appendOfflineSession,
  isOfflineSessionStorageKey,
  readOfflineSessions,
  replayOfflineSessions,
  type OfflineSessionEntry,
} from './offlineSessions'
import { projectOfflineSessions } from './offlineSessionView'
import type { SessionRepository } from './repository'

/** Lifecycle decisions survive reloads in account storage. Firestore owns the puff and event data. */
export class OfflineSessionJournal {
  entries: OfflineSessionEntry[] = []
  storageAvailable = true
  private base = emptyStore()
  private details = new Map<string, Session>()
  private watchers = new Map<string, () => void>()
  private generation = 0
  private connected = false
  private syncing = false
  private timer?: ReturnType<typeof setTimeout>
  private delay = 1000

  constructor(
    private uid: string,
    private repository: SessionRepository,
    private publish: (store: Store) => void,
    private fail: (error: unknown) => void,
    private notice: (message: string) => void,
    private canReplay: () => boolean,
  ) {}

  connect() {
    this.connected = true
    window.addEventListener('storage', this.storageChanged)
    window.addEventListener('online', this.reload)
    this.reload()
    return () => {
      this.connected = false
      this.generation++
      this.syncing = false
      clearTimeout(this.timer)
      window.removeEventListener('storage', this.storageChanged)
      window.removeEventListener('online', this.reload)
      for (const stop of this.watchers.values()) stop()
      this.watchers.clear()
      this.details.clear()
    }
  }

  private storageChanged = (event: StorageEvent) => {
    if (!isOfflineSessionStorageKey(this.uid, event.key)) return
    this.reload()
  }

  reload = () => {
    this.refresh()
    this.retry()
  }

  receive(store: Store) {
    this.base = store
    this.emit()
  }

  private emit() {
    this.publish(projectOfflineSessions(this.base, this.entries, this.details))
  }

  private refresh() {
    try {
      this.entries = readOfflineSessions(this.uid)
      this.storageAvailable = true
      const ids = new Set(this.entries.map(entry => entry.session.id))
      for (const [id, stop] of this.watchers) {
        if (ids.has(id)) continue
        stop()
        this.watchers.delete(id)
        this.details.delete(id)
      }
      for (const id of ids) {
        if (this.watchers.has(id)) continue
        const stop = this.repository.subscribe(
          ({ store }) => {
            if (!this.connected || !this.watchers.has(id)) return
            const session = store.active?.id === id ? store.active : store.sessions.find(s => s.id === id)
            if (session) {
              this.details.set(id, session)
              this.emit()
            }
          },
          error => {
            this.watchers.delete(id)
            if (this.connected) this.fail(error)
          },
          { sessionId: id, localActive: true },
        )
        this.watchers.set(id, stop)
      }
      this.emit()
    } catch (error) {
      if (error instanceof DOMException && error.name === 'SecurityError') this.storageAvailable = false
      this.fail(error)
    }
  }

  record = (kind: 'start' | 'finish', session: Session): boolean => {
    try {
      const current = readOfflineSessions(this.uid)
      if (kind === 'start') {
        if (projectOfflineSessions(this.base, current, this.details).active) return false
        appendOfflineSession(this.uid, { kind, session })
        // Queue the parent and first puff before notes can reach the SDK. Only
        // the transaction on reconnect may claim the account's active pointer.
        const generation = this.generation
        void this.repository.stageOfflineStart(session).catch(error => {
          if (this.connected && this.generation === generation) this.fail(error)
        })
      } else {
        const origin = current.some(e => e.kind === 'start' && e.session.id === session.id) ? 'local' : 'cloud'
        appendOfflineSession(this.uid, { kind, session, origin })
      }
      this.refresh()
      this.retry()
      return true
    } catch (error) {
      this.fail(error)
      return false
    }
  }

  retry = () => {
    clearTimeout(this.timer)
    if (!this.connected || this.syncing || !this.entries.length || !navigator.onLine || !this.canReplay()) return
    const generation = this.generation
    const current = () => this.connected && this.generation === generation && navigator.onLine && this.canReplay()
    this.syncing = true
    void replayOfflineSessions(this.uid, this.repository, current, (result, session) => {
      if (result === 'filed')
        this.notice('Another device has an active session. Your offline session was saved in History.')
      if (result === 'changed')
        this.notice('This session changed on another device. Its latest version is available in your journal.')
      if (result === 'deleted') this.notice('This session was deleted on another device.')
      const alreadyInHistory = this.base.sessions.some(s => s.id === session.id)
      if (
        result === 'active' &&
        !this.base.active &&
        !alreadyInHistory &&
        this.details.get(session.id)?.endedAt === undefined
      ) {
        this.base = { ...this.base, active: this.details.get(session.id) ?? session }
      }
      // Publish a committed finish through the next listener update. This also
      // avoids losing the detail route when its subscription is still attaching.
      if (result === 'finished' && session.endedAt !== undefined && !alreadyInHistory) {
        const projected = projectOfflineSessions(this.base, this.entries, this.details)
        const finished = projected.sessions.find(s => s.id === session.id)
        if (finished)
          this.base = {
            ...this.base,
            active: this.base.active?.id === session.id ? null : this.base.active,
            sessions: [finished, ...this.base.sessions],
          }
      }
      this.refresh()
    })
      .then(() => {
        this.delay = 1000
      })
      .catch(error => {
        if (!current()) return
        const code = (error as { code?: string })?.code
        if (
          code === 'unavailable' ||
          code === 'deadline-exceeded' ||
          code === 'aborted' ||
          code === 'failed-precondition'
        ) {
          this.timer = setTimeout(this.retry, this.delay)
          this.delay = Math.min(60_000, this.delay * 2)
        } else this.fail(error)
      })
      .finally(() => {
        if (this.generation === generation) this.syncing = false
      })
  }
}
