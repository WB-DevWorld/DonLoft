// The floating action menu: a shade that closes it, and a group of buttons that the arrow keys,
// Tab, Home and End move through. Moved out of app/page.tsx unchanged.
import type { CSSProperties, ReactNode } from 'react'

export function Popup(p: { style?: CSSProperties; close: () => void; children: ReactNode }) {
  return (
    <>
      <button aria-label="Close menu" tabIndex={-1} className="shade" onClick={p.close} />
      <div
        className="popup"
        onKeyDown={(e) => {
          if (['ArrowDown', 'ArrowUp', 'Tab', 'Home', 'End'].includes(e.key)) {
            e.preventDefault()
            const opts = Array.from(e.currentTarget.querySelectorAll('button'))
            const forward = e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)
            opts[
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? opts.length - 1
                  : (opts.indexOf(document.activeElement as HTMLButtonElement) +
                      (forward ? 1 : opts.length - 1)) %
                    opts.length
            ]?.focus()
          }
        }}
        style={p.style}
        role="group"
        aria-label="Actions"
      >
        {p.children}
      </div>
    </>
  )
}
