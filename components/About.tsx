'use client'

import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { aboutLimits, cleanAbout, origins, sourceLine, type About, type Origin } from '../lib/about'
import './about.css'

/** What is said about a version, for people it is shared with. Nothing when nothing was said. */
export function AboutNote({ about }: { about?: About }) {
  if (!about || !Object.keys(about).length) return null
  const { description, transcript } = about
  const source = sourceLine(about)
  return (
    <section className="ab-note" aria-label="About this file" tabIndex={0}>
      {description && <p>{description}</p>}
      {source && <small>{source}</small>}
      {transcript && (
        <details>
          <summary>Transcript</summary>
          <p>{transcript}</p>
        </details>
      )}
    </section>
  )
}

/** The same in the owner's Details panel, with a form to change it. */
export function AboutEditor({
  about,
  spokenWords,
  save,
}: {
  about?: About
  /** Sound and video can have a transcript. */
  spokenWords: boolean
  /** Absent when it cannot be changed here. */
  save?: (about: About) => Promise<void>
}) {
  const [draft, edit] = useState<About>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fields = [
    ['Source', about?.origin && origins[about.origin]],
    ['Credit', about?.credit],
    ['Licence', about?.licence],
    ['Description', about?.description],
    ['Transcript', about?.transcript],
  ].filter(([, value]) => value)
  if (!draft)
    return (
      <section className="ab-panel" aria-label="About this version">
        <h2>About this version</h2>
        {fields.length ? (
          <dl className="pv-fields">
            {fields.map(([field, value]) => (
              <div key={field}>
                <dt>{field}</dt>
                <dd className="ab-text">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="pv-caption">
            {save
              ? 'Say where it came from and what it shows. People you share it with will see this.'
              : 'Nothing has been added.'}
          </p>
        )}
        {save && (
          <button className="pv-secondary" onClick={() => edit(about ?? {})}>
            <Pencil />
            {fields.length ? 'Edit' : 'Add source and description'}
          </button>
        )}
      </section>
    )
  const set = (change: About) => edit({ ...draft, ...change })
  const credited = draft.origin === 'licensed' || draft.origin === 'creator'
  return (
    <form
      className="ab-panel"
      aria-label="About this version"
      // Escape would close the panel and lose what was typed; Cancel does that on purpose.
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
      }}
      onSubmit={async (e) => {
        e.preventDefault()
        if (!save || busy) return
        setError('')
        setBusy(true)
        try {
          await save(cleanAbout(draft))
          edit(undefined)
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Could not save. Try again.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <h2>About this version</h2>
      <label>
        Source
        <select
          autoFocus
          value={draft.origin ?? ''}
          onChange={(e) => set({ origin: (e.target.value || undefined) as Origin | undefined })}
        >
          <option value="">Not stated</option>
          {Object.entries(origins).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        {credited ? 'Credit (required)' : 'Credit'}
        <input
          value={draft.credit ?? ''}
          maxLength={aboutLimits.credit}
          onChange={(e) => set({ credit: e.target.value })}
        />
      </label>
      <label>
        {draft.origin === 'licensed' ? 'Licence (required)' : 'Licence'}
        <input
          value={draft.licence ?? ''}
          maxLength={aboutLimits.licence}
          onChange={(e) => set({ licence: e.target.value })}
        />
      </label>
      <label>
        Description
        <textarea
          rows={3}
          value={draft.description ?? ''}
          maxLength={aboutLimits.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      </label>
      {(spokenWords || about?.transcript) && (
        <label>
          Transcript
          <textarea
            rows={6}
            value={draft.transcript ?? ''}
            maxLength={aboutLimits.transcript}
            onChange={(e) => set({ transcript: e.target.value })}
          />
        </label>
      )}
      <p className="pv-caption">
        Everyone who can open this version will see this. A new version starts without it.
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="ab-actions">
        <button
          type="button"
          className="pv-secondary"
          disabled={busy}
          onClick={() => {
            setError('')
            edit(undefined)
          }}
        >
          Cancel
        </button>
        <button className="pv-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  )
}
