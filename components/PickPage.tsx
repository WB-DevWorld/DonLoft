'use client'
// Choosing a file for an app that asked for one (docs/31-apps.md). The app sent the person here from
// its own site; nothing is given until they press the button, and then one version of one file.
import { useEffect, useId, useState } from 'react'
import { ArrowLeft, Search, Upload } from 'lucide-react'
import { ApiProblem, type PickQuestion } from '../lib/api'
import { fitsPick, pickReturn } from '../lib/apps'
import { ancestry } from '../lib/model'
import type { RemoteSession } from '../lib/remote'
import { bytes, latest, type Item, type Space } from '../lib/types'
import { TERMS } from './AppsPage'
import { Look } from './Look'
import { Choice, Logo } from './Visual'
import './pick-page.css'

export default function PickPage({
  id,
  session,
  items,
  space,
  spaces,
  mayEdit,
  openSpace,
  upload,
  leave,
}: {
  id: string
  session: RemoteSession | null
  items: Item[]
  space: Space
  /** The workspaces this person can choose from, with their names. */
  spaces: [Space, string][]
  /** In a team, viewers can't hand its files over. */
  mayEdit: boolean
  openSpace: (s: Space) => Promise<unknown>
  upload: (file: File, signal: AbortSignal) => Promise<unknown>
  leave: () => void
}) {
  const [ask, setAsk] = useState<PickQuestion>()
  const [problem, setProblem] = useState<{ title: string; text: string }>()
  const [given, setGiven] = useState('')
  const [fileId, choose] = useState('')
  const [before, setBefore] = useState<Set<string>>()
  const [query, search] = useState('')
  const [term, setTerm] = useState('7 days')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const input = useId()
  const api = session?.api
  useEffect(() => {
    if (!api) return
    let here = true
    api.pickQuestion(id).then(
      (q) => {
        if (!here) return
        setAsk(q)
        setTerm(Object.entries(TERMS).find(([, days]) => days === q.days)?.[0] ?? '7 days')
      },
      (e) =>
        here &&
        setProblem(
          e instanceof ApiProblem && e.status === 404
            ? {
                title: 'This request is not available',
                text: 'Go back to the app and start again.',
              }
            : { title: 'This request did not open', text: (e as Error).message },
        ),
    )
    return () => {
      here = false
    }
  }, [api, id])

  const mine = items.filter(
    (x) => !x.trash && !x.folder && !x.from && (x.edit ?? mayEdit) && latest(x),
  )
  const fitting = ask ? mine.filter((x) => fitsPick(ask.accept, latest(x)?.mime ?? '')) : []
  // A file uploaded here is the one they came to give.
  const fresh = before && fitting.find((x) => !before.has(x.id))
  const file = fitting.find((x) => x.id === fileId) ?? fresh
  const wanted = query.trim().toLowerCase()
  const found = fitting
    .filter((x) => [x.name, ...(x.tags ?? [])].some((s) => s.toLowerCase().includes(wanted)))
    .sort((a, b) => b.date - a.date)

  function back(result: 'given' | 'cancelled') {
    if (ask?.returnUrl) location.assign(pickReturn(ask.returnUrl, id, result))
    else leave()
  }
  async function add(f: File) {
    if (!ask) return
    setError('')
    setBefore(new Set(items.map((x) => x.id)))
    choose('')
    search('')
    setBusy(`Uploading ${f.name}…`)
    try {
      await upload(f, new AbortController().signal)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  async function give() {
    const version = file && latest(file)
    if (!session || !ask || !file || !version) return
    setBusy('Giving the file…')
    setError('')
    try {
      await session.api.handOver(session.scope, file.id, {
        appId: ask.app.id,
        versionId: version.id,
        days: TERMS[term as keyof typeof TERMS],
        pickId: id,
      })
      setGiven(file.name)
      if (ask.returnUrl) back('given')
    } catch (e) {
      setError((e as Error).message)
      setBusy('')
    }
  }

  if (!session)
    return (
      <Message title="You are offline">
        <p>Connect to the internet, then open this page again.</p>
      </Message>
    )
  if (problem)
    return (
      <Message title={problem.title}>
        <p>{problem.text}</p>
        <button className="btn" onClick={leave}>
          Open DonLoft
        </button>
      </Message>
    )
  if (!ask)
    return (
      <main className="center" aria-busy="true">
        <p>Opening the request…</p>
      </main>
    )
  const app = ask.app.name
  if (given)
    return (
      <Message title={`${app} can now download ${given}`}>
        <p>
          {ask.returnUrl
            ? `Taking you back to ${app}…`
            : `Close this window and go back to ${app}.`}{' '}
          You can stop it on the Apps page in DonLoft.
        </p>
        {!ask.returnUrl && (
          <button className="btn" onClick={leave}>
            Open DonLoft
          </button>
        )}
      </Message>
    )
  const refused =
    ask.state === 'given'
      ? 'A file was already given for this request.'
      : ask.state === 'expired'
        ? `This request has run out. Go back to ${app} and start again.`
        : ask.app.state !== 'ready'
          ? `${app} can’t receive files from your account now. Nothing was given to it.`
          : ''
  if (refused)
    return (
      <Message title={`${app} asked for a file`}>
        <p>{refused}</p>
        <button className="btn primary" onClick={() => back('cancelled')}>
          {ask.returnUrl ? `Back to ${app}` : 'Open DonLoft'}
        </button>
      </Message>
    )
  return (
    <main className="pick">
      <header>
        <Logo />
        <h1>Choose a file for {app}</h1>
        {(ask.note || ask.record) && (
          <p>
            {ask.note}
            {ask.record && !ask.note?.includes(ask.record) && (
              <>
                {ask.note && ' · '}For {ask.record}
              </>
            )}
          </p>
        )}
      </header>
      {spaces.length > 1 && (
        <div className="pick-spaces" role="group" aria-label="Files from">
          {spaces.map(([s, name]) => (
            <button
              key={s}
              className="btn"
              aria-pressed={s === space}
              disabled={!!busy}
              onClick={() => {
                choose('')
                setBefore(undefined)
                setError('')
                openSpace(s).catch((e) => setError((e as Error).message))
              }}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {!mayEdit && !mine.length ? (
        <p className="hint">
          You can open this team’s files, but only editors can give them to apps.
        </p>
      ) : (
        <>
          <div className="pick-find">
            <label className="picker-search">
              <Search />
              <input
                aria-label="Find a file"
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder="Search your files"
              />
            </label>
            {mayEdit && (
              <>
                <label className="btn" htmlFor={input}>
                  <Upload size={17} /> Upload
                </label>
                <input
                  id={input}
                  className="pick-upload"
                  type="file"
                  disabled={!!busy}
                  accept={ask.accept.join(',') || undefined}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void add(f)
                  }}
                />
              </>
            )}
          </div>
          <ul className="pick-files" aria-label="Your files">
            {found.map((x) => (
              <li key={x.id}>
                <label>
                  <input
                    type="radio"
                    name="file"
                    checked={file?.id === x.id}
                    disabled={!!busy}
                    onChange={() => choose(x.id)}
                  />
                  <Look x={x} />
                  <span>
                    {x.name}
                    <small>
                      {[
                        bytes(latest(x)!.size),
                        ...ancestry(items, x.parent).map((y) => y.name),
                      ].join(' · ')}
                    </small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {!found.length && (
            <p className="pick-none">
              {wanted
                ? 'No file with that name. Try another word, or upload the file.'
                : mine.length
                  ? `None of your files is the kind ${app} takes. Upload one to give it.`
                  : 'You have no files here yet. Upload one to give it.'}
            </p>
          )}
        </>
      )}
      <footer>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <p role="status">{busy}</p>
        {!file && !busy && found.length > 0 && <p>Choose the file {app} may have.</p>}
        {file && (
          <>
            <div className="pick-term">
              {app} can download it for
              <Choice
                label={`${app} can download it for`}
                value={term}
                onChange={setTerm}
                options={Object.keys(TERMS)}
              />
            </div>
            <p>
              {app} gets <b>{file.name}</b> as it is now, with your name. It never sees your other
              files. You can stop it at any time, but it may keep a copy it already downloaded.
            </p>
          </>
        )}
        <div className="pick-actions">
          <button className="btn" onClick={() => back('cancelled')}>
            {ask.returnUrl && <ArrowLeft size={17} />}
            {ask.returnUrl ? `Back to ${app}` : 'Cancel'}
          </button>
          {(mayEdit || mine.length > 0) && (
            <button className="btn primary" disabled={!file || !!busy} onClick={give}>
              Give to {app}
            </button>
          )}
        </div>
      </footer>
    </main>
  )
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="center">
      <Logo />
      <h1>{title}</h1>
      {children}
    </main>
  )
}
