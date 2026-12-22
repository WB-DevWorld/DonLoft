// The storage address browsers see (for example files.donloft.com). It passes requests signed by
// the DonLoft API on to the storage provider, restoring the provider's host name that the
// signature covers, and keeps the provider's name out of every answer. It holds no keys: an
// unsigned, altered or expired request is refused by the provider itself.
const MAX_PART_BYTES = 64 * 1024 * 1024
const SENT = /^(authorization|content-type|range|origin|access-control-request-.*|x-amz-.*)$/
const RETURNED =
  /^(accept-ranges|access-control-.*|cache-control|content-disposition|content-length|content-range|content-type|etag|last-modified|vary)$/

const pick = (headers, allowed) => new Headers([...headers].filter(([name]) => allowed.test(name)))

export default {
  /** env.STORAGE_ENDPOINT: the provider, as in DONLOFT_S3_ENDPOINT. env.BUCKET: the only bucket served. */
  async fetch(request, env) {
    const url = new URL(request.url)
    const signed = request.headers.has('authorization') || url.searchParams.has('X-Amz-Signature')
    const allowed = ['GET', 'HEAD', 'PUT'].includes(request.method)
      ? signed
      : request.method === 'OPTIONS'
    if (!allowed || !url.pathname.startsWith(`/${env.BUCKET}/`))
      return new Response(null, { status: 403 })
    if (Number(request.headers.get('content-length') ?? 0) > MAX_PART_BYTES)
      return new Response(null, { status: 413 })
    const answer = await fetch(new URL(env.STORAGE_ENDPOINT).origin + url.pathname + url.search, {
      method: request.method,
      headers: pick(request.headers, SENT),
      // Read whole, so the length the signature covers is sent on.
      body: request.method === 'PUT' ? await request.arrayBuffer() : undefined,
      redirect: 'manual',
    })
    const headers = pick(answer.headers, RETURNED)
    headers.set('X-Content-Type-Options', 'nosniff')
    // Providers name themselves in error bodies.
    if (answer.status >= 300) {
      headers.delete('content-length')
      return new Response(null, { status: answer.status, headers })
    }
    return new Response(answer.body, { status: answer.status, headers })
  },
}
