// Run from the project root with npm test
// The actual transfer queue and blob I/O run in Node. Only React's hook host,
// the download anchor, sessionStorage and the IndexedDB engine are simulated.
// This does not assert browser permissions, network transfer or device storage.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { resolveObjectURL } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { IDBFactory } from 'fake-indexeddb'
import ts from 'typescript'
import type { Space, Version } from '../lib/types'
import type { TransferRef } from '../components/Transfers'

type Blobs = typeof import('../lib/blobs')
type Commit = [
  version: Version,
  path: string,
  space: Space,
  parent: string | null,
  replaceId?: string,
]
type TestProps = {
  space: Space
  parent: string | null
  commit: (...params: Commit) => void
  notify: (message: string) => void
  onBusy: (busy: boolean) => void
}
type JobView = { status: string; error?: string }
type ElementProps = {
  ref: { current: unknown }
  onClick: () => void
  onChange: (event: { currentTarget: { files: File[]; value: string } }) => void
  'aria-label': string
  children?: Tree
}
type Tree = Array<Tree> | { props?: ElementProps } | null

function compile<T>(path: string) {
  const fileName = join(__dirname, '..', path)
  const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), {
    fileName,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  })
  // Execute only these known project modules, with isolated browser globals.
  return (imports: Record<string, unknown>, globals: Record<string, unknown>): T => {
    const exports = {}
    // The compiled module runs as CommonJS, so it falls back to Node's own require.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const get = (id: string) => (Object.hasOwn(imports, id) ? imports[id] : require(id))
    new Function('require', 'exports', ...Object.keys(globals), outputText)(
      get,
      exports,
      ...Object.values(globals),
    )
    return exports as T
  }
}
const loadTransfers = compile<{ default: (props: TestProps, ref: TransferRef) => Tree }>(
  'components/Transfers.tsx',
)
const loadBlobs = compile<Blobs>('lib/blobs.ts')
const types = compile('lib/types.ts')({}, {})

function environment() {
  const tickets = new Map<string, string>(),
    downloads: { name: string; blob: Blob }[] = [],
    commits: Commit[] = [],
    busy: boolean[] = [],
    notices: string[] = []
  const sessionStorage = {
    getItem: (k: string) => tickets.get(k) ?? null,
    setItem: (k: string, v: string) => tickets.set(k, v),
    removeItem: (k: string) => tickets.delete(k),
  }
  const document = {
    body: { append() {} },
    createElement(tag: string) {
      assert.equal(tag, 'a')
      return {
        href: '',
        download: '',
        click() {
          const blob = resolveObjectURL(this.href)
          assert.ok(blob)
          downloads.push({ name: this.download, blob: blob as Blob })
        },
        remove() {},
      }
    },
  }
  const blobs = loadBlobs(
    {},
    {
      document,
      indexedDB: new IDBFactory(),
      // Revoke after the anchor has captured the native object URL.
      setTimeout: (fn: () => void) => fn(),
    },
  )
  const props: TestProps = {
    space: 'personal',
    parent: 'folder-1',
    commit: (...args) => commits.push(args),
    notify: (msg) => notices.push(msg),
    onBusy: (v) => busy.push(v),
  }
  return { sessionStorage, tickets, downloads, commits, busy, notices, blobs, props }
}

function mount(env: ReturnType<typeof environment>, blobIO: Blobs = env.blobs) {
  const ref = {} as TransferRef,
    refs: { current: unknown }[] = [],
    states: unknown[] = []
  let r = 0,
    s = 0,
    initial = true
  const cleanups: (() => void)[] = []
  const hooks = {
    forwardRef: (c: unknown) => c,
    useRef(value: unknown) {
      return (refs[r++] ??= { current: value })
    },
    useState(value: unknown) {
      const n = s++
      states[n] ??= value
      return [states[n], (next: unknown) => (states[n] = next)]
    },
    // Effects run once, after the first render; each may return its own cleanup.
    useEffect(effect: () => (() => void) | undefined) {
      if (!initial) return
      const cleanup = effect()
      if (cleanup) cleanups.push(cleanup)
    },
    useImperativeHandle(_: unknown, get: () => TransferRef) {
      Object.assign(ref, get())
    },
  }
  const Transfers = loadTransfers(
    {
      react: hooks,
      '../lib/types': types,
      '../lib/blobs': blobIO,
      // No network to watch here; tests/data-use.test.ts covers it.
      '../lib/dataUse': { onNetwork: () => () => {}, waitsForWifi: () => false },
      './transfers.css': {},
    },
    { sessionStorage: env.sessionStorage },
  ).default
  function render() {
    r = s = 0
    const tree = Transfers(env.props, ref)
    initial = false
    return tree
  }
  function find(node: Tree | undefined, label: string): ElementProps | undefined {
    if (!node) return
    if (Array.isArray(node)) {
      for (const child of node) {
        const result = find(child, label)
        if (result) return result
      }
      return
    }
    if (node.props?.['aria-label'] === label) return node.props
    if (node.props?.children) return find(node.props.children, label)
  }
  function control(label: string) {
    const el = find(render(), label)
    assert.ok(el, 'Expected control: ' + label)
    return el
  }
  function select(label: string, files: File[]) {
    const input = control(label)
    // Synthetic file selection, retaining browser-style input reset checks.
    const currentTarget = { files, value: files[0].name }
    input.onChange({ currentTarget })
    assert.equal(currentTarget.value, '')
  }
  function click(label: string) {
    control(label).onClick()
  }
  render()
  for (const label of ['Upload files', 'Upload folder', 'Choose original file']) {
    control(label).ref.current = { click() {}, webkitdirectory: '' }
  }
  const unmount = () => cleanups.forEach((cleanup) => cleanup())
  return { ref, control, click, select, unmount, jobs: () => states[0] as JobView[] }
}

async function until(condition: () => boolean) {
  for (let n = 0; n < 300; n++) {
    if (condition()) return
    await delay(10)
  }
  assert.fail('Transfer did not reach the expected state')
}

const digest = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex')
const jobPath = 'Brand/Archive/long-campaign-brief-2026-final-Accra.bin'
function fixture() {
  // Two whole slices plus a partial slice, with NULs and non-ASCII bytes.
  const data = Buffer.alloc(8 * 1024 * 1024 + 20003)
  for (let i = 0; i < data.length; i++) data[i] = (i * 31 + Math.floor(i / 503)) % 256
  const file = new File([data], jobPath.split('/').at(-1)!, {
    type: 'application/octet-stream',
    lastModified: 1700100100000,
  })
  Object.defineProperty(file, 'webkitRelativePath', { value: jobPath })
  return { file, data }
}

test('folder selection, pause, scope capture, local save and download preserve every byte', async (t) => {
  const env = environment(),
    app = mount(env)
  const { file, data } = fixture()
  app.ref.pick('folder')
  app.select('Upload folder', [file])
  app.click('Pause ' + jobPath)
  assert.equal(app.jobs()[0].status, 'paused')
  app.click('Resume ' + jobPath)
  env.props.space = 'cetech'
  env.props.parent = null
  await until(() => app.jobs()[0].status === 'done')
  const [version, path, space, parent] = env.commits[0]
  assert.equal(path, jobPath)
  assert.equal(space, 'personal')
  assert.equal(parent, 'folder-1')
  assert.equal(version.size, data.byteLength)
  assert.equal(env.tickets.size, 0)
  assert.equal(env.busy.at(-1), false)
  await env.blobs.downloadVersion(version, file.name)
  const result = env.downloads[0]
  assert.equal(result.name, file.name)
  const actual = Buffer.from(await result.blob.arrayBuffer())
  t.diagnostic('Input    ' + data.length + ' bytes, SHA-256 ' + digest(data))
  t.diagnostic('Download ' + actual.length + ' bytes, SHA-256 ' + digest(actual))
  assert.equal(actual.length, data.length)
  assert.equal(digest(actual), digest(data))
  assert.deepEqual(actual, data)
})

test('a rejected metadata commit removes its blob, and retry uses a fresh key', async () => {
  const env = environment(),
    app = mount(env)
  const commit = env.props.commit
  let rejected = ''
  env.props.commit = (v) => {
    rejected = v.src
    throw Error('Quota exceeded')
  }
  app.ref.add([new File(['content'], 'a.txt')])
  await until(() => app.jobs()[0].status === 'failed')
  assert.equal(app.jobs()[0].error!, 'Quota exceeded')
  await assert.rejects(env.blobs.getBlob(rejected), /missing/)
  env.props.commit = commit
  app.click('Retry a.txt')
  await until(() => env.commits.length === 1)
  assert.notEqual(rejected, env.commits[0][0].src)
  assert.equal(await (await env.blobs.getBlob(env.commits[0][0].src)).text(), 'content')
})

test('reload recovery rejects a different file and preserves the original version target', async () => {
  const env = environment(),
    first = mount(env)
  const input = new File(['rev b'], 'proposal.txt', { lastModified: 1234 })
  first.ref.pick('files', 'existing-id')
  first.select('Upload files', [input])
  first.click('Pause proposal.txt')
  first.unmount()
  const second = mount(env)
  assert.equal(second.jobs()[0].status, 'interrupted')
  second.click('Choose original file proposal.txt')
  second.select('Choose original file', [
    new File(['rev a'], 'proposal.txt', { lastModified: 1230 }),
  ])
  assert.match(second.jobs()[0].error!, /modification date/)
  assert.equal(env.commits.length, 0)
  second.click('Choose original file proposal.txt')
  second.select('Choose original file', [input])
  await until(() => second.jobs()[0].status === 'done')
  assert.equal(env.commits[0][4], 'existing-id')
  assert.equal(env.tickets.size, 0)
})

test('cancel during save rolls back bytes and lets the next job finish', async () => {
  const env = environment()
  let key = '',
    release: (() => void) | undefined
  const app = mount(env, {
    ...env.blobs,
    async saveBlob(src, data) {
      const saved = await env.blobs.saveBlob(src, data)
      if (!key) {
        key = src
        await new Promise<void>((resolve) => (release = resolve))
      }
      return saved
    },
  })
  app.ref.add([new File(['example'], 'cancel.txt')])
  await until(() => Boolean(release))
  app.ref.add([new File([], 'zero.txt')])
  app.click('Cancel cancel.txt')
  assert.ok(release)
  release()
  await until(() => app.jobs()[1].status === 'done')
  assert.equal(env.commits.length, 1)
  assert.equal(env.commits[0][1], 'zero.txt')
  assert.equal(env.commits[0][0].size, 0)
  await assert.rejects(env.blobs.getBlob(key), /missing/)
  assert.equal(env.tickets.size, 0)
})

test('oversized or invalid relative paths never reach the store', () => {
  const env = environment(),
    app = mount(env)
  app.ref.add([
    { name: 'large.bin', size: 200 * 1024 * 1024 + 1 },
    { name: 'x', webkitRelativePath: 'a/../x', size: 1 },
  ] as File[])
  assert.deepEqual(
    app.jobs().map((j) => j.status),
    ['rejected', 'rejected'],
  )
  assert.equal(env.commits.length, 0)
  assert.equal(env.tickets.size, 0)
})
