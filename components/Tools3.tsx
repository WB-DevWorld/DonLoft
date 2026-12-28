import { useState } from 'react'
import { Choice, Modal } from './Visual'
import { SavedView, starts } from '../lib/views'
import { Bookmark, Trash2, SlidersHorizontal, Eye } from 'lucide-react'
export function HomeTools({
  start,
  hidden,
  close,
  save,
}: {
  start: string
  hidden: string[]
  close: () => void
  save: (d: string, h: string[]) => void
}) {
  const [dest, set] = useState(start),
    [skip, hide] = useState(hidden)
  const sections = ['Quick access', 'Folders', 'Recent files', 'Shared with me', 'Access reminders']
  return (
    <Modal title="Customize Home" close={close}>
      <div className="row">
        Start page
        <Choice label="Start page" value={dest} options={starts} onChange={set} />
      </div>
      <p>
        Your default in this browser when you open DonLoft or sign in without a specific
        destination.
      </p>
      <h3>Show on Home</h3>
      {sections.map((s) => (
        <label key={s} className="check3">
          <input
            type="checkbox"
            checked={!skip.includes(s)}
            disabled={
              sections.indexOf(s) < 3 &&
              !skip.includes(s) &&
              sections.slice(0, 3).filter((k) => !skip.includes(k)).length === 1
            }
            onChange={() => hide(skip.includes(s) ? skip.filter((k) => k !== s) : [...skip, s])}
          />
          {s}
        </label>
      ))}
      <p>
        Access reminders appear when an active link is about to expire or someone has an older
        version.
      </p>
      <footer>
        <button className="btn" onClick={close}>
          Cancel
        </button>
        <button className="btn primary" onClick={() => save(dest, skip)}>
          Save preferences
        </button>
      </footer>
    </Modal>
  )
}
export function ViewLibrary({
  views,
  apply,
  remove,
  create,
  close,
}: {
  views: SavedView[]
  apply: (v: SavedView) => void
  remove: (s: string) => void
  create: () => void
  close: () => void
}) {
  return (
    <Modal title="Saved views" close={close}>
      <p>Save a search or set of filters to keep matching files together in this workspace.</p>
      {views.map((v) => (
        <div className="row view3" key={v.id}>
          <button onClick={() => apply(v)}>
            <Bookmark size={18} />
            <span>
              <b>{v.name}</b>
              <small>
                {[v.search, v.filter, v.scope, v.time, v.extra, v.minSize, v.sort]
                  .filter(
                    (s) =>
                      s &&
                      !['All types', 'All files', 'Any time', 'Any access', 'Any size'].includes(s),
                  )
                  .join(' · ')}
              </small>
            </span>
          </button>
          <button
            aria-label={'Remove view ' + v.name}
            className="icon"
            onClick={() => remove(v.id)}
          >
            <Trash2 />
          </button>
        </div>
      ))}
      <footer>
        <button className="btn primary" onClick={create}>
          <SlidersHorizontal size={17} />
          Set filters
        </button>
      </footer>
    </Modal>
  )
}
