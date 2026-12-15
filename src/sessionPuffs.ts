import type { Session } from './types'

/** Never reuse a discarded puff's identity for new notes or synced records. */
export function lastPuffNumber(session: Session): number {
  return Math.max(session.lastPuff ?? 0, session.puffs[session.puffs.length - 1]?.n ?? 0)
}

export function discardSessionPuff(session: Session, n: number): Session {
  if (session.endedAt !== undefined) throw new Error('This session has ended. You can edit it in History.')
  if (!session.puffs.some(p => p.n === n)) throw new Error('This puff has already been discarded.')
  if (session.puffs.length === 1)
    throw new Error('Keep at least one puff in an active session. Finish the session to delete it from History.')
  const puffs = session.puffs.filter(p => p.n !== n)
  if (session.puffs[session.puffs.length - 1].n === n) {
    puffs[puffs.length - 1] = { ...puffs[puffs.length - 1], endedAt: undefined }
  }
  return { ...session, lastPuff: lastPuffNumber(session), puffs }
}
