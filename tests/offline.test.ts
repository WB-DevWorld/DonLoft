import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { readFileSync } from 'node:fs'

const origin = 'https://donloft.test'
const cacheName = 'dl-shell-next'
const assets = ['/', '/media/test.mp4', '/app.js', '/guides/media/']
const script = readFileSync('scripts/worker.js', 'utf8')
function env() {
  let full = false
  let connected = true,
    activated = false,
    claimed = false
  const stores = new Map<string, Map<string, Response>>([
    ['dl-shell-old', new Map()],
    ['unrelated', new Map()],
  ])
  const handlers: Record<string, (ev: object) => void> = {}
  const self = {
    location: { origin },
    clients: {
      claim: async () => {
        claimed = true
      },
    },
    skipWaiting: async () => {
      activated = true
    },
    addEventListener: (type: string, listener: (ev: object) => void) => {
      handlers[type] = listener
    },
  }
  const caches = {
    keys: async () => Array.from(stores.keys()),
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>()
      stores.set(name, store)
      return {
        put: async (key: string, r: Response) => {
          if (full && store.size) throw Error('No space')
          store.set(key, r)
        },
        match: async (key: string) => store.get(key)?.clone(),
        delete: async (key: string) => store.delete(key),
      }
    },
  }
  const fetch = async (path: string) => {
    if (!connected) throw Error('Offline')
    const type = path.endsWith('/')
      ? 'text/html'
      : path.endsWith('mp4')
        ? 'video/mp4'
        : 'application/javascript'
    return new Response(
      path === '/' ? 'DonLoft' : path === '/guides/media/' ? 'Media delivery' : '0123456789',
      { headers: { 'Content-Type': type } },
    )
  }
  runInNewContext(script, { self, caches, fetch, URL, Response, assets, cacheName })
  const run = async (name: string) => {
    let promise: Promise<void> | undefined
    handlers[name]({
      waitUntil(p: Promise<void>) {
        promise = p
      },
    })
    assert.ok(promise)
    await promise
  }
  const request = (path: string, range?: string, method = 'GET', mode = 'cors') => {
    let promise: Promise<Response> | undefined
    const request = {
      method,
      mode,
      url: new URL(path, origin).href,
      headers: new Headers(range ? { range } : {}),
    }
    handlers.fetch({
      request,
      respondWith(p: Promise<Response>) {
        promise = p
      },
    })
    return promise
  }
  const offline = async () => {
    await run('install')
    await run('activate')
    connected = false
  }
  /** What the phone's share menu sends. */
  const share = async (files: File[], referrer = '') => {
    let answer: Promise<Response> | undefined
    const body = new FormData()
    for (const f of files) body.append('files', f)
    handlers.fetch({
      request: { method: 'POST', url: origin + '/share', referrer, formData: async () => body },
      respondWith: (p: Promise<Response>) => (answer = p),
    })
    return (await answer)!.headers.get('location')
  }
  return {
    offline,
    share,
    full: () => {
      full = true
    },
    run,
    request,
    stores,
    state: () => ({ activated, claimed }),
    disconnect: () => {
      connected = false
    },
  }
}
test('worker serves the application shell and assets after disconnect, preserving unrelated caches', async () => {
  const w = env()
  await w.offline()
  assert.deepEqual(w.state(), { activated: true, claimed: true })
  assert.deepEqual([...w.stores.keys()], ['unrelated', cacheName])
  for (const path of ['/', '/?entry=home'])
    assert.equal(await (await w.request(path, undefined, 'GET', 'navigate'))!.text(), 'DonLoft')
  assert.equal(await (await w.request('/app.js'))!.text(), '0123456789')
})
test('failed installation leaves the preceding shell usable', async () => {
  const w = env()
  w.disconnect()
  await assert.rejects(w.run('install'), /Offline/)
  assert.deepEqual([...w.stores.keys()], ['dl-shell-old', 'unrelated'])
  assert.deepEqual(w.state(), { activated: false, claimed: false })
})
test('worker leaves cross-origin requests, non-GET, API paths and query resources alone', async () => {
  const w = env()
  await w.offline()
  for (const path of ['/api/objects', '/app.js?token=x', 'https://other.test/', '/?private=1'])
    assert.equal(w.request(path), undefined)
  assert.equal(w.request('/', undefined, 'POST'), undefined)
})
test('offline seeking handles zero, suffix, open, clamped and closed ranges with exact bytes', async () => {
  const w = env()
  await w.offline()
  for (const [input, expected, contentRange] of [
    ['0-0', '0', '0-0'],
    ['2-4', '234', '2-4'],
    ['-2', '89', '8-9'],
    ['7-', '789', '7-9'],
    ['8-22', '89', '8-9'],
    ['-30', '0123456789', '0-9'],
  ]) {
    const r = (await w.request(assets[1], 'bytes=' + input))!
    assert.equal(r.status, 206)
    assert.equal(r.headers.get('Content-Length'), String(expected.length))
    assert.equal(r.headers.get('Content-Range'), 'bytes ' + contentRange + '/10')
    assert.equal(r.headers.get('Content-Type'), 'video/mp4')
    assert.equal(await r.text(), expected)
  }
})
test('unsatisfiable ranges return the representation length and multipart requests get a full response', async () => {
  const w = env()
  await w.offline()
  for (const input of ['10-', '7-2', '-0']) {
    const r = (await w.request(assets[1], 'bytes=' + input))!
    assert.equal(r.status, 416)
    assert.equal(r.headers.get('Content-Range'), 'bytes */10')
  }
  assert.equal((await w.request(assets[1], 'bytes=1-2,4-5'))?.status, 200)
})

test('the offline guide uses its own HTML and never caches recipient or query routes', async () => {
  const w = env()
  await w.offline()
  assert.equal(
    await (await w.request('/guides/media/', undefined, 'GET', 'navigate'))!.text(),
    'Media delivery',
  )
  assert.equal(w.request('/guides/media/?id=123', undefined, 'GET', 'navigate'), undefined)
  assert.equal(w.request('/drop/123', undefined, 'GET', 'navigate'), undefined)
})

test('files from the phone’s share menu wait on the device, all or none of them', async () => {
  const w = env()
  const files = [new File(['one'], 'Ama’s photo.jpg', { type: 'image/jpeg' }), new File(['2'], 'b')]
  assert.equal(await w.share(files), origin + '/?shared=1')
  const kept = [...w.stores.get('donloft-shared')!.values()]
  assert.equal(kept.length, 2)
  assert.equal(await kept[0].clone().text(), 'one')
  assert.equal(decodeURIComponent(kept[0].headers.get('X-File-Name')!), 'Ama’s photo.jpg')
  // A new version of the app leaves them alone.
  await w.run('install')
  await w.run('activate')
  assert.ok(w.stores.has('donloft-shared'))

  const other = env()
  assert.equal(await other.share(files, 'https://evil.test/form'), origin + '/')
  assert.equal(other.stores.has('donloft-shared'), false)
  other.full()
  assert.equal(await other.share(files), origin + '/?shared=failed')
  assert.equal(other.stores.get('donloft-shared')!.size, 0)
})
