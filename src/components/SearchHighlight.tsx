import { Fragment } from 'react'
import { decomposeSearchText, foldSearchText } from '../historySearch'

type Span = { start: number; end: number }

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null

function* segments(text: string) {
  if (graphemes) {
    yield* graphemes.segment(text)
    return
  }
  // Older browsers still need to keep accents, skin tones and joined emoji together.
  for (const match of text.matchAll(/.\p{M}*\p{Emoji_Modifier}?(?:\u200D.\p{M}*\p{Emoji_Modifier}?)*/gsu)) {
    yield { segment: match[0], index: match.index ?? 0 }
  }
}

function originalSpans(text: string, folded: string, removed: Set<number>): Span[] {
  // Track the original grapheme for each code unit that survives folding.
  const surviving: Span[] = []
  let offset = 0
  for (const { segment, index } of segments(text)) {
    const span = { start: index, end: index + segment.length }
    const length = decomposeSearchText(segment).length
    for (let i = 0; i < length; i++, offset++) {
      if (!removed.has(offset)) surviving.push(span)
    }
  }

  // A folded grapheme can contain fewer code units after recomposition.
  const foldedSpans: Span[] = []
  offset = 0
  for (const { segment } of segments(folded)) {
    const end = offset + segment.normalize('NFD').length
    const span = { start: surviving[offset].start, end: surviving[end - 1].end }
    for (let i = 0; i < segment.length; i++) foldedSpans.push(span)
    offset = end
  }
  return foldedSpans
}

export function SearchHighlight({ text, terms }: { text: string; terms?: RegExp[] }) {
  if (!terms?.length || !text) return text

  const removed = new Set<number>()
  const folded = foldSearchText(text, (start, end) => {
    for (let i = start; i < end; i++) removed.add(i)
  })
  const matches: Span[] = []
  for (const term of terms) {
    // Capture overlapping matches as well as separate ones.
    if (!term.test(folded)) continue
    for (const match of folded.matchAll(new RegExp(`(?=(${term.source}))`, 'gu'))) {
      const start = match.index ?? 0
      matches.push({ start, end: start + match[1].length })
    }
  }
  if (!matches.length) return text

  const original = /\P{ASCII}/u.test(text) ? originalSpans(text, folded, removed) : null
  const spans: Span[] = []
  for (const match of matches.sort((a, b) => a.start - b.start)) {
    const start = original ? original[match.start].start : match.start
    const end = original ? original[match.end - 1].end : match.end
    const previous = spans[spans.length - 1]
    if (previous && start < previous.end) previous.end = Math.max(previous.end, end)
    else spans.push({ start, end })
  }

  return (
    <>
      {spans.map(({ start, end }, i) => (
        <Fragment key={start}>
          {text.slice(spans[i - 1]?.end ?? 0, start)}
          <mark>{text.slice(start, end)}</mark>
        </Fragment>
      ))}
      {text.slice(spans[spans.length - 1].end)}
    </>
  )
}
