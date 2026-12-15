import { useEffect, useRef, useState } from 'react'
import { endTimeError, firstPuffAt, latestActivityAt, localDateTime, LONG_SESSION_MS } from '../sessionTiming'
import { fmtWords } from '../time'
import type { Session } from '../types'
import { useElapsedTime } from '../useElapsedTime'

export function FinishSessionDialog({
  session,
  onDone,
  onCloseDialog,
}: {
  session: Session
  onDone: (endedAt?: number) => boolean | Promise<boolean>
  onCloseDialog: () => void
}) {
  const [finishing, setFinishing] = useState(false)
  const [finishError, setFinishError] = useState('')
  const [adjustEnd, setAdjustEnd] = useState(false)
  const [endTime, setEndTime] = useState('')
  const [endDate, setEndDate] = useState('')
  const doneDialog = useRef<HTMLDialogElement>(null)
  const endTimeInput = useRef<HTMLInputElement>(null)
  const elapsed = useElapsedTime(firstPuffAt(session), 60_000)
  const longSession = elapsed >= LONG_SESSION_MS
  const earliestEnd = latestActivityAt(session)

  useEffect(() => {
    setFinishError('')
    setAdjustEnd(false)
    // Display minutes; confirmation preserves activity within the selected minute.
    const [date, time] = localDateTime(earliestEnd).split('T')
    setEndDate(date)
    setEndTime(time.slice(0, 5))
  }, [earliestEnd])

  useEffect(() => {
    const dialog = doneDialog.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  useEffect(() => {
    if (adjustEnd) endTimeInput.current?.focus()
  }, [adjustEnd])

  const finish = async () => {
    if (finishing) return
    const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)
    const selectedEnd = adjustEnd
      ? endDate && validTime
        ? new Date(`${endDate}T${endTime}`).getTime()
        : NaN
      : undefined
    const endedAt =
      selectedEnd !== undefined && Math.floor(selectedEnd / 60_000) === Math.floor(earliestEnd / 60_000)
        ? Math.max(selectedEnd, earliestEnd)
        : selectedEnd
    const validation = endedAt === undefined ? '' : endTimeError(endedAt, earliestEnd, Date.now())
    if (validation) {
      setFinishError(validation)
      endTimeInput.current?.focus()
      return
    }
    setFinishing(true)
    setFinishError('')
    try {
      if (!(await onDone(endedAt)))
        setFinishError('The session could not be ended. Check your connection and try again.')
    } catch (err) {
      setFinishError(err instanceof Error ? err.message : 'The session could not be ended. Please try again.')
    } finally {
      setFinishing(false)
    }
  }

  return (
    <dialog
      ref={doneDialog}
      className="confirm-dialog"
      aria-labelledby="finish-title"
      aria-describedby="finish-copy"
      onCancel={e => {
        e.preventDefault()
        if (!finishing) onCloseDialog()
      }}
    >
      <h2 id="finish-title">End this session?</h2>
      <p id="finish-copy">
        {longSession
          ? `It’s been ${fmtWords(elapsed)} since your first puff. Finished earlier? You can change the end time.`
          : 'Your puffs, moods and notes will be saved in History. You can resume the session later.'}
      </p>
      {longSession && (
        <fieldset className="finish-time-options" disabled={finishing}>
          <legend>When did you finish?</legend>
          <label className="finish-time-choice">
            <input
              type="radio"
              name="finish-time"
              checked={!adjustEnd}
              onChange={() => {
                setAdjustEnd(false)
                setFinishError('')
              }}
            />
            Just now
          </label>
          <label className="finish-time-choice">
            <input
              type="radio"
              name="finish-time"
              checked={adjustEnd}
              onChange={() => {
                setAdjustEnd(true)
                setFinishError('')
              }}
            />
            Earlier — adjust end time
          </label>
          {adjustEnd && (
            <div className="finish-time-field">
              <label className="field-label" htmlFor="session-end-date">
                End date
              </label>
              <input
                id="session-end-date"
                className="input input-mono"
                type="date"
                value={endDate}
                onChange={e => {
                  setEndDate(e.target.value)
                  setFinishError('')
                }}
                aria-describedby="finish-time-help"
                aria-invalid={!!finishError}
              />
              <label className="field-label" htmlFor="session-end-time">
                End time (24-hour)
              </label>
              <input
                ref={endTimeInput}
                id="session-end-time"
                className="input input-mono"
                type="text"
                placeholder="HH:mm"
                maxLength={5}
                value={endTime}
                onChange={e => {
                  setEndTime(e.target.value)
                  setFinishError('')
                }}
                aria-describedby="finish-time-help"
                aria-invalid={!!finishError}
              />
              <p id="finish-time-help">
                Your local time. Starts at your last recorded activity; choose the time you actually finished.
              </p>
            </div>
          )}
        </fieldset>
      )}
      <div className="data-actions">
        <button type="button" className="btn btn-ghost" autoFocus disabled={finishing} onClick={onCloseDialog}>
          Keep going
        </button>
        <button type="button" className="btn btn-primary" disabled={finishing} onClick={() => void finish()}>
          {finishing ? 'Saving…' : 'End session'}
        </button>
      </div>
      {finishError && (
        <p className="sync-error" role="alert">
          {finishError}
        </p>
      )}
    </dialog>
  )
}
