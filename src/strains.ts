import type { Session, SessionStrain, Strain, StrainSummary, StrainType } from './types'

let catalog: Promise<StrainSummary[]> | undefined
const detailShards = new Map<string, Promise<Map<string, Strain>>>()

/** Load the bundled Leafly strain list only when the picker needs it. */
export function loadStrains(): Promise<StrainSummary[]> {
  return (catalog ??= import('./data/strains.json')
    .then(({ default: data }) => {
      const rows = data.rows as [string, number, number, ...number[]][]
      return rows.map(([n, type, r, ...effects]) => ({
        n,
        t: data.types[type] as StrainType,
        r,
        e: effects.map(i => data.effects[i]),
      }))
    })
    .catch(error => {
      catalog = undefined
      throw error
    }))
}

/** Load only the selected name's shard, including on a restored setup draft. */
export async function loadStrainDetails(name: string): Promise<Strain | undefined> {
  const letter = name.normalize('NFKC').toLowerCase().match(/[a-z]/)?.[0] ?? 'other'
  let shard = detailShards.get(letter)
  if (!shard) {
    shard = import(`./data/strain-details/${letter}.json`)
      .then(({ default: rows }) => new Map((rows as Strain[]).map(row => [strainKey(row.n), row])))
      .catch(error => {
        detailShards.delete(letter)
        throw error
      })
    detailShards.set(letter, shard)
  }
  return (await shard).get(strainKey(name))
}

/** Shared identity for strain selection and statistics. */
export function strainKey(name: string): string {
  const folded = name.normalize('NFKC').toLowerCase().trim()
  return folded.replace(/[^\p{L}\p{M}\p{N}\p{S}#]+/gu, ' ').trim() || folded
}

export function strainMatchScore(name: string, query: string, words: string[]): number {
  if (name === query) return 0
  if (name.startsWith(query)) return 1
  if (name.includes(' ' + query)) return 2
  if (name.includes(query)) return 3
  if (words.length > 1 && words.every(word => name.includes(word))) return 4
  return -1
}

/** Ranked search: exact > prefix > word prefix > substring > all words present. */
export function searchStrains(all: StrainSummary[], query: string, limit = 8): StrainSummary[] {
  const q = strainKey(query)
  if (!q) return []
  const words = q.split(' ')
  const scored: { s: StrainSummary; score: number }[] = []
  for (const s of all) {
    const score = strainMatchScore(strainKey(s.n), q, words)
    if (score >= 0) scored.push({ s, score })
  }
  scored.sort((a, b) => a.score - b.score || b.s.r - a.s.r || a.s.n.localeCompare(b.s.n))
  return scored.slice(0, limit).map(x => x.s)
}

export function findExact(all: StrainSummary[], name: string): StrainSummary | undefined {
  const q = strainKey(name)
  return all.find(s => strainKey(s.n) === q)
}

type StrainSuggestion = { strain: SessionStrain; leafly?: StrainSummary }

const catalogSuggestion = (s: StrainSummary): StrainSuggestion => ({ strain: { name: s.n, type: s.t }, leafly: s })

/** Sessions are newest first. Show matching custom names before partial catalog matches. */
export function getStrainSuggestions(
  all: StrainSummary[],
  sessions: readonly Pick<Session, 'strain'>[],
  query: string,
): {
  matches: StrainSuggestion[]
  showCustom: boolean
} {
  const trimmed = query.trim()
  if (!trimmed) return { matches: all.map(catalogSuggestion), showCustom: false }

  const q = strainKey(trimmed)
  const words = q.split(' ')
  const customMatches: { strain: SessionStrain; score: number }[] = []
  const customNames = new Set<string>()
  for (const { strain } of sessions) {
    if (!strain.custom) continue
    const name = strainKey(strain.name)
    if (customNames.has(name)) continue
    const score = strainMatchScore(name, q, words)
    if (score < 0) continue
    customNames.add(name)
    customMatches.push({ strain, score })
  }
  customMatches.sort((a, b) => a.score - b.score)

  const matches: StrainSuggestion[] = customMatches.map(({ strain }) => ({ strain }))
  for (const s of searchStrains(all, trimmed, all.length)) {
    const name = strainKey(s.n)
    if (customNames.has(name)) continue
    if (name === q) matches.unshift(catalogSuggestion(s))
    else matches.push(catalogSuggestion(s))
  }
  const exact = matches.length > 0 && strainKey(matches[0].strain.name) === q
  return { matches, showCustom: trimmed.length > 1 && !exact }
}
