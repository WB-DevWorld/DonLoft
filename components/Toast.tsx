// The short message at the bottom of the screen. While a dialog is open everything behind it is
// out of reach, for a mouse, the keyboard and a screen reader alike, so the message is drawn
// inside the dialog on top.
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useTopDialog } from '../lib/dialogFocus'

export function Toast({ message, dismiss }: { message: string; dismiss: () => void }) {
  const dialog = useTopDialog()
  // The region stays while messages come and go: screen readers announce changes inside one they
  // already know.
  const region = (
    <div className="toast-region" role="status">
      {message && (
        <div className="toast">
          {message}
          <button aria-label="Dismiss" onClick={dismiss}>
            <X size={18} />
          </button>
        </div>
      )}
    </div>
  )
  return dialog ? createPortal(region, dialog) : region
}
