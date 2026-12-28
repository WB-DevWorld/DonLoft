// The browser's Back button closes what is open (a dialog, a preview, a menu) and stays on the
// page. Each thing that is open is one step in the browser's history, at the same address.
// Closing it another way takes its step out again.
import { useEffect, useRef } from 'react'

/** `kept`: it has its step in the history. */
type Layer = { close: () => void; kept?: boolean }
let layers: Layer[] = []
// Taking a step out is not immediate. The address it was started from, while it is under way.
let moving = ''
// Another page asked for meanwhile: the step back would undo that.
let wanted = ''
let queued = false

/** How many open things the current history step stands for. */
const depth = () => Number((window.history.state as { layers?: number } | null)?.layers) || 0

/** Make the history match what is open. After the page has settled: one dialog can replace another. */
function settle() {
  if (queued) return
  queued = true
  setTimeout(() => {
    queued = false
    if (moving) return
    const have = depth()
    for (let n = have + 1; n <= layers.length; n++) window.history.pushState({ layers: n }, '')
    for (const l of layers) l.kept = true
    if (have > layers.length) {
      moving = location.href
      window.history.go(layers.length - have)
    }
  })
}
/** Another step of the history is shown now. */
function arrived() {
  if (moving && location.href !== moving) {
    wanted = location.hash
    return
  }
  moving = ''
  // Back: close from the top, down to what this step stands for. What stays open, because there is
  // unsaved text in it for example, gets its step back. What opened with this very step has none
  // of its own yet.
  for (const l of layers.slice(depth()).reverse()) if (l.kept) l.close()
  if (wanted) location.hash = wanted
  wanted = ''
  settle()
}
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', arrived)
  window.addEventListener(
    'popstate',
    (e) => {
      // The router loads the whole page again for a step it did not make itself. Every page of this
      // app has an address after the #, so the router has nothing to do for any of them.
      if (!(e.state as { __NA?: boolean } | null)?.__NA) e.stopImmediatePropagation()
      arrived()
    },
    true,
  )
}

/** While `open`, the Back button calls `close` and does not leave the page. */
export function useBackCloses(open: boolean, close: () => void) {
  const latest = useRef(close)
  useEffect(() => {
    latest.current = close
  })
  useEffect(() => {
    if (!open) return
    const layer: Layer = { close: () => latest.current() }
    layers = [...layers, layer]
    settle()
    return () => {
      layers = layers.filter((l) => l !== layer)
      settle()
    }
  }, [open])
}

/** Go to another page of the app. What was open closes with it, so its step becomes the new page. */
export function visit(dest: string) {
  if (depth() && !moving) window.history.replaceState(null, '', '#' + dest)
  else location.hash = dest
}
