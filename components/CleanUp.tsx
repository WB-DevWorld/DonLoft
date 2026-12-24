'use client'
// The clean-up part of the Storage page: what Trash and earlier versions take up, and the limit a
// workspace's owner may set on earlier versions (docs/32-keeping-files.md). Connected mode only.
import { useCallback, useEffect, useState } from 'react'
import type { Cleanup, VersionPreview } from '../lib/api'
import {
  KEEP_DAYS,
  KEEP_LATEST,
  keptWords,
  plural,
  previewWords,
  ruleWords,
  SUGGESTED,
  withChoice,
} from '../lib/cleanup'
import { roleIn, type RemoteSession } from '../lib/remote'
import { bytes } from '../lib/types'
import { Modal } from './Visual'

const date = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

type FileVersions = VersionPreview['largest'][number]
type Props = {
  session: RemoteSession
  trash: { items: number; bytes: number }
  notify: (message: string) => void
  go: (destination: string) => void
  /** Earlier versions of this file are gone, so read it and the storage used again. */
  changed: (fileId: string) => Promise<void>
}

export default function CleanUp({ session, trash, notify, go, changed }: Props) {
  const { api, scope } = session
  const [data, setData] = useState<Cleanup>()
  const [error, fail] = useState('')
  const [limiting, limit] = useState(false)
  const [removing, remove] = useState<FileVersions>()
  const read = useCallback(
    () =>
      api.cleanup(scope).then(
        (c) => {
          setData(c)
          fail('')
        },
        (e: Error) => fail(e.message),
      ),
    [api, scope],
  )
  useEffect(() => {
    void read()
  }, [read])
  const owner = roleIn(session) === 'owner'
  const earlier = data?.earlierVersions
  const rule = data?.rule
  return (
    <section className="dl-cleanup op" aria-label="Clean up">
      <h2>Clean up</h2>
      {error && (
        <p role="alert" className="op-problem">
          {error}{' '}
          <button className="textbtn" onClick={() => void read()}>
            Try again
          </button>
        </p>
      )}
      {!data && !error && <p role="status">Looking for what could be removed…</p>}
      {data && earlier && (
        <>
          <dl className="op-list">
            <div>
              <dt>
                Trash
                <small>
                  {data.trashDays === null
                    ? 'Items stay until someone deletes them for good.'
                    : `Items are deleted for good ${plural(data.trashDays, 'day')} after they were trashed.`}
                </small>
              </dt>
              <dd>
                {plural(trash.items, 'item')}, {bytes(trash.bytes)}{' '}
                <button className="textbtn" onClick={() => go('trash')}>
                  Open Trash
                </button>
              </dd>
            </div>
            <div>
              <dt>
                Earlier versions
                <small>
                  {rule
                    ? ruleWords(rule)
                    : 'Every version is kept until its file is deleted. There is no limit.'}
                  {rule &&
                    Date.parse(rule.startsAt) > Date.now() &&
                    ` Nothing is deleted before ${date(rule.startsAt)}.`}
                </small>
                {earlier.keptVersions > 0 && <small>{keptWords(earlier.keptVersions)}</small>}
              </dt>
              <dd>
                {earlier.versions
                  ? `${plural(earlier.versions, 'version')}, ${bytes(earlier.bytes)}`
                  : 'Nothing to remove'}{' '}
                {owner && (
                  <button className="textbtn" onClick={() => limit(true)}>
                    {rule ? 'Change limit' : 'Set a limit'}
                  </button>
                )}
              </dd>
            </div>
            {data.temporary.files > 0 && (
              <div>
                <dt>
                  Temporary app files
                  <small>The app that stored them set when they are deleted.</small>
                </dt>
                <dd>
                  {plural(data.temporary.files, 'file')}, {bytes(data.temporary.bytes)}
                </dd>
              </div>
            )}
          </dl>
          {!owner && (
            <p className="op-note">
              Only this workspace’s managers can delete earlier versions or set a limit.
            </p>
          )}
          {owner && earlier.largest.length > 0 && (
            <details className="op-more">
              <summary>Files with the most to remove</summary>
              <dl className="op-list">
                {earlier.largest.map((f) => (
                  <div key={f.fileId}>
                    <dt>
                      {f.name}
                      <small>
                        {plural(f.versions, 'earlier version')}, {bytes(f.bytes)}
                      </small>
                    </dt>
                    <dd>
                      <button
                        className="textbtn"
                        aria-label={'Delete earlier versions of ' + f.name}
                        onClick={() => remove(f)}
                      >
                        Delete earlier versions
                      </button>
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
        </>
      )}
      {limiting && data && (
        <LimitDialog
          session={session}
          data={data}
          close={() => limit(false)}
          saved={async (message) => {
            limit(false)
            notify(message)
            await read()
          }}
        />
      )}
      {removing && (
        <RemoveDialog
          session={session}
          file={removing}
          close={() => remove(undefined)}
          saved={async (message) => {
            remove(undefined)
            notify(message)
            await changed(removing.fileId)
            await read()
          }}
        />
      )}
    </section>
  )
}

function LimitDialog({
  session: { api, scope },
  data,
  close,
  saved,
}: {
  session: RemoteSession
  data: Cleanup
  close: () => void
  saved: (message: string) => Promise<void>
}) {
  const { rule } = data
  const [keep, choose] = useState({
    keepDays: rule?.keepDays ?? SUGGESTED.keepDays,
    keepLatest: rule?.keepLatest ?? SUGGESTED.keepLatest,
  })
  // The answer is kept with the question, so a slow one is never shown for another choice.
  const [seen, see] = useState<{ keep: typeof keep; preview: VersionPreview }>()
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const [asked, ask] = useState(0)
  useEffect(() => {
    let live = true
    api.previewVersions(scope, keep.keepLatest, keep.keepDays).then(
      (preview) => live && see({ keep, preview }),
      (e: Error) => live && fail(e.message),
    )
    return () => {
      live = false
    }
  }, [api, scope, keep, asked])
  const preview = seen?.keep === keep ? seen.preview : undefined
  const same = rule?.keepDays === keep.keepDays && rule.keepLatest === keep.keepLatest
  const gentler = rule && keep.keepDays >= rule.keepDays && keep.keepLatest >= rule.keepLatest
  async function run(work: () => Promise<unknown>, message: string) {
    setBusy(true)
    fail('')
    try {
      await work()
      await saved(message)
    } catch (e) {
      fail((e as Error).message)
      setBusy(false)
      // More may go now than was shown: show it before the next try.
      see(undefined)
      ask((n) => n + 1)
    }
  }
  const pick = (part: Partial<typeof keep>) => {
    fail('')
    choose({ ...keep, ...part })
  }
  return (
    <Modal title="Limit earlier versions" close={close}>
      <form
        className="op-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (preview)
            void run(
              () => api.limitVersions(scope, keep.keepLatest, keep.keepDays, preview.versions),
              'Limit saved',
            )
        }}
      >
        <p>A version is deleted only when it is past both numbers. The current one always stays.</p>
        <label>
          Keep versions for
          <select
            value={keep.keepDays}
            onChange={(e) => pick({ keepDays: Number(e.target.value) })}
          >
            {withChoice(KEEP_DAYS, keep.keepDays).map((n) => (
              <option key={n} value={n}>
                {plural(n, 'day')} after they are replaced
              </option>
            ))}
          </select>
        </label>
        <label>
          Always keep the newest
          <select
            value={keep.keepLatest}
            onChange={(e) => pick({ keepLatest: Number(e.target.value) })}
          >
            {withChoice(KEEP_LATEST, keep.keepLatest).map((n) => (
              <option key={n} value={n}>
                {plural(n, 'version')} of each file
              </option>
            ))}
          </select>
        </label>
        <div role="status">
          {!preview && !error && <p>Checking what this would delete…</p>}
          {preview && (
            <>
              <p>
                <strong>{previewWords(preview, bytes(preview.bytes))}</strong>{' '}
                {preview.keptVersions > 0 && keptWords(preview.keptVersions)}
              </p>
              {preview.largest.length > 0 && (
                <dl className="op-list">
                  {preview.largest.slice(0, 5).map((f) => (
                    <div key={f.fileId}>
                      <dt>{f.name}</dt>
                      <dd>
                        {plural(f.versions, 'version')}, {bytes(f.bytes)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </>
          )}
        </div>
        <p>
          Deleted versions can’t be brought back.{' '}
          {gentler
            ? 'This keeps at least as much as the limit you have now.'
            : `The first ones go ${plural(data.ruleWaitDays, 'day')} after you save, and later ones as they get older. You can end the limit before then.`}
        </p>
        {error && (
          <p role="alert" className="op-problem">
            {error}
          </p>
        )}
        <footer>
          {rule && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => run(() => api.keepAllVersions(scope), 'All versions are kept now')}
            >
              End limit
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !preview || same}>
            {busy ? 'Saving…' : 'Save limit'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function RemoveDialog({
  session: { api, scope },
  file,
  close,
  saved,
}: {
  session: RemoteSession
  file: FileVersions
  close: () => void
  saved: (message: string) => Promise<void>
}) {
  const [now, look] = useState(file)
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  async function run() {
    setBusy(true)
    fail('')
    try {
      const done = await api.removeVersions(scope, file.fileId, now.versions)
      await saved(plural(done.versions, 'version') + ' deleted')
    } catch (e) {
      fail((e as Error).message)
      // More may go now than was shown: show it before the next try.
      const p = await api.previewVersions(scope, 1, 0, file.fileId).catch(() => undefined)
      if (p) look({ ...file, versions: p.versions, bytes: p.bytes })
      setBusy(false)
    }
  }
  return (
    <Modal title="Delete earlier versions?" close={close}>
      <div className="op-form">
        <p>
          <strong>
            {plural(now.versions, 'earlier version')} of {file.name}
          </strong>{' '}
          will be deleted forever, which frees {bytes(now.bytes)}. They can’t be brought back.
        </p>
        <p>The current version stays, and so does any that is shared, published or discussed.</p>
        {error && (
          <p role="alert" className="op-problem">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn" autoFocus onClick={close}>
            Cancel
          </button>
          <button
            className="btn danger"
            disabled={busy || !now.versions}
            onClick={() => void run()}
          >
            {busy ? 'Deleting…' : 'Delete forever'}
          </button>
        </footer>
      </div>
    </Modal>
  )
}
