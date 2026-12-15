import { useEffect, useId, useRef, useState } from 'react'
import { uid } from '../uid'
import { MOODS, type Mood } from '../moods'
import { MAX_NOTE_LENGTH } from '../dataio'

export function MoodGrid({
  onTap,
  onNote,
}: {
  onTap: (m: Mood, groupId: string) => void
  onNote: (text: string, groupId: string) => void
}) {
  const [tone, setTone] = useState<Mood['tone'] | null>(null)
  const [draft, setDraft] = useState<Mood[]>([])
  const [note, setNote] = useState('')
  const picker = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const id = useId()
  const isOpen = tone !== null

  const close = () => {
    picker.current?.close()
    setTone(null)
    setDraft([])
    setNote('')
    trigger.current?.focus()
  }

  useEffect(() => {
    if (!isOpen) return
    picker.current?.showModal()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [isOpen])

  const save = () => {
    const groupId = uid()
    draft.forEach(mood => onTap(mood, groupId))
    if (note.trim()) onNote(note.trim(), groupId)
    close()
  }

  return (
    <div className="mood-picker">
      <div className="mood-actions" role="group" aria-label="How's your head?">
        {(['positive', 'negative'] as const).map(value => (
          <button
            key={value}
            type="button"
            className={`mood-trigger effect-${value}`}
            aria-haspopup="dialog"
            aria-expanded={isOpen}
            aria-controls={id}
            onClick={event => {
              trigger.current = event.currentTarget
              setDraft([])
              setNote('')
              setTone(value)
            }}
          >
            <span className="mood-trigger-icon" aria-hidden="true">
              {value === 'positive' ? '👍' : '👎'}
            </span>
            <span className="mood-trigger-label">{value === 'positive' ? 'Good' : 'Bad'}</span>
          </button>
        ))}
      </div>
      <dialog
        ref={picker}
        id={id}
        className="mood-dialog"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-help`}
        onCancel={event => {
          event.preventDefault()
          close()
        }}
      >
        <div className="mood-dialog-inner">
          <header className="mood-dialog-head">
            <h2 id={`${id}-title`}>How are you feeling?</h2>
            <button type="button" className="mood-picker-close" aria-label="Close without saving" onClick={close}>
              ×
            </button>
          </header>
          <div className="mood-tabs" role="tablist" aria-label="Emotions">
            {(['positive', 'negative'] as const).map(value => (
              <button
                key={value}
                type="button"
                role="tab"
                id={`${id}-${value}`}
                className={`mood-tab effect-${value}`}
                aria-selected={tone === value}
                aria-controls={`${id}-panel`}
                tabIndex={tone === value ? 0 : -1}
                onClick={() => setTone(value)}
                onKeyDown={event => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                  event.preventDefault()
                  const next =
                    event.key === 'Home'
                      ? 'positive'
                      : event.key === 'End'
                        ? 'negative'
                        : value === 'positive'
                          ? 'negative'
                          : 'positive'
                  setTone(next)
                  document.getElementById(`${id}-${next}`)?.focus()
                }}
              >
                <span aria-hidden="true">{value === 'positive' ? '👍' : '👎'}</span>{' '}
                {value === 'positive' ? 'Good' : 'Bad'}
              </button>
            ))}
          </div>
          <p id={`${id}-help`} className="mood-dialog-help">
            Tap any feeling more than once. Press Done to save your taps and note.
          </p>
          <div className="mood-dialog-body" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tone}`}>
            <div className="moods">
              {MOODS.filter(m => m.tone === tone).map(m => {
                const c = draft.filter(item => item.emoji === m.emoji).length
                return (
                  <button
                    key={m.emoji}
                    type="button"
                    className={`mood effect-${m.tone}` + (c > 0 ? ' is-hot' : '')}
                    onClick={() => setDraft(current => [...current, m])}
                    aria-label={`${m.label}${c > 0 ? `, tapped ${c} ${c === 1 ? 'time' : 'times'}` : ''}. Tap to add one.`}
                  >
                    <span className="mood-emoji" aria-hidden="true">
                      {m.emoji}
                    </span>
                    <span className="mood-label">{m.label}</span>
                    {c > 0 && (
                      <span className="mood-count" key={c} aria-hidden="true">
                        {c}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="mood-dialog-note">
            <label className="field-label" htmlFor={`${id}-note`}>
              Add a note <span>(optional)</span>
            </label>
            <textarea
              id={`${id}-note`}
              className="input"
              rows={2}
              maxLength={MAX_NOTE_LENGTH}
              placeholder="Anything else about how you feel?"
              value={note}
              onChange={event => setNote(event.target.value)}
            />
          </div>
          <footer className="mood-dialog-foot">
            <p role="status">
              {draft.length} new {draft.length === 1 ? 'tap' : 'taps'}
            </p>
            <div className="mood-actions">
              <button type="button" className="btn btn-secondary" onClick={close}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={save}>
                Done
              </button>
            </div>
          </footer>
        </div>
      </dialog>
    </div>
  )
}
