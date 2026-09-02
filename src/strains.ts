import type { Strain } from './types'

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

const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9#× ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Ranked search: exact > prefix > word prefix > substring > all words present. */
export function searchStrains(all: Strain[], query: string, limit = 8): Strain[] {
  const q = norm(query)
  if (!q) return []
  const words = q.split(' ')
  const scored: { s: Strain; score: number }[] = []
  for (const s of all) {
    const n = norm(s.n)
    let score = -1
    if (n === q) score = 0
    else if (n.startsWith(q)) score = 1
    else if (n.includes(' ' + q)) score = 2
    else if (n.includes(q)) score = 3
    else if (words.length > 1 && words.every(w => n.includes(w))) score = 4
    if (score >= 0) scored.push({ s, score })
  }
  scored.sort((a, b) => a.score - b.score || b.s.r - a.s.r || a.s.n.localeCompare(b.s.n))
  return scored.slice(0, limit).map(x => x.s)
}

export function findExact(all: Strain[], name: string): Strain | undefined {
  const q = norm(name)
  return all.find(s => norm(s.n) === q)
}
