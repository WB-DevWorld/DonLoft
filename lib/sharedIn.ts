// Files sent here from another app through the phone's share menu. The service worker
// (scripts/worker.js) keeps them on this device until the person saves or discards them.
const NAME = 'donloft-shared'
const KEEP_MS = 24 * 3600_000

/** Whether files wait, and whether the last ones could not be kept. Tidies the address. */
export async function sharedWaiting(): Promise<{ files: boolean; failed: boolean }> {
  const how = new URLSearchParams(location.search).get('shared')
  if (how) history.replaceState(history.state, '', location.pathname + location.hash)
  const files = 'caches' in window && (await caches.has(NAME).catch(() => false))
  return { files, failed: how === 'failed' }
}
export async function sharedFiles(now = Date.now()): Promise<File[]> {
  const cache = await caches.open(NAME)
  const files: File[] = []
  for (const key of await cache.keys()) {
    const r = await cache.match(key)
    if (!r) continue
    const h = r.headers
    if (now - Number(h.get('X-Shared-At')) > KEEP_MS) await cache.delete(key)
    else
      files.push(
        new File([await r.blob()], decodeURIComponent(h.get('X-File-Name') ?? 'file'), {
          type: h.get('Content-Type') ?? '',
          lastModified: Number(h.get('X-Modified')) || now,
        }),
      )
  }
  if (!files.length) await clearSharedIn()
  return files
}
export async function clearSharedIn() {
  if ('caches' in globalThis) await caches.delete(NAME).catch(() => false)
}
