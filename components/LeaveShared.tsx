// Connected mode: take something other people shared with me out of my list, which ends my access.
import { useState } from 'react'
import type { Item } from '../lib/types'
import { Modal } from './Visual'

export function LeaveShared(p: { item: Item; leave: () => Promise<void>; close: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { name, from } = p.item
  return (
    <Modal title="Remove from your list?" close={p.close}>
      <p>
        You will not be able to open <b>{name}</b> any more, unless {from} shares it with you again.
        Nothing is deleted for them, and files you added there stay.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <footer>
        <button className="btn" onClick={p.close}>
          Keep it
        </button>
        <button
          className="btn danger"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            p.leave().catch((e) => {
              setError((e as Error).message)
              setBusy(false)
            })
          }}
        >
          Remove
        </button>
      </footer>
    </Modal>
  )
}
