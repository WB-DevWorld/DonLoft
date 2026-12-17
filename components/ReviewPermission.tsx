import { connected } from '../lib/remote'

export default function ReviewPermission({
  checked,
  change,
}: {
  checked: boolean
  change: (value: boolean) => void
}) {
  return (
    <div className="rv-permission">
      <label>
        <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} /> Allow
        comments and annotations
      </label>
      <p>
        Anyone using this {connected ? '' : 'local '}link can read and reply to its discussion. Your
        private notes stay hidden.
      </p>
    </div>
  )
}
