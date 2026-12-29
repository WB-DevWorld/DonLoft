// Parts of the app that are downloaded when they are first needed.
import { useState, type ComponentType } from 'react'
import dynamic from 'next/dynamic'

/** Shown where a part should be when it could not be downloaded. */
function NotLoaded() {
  const [closed, close] = useState(false)
  return closed ? null : (
    <div className="toast" role="alert">
      This part of DonLoft did not load. Check your connection, then reload the page.
      <button onClick={() => location.reload()}>Reload</button>
      <button onClick={() => close(true)}>Close</button>
    </div>
  )
}
type Load<P> = () => Promise<ComponentType<P> | { default: ComponentType<P> }>
const parts: (() => Promise<unknown>)[] = []

/** `few`: only a few people open this part, so `loadParts` leaves it out. */
export function late<P extends object>(load: Load<P>, few = false): ComponentType<P> {
  if (!few) parts.push(load)
  return dynamic<P>(
    () =>
      load()
        // One lost answer is common on a weak connection.
        .catch(() => new Promise((r) => setTimeout(r, 1500)).then(load))
        .catch((): ComponentType<P> => NotLoaded),
    { ssr: false },
  )
}
const idle = () =>
  new Promise<void>((r) =>
    'requestIdleCallback' in window
      ? window.requestIdleCallback(() => r(), { timeout: 2000 })
      : setTimeout(r, 200),
  )
/**
 * Download every part now, one after another, so that nothing opened later has to wait, or is
 * missing once a new version of DonLoft has replaced this one.
 */
export async function loadParts() {
  for (const load of parts) {
    await idle()
    await load().catch(() => {})
  }
}
