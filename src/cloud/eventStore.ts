import { setDoc, type QueryDocumentSnapshot, type QuerySnapshot } from 'firebase/firestore'
import type { PuffEvent } from '../types'
import { parent, type JournalRefs } from './journalRefs'
import type { EventRecord } from './model'
import { decryptNote, encryptNote, type NoteKey } from './noteCrypto'
import { readEvent, type DamagedEvent, type StoredEvent } from './records'

/** Moods and notes. Each has its own document, so offline edits cannot replace other events. */
export class EventStore {
  private preparing = new Map<string, Promise<void>>()

  constructor(
    private refs: JournalRefs,
    private noteKey?: NoteKey,
  ) {}

  /** Resolves once every submitted note is encrypted and handed to the SDK. */
  async dispatched() {
    await Promise.all(this.preparing.values())
  }

  storedEvent(id: string, puff: number, event: PuffEvent) {
    const record = (event: StoredEvent): EventRecord<StoredEvent> => ({ ...parent(id), puff, event, deleted: false })
    if (event.kind === 'note' && this.noteKey)
      return encryptNote(this.noteKey, this.refs.userId, id, puff, event).then(record)
    return record(event)
  }

  async open(row: QueryDocumentSnapshot): Promise<EventRecord | DamagedEvent> {
    const record = readEvent(row.data())
    if ('damaged' in record) return record
    const { sessionId, puff } = record
    if (record.deleted) return { deleted: true, sessionId, puff }
    const { event } = record
    if ('sealed' in event) {
      if (!this.noteKey) throw new Error('Unlock your encrypted notes with your notes password.')
      return {
        deleted: false,
        sessionId,
        puff,
        event: await decryptNote(this.noteKey, this.refs.userId, sessionId, puff, event),
      }
    }
    return { deleted: false, sessionId, puff, event }
  }

  // Keep decrypted notes only in this listener's memory. Metadata-only changes
  // and edits to other events do not need to decrypt the full journal again.
  reader() {
    const records = new Map<string, EventRecord | DamagedEvent>()
    return async (snapshot: QuerySnapshot) => {
      await Promise.all(
        snapshot.docChanges().map(async change => {
          if (change.type === 'removed') records.delete(change.doc.id)
          else records.set(change.doc.id, await this.open(change.doc))
        }),
      )
      return [...records.values()]
    }
  }

  private write(
    id: string,
    puff: number,
    eventId: string,
    data: EventRecord<StoredEvent> | Promise<EventRecord<StoredEvent>>,
  ) {
    const ref = this.refs.event(id, puff, eventId)
    const prior = this.preparing.get(ref.id)
    if (!prior && !(data instanceof Promise)) return setDoc(ref, data)
    // Keep an immediate edit or deletion behind encryption of the same event.
    // Only wait for dispatch to the SDK; offline writes need no server response here.
    const dispatch = Promise.all([prior, data]).then(([, record]) => ({ saved: setDoc(ref, record) }))
    const queued = dispatch.then(
      () => {},
      () => {},
    )
    this.preparing.set(ref.id, queued)
    void queued.then(() => {
      if (this.preparing.get(ref.id) === queued) this.preparing.delete(ref.id)
    })
    return dispatch.then(({ saved }) => saved)
  }

  add(id: string, puff: number, event: PuffEvent) {
    return this.write(id, puff, event.id, this.storedEvent(id, puff, event))
  }

  remove(id: string, puff: number, eventId: string) {
    return this.write(id, puff, eventId, { sessionId: id, puff, deleted: true })
  }
}
