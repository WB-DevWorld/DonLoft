'use client'
// Connected mode: mark a file or folder as an identity, money or legal document, and see who opened it.
import { useCallback, useEffect, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import type { Entry, Opened } from '../lib/api'
import type { RemoteSession } from '../lib/remote'
import { logoLoss } from '../lib/logos'
import { KINDS, markOf, type Sensitivity } from '../lib/sensitive'
import type { Item } from '../lib/types'
import { dateTime } from './Actions'
import { Modal } from './Visual'
import './access-v2.css'

export default function SensitiveDialog({
  session: { api, scope },
  entry,
  item,
  logos,
  mayManage,
  close,
  done,
}: {
  session: RemoteSession
  entry: Entry
  item: Item
  /** How many client pages show it, or a picture in it, as their logo. */
  logos: number
  /** Whether this person may take the mark off and see who opened the file. */
  mayManage: boolean
  close: () => void
  done: (message: string) => void
}) {
  const now = item.sensitive
  const [kind, setKind] = useState<Sensitivity | undefined>(now?.kind)
  const [opens, setOpens] = useState<Opened[]>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const thing = item.folder ? 'folder' : 'file'
  const load = useCallback(async () => {
    try {
      setOpens(await api.opens(scope, entry.id))
    } catch (e) {
      setError((e as Error).message)
    }
  }, [api, scope, entry.id])
  const listed = !!now && mayManage
  useEffect(() => {
    if (listed) void load()
  }, [listed, load])

  async function save(next: Sensitivity | null) {
    setBusy(true)
    setError('')
    try {
      await api.mark(scope, entry, next)
      done(next ? item.name + ' is marked as sensitive' : 'Took the mark off ' + item.name)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title="Sensitive document" close={close} wide>
      <p className="context">{item.name}</p>
      <form
        className="dl-access"
        onSubmit={(e) => {
          e.preventDefault()
          if (kind) void save(kind)
        }}
      >
        {now && (
          <div className="dl-access-note">
            <ShieldAlert size={18} />
            <span>{markOf(item)}.</span>
          </div>
        )}
        <section aria-label="Kind of document">
          <fieldset className="dl-who">
            <legend>Kind of document</legend>
            {(Object.keys(KINDS) as Sensitivity[]).map((k) => (
              <label key={k}>
                <input
                  type="radio"
                  name="kind"
                  required
                  checked={kind === k}
                  onChange={() => setKind(k)}
                />
                <span>
                  {KINDS[k].name}
                  <small>{KINDS[k].examples}</small>
                </span>
              </label>
            ))}
          </fieldset>
        </section>
        <section aria-label="What the mark does">
          <h3>What the mark does</h3>
          <ul className="dl-rules">
            <li>It can’t have a link that anyone can open, or be on a public page.</li>
            <li>
              You share it with people by name, for 7 days. You can give them up to 30 days at a
              time.
            </li>
            <li>People you shared a folder above it with don’t see it.</li>
            <li>Each time someone opens it, DonLoft notes who and when.</li>
            <li>It can’t be kept offline on a device.</li>
            {item.folder && <li>All this holds for everything in the folder, also later.</li>}
          </ul>
          {!now && (
            <p>
              <strong>
                Marking it ends every link, public page and open invitation of this {thing}.
              </strong>{' '}
              They don’t come back when you take the mark off.
            </p>
          )}
          {!now && logos > 0 && <p>{logoLoss(logos)}</p>}
        </section>
        {listed && (
          <section aria-label="Who opened it">
            <h3>Who opened it</h3>
            {opens && !opens.length && <p>Nobody has opened it since it was marked.</p>}
            {!!opens?.length && (
              <div className="dl-ended">
                {opens.map((o, i) => (
                  <div className="dl-person" key={i}>
                    <span className="grow">
                      {o.name}
                      <small>
                        {o.how === 'download' ? 'Opened or downloaded' : 'Looked at a preview of'}{' '}
                        {item.folder ? o.fileName : 'it'} · {dateTime(Date.parse(o.at))}
                        {!o.member && ' · outside this workspace'}
                      </small>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <footer>
          {now && !now.folder && mayManage && (
            <button
              type="button"
              className="dl-private"
              disabled={busy}
              onClick={() => void save(null)}
            >
              Take the mark off
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || (!!now && kind === now.kind)}>
            {now ? 'Change' : 'Mark as sensitive'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
