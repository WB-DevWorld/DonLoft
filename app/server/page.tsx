'use client'
import {
  ArrowLeft,
  Download,
  FileText,
  Folder,
  FolderPlus,
  History,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiClient, ApiProblem, configuredApi, type Entry, type Revision, type Usage } from '../../lib/api'
import { saveAs } from '../../lib/blobs'
import './server.css'

type Crumb = { id: string | null; name: string }
type Job = { id: string; name: string; sent: number; total: number; status: 'sending' | 'done' | 'failed'; error?: string; abort: AbortController }

const PERSON_KEY = 'donloft.server.person'
const size = (n?: number) =>
  n === undefined ? '' : n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const say = (e: unknown) => (e instanceof ApiProblem ? e.message : e instanceof Error ? e.message : 'Something went wrong.')

export default function ServerFiles() {
  const [person, setPerson] = useState('')
  const [draftPerson, setDraftPerson] = useState('')
  const [scope, setScope] = useState('')
  const [path, setPath] = useState<Crumb[]>([{ id: null, name: 'Personal' }])
  const [view, setView] = useState<'private' | 'trash'>('private')
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<Entry[]>([])
  const [usage, setUsage] = useState<Usage | null>(null)
  const [jobs, setJobs] = useState<Job[]>([])
  const [history, setHistory] = useState<{ entry: Entry; versions: Revision[] } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const replacing = useRef<Entry | null>(null)

  useEffect(() => {
    const saved = localStorage.getItem(PERSON_KEY) ?? ''
    setPerson(saved)
    setDraftPerson(saved)
  }, [])
  const api = useMemo(() => (configuredApi && person ? apiClient({ base: configuredApi, person }) : null), [person])
  const parentId = path.at(-1)!.id

  const refresh = useCallback(async () => {
    if (!api) return
    setBusy(true)
    try {
      let s = scope
      if (!s) {
        const scopes = await api.scopes()
        s = scopes.find((x) => x.kind === 'personal')?.id ?? scopes[0]?.id ?? ''
        setScope(s)
      }
      if (!s) return
      const [list, u] = await Promise.all([
        api.list(s, view === 'trash' ? { view } : query ? { query } : { parentId }),
        api.usage(s),
      ])
      setItems(list)
      setUsage(u)
      setError('')
    } catch (e) {
      setError(say(e))
    } finally {
      setBusy(false)
    }
  }, [api, scope, view, query, parentId])
  useEffect(() => {
    refresh()
  }, [refresh])

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      await refresh()
    } catch (e) {
      setError(say(e))
      await refresh()
    }
  }

  async function send(files: FileList | null) {
    if (!api || !scope || !files?.length) return
    const target = replacing.current
    replacing.current = null
    for (const file of [...files]) {
      const job: Job = { id: crypto.randomUUID(), name: file.name, sent: 0, total: file.size, status: 'sending', abort: new AbortController() }
      const update = (patch: Partial<Job>) => setJobs((all) => all.map((j) => (j.id === job.id ? { ...j, ...patch } : j)))
      setJobs((all) => [job, ...all].slice(0, 8))
      try {
        await api.upload(
          scope,
          file,
          target ? { replace: target } : { name: file.name, parentId },
          (sent) => update({ sent }),
          job.abort.signal,
        )
        update({ status: 'done', sent: file.size })
      } catch (e) {
        update({ status: 'failed', error: say(e) })
      }
      await refresh()
      if (target) break
    }
  }

  async function openHistory(entry: Entry) {
    if (!api) return
    try {
      setHistory({ entry, versions: await api.versions(scope, entry.id) })
    } catch (e) {
      setError(say(e))
    }
  }
  async function download(entry: Entry, versionId = entry.versionId) {
    if (!api || !versionId) return
    try {
      saveAs(await api.download(scope, entry.id, versionId), entry.name)
    } catch (e) {
      setError(say(e))
    }
  }

  if (!configuredApi)
    return (
      <main className="srv center">
        <h1>Server files</h1>
        <p>This build is not connected to a DonLoft server. Set NEXT_PUBLIC_API_URL when building to use one.</p>
        <a className="btn" href="/">
          Open the local workspace
        </a>
      </main>
    )

  if (!person)
    return (
      <main className="srv center">
        <img src="/mark.svg" alt="" width={44} height={44} />
        <h1>Sign in to server files</h1>
        <p className="note">Test sign-in: enter any short name. Real AccessLobby sign-in replaces this step.</p>
        <form
          className="signin"
          onSubmit={(e) => {
            e.preventDefault()
            const name = draftPerson.trim().toLowerCase()
            if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) return setError('Use letters, numbers, dots, dashes or underscores.')
            localStorage.setItem(PERSON_KEY, name)
            setError('')
            setPerson(name)
          }}
        >
          <label>
            Name
            <input value={draftPerson} onChange={(e) => setDraftPerson(e.target.value)} autoFocus maxLength={64} />
          </label>
          <button className="btn primary">Continue</button>
        </form>
        {error && <p role="alert" className="error">{error}</p>}
      </main>
    )

  const pct = usage && usage.limitBytes ? Math.min(100, ((usage.usedBytes + usage.reservedBytes) / usage.limitBytes) * 100) : 0
  return (
    <main className="srv">
      <header className="srvTop">
        <a href="/" className="srvBrand">
          <img src="/mark.svg" alt="" width={28} height={28} /> DonLoft
        </a>
        <span className="srvBadge">Server</span>
        <label className="srvSearch">
          <Search aria-hidden />
          <input
            placeholder="Search server files"
            value={query}
            onChange={(e) => {
              setView('private')
              setQuery(e.target.value)
            }}
          />
        </label>
        <button
          className="btn"
          onClick={() => {
            localStorage.removeItem(PERSON_KEY)
            setPerson('')
            setScope('')
            setItems([])
          }}
        >
          Sign out {person}
        </button>
      </header>

      <section className="srvBar">
        <nav aria-label="Folders" className="crumbs">
          {view === 'trash' ? (
            <button className="btn" onClick={() => setView('private')}>
              <ArrowLeft /> Back to files
            </button>
          ) : (
            path.map((c, i) => (
              <span key={c.id ?? 'root'}>
                {i > 0 && <span aria-hidden> / </span>}
                <button disabled={i === path.length - 1} onClick={() => setPath(path.slice(0, i + 1))}>
                  {c.name}
                </button>
              </span>
            ))
          )}
        </nav>
        <div className="srvActions">
          {view === 'private' && (
            <>
              <button
                className="btn"
                onClick={() => {
                  const name = prompt('Folder name')
                  if (name) act(() => api!.createFolder(scope, name, parentId))
                }}
              >
                <FolderPlus /> New folder
              </button>
              <button className="btn primary" onClick={() => picker.current?.click()}>
                <Upload /> Upload
              </button>
            </>
          )}
          <button className="btn" aria-pressed={view === 'trash'} onClick={() => setView(view === 'trash' ? 'private' : 'trash')}>
            <Trash2 /> Trash
          </button>
        </div>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            send(e.target.files)
            e.target.value = ''
          }}
        />
      </section>

      {error && (
        <p role="alert" className="error">
          {error} <button onClick={() => setError('')} aria-label="Dismiss"><X /></button>
        </p>
      )}

      {jobs.length > 0 && (
        <ul className="jobs" aria-label="Uploads">
          {jobs.map((j) => (
            <li key={j.id}>
              <span>{j.name}</span>
              <progress max={j.total || 1} value={j.total ? j.sent : 1} />
              <span>{j.status === 'sending' ? `${size(j.sent)} of ${size(j.total)}` : j.status === 'done' ? 'Uploaded and verified' : j.error}</span>
              {j.status === 'sending' && (
                <button className="btn" onClick={() => j.abort.abort()}>
                  Cancel
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <table className="srvList" aria-busy={busy}>
        <thead>
          <tr>
            <th>Name</th>
            <th>Size</th>
            <th>{view === 'trash' ? 'Trashed' : 'Updated'}</th>
            <th>
              <span className="sr">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 && !busy && (
            <tr>
              <td colSpan={4} className="empty">
                {view === 'trash' ? 'Trash is empty.' : query ? 'No matches.' : 'Nothing here yet. Upload a file to start.'}
              </td>
            </tr>
          )}
          {items.map((e) => (
            <tr key={e.id}>
              <td>
                {e.kind === 'folder' && view === 'private' ? (
                  <button
                    className="name"
                    onClick={() => {
                      setQuery('')
                      setPath([...path, { id: e.id, name: e.name }])
                    }}
                  >
                    <Folder aria-hidden /> {e.name}
                  </button>
                ) : (
                  <span className="name">
                    {e.kind === 'folder' ? <Folder aria-hidden /> : <FileText aria-hidden />} {e.name}
                  </span>
                )}
              </td>
              <td>{size(e.bytes)}</td>
              <td>{when(e.updatedAt)}</td>
              <td className="rowActions">
                {view === 'trash' ? (
                  <>
                    <button
                      className="btn"
                      onClick={() =>
                        act(async () => {
                          try {
                            await api!.restore(scope, e)
                          } catch (err) {
                            if (!(err instanceof ApiProblem) || err.code !== 'name_taken') throw err
                            const suggested = /"([^"]+)"/.exec(err.message)?.[1] ?? e.name
                            const name = prompt(`${err.message}\nRestore as:`, suggested)
                            if (name) await api!.restore(scope, e, name)
                          }
                        })
                      }
                    >
                      <RotateCcw /> Restore
                    </button>
                    <button
                      className="btn danger"
                      onClick={() => {
                        if (confirm(`Delete "${e.name}" forever? This cannot be undone.`)) act(() => api!.purge(scope, e))
                      }}
                    >
                      Delete forever
                    </button>
                  </>
                ) : (
                  <>
                    {e.kind === 'file' && (
                      <>
                        <button className="btn" title="Download" onClick={() => download(e)}>
                          <Download /> <span className="wide">Download</span>
                        </button>
                        <button className="btn" title="Versions" onClick={() => openHistory(e)}>
                          <History /> <span className="wide">Versions</span>
                        </button>
                      </>
                    )}
                    <button
                      className="btn"
                      title="Rename"
                      onClick={() => {
                        const name = prompt('New name', e.name)
                        if (name && name !== e.name) act(() => api!.rename(scope, e, name))
                      }}
                    >
                      <Pencil /> <span className="wide">Rename</span>
                    </button>
                    <button className="btn" title="Move to Trash" onClick={() => act(() => api!.trash(scope, e))}>
                      <Trash2 /> <span className="wide">Trash</span>
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {usage && (
        <footer className="srvUsage">
          <div className="meter" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Storage used">
            <span style={{ width: `${pct}%` }} />
          </div>
          {size(usage.usedBytes)} of {size(usage.limitBytes)} used
          {usage.reservedBytes > 0 && ` · ${size(usage.reservedBytes)} reserved for uploads in progress`}
        </footer>
      )}

      {history && (
        <div className="drawer" role="dialog" aria-label={`Versions of ${history.entry.name}`}>
          <header>
            <h2>Versions of {history.entry.name}</h2>
            <button className="btn" onClick={() => setHistory(null)} aria-label="Close">
              <X />
            </button>
          </header>
          <button
            className="btn primary"
            onClick={() => {
              replacing.current = history.entry
              setHistory(null)
              picker.current?.click()
            }}
          >
            <Upload /> Upload a new version
          </button>
          <ol>
            {history.versions.map((v, i) => (
              <li key={v.id}>
                <div>
                  <b>{i === 0 ? 'Current' : `Version ${history.versions.length - i}`}</b> · {size(v.bytes)} · {when(v.createdAt)}
                  {v.restoredFrom && ' · restored'}
                  <code title="SHA-256">{v.sha256.slice(0, 12)}…</code>
                </div>
                <div>
                  <button className="btn" onClick={() => download(history.entry, v.id)}>
                    <Download /> Download
                  </button>
                  {i > 0 && (
                    <button
                      className="btn"
                      onClick={async () => {
                        await act(() => api!.restoreVersion(scope, history.entry, v.id))
                        setHistory(null)
                      }}
                    >
                      <RotateCcw /> Make current
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </main>
  )
}
