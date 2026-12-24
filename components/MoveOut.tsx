'use client'
// Copying a workspace to storage its owner controls (docs/32-moving-out.md). Part of the Storage
// page in connected mode; everything here is read from and saved to the server.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { CircleCheck, CloudUpload, TriangleAlert } from 'lucide-react'
import type { MoveOut as Job, MoveOutStart } from '../lib/api'
import { kindChoices, mayGoOn, moveWords, nextCheck, problemWords } from '../lib/movingOut'
import type { RemoteSession } from '../lib/remote'
import { bytes } from '../lib/types'
import { Modal } from './Visual'
import './move-out.css'

const GUIDE = 'https://github.com/WB-DevWorld/DonLoft/blob/main/docs/32-moving-out.md'
type Folder = { id: string; name: string }

export default function MoveOut({
  session: { api, scope },
  folders,
  notify,
  changed,
}: {
  session: RemoteSession
  /** Folders at the top of the workspace. */
  folders: Folder[]
  notify: (message: string) => void
  /** A copy started or ended, so the workspace's history has a new line. */
  changed?: () => void
}) {
  const [job, setJob] = useState<Job | null>()
  const [error, setError] = useState('')
  const [dialog, open] = useState<'start' | 'keys' | 'stop'>()
  const load = useCallback(async () => {
    try {
      const [last] = await api.moveOuts(scope)
      setJob(last ? await api.moveOut(scope, last.id) : null)
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [api, scope])
  useEffect(() => {
    void load()
  }, [load])
  const seen = useRef<string | undefined>(undefined)
  const state = job && job.id + job.state
  useEffect(() => {
    if (state === undefined) return
    if (seen.current !== undefined && seen.current !== state) changed?.()
    seen.current = state ?? ''
    // Only a change of state counts, not a new function from the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state])
  const wait = nextCheck(job ?? undefined)
  useEffect(() => {
    if (!wait) return
    const timer = setInterval(() => void load(), wait)
    return () => clearInterval(timer)
  }, [wait, load])

  const active = job?.state === 'running' || job?.state === 'paused'
  return (
    <section className="mo" aria-labelledby="mo-title">
      <div className="mo-top">
        <div>
          <h2 id="mo-title">Copy to your own storage</h2>
          <p>
            Send this whole workspace to a storage bucket you control, at any S3-compatible service.
            DonLoft checks every file after it arrives and writes a report. Nothing is removed from
            DonLoft.{' '}
            <a href={GUIDE} target="_blank" rel="noreferrer">
              What the copy holds
            </a>
          </p>
        </div>
        {!active && job !== undefined && (
          <button className="btn" onClick={() => open('start')}>
            <CloudUpload /> {job ? 'Start a new copy' : 'Set up a copy'}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="mo-error">
          {error}{' '}
          <button className="textbtn" onClick={load}>
            Try again
          </button>
        </p>
      )}
      {job && <Progress job={job} ask={open} />}
      {dialog === 'start' && (
        <Start
          folders={folders}
          close={() => open(undefined)}
          run={async (body) => {
            await api.startMoveOut(scope, body)
            open(undefined)
            notify('Copy started')
            await load()
          }}
        />
      )}
      {dialog === 'keys' && job && (
        <GoOn
          job={job}
          close={() => open(undefined)}
          run={async (keys) => {
            await api.resumeMoveOut(scope, job.id, keys)
            open(undefined)
            notify('Copy goes on')
            await load()
          }}
        />
      )}
      {dialog === 'stop' && job && (
        <Modal title="Stop this copy?" close={() => open(undefined)}>
          <p>
            Files already copied stay in your storage. DonLoft deletes your keys now. A stopped copy
            cannot go on later; you would start a new one.
          </p>
          <footer>
            <button className="btn" onClick={() => open(undefined)}>
              Keep copying
            </button>
            <button
              className="btn danger"
              onClick={async () => {
                try {
                  await api.stopMoveOut(scope, job.id)
                  notify('Copy stopped')
                } catch (e) {
                  notify((e as Error).message)
                }
                open(undefined)
                await load()
              }}
            >
              Stop
            </button>
          </footer>
        </Modal>
      )}
    </section>
  )
}

function Progress({ job, ask }: { job: Job; ask: (d: 'keys' | 'stop') => void }) {
  const words = moveWords(job)
  const finished = job.copied + job.failed + job.skipped
  const Icon =
    words.tone === 'ok' ? CircleCheck : words.tone === 'warn' ? TriangleAlert : CloudUpload
  return (
    <div className={'mo-job ' + words.tone}>
      <h3>
        <Icon size={19} aria-hidden="true" /> {words.title}
      </h3>
      <p role="status">{words.note}</p>
      {(job.state === 'running' || job.state === 'paused') && (
        <>
          <progress aria-label="Files copied" value={finished} max={job.versions} />
          <p>
            {finished.toLocaleString()} of {job.versions.toLocaleString()} file versions,{' '}
            {bytes(job.copiedBytes)} of {bytes(job.bytes)}
          </p>
        </>
      )}
      <dl>
        <div>
          <dt>Where</dt>
          <dd>
            {job.target.bucket} at {new URL(job.target.endpoint).host}, folder “
            {job.target.folder.replace(/\/$/, '')}”
          </dd>
        </div>
        <div>
          <dt>{job.finishedAt ? 'Finished' : 'Started'}</dt>
          <dd>{new Date(job.finishedAt ?? job.createdAt).toLocaleString()}</dd>
        </div>
      </dl>
      {job.state === 'done' && (
        <p>
          The copy holds the workspace as it was on {new Date(job.createdAt).toLocaleString()}. Your
          keys have been deleted from DonLoft.
        </p>
      )}
      {!!job.problems?.length && (
        <details>
          <summary>Files that did not arrive ({job.failed + job.skipped})</summary>
          <ul>
            {job.problems.map((p) => (
              <li key={p.path}>
                <b>{p.path}</b> {problemWords[p.reason] ?? p.reason}
              </li>
            ))}
          </ul>
          {job.failed + job.skipped > job.problems.length && (
            <p>The full list is in manifests/report.json in your copy.</p>
          )}
        </details>
      )}
      <div className="mo-actions">
        {mayGoOn(job) && (
          <button className="btn primary" onClick={() => ask('keys')}>
            {job.state === 'paused' ? 'Enter keys and go on' : 'Try the failed files again'}
          </button>
        )}
        {(job.state === 'running' || job.state === 'paused') && (
          <button className="btn" onClick={() => ask('stop')}>
            Stop copying
          </button>
        )}
      </div>
    </div>
  )
}

/** Runs a form's action once at a time and shows why it failed. */
function useForm(run: () => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await run()
    } catch (x) {
      if (open.current) setError((x as Error).message)
    } finally {
      if (open.current) setBusy(false)
    }
  }
  return { busy, error, submit }
}

type Keys = { accessKeyId: string; secretAccessKey: string }
function KeyFields({ keys, set }: { keys: Keys; set: (k: Keys) => void }) {
  return (
    <>
      <label>
        Access key ID
        <input
          required
          autoComplete="off"
          spellCheck={false}
          value={keys.accessKeyId}
          onChange={(e) => set({ ...keys, accessKeyId: e.target.value })}
        />
      </label>
      <label>
        Secret access key
        <input
          required
          type="password"
          autoComplete="off"
          value={keys.secretAccessKey}
          onChange={(e) => set({ ...keys, secretAccessKey: e.target.value })}
        />
      </label>
      <p className="hint">
        Make a key just for this, allowed to read and write only in this bucket. DonLoft keeps it
        encrypted while copying and deletes it as soon as the copy ends, for at most 7 days. Remove
        it at your storage service afterwards.
      </p>
    </>
  )
}

function Start({
  folders,
  close,
  run,
}: {
  folders: Folder[]
  close: () => void
  run: (body: MoveOutStart) => Promise<void>
}) {
  const [place, setPlace] = useState({ endpoint: '', region: '', bucket: '', prefix: '' })
  const [keys, setKeys] = useState<Keys>({ accessKeyId: '', secretAccessKey: '' })
  const [old, setOld] = useState(true)
  const [trash, setTrash] = useState(false)
  const [without, setWithout] = useState<string[]>([])
  const [kinds, setKinds] = useState<string[]>(kindChoices.map(([id]) => id))
  const [only, setOnly] = useState(false)
  const chosen = folders.filter((f) => !without.includes(f.id)).map((f) => f.id)
  const { busy, error, submit } = useForm(async () => {
    if (only && !chosen.length) throw Error('Choose at least one folder.')
    if (!kinds.length) throw Error('Choose at least one kind of file.')
    await run({
      ...place,
      ...keys,
      versions: old ? 'all' : 'current',
      trash,
      folderIds: only ? chosen : null,
      kinds: kinds.length === kindChoices.length ? null : kinds,
    })
  })
  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
  const field = (name: keyof typeof place, label: string, more: object = {}) => (
    <label>
      {label}
      <input
        autoComplete="off"
        spellCheck={false}
        value={place[name]}
        onChange={(e) => setPlace({ ...place, [name]: e.target.value })}
        {...more}
      />
    </label>
  )
  return (
    <Modal title="Copy to your own storage" close={close}>
      <form className="mo-form" onSubmit={submit}>
        <p>Your storage service shows these where you create a bucket and an access key.</p>
        {field('endpoint', 'Storage address', {
          required: true,
          placeholder: 'https://s3.example.com',
          inputMode: 'url',
        })}
        {field('bucket', 'Bucket name', { required: true })}
        {field('region', 'Region (if your service has one)', { placeholder: 'us-east-1' })}
        <KeyFields keys={keys} set={setKeys} />
        <details>
          <summary>
            What to copy: {only || kinds.length < kindChoices.length ? 'a part' : 'everything'}
            {old ? ', with earlier versions' : ''}
            {trash ? ', with Trash' : ''}
          </summary>
          <label className="mo-check">
            <input type="checkbox" checked={old} onChange={(e) => setOld(e.target.checked)} />
            Include earlier versions
          </label>
          <label className="mo-check">
            <input type="checkbox" checked={trash} onChange={(e) => setTrash(e.target.checked)} />
            Include items in Trash
          </label>
          <fieldset>
            <legend>Kinds of files</legend>
            {kindChoices.map(([id, name]) => (
              <label className="mo-check" key={id}>
                <input
                  type="checkbox"
                  checked={kinds.includes(id)}
                  onChange={() => setKinds(toggle(kinds, id))}
                />
                {name}
              </label>
            ))}
          </fieldset>
          {folders.length > 0 && (
            <fieldset>
              <legend>Folders</legend>
              <label className="mo-check">
                <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />
                Only some folders
              </label>
              {only && (
                <div className="mo-folders">
                  {folders.map((f) => (
                    <label className="mo-check" key={f.id}>
                      <input
                        type="checkbox"
                        checked={chosen.includes(f.id)}
                        onChange={() => setWithout(toggle(without, f.id))}
                      />
                      {f.name}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
          )}
          {field('prefix', 'Folder in the bucket (optional)')}
        </details>
        <p className="hint">
          The copy includes a list of who had access, with names and email addresses. Keep the
          bucket private. Your storage service may charge for storing the files and for DonLoft
          reading each one back once to check it.
        </p>
        {error && (
          <p role="alert" className="mo-error">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            {busy ? 'Checking your storage…' : 'Check and start copying'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function GoOn({
  job,
  close,
  run,
}: {
  job: Job
  close: () => void
  run: (k: Keys) => Promise<void>
}) {
  const [keys, setKeys] = useState<Keys>({ accessKeyId: '', secretAccessKey: '' })
  const { busy, error, submit } = useForm(() => run(keys))
  return (
    <Modal title="Enter your storage keys" close={close}>
      <form className="mo-form" onSubmit={submit}>
        <p>
          For bucket {job.target.bucket} at {new URL(job.target.endpoint).host}. Files already
          copied are not sent again.
        </p>
        <KeyFields keys={keys} set={setKeys} />
        {error && (
          <p role="alert" className="mo-error">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            {busy ? 'Checking your storage…' : 'Go on'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
