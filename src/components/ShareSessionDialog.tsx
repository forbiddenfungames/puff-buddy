import { useEffect, useMemo, useRef, useState } from 'react'
import { canShare, sessionForShare, sessionShareText, shareWithDevice } from '../sessionShare'
import { noteCount } from '../stats'
import type { Session } from '../types'

type Format = 'image' | 'text'
type ImagePreview = { file: File; url: string }

function SharePreview({ session, format, onDone }: { session: Session; format: Format; onDone: () => void }) {
  const [prepared, setPrepared] = useState<{ session: Session; image: ImagePreview | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const text = useMemo(() => sessionShareText(session), [session])

  useEffect(() => {
    if (format !== 'image') return
    let cancelled = false
    let url: string | undefined
    async function prepare() {
      try {
        const { renderSessionImage } = await import('../sessionImage')
        if (cancelled) return
        const png = await renderSessionImage(session)
        if (cancelled) return
        const file = new File([png], 'puff-buddy-session.png', { type: 'image/png' })
        url = URL.createObjectURL(file)
        setPrepared({ session, image: { file, url } })
      } catch {
        if (!cancelled) setPrepared({ session, image: null })
      }
    }
    void prepare()
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [session, format])

  // A synced edit can replace the selected session while its preview is open.
  if (format === 'image' && prepared?.session !== session) return <p role="status">Preparing image…</p>
  const image = prepared?.image
  if (format === 'image' && !image)
    return <p role="alert">Couldn’t create this image. Switch to Text to share the session.</p>

  const data = image ? { files: [image.file] } : { text }
  const native = canShare(data)
  const copyImage =
    !native && image && typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function'
  const share = async () => {
    setMessage('')
    setBusy(true)
    const result = await shareWithDevice(data)
    setBusy(false)
    if (result === 'shared') onDone()
    if (result === 'failed')
      setMessage(image ? 'Sharing failed. Download the image instead.' : 'Sharing failed. Copy the text instead.')
  }
  const copy = async () => {
    try {
      if (image) await navigator.clipboard.write([new ClipboardItem({ 'image/png': image.file })])
      else await navigator.clipboard.writeText(text)
      setMessage(image ? 'Image copied.' : 'Text copied.')
    } catch {
      setMessage(image ? 'Couldn’t copy. Download the image instead.' : 'Select the text above to copy it manually.')
    }
  }

  return (
    <>
      <div className="share-preview" tabIndex={0} role="region" aria-label="Session preview">
        {image ? (
          <>
            <img
              src={image.url}
              alt={`Session summary for ${session.strain.name}`}
              aria-describedby="share-description"
            />
            <span id="share-description" hidden>
              {text}
            </span>
          </>
        ) : (
          <pre>{text}</pre>
        )}
      </div>
      {message && (
        <div className="share-feedback" role="status">
          {message}
        </div>
      )}
      <div className="share-actions">
        {image && (
          <a className={`btn ${native ? 'btn-ghost' : 'btn-primary'}`} href={image.url} download={image.file.name}>
            Download image
          </a>
        )}
        {(!image || copyImage) && (
          <button
            type="button"
            className={`btn ${native || image ? 'btn-ghost' : 'btn-primary'}`}
            disabled={busy}
            onClick={() => void copy()}
          >
            {image ? 'Copy image' : 'Copy text'}
          </button>
        )}
        {native && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void share()}>
            {image ? 'Share image' : 'Share text'}
          </button>
        )}
      </div>
    </>
  )
}

export function ShareSessionDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [format, setFormat] = useState<Format>('image')
  const [includeNotes, setIncludeNotes] = useState(false)
  const source = useMemo(() => sessionForShare(session, includeNotes), [session, includeNotes])
  const close = () => dialog.current?.close()

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  return (
    <dialog className="confirm-dialog share-dialog" ref={dialog} onClose={onClose} aria-labelledby="share-heading">
      <div className="share-head">
        <h2 id="share-heading">Share session</h2>
        <button type="button" className="share-close" aria-label="Close preview" onClick={close}>
          ×
        </button>
      </div>
      <div className="share-options">
        <div className="tabs" role="group" aria-label="Share format">
          {(['image', 'text'] as const).map(value => (
            <button
              key={value}
              type="button"
              className={format === value ? 'tab is-on' : 'tab'}
              aria-pressed={format === value}
              onClick={() => setFormat(value)}
            >
              {value === 'image' ? 'Image' : 'Text'}
            </button>
          ))}
        </div>
        {noteCount(session) > 0 && (
          <label>
            <input type="checkbox" checked={includeNotes} onChange={e => setIncludeNotes(e.target.checked)} />
            Include notes
          </label>
        )}
      </div>
      <SharePreview key={`${format}-${includeNotes}`} session={source} format={format} onDone={close} />
    </dialog>
  )
}
