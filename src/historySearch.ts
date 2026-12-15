import { compareMoods, type Mood } from './moods'
import { historyStrainName, noteCount, sessionMoods } from './stats'
import { strainKey, strainMatchScore } from './strains'
import { fmtClock, fmtDate, fmtMinutes, fmtOffset, fmtWords } from './time'
import { TYPE_LABEL, type Session } from './types'

export type HistoryEmotion = Pick<Mood, 'emoji' | 'label'>

export interface HistorySearch {
  query: string
  filters: string[]
  emotions: HistoryEmotion[]
}

export const emptyHistorySearch: HistorySearch = { query: '', filters: [], emotions: [] }

export function commitHistorySearch({ query, filters, emotions }: HistorySearch): HistorySearch {
  const label = query.trim().replace(/\s+/g, ' ')
  const key = foldSearchText(label)
  const duplicate = filters.some(filter => foldSearchText(filter) === key)
  return { query: '', filters: key && !duplicate ? [...filters, label] : filters, emotions }
}

export function decomposeSearchText(text: string): string {
  return text.toLowerCase().normalize('NFD')
}

export function foldSearchText(text: string, onRemove?: (start: number, end: number) => void): string {
  return decomposeSearchText(text)
    .replace(/(\p{Script=Latin})\p{M}+|[\uFE0E\uFE0F]/gu, (match, latin: string | undefined, index: number) => {
      const kept = latin ?? ''
      onRemove?.(index + kept.length, index + match.length)
      return kept
    })
    .normalize('NFC')
}

/** Suggest names from the saved results, using the same groups as Statistics. */
export function historyStrainSuggestions(sessions: readonly Session[], query: string): string[] {
  const q = foldSearchText(strainKey(query))
  if (!q) return []
  const words = q.split(' ')
  const seen = new Set<string>()
  const matches: { name: string; score: number }[] = []
  for (const session of sessions) {
    const name = historyStrainName(session)
    const key = strainKey(name)
    if (seen.has(key)) continue
    seen.add(key)
    const score = strainMatchScore(foldSearchText(key), q, words)
    if (score >= 0) matches.push({ name, score })
  }
  matches.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
  return matches.map(match => match.name)
}

function escapePattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Compile the same literal, case- and accent-insensitive matches for filtering and highlighting. */
export function searchTerms(query: string): RegExp[] {
  const normalized = foldSearchText(query).trim().replace(/\s+/g, ' ')
  const terms = normalized.match(/(?:puff \d+|\d+ (?:puffs?|notes?)|\d+(?:\.\d+)? g)(?= |$)|\S+/g) ?? []
  return [...new Set(terms)].map(term => {
    const grams = /^(\d+(?:\.\d+)?) ?g$/.exec(term)
    const pattern = grams ? escapePattern(grams[1]) + '\\s*g' : escapePattern(term).replace(/ /g, '\\s+')
    // Keep counts and amounts whole, allowing punctuation but excluding partial decimals.
    if (grams || term.includes(' ') || /^×\d+$/.test(term)) {
      return new RegExp(`(?<![\\p{L}\\p{N}.,])${pattern}(?![\\p{L}\\p{N}])`, 'u')
    }
    return new RegExp(pattern, 'u')
  })
}

const plural = (count: number, label: string) => `${count} ${label}${count === 1 ? '' : 's'}`

export function sessionSearchIndex(session: Session) {
  const emotions = new Map<string, HistoryEmotion>()
  const visible = [
    session.strain.name,
    TYPE_LABEL[session.strain.type],
    fmtDate(session.date, { year: true }),
    fmtClock(session.startedAt),
    `${session.grams} g`,
    plural(session.puffs.length, 'puff'),
  ]
  const details = [session.date, plural(noteCount(session), 'note')]
  if (session.endedAt === undefined) {
    visible.push('Active session')
  } else {
    const duration = session.endedAt - session.startedAt
    visible.push(fmtClock(session.endedAt), fmtMinutes(duration))
    details.push(fmtWords(duration))
  }
  for (const mood of sessionMoods(session)) {
    visible.push(mood.emoji, mood.label, `×${mood.count}`)
  }
  for (const [index, puff] of session.puffs.entries()) {
    details.push(`Puff ${index + 1}`, fmtClock(puff.startedAt))
    if (puff.endedAt !== undefined) {
      const duration = puff.endedAt - puff.startedAt
      details.push(fmtClock(puff.endedAt), fmtMinutes(duration), fmtWords(duration))
    }
    for (const event of puff.events) {
      details.push(fmtOffset(event.at - puff.startedAt))
      if (event.kind === 'mood') {
        details.push(fmtClock(event.at, true), event.label)
        // Imported events can share an emoji but have distinct labels.
        const label = event.label.trim().replace(/\s+/g, ' ')
        const key = foldSearchText(label)
        if (key && !emotions.has(key)) emotions.set(key, { label, emoji: event.emoji })
      } else visible.push(fmtClock(event.at), event.text)
    }
  }
  return {
    emotions,
    visible: foldSearchText(visible.join('\0')),
    details: [...new Set(details)].map(text => ({ text, folded: foldSearchText(text) })),
  }
}

/** Reveal a matching detail only when the card would otherwise hide that search term. */
export function matchSession(index: ReturnType<typeof sessionSearchIndex>, terms: RegExp[]): string[] | null {
  const extra = new Set<string>()
  for (const term of terms) {
    if (term.test(index.visible)) continue
    const match = index.details.find(detail => term.test(detail.folded))
    if (!match) return null
    extra.add(match.text)
  }
  return [...extra]
}

export function searchHistory(
  index: ReadonlyMap<Session, ReturnType<typeof sessionSearchIndex>>,
  filterTerms: RegExp[],
  draftTerms: RegExp[],
  emotions: readonly HistoryEmotion[],
) {
  const terms = [...filterTerms, ...draftTerms]
  const required = emotions.map(emotion => foldSearchText(emotion.label))
  const matches = new Map<Session, string[]>()
  const suggestions = new Map<string, HistoryEmotion>()
  for (const [session, data] of index) {
    if (!required.every(key => data.emotions.has(key))) continue
    const details = matchSession(data, terms)
    if (!details) continue
    matches.set(session, details)

    if (!draftTerms.length) continue
    for (const [key, emotion] of data.emotions) {
      if (required.includes(key) || suggestions.has(key)) continue
      const text = `${key}\0${foldSearchText(emotion.emoji)}`
      if (draftTerms.every(term => term.test(text))) suggestions.set(key, emotion)
    }
  }
  return { matches, emotionSuggestions: [...suggestions.values()].sort(compareMoods) }
}
