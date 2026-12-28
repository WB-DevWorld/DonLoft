'use client'
// Telling DonLoft about something that should not be there: on every page a link opens, and for
// files someone shared with this person (docs/32-moderation.md). The owner is never told who did.
import { useState, type FormEvent } from 'react'
import { Flag } from 'lucide-react'
import type { ReportBody, ReportReason } from '../lib/api'
import { reasonChoices } from '../lib/moderation'
import { reportLink } from '../lib/remote'
import { Modal } from './Visual'
import './report.css'

type What = 'file' | 'collection' | 'file request' | 'link'
type Shown = {
  what: What
  /** The files of a collection or link, to report only one of them. */
  files?: { versionId: string; name: string }[]
  /** The link is private, so staff can open it only if the reporter lets them. */
  hidden?: boolean
}

/** A quiet button for pages opened from a link. */
export function ReportLink({ path, ...shown }: Shown & { path: string }) {
  const [open, set] = useState(false)
  return (
    <>
      <button className="report-link" onClick={() => set(true)}>
        <Flag size={15} aria-hidden="true" />
        Report this {shown.what}
      </button>
      {open && (
        <ReportDialog {...shown} send={(b) => reportLink(path, b)} close={() => set(false)} />
      )}
    </>
  )
}

export function ReportDialog({
  what,
  files = [],
  hidden,
  send,
  close,
}: Shown & { send: (body: ReportBody) => Promise<unknown>; close: () => void }) {
  const [reason, choose] = useState<ReportReason | ''>('')
  const [versionId, pick] = useState('')
  const [details, write] = useState('')
  const [contact, reach] = useState('')
  const [allowOpen, allow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [done, finish] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !reason) return
    setBusy(true)
    fail('')
    try {
      await send({
        reason,
        ...(versionId ? { versionId } : {}),
        ...(details.trim() ? { details: details.trim() } : {}),
        ...(contact.trim() ? { contact: contact.trim() } : {}),
        ...(allowOpen ? { allowOpen } : {}),
      })
      finish(true)
    } catch (err) {
      fail(err instanceof Error ? err.message : 'The report could not be sent. Try again.')
    } finally {
      setBusy(false)
    }
  }
  if (done)
    return (
      <Modal title="Report received" close={close}>
        <p>Thank you. A person at DonLoft will look at it and decide what to do.</p>
        <footer>
          <button className="btn primary" onClick={close}>
            Close
          </button>
        </footer>
      </Modal>
    )
  return (
    <Modal title={'Report this ' + what} close={close}>
      <form className="report-form" onSubmit={submit}>
        <p>The owner is not told who reported it.</p>
        {files.length > 1 && (
          <label>
            What is it about?
            <select value={versionId} onChange={(e) => pick(e.target.value)}>
              <option value="">The whole {what}</option>
              {files.map((f) => (
                <option key={f.versionId} value={f.versionId}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <fieldset>
          <legend>What is wrong with it?</legend>
          {reasonChoices.map(([value, text]) => (
            <label className="report-choice" key={value}>
              <input
                type="radio"
                name="reason"
                required
                checked={reason === value}
                onChange={() => choose(value)}
              />
              {text}
            </label>
          ))}
        </fieldset>
        <label>
          Anything that helps us (optional)
          <textarea
            rows={3}
            maxLength={2000}
            value={details}
            onChange={(e) => write(e.target.value)}
          />
        </label>
        <label>
          Your email, if we may ask you about it (optional)
          <input
            type="email"
            maxLength={254}
            autoComplete="email"
            value={contact}
            onChange={(e) => reach(e.target.value)}
          />
        </label>
        {hidden && (
          <label className="report-choice">
            <input type="checkbox" checked={allowOpen} onChange={(e) => allow(e.target.checked)} />
            Let DonLoft open this private link to check
          </label>
        )}
        {error && (
          <p role="alert" className="red">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !reason}>
            {busy ? 'Sending…' : 'Send report'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
