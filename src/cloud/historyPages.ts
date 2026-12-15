import {
  limit,
  onSnapshot,
  onSnapshotsInSync,
  orderBy,
  query,
  startAfter,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore'
import type { SessionSummary } from '../types'
import type { JournalRefs } from './journalRefs'
import { readSession } from './records'

export interface HistoryPage {
  sessions: SessionSummary[]
  /** Document IDs of sessions whose data could not be read. */
  damaged?: string[]
  hasMore: boolean
  cached: boolean
  loading: boolean
}

interface HistoryQuery {
  after?: QueryDocumentSnapshot
  size: number
  snapshot?: QuerySnapshot
  stop: () => void
}

/** Newest finished sessions first, without reading their puffs or events. */
export function subscribeHistory(refs: JournalRefs, next: (page: HistoryPage) => void, error: (e: Error) => void) {
  const pageSize = 20
  const pages: HistoryQuery[] = []
  let wanted = pageSize,
    changed = false,
    stopped = false
  let current: HistoryPage = { sessions: [], hasMore: false, cached: true, loading: true }
  let stopSync = () => {}
  const discardFrom = (index: number) => pages.splice(index).forEach(page => page.stop())
  const stop = () => {
    stopped = true
    stopSync()
    discardFrom(0)
  }
  const watch = (size: number, after?: QueryDocumentSnapshot) => {
    // Snapshot cursors use the document ID to break startedAt ties, even
    // for imported sessions whose IDs contain punctuation or slashes.
    const source = query(
      refs.group('sessions'),
      orderBy('startedAt', 'desc'),
      ...(after ? [startAfter(after)] : []),
      limit(size),
    )
    const page: HistoryQuery = {
      size,
      after,
      stop: onSnapshot(
        source,
        { includeMetadataChanges: true },
        snapshot => {
          page.snapshot = snapshot
          changed = true
        },
        e => {
          if (!stopped) {
            stop()
            error(e)
          }
        },
      ),
    }
    pages.push(page)
  }

  const publish = () => {
    if (stopped) return
    const sessions: SessionSummary[] = []
    const damaged: string[] = []
    let cached = false
    for (const [index, page] of pages.entries()) {
      if (!page.snapshot) break
      cached ||= page.snapshot.metadata.fromCache
      for (const row of page.snapshot.docs) {
        const s = readSession(row.data())
        if (!s) damaged.push(row.id)
        else if (!s.deleted && s.endedAt !== null)
          sessions.push({
            id: s.id,
            date: s.date,
            strain: s.strain,
            grams: s.grams,
            startedAt: s.startedAt,
            endedAt: s.endedAt,
            puffCount: s.puffNumbers?.length ?? s.lastPuff,
          })
      }
      if (sessions.length > wanted || page.snapshot.size < page.size) {
        discardFrom(index + 1)
        current = {
          sessions: sessions.slice(0, wanted),
          damaged,
          hasMore: sessions.length > wanted,
          cached,
          loading: false,
        }
        next(current)
        return
      }
      const cursor = page.snapshot.docs[page.snapshot.size - 1]
      const after = pages[index + 1]?.after
      if (after?.id === cursor.id && after.get('startedAt') === cursor.get('startedAt')) continue
      // A remote insert, edit or deletion can move a page boundary. Keep
      // the unaffected prefix and reopen only the suffix after its new cursor.
      discardFrom(index + 1)
      const remaining = wanted + 1 - sessions.length
      // Read a few at a time even when only the lookahead row is missing:
      // older tombstones can otherwise cost a round trip for each skipped row.
      watch(Math.max(4, Math.min(remaining, pageSize)), cursor)
      break
    }
    // Keep scroll position and a contiguous list while an older page loads.
    // The first page may need extra parents to skip legacy tombstones.
    current = { ...current, loading: true }
    next(current)
  }

  watch(pageSize + 1)
  stopSync = onSnapshotsInSync(refs.db, () => {
    if (changed) {
      changed = false
      publish()
    }
  })
  return {
    stop,
    loadMore: () => {
      if (stopped || current.loading || !current.hasMore) return
      wanted += pageSize
      publish()
    },
  }
}
