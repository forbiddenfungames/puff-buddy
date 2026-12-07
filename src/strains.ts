import type { Session, SessionStrain, Strain } from './types'

let cache: Strain[] | null = null
let pending: Promise<Strain[]> | null = null

/** Lazily loads the bundled Leafly strain list (code-split, ~550 KB raw). */
export function loadStrains(): Promise<Strain[]> {
  if (cache) return Promise.resolve(cache)
  if (!pending) {
    pending = import('./data/strains.json').then(m => {
      cache = m.default as unknown as Strain[]
      return cache
    })
  }
  return pending
}

function norm(name: string): string {
  const folded = name.normalize('NFKC').toLowerCase().trim()
  return folded.replace(/[^\p{L}\p{M}\p{N}\p{S}#]+/gu, ' ').trim() || folded
}

function matchScore(name: string, query: string, words: string[]): number {
  if (name === query) return 0
  if (name.startsWith(query)) return 1
  if (name.includes(' ' + query)) return 2
  if (name.includes(query)) return 3
  if (words.length > 1 && words.every(word => name.includes(word))) return 4
  return -1
}

/** Ranked search: exact > prefix > word prefix > substring > all words present. */
export function searchStrains(all: Strain[], query: string, limit = 8): Strain[] {
  const q = norm(query)
  if (!q) return []
  const words = q.split(' ')
  const scored: { s: Strain; score: number }[] = []
  for (const s of all) {
    const score = matchScore(norm(s.n), q, words)
    if (score >= 0) scored.push({ s, score })
  }
  scored.sort((a, b) => a.score - b.score || b.s.r - a.s.r || a.s.n.localeCompare(b.s.n))
  return scored.slice(0, limit).map(x => x.s)
}

export function findExact(all: Strain[], name: string): Strain | undefined {
  const q = norm(name)
  return all.find(s => norm(s.n) === q)
}

type StrainSuggestion = { strain: SessionStrain; leafly?: Strain }

const catalogSuggestion = (s: Strain): StrainSuggestion => ({ strain: { name: s.n, type: s.t }, leafly: s })

/** Sessions are newest first. Show matching custom names before partial catalog matches. */
export function getStrainSuggestions(all: Strain[], sessions: readonly Pick<Session, 'strain'>[], query: string): {
  matches: StrainSuggestion[]
  showCustom: boolean
} {
  const trimmed = query.trim()
  if (!trimmed) return { matches: all.map(catalogSuggestion), showCustom: false }

  const q = norm(trimmed)
  const words = q.split(' ')
  const customMatches: { strain: SessionStrain; score: number }[] = []
  const customNames = new Set<string>()
  for (const { strain } of sessions) {
    if (!strain.custom) continue
    const name = norm(strain.name)
    if (customNames.has(name)) continue
    const score = matchScore(name, q, words)
    if (score < 0) continue
    customNames.add(name)
    customMatches.push({ strain, score })
  }
  customMatches.sort((a, b) => a.score - b.score)

  const matches: StrainSuggestion[] = customMatches.map(({ strain }) => ({ strain }))
  for (const s of searchStrains(all, trimmed, all.length)) {
    const name = norm(s.n)
    if (customNames.has(name)) continue
    if (name === q) matches.unshift(catalogSuggestion(s))
    else matches.push(catalogSuggestion(s))
  }
  const exact = matches.length > 0 && norm(matches[0].strain.name) === q
  return { matches, showCustom: trimmed.length > 1 && !exact }
}
