'use client'
import {
  ArrowLeft,
  Download,
  Eye,
  FileText,
  Folder,
  FolderPlus,
  History,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  apiClient,
  ApiProblem,
  authSession,
  configuredApi,
  pickVariant,
  signInUrl,
  signOut,
  SIGN_IN_REFUSALS,
  SWITCHING_KEY,
  type AuthSession,
  type Access,
  type Entry,
  type Revision,
  type SharedItem,
  type Usage,
} from '../../lib/api'
import { saveAs } from '../../lib/blobs'
import { confirmed } from '../../lib/heldKey'
import { forgetWorkspace } from '../../lib/remote'
import { Preview, PREVIEW_MAX_BYTES, previewKind } from './Preview'
import { Thumb } from './Thumb'
import './server.css'

type Crumb = { id: string | null; name: string }
type Job = {
  id: string
  name: string
  sent: number
  total: number
  status: 'sending' | 'done' | 'failed'
  error?: string
  abort: AbortController
}

const PERSON_KEY = 'donloft.server.person'
const size = (n?: number) =>
  n === undefined
    ? ''
    : n < 1024
      ? `${n} B`
      : n < 1024 ** 2
        ? `${(n / 1024).toFixed(1)} KB`
        : n < 1024 ** 3
          ? `${(n / 1024 ** 2).toFixed(1)} MB`
          : `${(n / 1024 ** 3).toFixed(2)} GB`
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
const say = (e: unknown) =>
  e instanceof ApiProblem ? e.message : e instanceof Error ? e.message : 'Something went wrong.'

export default function ServerFiles() {
  const [person, setPerson] = useState('')
  const [draftPerson, setDraftPerson] = useState('')
  const [scope, setScope] = useState('')
  const [path, setPath] = useState<Crumb[]>([{ id: null, name: 'Personal' }])
  const [view, setView] = useState<'private' | 'trash' | 'shared'>('private')
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<Entry[]>([])
  const [shared, setShared] = useState<SharedItem[]>([])
  const [usage, setUsage] = useState<Usage | null>(null)
  const [jobs, setJobs] = useState<Job[]>([])
  const [history, setHistory] = useState<{
    entry: Entry
    versions: Revision[]
    access: Access[]
  } | null>(null)
  const [preview, setPreview] = useState<{
    entry: Entry
    kind: NonNullable<ReturnType<typeof previewKind>>
    blob: Blob
  } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const replacing = useRef<Entry | null>(null)

  const [auth, setAuth] = useState<AuthSession | null>(null)
  useEffect(() => {
    if (!configuredApi) return
    try {
      if (sessionStorage.getItem(SWITCHING_KEY)) {
        sessionStorage.removeItem(SWITCHING_KEY)
        location.replace('/#signin')
        return
      }
    } catch {}
    // Ask the server how it signs people in: AccessLobby (a browser session) or test names.
    authSession(configuredApi)
      .then((a) => {
        setAuth(a)
        if (a.mode === 'dev') {
          const saved = localStorage.getItem(PERSON_KEY) ?? ''
          setPerson(saved)
          setDraftPerson(saved)
        } else if (a.signedIn) setPerson(a.name || 'you')
      })
      .catch((e) => setError(say(e)))
  }, [])
  const api = useMemo(() => {
    if (!configuredApi || !auth || !person) return null
    return auth.mode === 'oidc' && auth.signedIn
      ? apiClient({ base: configuredApi, csrf: auth.csrfToken })
      : apiClient({ base: configuredApi, person })
  }, [auth, person])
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
      if (view === 'shared') {
        setShared(await api.shared())
        setItems([])
      }
      const [list, u] = await Promise.all([
        view === 'shared'
          ? Promise.resolve([])
          : api.list(s, view === 'trash' ? { view } : query ? { query } : { parentId }),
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
      const job: Job = {
        id: crypto.randomUUID(),
        name: file.name,
        sent: 0,
        total: file.size,
        status: 'sending',
        abort: new AbortController(),
      }
      const update = (patch: Partial<Job>) =>
        setJobs((all) => all.map((j) => (j.id === job.id ? { ...j, ...patch } : j)))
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
      const [versions, access] = await Promise.all([
        api.versions(scope, entry.id),
        api.access(scope, entry.id),
      ])
      setHistory({
        entry,
        versions,
        access: access.filter((a) => a.state === 'active'),
      })
    } catch (e) {
      setError(say(e))
    }
  }
  async function openPreview(entry: Entry) {
    const kind = previewKind(entry.mediaType, entry.name)
    if (!api || !entry.versionId || !kind) return
    try {
      setBusy(true)
      // Photos open from their largest served size, not the whole original.
      const sized = kind === 'image' ? pickVariant(entry.media, 1600) : null
      const blob = sized
        ? await api.rendition(sized.url)
        : await api.download(scope, entry.id, entry.versionId)
      setPreview({ entry, kind: sized ? 'image' : kind, blob })
    } catch (e) {
      setError(say(e))
    } finally {
      setBusy(false)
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
        <p>
          This build is not connected to a DonLoft server. Set NEXT_PUBLIC_API_URL when building to
          use one.
        </p>
        <a className="btn" href="/">
          Open the local workspace
        </a>
      </main>
    )

  if (!auth)
    return (
      <main className="srv center" aria-busy="true">
        <img src="/mark.svg" alt="" width={44} height={44} />
        {error ? (
          <p role="alert" className="error">
            {error}
          </p>
        ) : (
          <p className="srvNote">Connecting…</p>
        )}
      </main>
    )

  if (auth.mode === 'oidc' && !auth.signedIn) {
    const refused =
      typeof location !== 'undefined'
        ? SIGN_IN_REFUSALS[new URLSearchParams(location.search).get('signin') ?? '']
        : undefined
    return (
      <main className="srv center">
        <img src="/mark.svg" alt="" width={44} height={44} />
        <h1>Sign in to server files</h1>
        {refused && (
          <p className="srvNote" role="alert">
            {refused}
          </p>
        )}
        <p className="srvNote">
          Use your AccessLobby account. DonLoft keeps your session on its server.
        </p>
        <a className="btn primary" href={signInUrl(configuredApi)}>
          Sign in with AccessLobby
        </a>
        <a className="btn" href={signInUrl(configuredApi, '/server/', true)}>
          New to AccessLobby? Join
        </a>
      </main>
    )
  }

  if (!person)
    return (
      <main className="srv center">
        <img src="/mark.svg" alt="" width={44} height={44} />
        <h1>Sign in to server files</h1>
        <p className="srvNote">
          Test sign-in: enter any short name. Real AccessLobby sign-in replaces this step.
        </p>
        <form
          className="signin"
          onSubmit={(e) => {
            e.preventDefault()
            const name = draftPerson.trim().toLowerCase()
            if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name))
              return setError('Use letters, numbers, dots, dashes or underscores.')
            localStorage.setItem(PERSON_KEY, name)
            setError('')
            setPerson(name)
          }}
        >
          <label>
            Name
            <input
              value={draftPerson}
              onChange={(e) => setDraftPerson(e.target.value)}
              autoFocus
              maxLength={64}
            />
          </label>
          <button className="btn primary">Continue</button>
        </form>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </main>
    )

  const pct =
    usage && usage.limitBytes
      ? Math.min(100, ((usage.usedBytes + usage.reservedBytes) / usage.limitBytes) * 100)
      : 0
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
        {auth.mode === 'oidc' && auth.signedIn ? (
          <>
            <button
              className="btn"
              title="Leaves your AccessLobby sign-in and other apps as they are"
              onClick={async () => {
                await forgetWorkspace()
                await signOut(configuredApi, auth.csrfToken).catch(() => null)
                setAuth({ mode: 'oidc', signedIn: false })
                setPerson('')
                setScope('')
                setItems([])
              }}
            >
              Sign out of DonLoft
            </button>
            <button
              className="btn"
              title="Ends your AccessLobby sign-in in this browser, for every connected app"
              onClick={async () => {
                await forgetWorkspace()
                const to = await signOut(configuredApi, auth.csrfToken, true).catch(() => null)
                if (to) location.assign(to)
                else {
                  setAuth({ mode: 'oidc', signedIn: false })
                  setPerson('')
                }
              }}
            >
              Sign out of all apps
            </button>
          </>
        ) : (
          <button
            className="btn"
            onClick={() => {
              void forgetWorkspace()
              localStorage.removeItem(PERSON_KEY)
              setPerson('')
              setScope('')
              setItems([])
            }}
          >
            Sign out {person}
          </button>
        )}
      </header>

      <section className="srvBar">
        <nav aria-label="Folders" className="crumbs">
          {view !== 'private' ? (
            <button className="btn" onClick={() => setView('private')}>
              <ArrowLeft /> Back to files
            </button>
          ) : (
            path.map((c, i) => (
              <span key={c.id ?? 'root'}>
                {i > 0 && <span aria-hidden> / </span>}
                <button
                  disabled={i === path.length - 1}
                  onClick={() => setPath(path.slice(0, i + 1))}
                >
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
          <button
            className="btn"
            aria-pressed={view === 'shared'}
            onClick={() => setView(view === 'shared' ? 'private' : 'shared')}
          >
            <Users /> Shared with me
          </button>
          <button
            className="btn"
            aria-pressed={view === 'trash'}
            onClick={() => setView(view === 'trash' ? 'private' : 'trash')}
          >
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
          {error}{' '}
          <button onClick={() => setError('')} aria-label="Dismiss">
            <X />
          </button>
        </p>
      )}

      {jobs.length > 0 && (
        <ul className="jobs" aria-label="Uploads">
          {jobs.map((j) => (
            <li key={j.id}>
              <span>{j.name}</span>
              <progress max={j.total || 1} value={j.total ? j.sent : 1} />
              <span>
                {j.status === 'sending'
                  ? `${size(j.sent)} of ${size(j.total)}`
                  : j.status === 'done'
                    ? 'Uploaded and verified'
                    : j.error}
              </span>
              {j.status === 'sending' && (
                <button className="btn" onClick={() => j.abort.abort()}>
                  Cancel
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {view === 'shared' && (
        <table className="srvList" aria-busy={busy}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Size</th>
              <th>Shared by</th>
              <th>
                <span className="sr">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shared.length === 0 && !busy && (
              <tr>
                <td colSpan={4} className="empty">
                  Nothing has been shared with you yet.
                </td>
              </tr>
            )}
            {shared.map((x) => (
              <tr key={x.access.id}>
                <td>
                  <span className="name">
                    <FileText aria-hidden /> {x.name}
                  </span>
                </td>
                <td>{x.bytes === undefined ? 'Folder' : size(x.bytes)}</td>
                <td>{x.sharedBy}</td>
                <td className="rowActions">
                  <button
                    className="btn"
                    title="Download"
                    disabled={x.kind === 'folder' || x.access.role === 'viewer'}
                    onClick={async () => {
                      try {
                        saveAs(await api!.downloadShared(x.access.id), x.name)
                      } catch (e) {
                        setError(say(e))
                      }
                    }}
                  >
                    <Download /> <span className="wide">Download</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {view === 'trash' && (
        <p className="srvNote">
          Items in Trash are deleted forever
          {usage && usage.trashDays === null
            ? ' only when someone does it.'
            : ` ${usage?.trashDays ?? 30} days after they were trashed.`}
        </p>
      )}

      {view !== 'shared' && (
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
                  {view === 'trash'
                    ? 'Trash is empty.'
                    : query
                      ? 'No matches.'
                      : 'Nothing here yet. Upload a file to start.'}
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
                      {e.kind === 'folder' ? (
                        <Folder aria-hidden />
                      ) : api && pickVariant(e.media, 72) ? (
                        <Thumb api={api} url={pickVariant(e.media, 72)!.url} />
                      ) : (
                        <FileText aria-hidden />
                      )}{' '}
                      {e.name}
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
                              if (!(err instanceof ApiProblem) || err.code !== 'name_taken')
                                throw err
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
                        onClick={async () => {
                          if (await confirmed(`Delete "${e.name}" forever? This cannot be undone.`))
                            act(() => api!.purge(scope, e))
                        }}
                      >
                        Delete forever
                      </button>
                    </>
                  ) : (
                    <>
                      {e.kind === 'file' && (
                        <>
                          {previewKind(e.mediaType, e.name) &&
                            (e.bytes ?? 0) <= PREVIEW_MAX_BYTES && (
                              <button
                                className="btn"
                                title="Preview"
                                onClick={() => openPreview(e)}
                              >
                                <Eye /> <span className="wide">Preview</span>
                              </button>
                            )}
                          <button className="btn" title="Download" onClick={() => download(e)}>
                            <Download /> <span className="wide">Download</span>
                          </button>
                          <button
                            className="btn"
                            title="Versions and sharing"
                            onClick={() => openHistory(e)}
                          >
                            <History /> <span className="wide">Versions &amp; sharing</span>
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
                      <button
                        className="btn"
                        title="Move to Trash"
                        onClick={() => act(() => api!.trash(scope, e))}
                      >
                        <Trash2 /> <span className="wide">Trash</span>
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {usage && (
        <footer className="srvUsage">
          <div
            className="meter"
            role="meter"
            aria-valuenow={Math.round(pct)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Storage used"
          >
            <span style={{ width: `${pct}%` }} />
          </div>
          {size(usage.usedBytes)} of {size(usage.limitBytes)} used
          {usage.reservedBytes > 0 &&
            ` · ${size(usage.reservedBytes)} reserved for uploads in progress`}
        </footer>
      )}

      {preview && (
        <Preview
          name={preview.entry.name}
          kind={preview.kind}
          blob={preview.blob}
          onDownload={() => download(preview.entry)}
          onClose={() => setPreview(null)}
        />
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
          <section className="people" aria-label="People with access">
            <h3>People with access</h3>
            {history.access.length === 0 && (
              <p className="srvNote">
                Only you. Sharing gives one person a download of the current version.
              </p>
            )}
            <ul>
              {history.access.map((a) => (
                <li key={a.id}>
                  <span>
                    {a.name ?? a.principalId} · can {a.role === 'viewer' ? 'view' : 'download'}{' '}
                    {!a.versionId || a.versionId === history.versions[0]?.id
                      ? 'the current version'
                      : 'an earlier version'}
                  </span>
                  <button
                    className="btn"
                    onClick={async () => {
                      try {
                        await api!.revoke(scope, history.entry.id, a.id)
                        await openHistory(history.entry)
                      } catch (e) {
                        setError(say(e))
                      }
                    }}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
            <button
              className="btn"
              onClick={async () => {
                const name = prompt('Share with (their sign-in name)')
                if (!name) return
                try {
                  const fresh = await api!.item(scope, history.entry.id)
                  await api!.share(scope, fresh, name.trim().toLowerCase())
                  await openHistory(fresh)
                } catch (e) {
                  setError(
                    e instanceof ApiProblem && e.status === 404
                      ? `Nobody called "${name}" has signed in yet.`
                      : say(e),
                  )
                }
              }}
            >
              <UserPlus /> Share with a person
            </button>
          </section>
          <ol>
            {history.versions.map((v, i) => (
              <li key={v.id}>
                <div>
                  <b>{i === 0 ? 'Current' : `Version ${v.number}`}</b> · {size(v.bytes)} ·{' '}
                  {when(v.createdAt)}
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
