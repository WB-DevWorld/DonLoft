self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const c = await caches.open(cacheName)
      try {
        for (const path of assets) {
          const r = await fetch(path, { cache: 'reload' })
          if (
            !r.ok ||
            r.redirected ||
            path.endsWith('/') !== Boolean(r.headers.get('content-type')?.includes('text/html'))
          )
            throw Error('Shell asset unavailable ' + path)
          await c.put(path, r)
        }
      } catch (error) {
        await caches.delete(cacheName)
        throw error
      }
      await self.skipWaiting()
    })(),
  ),
)
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const k of await caches.keys())
        if (k.startsWith('dl-shell-') && k !== cacheName) await caches.delete(k)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (event) => {
  const r = event.request,
    u = new URL(r.url)
  if (
    r.method !== 'GET' ||
    u.origin !== self.location.origin ||
    !assets.includes(u.pathname) ||
    (u.search && !(u.pathname === '/' && r.mode === 'navigate'))
  )
    return
  event.respondWith(
    (async () => {
      const cached = await (await caches.open(cacheName)).match(u.pathname)
      if (!cached) return fetch(r)
      const match = /^bytes=(\d*)-(\d*)$/i.exec(r.headers.get('range') || '')
      // Unsupported or multipart range requests get the whole cached representation.
      if (!match || (!match[1] && !match[2])) return cached
      const buf = await cached.arrayBuffer()
      const length = buf.byteLength
      const suffix = !match[1]
      const start = suffix ? Math.max(0, length - Number(match[2])) : Number(match[1])
      const end = suffix || !match[2] ? length - 1 : Math.min(length - 1, Number(match[2]))
      if (start > end)
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': 'bytes */' + length, 'Accept-Ranges': 'bytes' },
        })
      return new Response(buf.slice(start, end + 1), {
        status: 206,
        headers: {
          'Content-Range': 'bytes ' + start + '-' + end + '/' + buf.byteLength,
          'Content-Type': cached.headers.get('content-type') || 'application/octet-stream',
          'Content-Length': String(end - start + 1),
          'Accept-Ranges': 'bytes',
        },
      })
    })(),
  )
})
