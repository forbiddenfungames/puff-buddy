import { collection, doc, type Firestore } from 'firebase/firestore'
import { recordId } from './model'

/** Where one account's journal lives in Firestore. */
export type JournalRefs = ReturnType<typeof journalRefs>

export function journalRefs(db: Firestore, userId: string) {
  const group = (name: string) => collection(db, 'users', userId, name)
  return {
    db,
    userId,
    group,
    session: (id: string) => doc(group('sessions'), recordId(id)),
    puff: (id: string, n: number) => doc(group('puffs'), recordId(id, n)),
    event: (id: string, n: number, eventId: string) => doc(group('events'), recordId(id, n, eventId)),
    active: () => doc(group('state'), 'active'),
  }
}

/** The collections that make up a journal. Subscriptions and account erasure must cover all of them. */
export const collections = ['sessions', 'puffs', 'events', 'state']

/** Identifies the session a puff or event belongs to. Security rules look the session up by its key. */
export const parent = (sessionId: string) => ({ sessionId, sessionKey: recordId(sessionId) })
