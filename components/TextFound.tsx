// Search results from the words inside files, under the ones found by name.
import type { ReactNode } from 'react'
import type { Item } from '../lib/types'

export function TextFound(p: {
  files: Item[]
  complete: boolean
  tile: (x: Item) => ReactNode
  list: boolean
  compact: boolean
}) {
  return (
    <>
      {p.files.length > 0 && (
        <div className={p.list ? (p.compact ? 'rows compact3' : 'rows') : 'tiles'}>
          <section>
            <div className="section-head">
              <h2>Found inside files ({p.files.length})</h2>
            </div>
            <div className="file-grid">{p.files.map(p.tile)}</div>
          </section>
        </div>
      )}
      {!p.complete && (
        <p className="hint" role="status">
          DonLoft is still reading new files, so more may be found in a moment.
        </p>
      )}
    </>
  )
}
