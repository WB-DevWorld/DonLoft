// The "Save view" dialog. Moved out of the main page (App.tsx) unchanged.
import type { Space } from '../lib/types'
import { label } from '../lib/model'
import { Modal } from './Visual'

export function SaveView(p: {
  name: { value: string; set: (name: string) => void }
  space: Space
  save: (name: string) => void
  close: () => void
}) {
  return (
    <Modal title="Save view" close={p.close}>
      <form
        className="save3"
        onSubmit={(e) => {
          e.preventDefault()
          const name = p.name.value.trim()
          if (!name) return
          p.save(name)
        }}
      >
        <p>
          Reopen these search terms, filters, layout and sort order from Saved views in{' '}
          {label(p.space)}. Matching files update automatically.
        </p>
        <input
          aria-label="View name"
          placeholder="Name"
          value={p.name.value}
          maxLength={56}
          onChange={(e) => p.name.set(e.target.value)}
          required
        />
        <footer>
          <button type="button" className="btn" onClick={p.close}>
            Cancel
          </button>
          <button disabled={!p.name.value.trim()} className="btn primary">
            Save view
          </button>
        </footer>
      </form>
    </Modal>
  )
}
