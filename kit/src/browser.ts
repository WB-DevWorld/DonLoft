// The browser part of the DonLoft kit: open DonLoft's file picker and hear when the person is done.
// It holds no secret and learns no file. Your server asks DonLoft what was given (kit/README.md).

const CHANNEL = 'donloft-pick'
export interface PickResult {
  pickId: string
  /** cancelled: the person went back without giving a file. */
  result: 'given' | 'cancelled'
}

const read = (address: string): PickResult | undefined => {
  const q = new URL(address).searchParams
  const pickId = q.get('donloft_pick')
  const result = q.get('donloft_result')
  return pickId && (result === 'given' || result === 'cancelled') ? { pickId, result } : undefined
}

/**
 * Open the picker in a window of its own. Call it straight from a click, or the browser may block the
 * window. `start` asks your server for a pick and gives its id and url. Without a new window, as on
 * many phones, this page itself goes to DonLoft and the person comes back to your returnUrl.
 *
 * Resolves when your return page calls finishPick. A person can also just close the window, which
 * nothing reports: pass a signal, and abort it when they press your button again or cancel.
 */
export async function openPicker(
  start: () => Promise<{ id: string; url: string }>,
  { signal }: { signal?: AbortSignal } = {},
): Promise<PickResult> {
  // Opened before anything is awaited, while the click still allows it.
  const w = window.open('', '_blank', 'popup,width=520,height=720')
  let pick
  try {
    pick = await start()
    signal?.throwIfAborted()
  } catch (e) {
    w?.close()
    throw e
  }
  const { id, url } = pick
  return new Promise((resolve, reject) => {
    // Sign-in can cut the tie between the two windows, so they talk through your own site.
    const channel = new BroadcastChannel(CHANNEL)
    channel.onmessage = (e: MessageEvent<PickResult>) => {
      if (e.data?.pickId !== id) return
      channel.close()
      resolve(e.data)
    }
    signal?.addEventListener(
      'abort',
      () => {
        channel.close()
        w?.close()
        reject(signal.reason)
      },
      { once: true },
    )
    if (w) w.location.replace(url)
    else location.assign(url)
  })
}

/**
 * Call this on the page at your returnUrl. It tells the page that opened the picker and closes this
 * window. When this is the only window, it stays open: show the record and ask your server about
 * the pick. Undefined when nobody came from the picker.
 */
export function finishPick(): PickResult | undefined {
  const done = read(location.href)
  if (!done) return undefined
  const channel = new BroadcastChannel(CHANNEL)
  channel.postMessage(done)
  channel.close()
  // Only a window that a script opened can close itself.
  window.close()
  return done
}
