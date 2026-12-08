import { useEffect, useRef, useState } from 'react'
import { PuffCarousel } from '../components/PuffCarousel'
import { PuffSummary } from '../components/PuffSummary'
import { AppLogo } from '../components/AppLogo'
import { LeaflyLink } from '../components/LeaflyLink'
import { Feed } from '../components/Feed'
import { MoodGrid } from '../components/MoodGrid'
import { Tally } from '../components/Tally'
import { fmtClock, fmtDate, fmtTimer, fmtWords } from '../time'
import { endTimeError, firstPuffAt, isLongSession, latestActivityAt, localDateTime } from '../sessionTiming'
import type { Session } from '../types'
import type { LiveDialog } from '../navigation'
import { MAX_NOTE_LENGTH } from '../dataio'

export function LiveScreen({
  session,
  dialog,
  onOpenDialog,
  onCloseDialog,
  onMood,
  onNote,
  onRemove,
  onAnother,
  onDone,
  onDiscardPuff,
}: {
  session: Session
  dialog?: LiveDialog
  onOpenDialog: (dialog: LiveDialog) => void
  onCloseDialog: () => void
  onMood: (emoji: string, label: string, groupId?: string) => void
  onNote: (text: string, groupId?: string) => void
  onRemove: (id: string) => void
  onAnother: () => void
  onDone: (endedAt?: number) => boolean | Promise<boolean>
  onDiscardPuff: (n: number) => boolean | Promise<boolean>
}) {
  const [now, setNow] = useState(() => Date.now())
  const [note, setNote] = useState('')
  // null follows the active puff, including when another device starts a new one.
  const [selectedN, setSelectedN] = useState<number | null>(null)
  const confirmDiscard = dialog?.name === 'discard' && dialog.id === session.id && session.puffs.length > 1 && session.puffs.some(p => p.n === dialog.puff) ? dialog.puff : null
  const [discarding, setDiscarding] = useState(false)
  const [discardError, setDiscardError] = useState('')
  const discardDialog = useRef<HTMLDialogElement>(null)
  const confirmDone = dialog?.name === 'finish' && dialog.id === session.id
  const [finishing, setFinishing] = useState(false)
  const [finishError, setFinishError] = useState('')
  const [adjustEnd, setAdjustEnd] = useState(false)
  const [endTime, setEndTime] = useState('')
  const [endDate, setEndDate] = useState('')
  const doneDialog = useRef<HTMLDialogElement>(null)
  const endTimeInput = useRef<HTMLInputElement>(null)
  const longSession = isLongSession(session, now)
  const earliestEnd = latestActivityAt(session)

  useEffect(() => {
    if (!confirmDone) return
    setNow(Date.now())
    setFinishError('')
    setAdjustEnd(false)
    // Display minutes; confirmation preserves activity within the selected minute.
    const [date, time] = localDateTime(earliestEnd).split('T')
    setEndDate(date)
    setEndTime(time.slice(0, 5))
  }, [confirmDone, earliestEnd])

  useEffect(() => {
    if (confirmDone) doneDialog.current?.showModal()
    else doneDialog.current?.close()
  }, [confirmDone])

  useEffect(() => {
    if (adjustEnd) endTimeInput.current?.focus()
  }, [adjustEnd])

  const finish = async () => {
    if (finishing) return
    const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)
    const selectedEnd = adjustEnd ? (endDate && validTime ? new Date(`${endDate}T${endTime}`).getTime() : NaN) : undefined
    const endedAt = selectedEnd !== undefined && Math.floor(selectedEnd / 60_000) === Math.floor(earliestEnd / 60_000)
      ? Math.max(selectedEnd, earliestEnd) : selectedEnd
    const validation = endedAt === undefined ? '' : endTimeError(endedAt, earliestEnd, Date.now())
    if (validation) {
      setFinishError(validation)
      endTimeInput.current?.focus()
      return
    }
    setFinishing(true)
    setFinishError('')
    try {
      if (!await onDone(endedAt)) setFinishError('The session could not be ended. Check your connection and try again.')
    } catch (err) {
      setFinishError(err instanceof Error ? err.message : 'The session could not be ended. Please try again.')
    } finally { setFinishing(false) }
  }

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    if (confirmDiscard !== null) discardDialog.current?.showModal()
    else discardDialog.current?.close()
  }, [confirmDiscard])

  const puff = session.puffs[session.puffs.length - 1]
  const selected = session.puffs.find(p => p.n === selectedN) ?? puff
  const isActive = selected.n === puff.n
  const puffCount = session.puffs.length

  useEffect(() => {
    if (selectedN === puff.n || !session.puffs.some(p => p.n === selectedN)) setSelectedN(null)
  }, [session.puffs, selectedN, puff.n])

  const discard = async () => {
    if (discarding || confirmDiscard === null) return
    setDiscarding(true)
    setDiscardError('')
    try {
      if (!await onDiscardPuff(confirmDiscard)) throw new Error('The puff could not be discarded. Check your connection and try again.')
      if (confirmDiscard === puff.n) setNote('')
      setSelectedN(null)
      onCloseDialog()
    } catch (err) {
      setDiscardError(err instanceof Error ? err.message : 'The puff could not be discarded. Please try again.')
    } finally { setDiscarding(false) }
  }

  const submitNote = () => {
    const text = note.trim()
    if (!text) return
    onNote(text)
    setNote('')
  }

  const another = () => {
    setNote('')
    setSelectedN(null)
    onAnother()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <div className="live">
      <header className="live-head">
        <span className="eyebrow"><AppLogo size={21} /> In your element</span>
        <div className="strain-heading">
          <span className={`type-dot type-${session.strain.type}`} />
          <h1 className="live-strain">{session.strain.name}</h1>
          <LeaflyLink strain={session.strain} />
        </div>
        <div className="live-meta">
          <span>{session.grams} g</span>
          <span className="sep">·</span>
          <span>{fmtDate(session.date)}</span>
          <span className="sep">·</span>
          <span>started <time className="mono" dateTime={new Date(session.startedAt).toISOString()}>{fmtClock(session.startedAt)}</time></span>
          <span className="sep">·</span>
          <span>
            session <span className="mono">{fmtTimer(now - session.startedAt)}</span>
          </span>
        </div>
        <div className="live-tally">
          <Tally n={puffCount} />
          <span>{puffCount === 1 ? 'first puff of the session' : `${puffCount} puffs so far`}</span>
        </div>
      </header>

      <PuffCarousel
        puffs={session.puffs}
        selectedN={selected.n}
        now={now}
        onSelect={n => setSelectedN(n === puff.n ? null : n)}
      />

      <div id="puff-detail">
        {isActive ? (<>
          <section className="block">
            <h2 className="block-title">How's your head?</h2>
            <p className="block-copy">Check in with yourself. Every feeling belongs here.</p>
            <MoodGrid onTap={(m, groupId) => onMood(m.emoji, m.label, groupId)} onNote={onNote} />
          </section>

          <section className="block">
            <div className="composer">
              <textarea
                className="input composer-input"
                maxLength={MAX_NOTE_LENGTH}
                rows={1}
                placeholder="Leave a note about this puff…"
                aria-label="Note"
                value={note}
                onChange={e => setNote(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    submitNote()
                  }
                }}
              />
              <button type="button" className="btn btn-secondary" onClick={submitNote} disabled={!note.trim()}>
                Add note
              </button>
            </div>
          </section>

          <section className="block">
            <h2 className="block-title">
              This puff <span className="live-dot" aria-hidden="true" /> <span className="block-sub">live</span>
            </h2>
            <Feed
              events={puff.events}
              since={puff.startedAt}
              order="newest"
              onRemove={onRemove}
              emptyText="Nothing yet. Tap a mood or leave a note; every tap is timestamped from when this puff started."
            />
          </section>

        </>) : <PuffSummary key={selected.n} puff={selected} number={session.puffs.indexOf(selected) + 1} />}
      </div>

      <footer className="live-foot">
        <button
          type="button"
          className="link link-danger"
          disabled={puffCount === 1}
          aria-describedby={puffCount === 1 ? 'discard-puff-help' : undefined}
          onClick={() => { setDiscardError(''); onOpenDialog({ name: 'discard', id: session.id, puff: selected.n }) }}
        >
          Discard Puff
        </button>
        {puffCount === 1 && <p id="discard-puff-help" className="block-copy">Keep at least one puff while the session is active. You can delete the session from History after finishing.</p>}
      </footer>

      <div className="actionbar">
        <div className="actionbar-inner">
          <button type="button" className="btn btn-primary btn-xl" onClick={another}>
            <AppLogo /> Another puff
          </button>
          <button type="button" className="btn btn-secondary btn-xl" onClick={() => onOpenDialog({ name: 'finish', id: session.id })}>
            I am done!
          </button>
        </div>
      </div>
      <dialog ref={discardDialog} className="confirm-dialog" aria-labelledby="discard-puff-title" aria-describedby="discard-puff-copy"
        onCancel={e => { e.preventDefault(); if (!discarding) onCloseDialog() }}>
        <h2 id="discard-puff-title">Discard puff {session.puffs.findIndex(p => p.n === confirmDiscard) + 1}?</h2>
        <p id="discard-puff-copy">This puff and all its moods and notes will be permanently removed.
          {confirmDiscard === puff.n && puffCount > 1
            ? ` You’ll continue from puff ${puffCount - 1}.`
            : ' Your current puff will keep running.'}</p>
        <div className="data-actions">
          <button type="button" className="btn btn-ghost" autoFocus disabled={discarding} onClick={onCloseDialog}>Keep puff</button>
          <button type="button" className="btn btn-danger" disabled={discarding} onClick={() => void discard()}>{discarding ? 'Discarding…' : 'Discard Puff'}</button>
        </div>
        {discardError && <p className="sync-error" role="alert">{discardError}</p>}
      </dialog>
      <dialog ref={doneDialog} className="confirm-dialog" aria-labelledby="finish-title" aria-describedby="finish-copy"
        onCancel={e => { e.preventDefault(); if (!finishing) onCloseDialog() }}>
        <h2 id="finish-title">End this session?</h2>
        <p id="finish-copy">{longSession
          ? `It’s been ${fmtWords(now - firstPuffAt(session))} since your first puff. Did you forget to end this session? You can adjust when it ended before saving to History.`
          : 'Your puffs, moods and notes will be saved in History. You can resume the session later.'}</p>
        {longSession && <fieldset className="finish-time-options" disabled={finishing}>
          <legend>When did you finish?</legend>
          <label className="finish-time-choice">
            <input type="radio" name="finish-time" checked={!adjustEnd} onChange={() => { setAdjustEnd(false); setFinishError('') }} />
            Just now
          </label>
          <label className="finish-time-choice">
            <input type="radio" name="finish-time" checked={adjustEnd} onChange={() => { setAdjustEnd(true); setFinishError('') }} />
            Earlier — adjust end time
          </label>
          {adjustEnd && <div className="finish-time-field">
            <label className="field-label" htmlFor="session-end-date">End date</label>
            <input id="session-end-date" className="input input-mono" type="date"
              value={endDate}
              onChange={e => { setEndDate(e.target.value); setFinishError('') }}
              aria-describedby="finish-time-help" aria-invalid={!!finishError} />
            <label className="field-label" htmlFor="session-end-time">End time (24-hour)</label>
            <input ref={endTimeInput} id="session-end-time" className="input input-mono" type="text" placeholder="HH:mm" maxLength={5}
              value={endTime}
              onChange={e => { setEndTime(e.target.value); setFinishError('') }}
              aria-describedby="finish-time-help" aria-invalid={!!finishError} />
            <p id="finish-time-help">Your local time. Starts at your last recorded activity; choose the time you actually finished.</p>
          </div>}
        </fieldset>}
        <div className="data-actions">
          <button type="button" className="btn btn-ghost" autoFocus disabled={finishing} onClick={onCloseDialog}>Keep going</button>
          <button type="button" className="btn btn-primary" disabled={finishing} onClick={() => void finish()}>{finishing ? 'Saving…' : 'End session'}</button>
        </div>
        {finishError && <p className="sync-error" role="alert">{finishError}</p>}
      </dialog>
    </div>
  )
}
