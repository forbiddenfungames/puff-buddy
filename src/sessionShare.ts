import { sessionMoods } from './stats'
import { fmtClock, fmtDate, fmtMinutes } from './time'
import { TYPE_LABEL, type Session } from './types'

/** Filter before rendering either format so hidden notes also disappear from the timeline. */
export function sessionForShare(session: Session, includeNotes = false): Session {
  if (includeNotes) return session
  return {
    ...session,
    puffs: session.puffs.map(puff => ({
      ...puff,
      events: puff.events.filter(event => event.kind !== 'note'),
    })),
  }
}

export function sessionShareTiming({ startedAt, endedAt }: Session): [string, string?] {
  return endedAt === undefined
    ? [fmtClock(startedAt)]
    : [`${fmtClock(startedAt)} - ${fmtClock(endedAt)}`, fmtMinutes(endedAt - startedAt)]
}

export function sessionShareText(session: Session): string {
  const { strain, date, grams, puffs } = session
  const lines = [
    `${strain.name} · ${TYPE_LABEL[strain.type]}`,
    `${fmtDate(date, { year: true })} · ${sessionShareTiming(session).join(' · ')}`,
    `${puffs.length} ${puffs.length === 1 ? 'puff' : 'puffs'} · ${grams} g`,
  ]
  const moods = sessionMoods(session)
  if (moods.length) lines.push('', moods.map(m => `${m.emoji} ${m.label} ×${m.count}`).join(' · '))
  for (const [index, puff] of puffs.entries()) {
    lines.push('', `Puff ${index + 1} · ${fmtClock(puff.startedAt)}`)
    for (const event of [...puff.events].sort((a, b) => a.at - b.at)) {
      const value = event.kind === 'note' ? event.text : `${event.emoji} ${event.label}`
      lines.push(`${fmtClock(event.at)}  ${value}`)
    }
  }
  return lines.join('\n')
}

type ShareAPI = Partial<Pick<Navigator, 'canShare' | 'share'>>

export function canShare(data: ShareData, api: ShareAPI = navigator): boolean {
  if (!api.share) return false
  try {
    return api.canShare ? api.canShare(data) : !data.files
  } catch {
    return false
  }
}

/** Start the native sheet during the click, after the user has seen the prepared payload. */
export async function shareWithDevice(data: ShareData, api: ShareAPI = navigator) {
  if (!api.share) return 'failed'
  try {
    await api.share(data)
    return 'shared'
  } catch (error) {
    return error instanceof Error && error.name === 'AbortError' ? 'cancelled' : 'failed'
  }
}
