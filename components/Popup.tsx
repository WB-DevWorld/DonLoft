// The floating action menu: a shade that closes it, and a group of buttons that the arrow keys,
// Tab, Home and End move through. It opens at the given place and
// moves up when it would run off the bottom of the screen.
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'

export function Popup(p: { style?: CSSProperties; close: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  // After every render: a turned phone or a zoom changes how much fits.
  useLayoutEffect(() => {
    const el = box.current
    if (!el || typeof p.style?.top !== 'number') return
    const lowest = window.innerHeight - el.offsetHeight - 10
    el.style.top = Math.max(10, Math.min(lowest, p.style.top)) + 'px'
  })
  return (
    <>
      <button aria-label="Close menu" tabIndex={-1} className="shade" onClick={p.close} />
      <div
        ref={box}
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
