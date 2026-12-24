// What DonLoft's staff blocked in this workspace, and why. Shown to its members where they would
// look for what is shared; a suspension is shown on every page.
import type { Blocked } from '../lib/api'
import type { Collection } from '../lib/collections'
import type { FileRequest } from '../lib/requests'
import type { Item, Space } from '../lib/types'
import './report.css'

export function StaffNotice(p: {
  suspended?: Blocked
  page: string
  space: Space
  items: Item[]
  collections: Collection[]
  requests?: FileRequest[]
}) {
  const places = ['Home', 'Private', 'Shared', 'Public', 'Collections', 'Requests']
  const blocked = places.includes(p.page)
    ? [
        ...p.items.map((x) => ({ id: x.id, name: x.name, why: x.takenDown })),
        ...p.collections
          .filter((c) => c.space === p.space)
          .map((c) => ({
            id: c.id,
            name: (c.published ?? c.draft)?.title ?? 'A collection',
            why: c.takenDown,
          })),
        ...(p.requests ?? [])
          .filter((r) => r.space === p.space)
          .map((r) => ({ id: r.id, name: r.title, why: r.takenDown })),
      ].filter((x) => x.why)
    : []
  if (!p.suspended && !blocked.length) return null
  return (
    <section className="staff-notice" aria-label="Messages from DonLoft">
      {p.suspended && (
        <>
          <h2>DonLoft suspended this workspace</h2>
          <p>
            {p.suspended.message} You can still open, download and export the files. Links and
            shared files are closed, and nothing can be changed.
          </p>
        </>
      )}
      {blocked.length > 0 && (
        <>
          <h2>DonLoft blocked sharing here</h2>
          <p>Nobody else can open these. You still can.</p>
          <ul>
            {blocked.map((x) => (
              <li key={x.id}>
                <b>{x.name}</b>: {x.why!.message}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
