self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const c = await caches.open(cacheName)
      try {
        for (const path of assets) {
          // Names under /_next/static/ change with their contents, so the copy this page has just
          // downloaded can be used again.
          const fixed = path.startsWith('/_next/static/')
          const r = await fetch(path, { cache: fixed ? 'default' : 'reload' })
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
// Another app's files, from the phone's share menu (share_target in the manifest). They wait on this
// device until the person says where they go (lib/sharedIn.ts). Nothing is sent from here.
async function keepShared(r) {
  const page = self.location.origin + '/?shared='
  try {
    const files = (await r.formData()).getAll('files').filter((f) => typeof f !== 'string')
    const c = await caches.open('donloft-shared')
    const at = Date.now()
    try {
      for (const [i, f] of files.entries())
        await c.put(
          '/shared-in/' + at + '-' + i,
          new Response(f, {
            headers: {
              'Content-Type': f.type || 'application/octet-stream',
              'X-File-Name': encodeURIComponent(f.name),
              'X-Modified': String(f.lastModified),
              'X-Shared-At': String(at),
            },
          }),
        )
    } catch (error) {
      // Half of what was shared would look like all of it.
      for (const i of files.keys()) await c.delete('/shared-in/' + at + '-' + i)
      throw error
    }
    return Response.redirect(page + '1', 303)
  } catch {
    return Response.redirect(page + 'failed', 303)
  }
}
self.addEventListener('fetch', (event) => {
  const r = event.request,
    u = new URL(r.url)
  if (r.method === 'POST' && u.origin === self.location.origin && u.pathname === '/share') {
    // Another website's form must not put files here. A share from the phone has no referrer.
    const from = /^https?:/.test(r.referrer || '') ? new URL(r.referrer).origin : u.origin
    event.respondWith(from === u.origin ? keepShared(r) : Response.redirect(u.origin + '/', 303))
    return
  }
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
