import { getDocs, query, where, type Firestore } from 'firebase/firestore'
import type { ImportedData } from '../dataio'
import type { PuffEvent, Session, Store } from '../types'
import { eraseAccountData } from './cleanup'
import { EventStore } from './eventStore'
import { subscribeHistory, type HistoryPage } from './historyPages'
import { importJournal } from './importJournal'
import { collections, journalRefs, type JournalRefs } from './journalRefs'
import { SessionLifecycle } from './lifecycle'
import type { NoteKey } from './noteCrypto'
import { JournalReader, readActiveId, readSession } from './records'
import { subscribeJournal, type CloudSnapshot, type JournalScope } from './subscriptions'

export type { CloudSnapshot, HistoryPage, JournalScope }

/** One account's journal in Firestore. The modules it brings together each do one of these jobs. */
export class SessionRepository {
  private refs: JournalRefs
  private events: EventStore
  private lifecycle: SessionLifecycle

  constructor(db: Firestore, userId: string, noteKey?: NoteKey) {
    this.refs = journalRefs(db, userId)
    this.events = new EventStore(this.refs, noteKey)
    this.lifecycle = new SessionLifecycle(this.refs, this.events)
  }

  subscribe(next: (snapshot: CloudSnapshot) => void, error: (e: Error) => void, scope: JournalScope = 'all') {
    return subscribeJournal(this.refs, this.events, next, error, scope)
  }
  subscribeHistory(next: (page: HistoryPage) => void, error: (e: Error) => void) {
    return subscribeHistory(this.refs, next, error)
  }

  start(session: Session) {
    return this.lifecycle.start(session)
  }
  another(id: string, expectedPuff: number, now: number, expectedNext?: number) {
    return this.lifecycle.another(id, expectedPuff, now, expectedNext)
  }
  finish(id: string, expectedPuff: number, endedAt: number) {
    return this.lifecycle.finish(id, expectedPuff, endedAt)
  }
  resume(id: string) {
    return this.lifecycle.resume(id)
  }
  removePuffs(id: string, numbers: number[]) {
    return this.lifecycle.removePuffs(id, numbers)
  }
  discardPuff(id: string, n: number) {
    return this.lifecycle.discardPuff(id, n)
  }
  removeSession(id: string) {
    return this.lifecycle.removeSession(id)
  }
  stageOfflineStart(session: Session) {
    return this.lifecycle.stageOfflineStart(session)
  }
  reconcileOfflineSession(session: Session, origin: 'local' | 'cloud') {
    return this.lifecycle.reconcileOfflineSession(session, origin)
  }

  addEvent(id: string, puff: number, event: PuffEvent) {
    return this.events.add(id, puff, event)
  }
  removeEvent(id: string, puff: number, eventId: string) {
    return this.events.remove(id, puff, eventId)
  }

  importData(data: ImportedData, keepActive: boolean) {
    return importJournal(this.refs, this.events, data, keepActive)
  }
  eraseAccountData() {
    return eraseAccountData(this.refs)
  }

  async customStrains(): Promise<Pick<Session, 'strain'>[]> {
    const snapshot = await getDocs(query(this.refs.group('sessions'), where('strain.custom', '==', true)))
    return snapshot.docs
      .map(row => readSession(row.data()))
      .filter(session => session !== null)
      .filter(session => !session.deleted)
      .filter(session => session.endedAt !== null)
      .sort((a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id))
      .map(({ strain }) => ({ strain }))
  }

  // Useful for exports and integration tests; the app uses live subscriptions.
  async read(): Promise<Store> {
    const [sessions, puffs, events, state] = await Promise.all(collections.map(name => getDocs(this.refs.group(name))))
    const reader = new JournalReader()
    sessions.docs.forEach(row => reader.addSession(row))
    reader.addPuffs(puffs.docs)
    reader.addEvents(await Promise.all(events.docs.map(row => this.events.open(row))))
    return reader.read(readActiveId(state.docs[0])).store
  }
}
