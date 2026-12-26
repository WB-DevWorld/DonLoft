'use client'
// Stored copies that did not read back as what was saved, for operators (docs/ops/storage.md).
// Nothing goes by itself: an operator asks, and the server first reads the good copy again.
import { useCallback, useState } from 'react'
import type { DamagedCopy } from '../lib/api'
import { damageWords } from '../lib/operator'
import type { RemoteSession } from '../lib/remote'
import { bytes } from '../lib/types'
import { useServer } from './useServer'
import { Modal } from './Visual'

export default function DamagedCopies({
  api,
  label,
  notify,
}: {
  api: RemoteSession['api']
  label: (storage: string) => string
  notify: (message: string) => void
}) {
  const read = useCallback(() => api.damagedCopies(), [api])
  const { data, error, reload } = useServer<{ items: DamagedCopy[] }>(read)
  const [asking, ask] = useState<DamagedCopy>()
  const [busy, setBusy] = useState(false)
  if (!data?.items.length)
    return error ? (
      <section className="op-card">
        <h2>Damaged copies</h2>
        <p role="alert">{error}</p>
        <button className="btn" onClick={reload}>
          Try again
        </button>
      </section>
    ) : null
  async function remove(c: DamagedCopy) {
    setBusy(true)
    try {
      await api.deleteDamagedCopy(c.workspaceId, c.copyId)
      notify('The damaged copy goes once the good one has been read again')
    } catch (e) {
      notify((e as Error).message)
    } finally {
      ask(undefined)
      await reload()
      setBusy(false)
    }
  }
  return (
    <section className="op-card">
      <h2>Damaged copies</h2>
      <p>
        These did not read back as what was saved. They stay until you decide. The steps are in
        docs/ops/storage.md.
      </p>
      {error && <p role="alert">{error}</p>}
      <ul className="op-damage">
        {data.items.map((c) => {
          const words = damageWords(c, label)
          return (
            <li key={c.copyId}>
              <strong>
                {label(c.storage).replace(/^this server/, 'This server')}: {words.what}
              </strong>
              <span>{words.now}</span>
              <small>
                {bytes(c.bytes)}, found {new Date(c.foundAt).toLocaleDateString()}. Name in storage:{' '}
                <code>{c.key}</code>
              </small>
              {words.canDelete && (
                <button className="textbtn" disabled={busy} onClick={() => ask(c)}>
                  Delete the damaged copy
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {asking && (
        <Modal title="Delete the damaged copy?" close={() => ask(undefined)}>
          <p>
            DonLoft first reads the good copy on {label(asking.others[0])} from beginning to end.
            Only if that one is fine does the damaged copy on {label(asking.storage)} go, for good.
          </p>
          <button className="btn primary" disabled={busy} onClick={() => remove(asking)}>
            Delete it
          </button>
        </Modal>
      )}
    </section>
  )
}
