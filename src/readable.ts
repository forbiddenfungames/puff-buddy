import { groupEvents } from './components/Feed'
import { noteCount, sessionMoods } from './stats'
import { fmtClock, fmtDate, fmtOffset, fmtWords } from './time'
import { TYPE_LABEL, type Session } from './types'

/**
 * Human-readable export. Sessions are turned into a small block structure
 * once, then rendered as Markdown (for files and plain-text paste) and as
 * HTML (so a paste into Google Docs, Notes or mail keeps headings and lists).
 */
export type Block =
  | { t: 'heading'; level: 1 | 2 | 3; text: string }
  | { t: 'para'; text: string }
  | { t: 'list'; items: string[] }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const oneLine = (s: string) => s.replace(/\s*\r?\n\s*/g, ' ').trim()

export function sessionBlocks(s: Session, level: 1 | 2 = 1): Block[] {
  const sub = (level + 1) as 2 | 3
  const end = s.endedAt ?? s.startedAt
  const moods = sessionMoods(s)
  const notes = noteCount(s)
  const blocks: Block[] = [
    { t: 'heading', level, text: `${s.strain.name} · ${fmtDate(s.date, { year: true })}` },
    {
      t: 'para',
      text: [
        TYPE_LABEL[s.strain.type],
        `${s.grams} g`,
        `${fmtClock(s.startedAt)} to ${fmtClock(end)} (${fmtWords(end - s.startedAt)})`,
        plural(s.puffs.length, 'puff'),
        notes > 0 ? plural(notes, 'note') : '',
      ]
        .filter(Boolean)
        .join(' · '),
    },
  ]
  if (moods.length > 0) {
    blocks.push({ t: 'para', text: 'Overall: ' + moods.map(m => `${m.emoji} ${m.label} ×${m.count}`).join(', ') })
  }
  for (const [index, p] of s.puffs.entries()) {
    blocks.push({
      t: 'heading',
      level: sub,
      text: `Puff ${index + 1} · ${fmtClock(p.startedAt)}${p.endedAt ? ` (${fmtWords(p.endedAt - p.startedAt)})` : ''}`,
    })
    const rows = groupEvents(p.events)
    if (rows.length === 0) {
      blocks.push({ t: 'para', text: 'Nothing logged.' })
      continue
    }
    blocks.push({
      t: 'list',
      items: rows.map(r => {
        const at = fmtOffset(r.at - p.startedAt)
        return r.kind === 'mood'
          ? `${at} ${r.moods.map(m => `${m.emoji} ${m.label}${m.count > 1 ? ` ×${m.count}` : ''}`).join(' · ')}`
          : `${at} 📝 ${oneLine(r.text ?? '')}`
      }),
    })
  }
  return blocks
}

export function historyBlocks(sessions: Session[], exportedAt = new Date()): Block[] {
  const ordered = [...sessions].sort((a, b) => b.startedAt - a.startedAt)
  const blocks: Block[] = [
    { t: 'heading', level: 1, text: 'Puff Tracker log' },
    {
      t: 'para',
      text: `${plural(ordered.length, 'session')}, exported ${exportedAt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}. Newest first.`,
    },
  ]
  for (const s of ordered) blocks.push(...sessionBlocks(s, 2))
  return blocks
}

export function toMarkdown(blocks: Block[]): string {
  const out: string[] = []
  for (const b of blocks) {
    if (b.t === 'heading') out.push(`${'#'.repeat(b.level)} ${b.text}`, '')
    else if (b.t === 'para') out.push(b.text, '')
    else out.push(...b.items.map(i => `- ${i}`), '')
  }
  return out.join('\n').trimEnd() + '\n'
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function toHTML(blocks: Block[]): string {
  const out: string[] = []
  for (const b of blocks) {
    if (b.t === 'heading') out.push(`<h${b.level}>${esc(b.text)}</h${b.level}>`)
    else if (b.t === 'para') out.push(`<p>${esc(b.text)}</p>`)
    else out.push(`<ul>${b.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`)
  }
  return out.join('\n')
}

/**
 * Puts formatted text on the clipboard so it pastes with headings and lists,
 * falling back to plain text. Must be called directly from a click handler.
 */
export async function copyRich(html: string, text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ])
      return true
    }
  } catch {
    // Rich copy unsupported or refused; try plain text.
  }
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
