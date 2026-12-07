import { noteCount, sessionMoods } from './stats'
import { fmtClock, fmtDate, fmtMinutes, fmtOffset, fmtWords } from './time'
import { TYPE_LABEL, type Session } from './types'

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
      if (event.kind === 'mood') details.push(fmtClock(event.at, true), event.label)
      else visible.push(fmtClock(event.at), event.text)
    }
  }
  return {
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
