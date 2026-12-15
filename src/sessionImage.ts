import { moodToneClass } from './moods'
import { sessionShareTiming } from './sessionShare'
import { layoutTimeline, MARK_SPACING } from './sessionTimeline'
import { sessionMoods } from './stats'
import { fmtClock, fmtDate } from './time'
import { TYPE_LABEL, type Session } from './types'

const WIDTH = 540
const LEFT = 40
const CONTENT = WIDTH - 2 * LEFT
const MAX_HEIGHT = 4000 // Keep the 2× bitmap below 9 megapixels.

function tooLarge(): never {
  throw new RangeError('This session is too large for a single image.')
}

/** Preserve explicit line breaks and split unbroken words only when necessary. */
function wrap(ctx: CanvasRenderingContext2D, value: string, width: number) {
  if (value.length > 20_000) tooLarge()
  const lines: string[] = []
  for (const paragraph of value.split(/\r\n?|\n/)) {
    let line = ''
    for (const word of paragraph.match(/\S+|\s+/gu) ?? []) {
      if (ctx.measureText(line + word).width <= width) {
        line += word
        continue
      }
      if (line) lines.push(line.trimEnd())
      line = word.trimStart()
      if (ctx.measureText(line).width <= width) continue

      const parts =
        typeof Intl.Segmenter === 'function'
          ? Array.from(new Intl.Segmenter().segment(word), part => part.segment)
          : Array.from(word)
      line = ''
      for (const part of parts) {
        if (ctx.measureText(line + part).width > width) {
          if (!line || lines.length > MAX_HEIGHT / 24) tooLarge()
          lines.push(line)
          line = ''
        }
        line += part
      }
    }
    lines.push(line)
  }
  return lines
}

/** The caller supplies the exact session content approved for sharing. */
export async function renderSessionImage(session: Session): Promise<Blob> {
  // Bound work on very large imports before sorting and laying out their marks.
  let points = session.puffs.length
  for (const puff of session.puffs) {
    points += puff.events.length
    if (points > 10_000) tooLarge()
  }
  await document.fonts?.ready
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable.')
  const style = getComputedStyle(document.documentElement)
  const css = (key: string) => style.getPropertyValue('--' + key).trim()
  const ink = css('ink')
  const muted = css('ink-2')
  const line = css('line-strong')
  const body = css('font-body')
  const display = css('font-display')
  const mono = css('font-mono')

  // Measure first. Resizing a canvas clears its drawing state.
  const paint: (() => void)[] = []
  const rectangle = (x: number, y: number, w: number, h: number, radius: number, fill: string, border?: string) => {
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, radius)
    ctx.fillStyle = fill
    ctx.fill()
    if (border) {
      ctx.strokeStyle = border
      ctx.stroke()
    }
  }
  const box = (...args: Parameters<typeof rectangle>) => paint.push(() => rectangle(...args))
  const text = (
    value: string,
    x: number,
    y: number,
    font: string,
    color = ink,
    align: CanvasTextAlign = 'left',
    maxWidth = CONTENT,
  ) => {
    paint.push(() => {
      ctx.font = font
      ctx.fillStyle = color
      ctx.textAlign = align
      ctx.fillText(value, x, y, maxWidth)
    })
  }
  function tone(label: string) {
    switch (moodToneClass(label)) {
      case 'effect-positive':
        return { bg: '#e6f1d5', edge: '#96b47d', color: '#285035' }
      case 'effect-negative':
        return { bg: '#f8e3de', edge: '#d0a096', color: '#813d37' }
      default:
        return { bg: css('surface'), edge: css('line'), color: muted }
    }
  }

  const { startedAt, endedAt } = session
  const date = fmtDate(session.date, { year: true })
  const [range, duration] = sessionShareTiming(session)
  let y = 49
  const dateFont = `500 16px ${body}`
  ctx.font = dateFont
  text(date, LEFT, y, dateFont, muted)
  const dateWidth = ctx.measureText(date).width
  ctx.font = `500 15px ${mono}`
  const times = duration ? `${range} ·` : range
  const rangeWidth = ctx.measureText(times + (duration ? ' ' : '')).width
  const rangeFont = ctx.font
  ctx.font = dateFont
  const timingWidth = rangeWidth + (duration ? ctx.measureText(duration).width : 0)
  const stacked = dateWidth + timingWidth + 14 > CONTENT
  if (stacked) y += 24
  const timeX = stacked ? LEFT : WIDTH - LEFT - timingWidth
  text(times, timeX, y, rangeFont)
  if (duration) text(duration, timeX + rangeWidth, y, dateFont, muted)
  y += 18
  ctx.font = `700 38px ${display}`
  for (const title of wrap(ctx, session.strain.name, CONTENT)) {
    text(title, LEFT, y + 22, ctx.font)
    y += 44
  }
  const type = TYPE_LABEL[session.strain.type].toUpperCase()
  const accent = css(session.strain.type)
  const count = session.puffs.length
  ctx.font = `600 14px ${mono}`
  box(LEFT, y + 12, 10, 10, 5, accent)
  text(type, LEFT + 17, y + 17, ctx.font, accent)
  text(
    `·   ${count} ${count === 1 ? 'puff' : 'puffs'}   ·   ${session.grams} g`,
    LEFT + 29 + ctx.measureText(type).width,
    y + 17,
    `500 17px ${body}`,
    muted,
  )
  y += 30

  const plotWidth = CONTENT - 76
  const { marks, eventRows, puffRows } = layoutTimeline(session, plotWidth, endedAt ?? startedAt)
  if (marks.length) {
    y += 17
    const h = (eventRows + puffRows) * MARK_SPACING + 36
    if (y + h > MAX_HEIGHT) tooLarge()
    const axis = y + 18 + eventRows * MARK_SPACING
    const start = LEFT + 38
    box(LEFT, y, CONTENT, h, 16, '#f3f5eb')
    box(start, axis - 1, plotWidth, 2, 1, line)
    const markers = marks.map(mark => {
      const x = start + mark.position * plotWidth
      const distance = mark.row * MARK_SPACING + 20
      const cy = axis + (mark.event ? -distance : distance)
      const r = mark.event ? 2 : 4
      box(x - 0.5, Math.min(axis, cy), 1, distance, 0, line)
      box(x - r, axis - r, r * 2, r * 2, r, mark.event ? muted : css('hybrid'))
      return { mark, x, cy }
    })
    // All stems go behind the markers, including when several share a timestamp.
    for (const {
      mark: { event, puff, members, width },
      x,
      cy,
    } of markers) {
      const colors =
        event?.kind === 'mood'
          ? tone(event.label)
          : event
            ? { bg: '#fff5cf', edge: '#dcc577', color: '#654916' }
            : { bg: css('surface-2'), edge: line, color: ink }
      box(x - width / 2, cy - 13, width, 26, 13, colors.bg, colors.edge)
      const symbol = event?.kind === 'mood' ? event.emoji : event ? '📝' : String(puff)
      const grouped = members.length > 1
      text(symbol, grouped ? x - width / 2 + 14 : x, cy, event ? `17px ${body}` : `600 12px ${mono}`, ink, 'center', 21)
      if (grouped)
        text('×' + members.length, x + width / 2 - 5, cy, `600 11px ${mono}`, colors.color, 'right', width - 30)
    }
    y += h
  }

  const moods = sessionMoods(session)
  if (moods.length) {
    y += 18
    let x = LEFT
    ctx.font = `500 16px ${body}`
    for (const mood of moods) {
      const value = `${mood.emoji} ${mood.label} ×${mood.count}`
      const w = Math.ceil(ctx.measureText(value).width) + 24
      if (w > CONTENT) tooLarge()
      if (x + w > LEFT + CONTENT) {
        x = LEFT
        y += 42
      }
      const colors = tone(mood.label)
      box(x, y, w, 34, 17, colors.bg, colors.edge)
      text(value, x + 12, y + 17, ctx.font, colors.color)
      x += w + 8
    }
    y += 34
  }

  const notes = session.puffs.flatMap(p => p.events.filter(e => e.kind === 'note')).sort((a, b) => a.at - b.at)
  if (notes.length) {
    box(LEFT, y + 20, CONTENT, 1, 0, css('line'))
    y += 36
    ctx.font = `400 18px ${body}`
    for (const note of notes) {
      text(fmtClock(note.at), LEFT, y + 13, `500 14px ${mono}`, muted)
      for (const row of wrap(ctx, note.text, CONTENT - 64)) {
        text(row, LEFT + 64, y + 13, ctx.font)
        y += 26
        if (y > MAX_HEIGHT) tooLarge()
      }
      y += 8
    }
    y -= 8
  }

  const height = y + 78
  if (height > MAX_HEIGHT) tooLarge()
  canvas.width = WIDTH * 2
  canvas.height = height * 2
  ctx.scale(2, 2)
  ctx.textBaseline = 'middle'
  ctx.fillStyle = css('ground')
  ctx.fillRect(0, 0, WIDTH, height)
  rectangle(19, 20, WIDTH - 32, y + 10, 24, css('lilac'))
  rectangle(16, 16, WIDTH - 32, y + 10, 24, css('surface'), line)
  text('Puff Buddy', WIDTH / 2, height - 23, `700 17px ${display}`, muted, 'center')
  for (const draw of paint) draw()

  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.size) resolve(blob)
      else reject(new Error('Could not encode the session PNG.'))
    }, 'image/png')
  })
}
