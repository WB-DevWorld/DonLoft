'use client'
// Closing one's own DonLoft account (docs/closing-an-account.md), in connected mode only. Asking
// starts a waiting time; the server decides the date and does the deleting.
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { Account, Api } from '../lib/api'
import { closingDay, namesOf } from '../lib/account'
import { bytes } from '../lib/types'
import { Modal } from './Visual'
import './close-account.css'

const count = (n: number, noun: string) => n.toLocaleString() + ' ' + noun + (n === 1 ? '' : 's')

/** Runs one action at a time and keeps the reason it failed. */
function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(action: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

/** On every page while the account is closing. */
export function ClosingNotice(p: {
  closesAt: string
  keep: () => Promise<void>
  save?: () => void
}) {
  const { busy, error, run } = useAction()
  return (
    <section className="closing-notice" aria-label="Your account is closing">
      <h2>Your DonLoft account closes on {closingDay(p.closesAt)}</h2>
      <p>
        Until then you can open and download your files. Nobody else can open them, and nothing in
        your own workspace can be changed.
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={() => run(p.keep)}>
          {busy ? 'Keeping…' : 'Keep my account'}
        </button>
        {p.save && (
          <button className="btn" onClick={p.save}>
            Save my files
          </button>
        )}
      </div>
    </section>
  )
}

export function CloseAccount(p: {
  api: Api
  close: () => void
  /** The server agreed: show the workspace as it is now. */
  closed: () => Promise<void>
  keep: () => Promise<void>
  save: () => void
  openApps: () => void
}) {
  const { api } = p
  const [account, setAccount] = useState<Account>()
  const [unread, setUnread] = useState('')
  const load = useCallback(async () => {
    setUnread('')
    try {
      setAccount(await api.account())
    } catch (e) {
      setUnread((e as Error).message)
    }
  }, [api])
  useEffect(() => {
    void load()
  }, [load])
  return (
    <Modal
      title={account?.closing ? 'Your account is closing' : 'Close your DonLoft account?'}
      close={p.close}
    >
      {account?.closing ? (
        <Waiting closesAt={account.closing.closesAt} keep={p.keep} save={p.save} />
      ) : account ? (
        <Ask account={account} {...p} />
      ) : unread ? (
        <p role="alert">
          {unread}{' '}
          <button className="textbtn" onClick={load}>
            Try again
          </button>
        </p>
      ) : (
        <p role="status">Looking up what your account holds…</p>
      )}
    </Modal>
  )
}

function Waiting(p: { closesAt: string; keep: () => Promise<void>; save: () => void }) {
  const { busy, error, run } = useAction()
  return (
    <>
      <p>
        It closes on {closingDay(p.closesAt)}. Until then you can open and download your files, or
        keep your account. Keeping it opens again what you had shared.
      </p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button className="btn" onClick={p.save}>
          Save my files
        </button>
        <button className="btn primary" disabled={busy} onClick={() => run(p.keep)}>
          {busy ? 'Keeping…' : 'Keep my account'}
        </button>
      </footer>
    </>
  )
}

function Ask({
  account: a,
  api,
  close,
  closed,
  save,
  openApps,
}: Parameters<typeof CloseAccount>[0] & { account: Account }) {
  const { busy, error, run } = useAction()
  const [now] = useState(() => Date.now())
  const day = closingDay(now + a.waitDays * 86_400_000)
  const on = a.apps.filter((x) => x.on)
  const apps = a.apps.filter((x) => x.files)
  return (
    <form
      className="close-account"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        void run(async () => {
          await api.closeAccount()
          await closed()
        })
      }}
    >
      <p>
        <b>
          Your account closes in {count(a.waitDays, 'day')}, on {day}.
        </b>{' '}
        You can change your mind until then. From today nobody else can open your files, and you can
        only open and download them.
      </p>
      <h3>What ends that day</h3>
      <ul>
        <li>
          {a.files
            ? `Everything in your own workspace is deleted for good: ${count(a.files, 'file')} (${bytes(a.bytes)}), earlier versions and Trash.`
            : 'Your own workspace is deleted. It holds no files.'}
        </li>
        {apps.length > 0 && (
          <li>
            So is what {namesOf(apps.map((x) => x.name))} stored for you:{' '}
            {count(
              apps.reduce((n, x) => n + x.files, 0),
              'file',
            )}
            .
          </li>
        )}
        <li>You can no longer open files that others shared with you.</li>
        {a.teams.length > 0 && (
          <li>
            You leave {namesOf(a.teams.map((x) => x.name))}. Files you added there belong to the
            team and stay, without your name.
          </li>
        )}
      </ul>
      <h3>What stays</h3>
      <ul>
        <li>Your AccessLobby account. You close that one at AccessLobby.</li>
        <li>
          Backups, for up to 90 days more. They hold names and records, not your files, and do not
          bring your account back.
        </li>
        <li>A file DonLoft must keep by law or as evidence. It stays closed until that ends.</li>
      </ul>
      {(a.files > 0 || apps.length > 0) && (
        <p>
          <button type="button" className="btn" onClick={save}>
            Save my files first
          </button>
        </p>
      )}
      {on.length > 0 ? (
        <>
          <p role="alert">
            Turn off {namesOf(on.map((x) => x.name))} first. An app that is still on would lose its
            files.
          </p>
          <footer>
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
            <button type="button" className="btn primary" onClick={openApps}>
              Open Developers
            </button>
          </footer>
        </>
      ) : (
        <>
          <label>
            <input type="checkbox" required /> I have saved what I need, and I want my files deleted
            on {day}.
          </label>
          {error && <p role="alert">{error}</p>}
          <footer>
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
            <button className="btn danger" disabled={busy}>
              {busy ? 'Closing…' : 'Close my account'}
            </button>
          </footer>
        </>
      )}
    </form>
  )
}
