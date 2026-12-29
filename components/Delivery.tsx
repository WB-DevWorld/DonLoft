'use client'
// What anyone sees who opens a link with several files (docs/35-deliveries.md): one page, each file to
// open or download, and all of them as one ZIP. No account is needed.
import { useCallback, useEffect, useState } from 'react'
import { Download, FolderClosed, LockKeyhole } from 'lucide-react'
import { ApiProblem } from '../lib/api'
import { sourceLine } from '../lib/about'
import { downloadVersion } from '../lib/blobs'
import {
  answerDelivery,
  deliveryZip,
  loadDelivery,
  unlockLink,
  type Delivered,
} from '../lib/remote'
import { bytes, latest, type Item } from '../lib/types'
import { Recipient } from './FrontDoor'
import { AnswerLink } from './LinkAnswer'
import Preview from './Preview'
import { ReportLink } from './Report'
import { Logo, Thumb, TypeIcon } from './Visual'
import './delivery.css'

const noop = () => {}
const day = (t: number) =>
  new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
const said = (e: unknown, otherwise: string) => (e instanceof ApiProblem ? e.message : otherwise)

export default function Delivery({
  token,
  signed,
  go,
}: {
  token: string
  signed: boolean
  go: (dest: string) => void
}) {
  const [sent, setSent] = useState<Delivered>()
  const [problem, setProblem] = useState<ApiProblem>()
  const [view, setView] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(
    () =>
      loadDelivery(token).then(
        (d) => {
          setSent(d)
          setProblem(undefined)
        },
        (e) => {
          setSent(undefined)
          setProblem(
            e instanceof ApiProblem ? e : new ApiProblem(500, 'error', 'DonLoft did not answer.'),
          )
        },
      ),
    [token],
  )
  useEffect(() => {
    void load()
  }, [load])

  async function take(what: string, run: () => Promise<unknown>) {
    setBusy(what)
    setError('')
    try {
      await run()
    } catch (e) {
      // The link ended, is used up or wants its password again: show that in place of the files.
      if (e instanceof ApiProblem && [403, 404].includes(e.status)) await load()
      setError(said(e, 'The download did not start. Try again.'))
    } finally {
      setBusy('')
    }
  }

  if (problem)
    return (
      <Recipient
        problem={problem}
        review={false}
        go={go}
        signed={signed}
        unlock={async (password) => {
          await unlockLink('delivery/' + token, password)
          await load()
        }}
      />
    )
  if (!sent)
    return (
      <main className="center" aria-busy="true">
        <p>Opening link…</p>
      </main>
    )
  const { files } = sent
  const several = files.length > 1
  const total = files.reduce((sum, f) => sum + latest(f.item)!.size, 0)
  const folders = [...new Set(files.map((f) => f.folder))]
  const open = files.find((f) => f.item.id === view)?.item
  const row = (x: Item) => (
    <li key={x.id}>
      <button className="dlv-open" disabled={sent.spent} onClick={() => setView(x.id)}>
        <span className="dlv-look" aria-hidden="true">
          {/* A small picture would be a way to look without being counted. */}
          {sent.limited ? <TypeIcon x={x} /> : <Thumb x={x} />}
        </span>
        <span className="dlv-name">
          <strong>{x.name}</strong>
          <small>
            {bytes(latest(x)!.size)}
            {sourceLine(latest(x)!.about) && ' · ' + sourceLine(latest(x)!.about)}
          </small>
        </span>
      </button>
      <button
        className="icon"
        disabled={!!busy || sent.spent}
        aria-label={'Download ' + x.name}
        onClick={() => take(x.id, () => downloadVersion(latest(x)!, x.name))}
      >
        <Download />
      </button>
    </li>
  )
  return (
    <div className="dlv">
      <header>
        <button aria-label="DonLoft home" onClick={() => go(signed ? 'home' : 'welcome')}>
          <Logo />
        </button>
        <small>
          <LockKeyhole size={15} aria-hidden="true" /> Private link
        </small>
      </header>
      <main>
        <h1>{sent.title}</h1>
        {sent.message && <p className="dlv-message">{sent.message}</p>}
        <p className="dlv-facts">
          {several ? files.length + ' files' : '1 file'} · {bytes(total)} · Open until{' '}
          {day(sent.expires)}
        </p>
        {sent.limited && (
          <p className="dlv-facts">
            {sent.spent
              ? 'All downloads of this link are used, so the files cannot be opened here again. You can still answer.'
              : 'This link has a download limit. Opening or downloading counts once a day for each person.'}
          </p>
        )}
        {several && !sent.spent && (
          <button
            className="btn primary dlv-all"
            disabled={!!busy}
            onClick={() => take('all', () => deliveryZip(token))}
          >
            <Download aria-hidden="true" />
            {busy === 'all' ? 'Starting…' : 'Download all (' + bytes(sent.zipBytes) + ')'}
          </button>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {folders.map((folder) => (
          <section key={folder} aria-label={folder || 'Files'}>
            {folder && (
              <h2>
                <FolderClosed size={17} aria-hidden="true" /> {folder}
              </h2>
            )}
            <ul>{files.filter((f) => f.folder === folder).map((f) => row(f.item))}</ul>
          </section>
        ))}
        {sent.asks && (
          <AnswerLink
            about="files"
            answered={sent.asks.answered}
            send={async (answer) => {
              try {
                await answerDelivery(
                  token,
                  files.map((f) => latest(f.item)!.id),
                  answer,
                )
              } catch (e) {
                // The link ended or lost a file: show how it is now, with what was typed kept.
                if (e instanceof ApiProblem && [403, 404, 409].includes(e.status)) await load()
                throw e
              }
              await load()
            }}
          />
        )}
      </main>
      <footer>
        {sent.invitation && (
          <button className="btn" onClick={() => go(signed ? 'private' : 'start')}>
            Send your own files like this
          </button>
        )}
        <p>Sent with DonLoft. The sender can end this link at any time.</p>
        <ReportLink
          what="link"
          path={'delivery/' + token}
          files={files.map(({ item }) => ({ versionId: latest(item)!.id, name: item.name }))}
          hidden
        />
      </footer>
      {open && (
        <Preview
          item={open}
          readOnly
          notify={setError}
          onClose={() => setView('')}
          onRestore={noop}
          onPeer={noop}
          onShare={noop}
          onUpload={noop}
          onStar={noop}
        />
      )}
    </div>
  )
}
