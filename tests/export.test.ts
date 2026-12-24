import { handoffPatch } from '../lib/usage'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { IDBFactory } from 'fake-indexeddb'
import { unzipSync, strFromU8 } from 'fflate'
import { saveBlob, setRemoteBlobs } from '../lib/blobs'
import { exportLimit, workspaceExport } from '../lib/export'
import { exportItems } from '../lib/remote'
import type { Api, ExportEntry } from '../lib/api'
import type { Item, Version } from '../lib/types'

Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory() })

const first: Version = {
  id: 'rev1',
  src: 'private-blob-key',
  mime: 'text/plain; charset=utf-8',
  size: 3,
  date: 1,
  by: 'owner@example.com',
}
const latest: Version = { ...first, id: 'rev2', src: 'latest-blob-key', size: 4, date: 2 }
const folder: Item = {
  space: 'personal',
  id: 'folder1',
  name: 'Final proofs',
  date: 1,
  parent: null,
  folder: true,
  versions: [],
}
const file: Item = {
  ...folder,
  folder: false,
  id: 'file1',
  parent: folder.id,
  name: 'Accra • Lagos.txt',
  date: 2,
  tags: ['campaign'],
  versions: [first, latest],
  star: true,
  grants: [{ email: 'reviewer@example.com', role: 'Editor' }],
  publicId: 'publication-secret',
  link: 'review-secret',
  note: 'do not export this note',
  apps: ['other-app'],
}

test('portable download contains every owned revision, exact bytes, digests and no account or link metadata', async () => {
  await saveBlob(first.src, new Blob(['old']))
  await saveBlob(latest.src, new Blob(['live']))
  const incoming = { ...file, id: 'foreign', name: 'incoming.txt', from: 'Somebody' }
  const corporate = { ...file, id: 'company', name: 'cowork.txt', space: 'cetech' as const }
  const deleted = { ...file, id: 'deleted', name: 'old.txt', trash: 2 }
  const items = [file, folder, deleted, incoming, corporate]
  const plan = workspaceExport(items, 'personal')
  assert.deepEqual(plan.parts, [{ bytes: 7, versions: 2 }])
  const changes: number[] = []
  const zip = await plan.archive(1, { progress: (n) => changes.push(n) })
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()))
  assert.deepEqual(changes, [0, 1, 2])
  const path = 'Files/Final proofs/Accra • Lagos.txt'
  const older = 'Versions/v1/' + path
  assert.deepEqual(
    Object.keys(files).sort(),
    ['manifest.json', 'Files/Final proofs/', path, older].sort(),
  )
  const raw = strFromU8(files['manifest.json'])
  const manifest = JSON.parse(raw)
  assert.deepEqual(
    manifest.entries,
    plan.catalogue.entries.map((x) => JSON.parse(JSON.stringify(x))),
  )
  assert.equal(manifest.entries[0].parentId, folder.id)
  assert.equal(manifest.entries[0].tags[0], 'campaign')
  assert.equal(manifest.entries[0].versions[1].current, true)
  assert.doesNotMatch(raw, /blob-key|secret|@example|incoming|cowork|old\.txt|other-app|this note/)
  for (const [name, content] of [
    [older, 'old'],
    [path, 'live'],
  ]) {
    assert.equal(strFromU8(files[name]), content)
    assert.equal(manifest.sha256[name], createHash('sha256').update(content).digest('hex'))
  }
  const trash = workspaceExport(items, 'personal', true)
  const expanded = unzipSync(new Uint8Array(await (await trash.archive()).arrayBuffer()))
  assert.equal(strFromU8(expanded['Trash/old.txt']), 'live')
  assert.equal(strFromU8(expanded['Versions/v1/Trash/old.txt']), 'old')
  assert.equal(
    trash.catalogue.entries.find((x) => x.id === 'deleted')?.trashedAt,
    new Date(2).toISOString(),
  )
})

test('portable archives keep original names in the manifest but assign safe, unique paths', async () => {
  const names = [
    'A?:B',
    'a**B',
    'NUL.txt',
    'prototype',
    '.. .',
    'x'.repeat(240) + '.pdf',
    '€'.repeat(254),
  ]
  const items = names.map((name, i) => ({ ...folder, id: String(i), name }))
  const plan = workspaceExport(items, 'personal')
  const paths = plan.catalogue.entries.map((x) => x.path)
  assert.deepEqual(
    plan.catalogue.entries.map((x) => x.name),
    names,
  )
  assert.equal(new Set(paths.map((x) => x.toLowerCase())).size, names.length)
  for (const path of paths) {
    assert.ok(Buffer.byteLength(path) < 220)
    assert.doesNotMatch(path, /[:*?"<>|]|[. ]$|\/NUL\.txt$|\/prototype$/)
  }
  const archive = unzipSync(new Uint8Array(await (await plan.archive()).arrayBuffer()))
  for (const path of paths) assert.ok(archive[path + '/'])
  assert.throws(() => workspaceExport([{ ...folder, name: '../sibling' }], 'personal'))
  assert.throws(() => workspaceExport([{ ...folder, parent: folder.id }], 'personal'), /circular/)
  assert.throws(() => workspaceExport([file], 'personal'), /parent folder/)
})

test('a large workspace splits at version boundaries without reading any other part', async () => {
  const huge = { ...first, size: exportLimit, src: 'unneeded-large-version' }
  const tiny = { ...latest, src: 'available-small-version' }
  await saveBlob(tiny.src, new Blob(['live']))
  const plan = workspaceExport([folder, { ...file, versions: [huge, tiny] }], 'personal')
  assert.deepEqual(plan.parts, [
    { bytes: exportLimit, versions: 1 },
    { bytes: 4, versions: 1 },
  ])
  const chunk = unzipSync(new Uint8Array(await (await plan.archive(2)).arrayBuffer()))
  const manifest = JSON.parse(strFromU8(chunk['manifest.json']))
  assert.equal(manifest.part, 2)
  assert.equal(manifest.partCount, 2)
  const [a, b] = manifest.entries[1].versions
  assert.equal(a.part, 1)
  assert.equal(b.part, 2)
  assert.ok(!chunk[a.path])
  assert.equal(strFromU8(chunk[b.path]), 'live')
  await assert.rejects(plan.archive(3), /No files/)
  await assert.rejects(plan.archive(1), /missing/)
})

test('empty scopes, missing files, invalid sources, bad sizes and cancellations never produce a partial ZIP', async () => {
  await assert.rejects(workspaceExport([folder, file], 'cetech').archive(), /No files/)
  const build = (v: Version) => workspaceExport([folder, { ...file, versions: [v] }], 'personal')
  assert.throws(() => build({ ...first, src: '//example.test/data' }), /unknown sample/)
  assert.throws(() => build({ ...first, size: -1 }), /invalid size/)
  assert.throws(() => build({ ...first, size: exportLimit + 1 }), /200 MB/)
  await assert.rejects(build({ ...first, src: 'missing' }).archive(), /missing/)
  await saveBlob('wrong-size', new Blob(['wrong']))
  await assert.rejects(build({ ...first, src: 'wrong-size' }).archive(), /unexpected size/)
  const stop = new AbortController()
  stop.abort()
  await assert.rejects(build(first).archive(1, { signal: stop.signal }), { name: 'AbortError' })
})

test('optional migration policy maps roles and pinned uses without granting access or serializing URL tokens', async () => {
  await saveBlob(first.src, new Blob(['old']))
  await saveBlob(latest.src, new Blob(['live']))
  const now = Date.now()
  const use = handoffPatch({ ...file, apps: [] }, 'Matlao', 'Winter launch', 7, now)
  const record = {
    ...file,
    ...use,
    publishedVersion: first.id,
    expires: now + 20000,
    reviewVersion: first.id,
    reviewMode: 'pinned' as const,
  }
  const a = {
    ...record,
    ...handoffPatch(record, 'Matlao', 'https://x.invalid/#review/secret', 1, now),
  }
  const regular = workspaceExport([folder, a], 'personal')
  assert.doesNotMatch(JSON.stringify(regular.catalogue), /Winter launch|Matlao|@example|secret/)
  const plan = workspaceExport([folder, a], 'personal', false, true)
  const details = plan.catalogue.entries[1].policy!
  assert.equal(details.grants[0].role, 'Editor')
  assert.equal(details.grants[0].email, 'reviewer@example.com')
  assert.equal(details.review?.currentVersionId, first.id)
  assert.equal(details.publication?.currentVersionId, first.id)
  assert.equal(details.appUses[0].target, 'Winter launch')
  assert.equal(details.appUses[0].versionId, latest.id)
  assert.equal(details.appUses[1].target, 'Redacted')
  assert.ok(plan.catalogue.policyReport?.omissions.length)
  const files = unzipSync(new Uint8Array(await (await plan.archive()).arrayBuffer()))
  const manifest = strFromU8(files['manifest.json'])
  assert.equal(JSON.parse(manifest).entries[1].policy.appUses[0].app, 'Matlao')
  assert.doesNotMatch(manifest, /secret|x\.invalid|this note|blob-key|owner@example.com/)
  assert.doesNotMatch(
    JSON.stringify(workspaceExport([folder, { ...a, trash: 1 }], 'personal', true, true).catalogue),
    /Matlao|@example/,
  )
})

test('a connected export has earlier versions and trashed folders, and checks what arrives', async () => {
  const sum = (text: string) => createHash('sha256').update(text).digest('hex')
  const at = '2026-12-01T00:00:00Z'
  const version = (id: string, fileId: string) => ({
    id,
    fileId,
    number: 1,
    bytes: 3,
    sha256: sum(id + '!'),
    mediaType: 'text/plain',
    createdAt: at,
  })
  const base = { parentId: null, revision: 1, state: 'ready', updatedAt: at, actions: [] }
  const list = [
    { ...base, id: 'f', name: 'Old', kind: 'folder', trashedAt: at, versions: [] },
    { ...base, id: 'a', parentId: 'f', name: 'in.txt', kind: 'file', trashedAt: at },
    { ...base, id: 'b', name: 'live.txt', kind: 'file', versionId: 'v3' },
  ] as unknown as ExportEntry[]
  Object.assign(list[1], { versionId: 'v1', versions: [version('v1', 'a')] })
  list[2].versions = [version('v2', 'b'), version('v3', 'b')]
  const items = await exportItems({
    scope: 's',
    api: { exportList: async () => list } as never as Api,
  })
  setRemoteBlobs(async (src) => new Blob([src.slice(7) + '!']))
  const zip = await workspaceExport(items, 'personal', true).archive()
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()))
  assert.deepEqual(
    Object.keys(files).sort(),
    [
      'Files/live.txt',
      'Trash/Old/',
      'Trash/Old/in.txt',
      'Versions/v1/Files/live.txt',
      'manifest.json',
    ].sort(),
  )
  assert.equal(strFromU8(files['Versions/v1/Files/live.txt']), 'v2!')
  assert.equal(strFromU8(files['Files/live.txt']), 'v3!')
  setRemoteBlobs(async () => new Blob(['bad']))
  await assert.rejects(workspaceExport(items, 'personal').archive(), /damaged/)
})

test('a file over the part size gets a part to itself when the server has its checksum', async () => {
  const size = exportLimit + 1
  const bytes = new Uint8Array(size)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const big = { ...first, src: 'export:big', size, sha256 }
  const small = { ...latest, src: 'export:small' }
  const plan = workspaceExport([folder, { ...file, versions: [big, small] }], 'personal')
  assert.deepEqual(plan.parts, [
    { bytes: size, versions: 1 },
    { bytes: 4, versions: 1 },
  ])
  setRemoteBlobs(async () => new Blob([bytes]))
  const zip = await plan.archive(1)
  assert.ok(zip.size > size)
  const tail = strFromU8(new Uint8Array(await zip.slice(size).arrayBuffer()), true)
  assert.ok(tail.includes(sha256))
  // Its contents are checked too, not only its length.
  bytes[size - 1] = 1
  setRemoteBlobs(async () => new Blob([bytes]))
  await assert.rejects(plan.archive(1), /arrived damaged/)
})

test('a version that is being checked or blocked is listed as left out, and the rest is exported', async () => {
  const blocked = { ...latest, id: 'rev3', src: 'export:never-read', held: 'blocked' as const }
  const plan = workspaceExport([folder, { ...file, versions: [first, blocked] }], 'personal')
  assert.equal(plan.leftOut, 1)
  assert.deepEqual(plan.parts, [{ bytes: 3, versions: 1 }])
  const files = unzipSync(new Uint8Array(await (await plan.archive()).arrayBuffer()))
  const listed = JSON.parse(strFromU8(files['manifest.json'])).entries.find(
    (e: { kind: string }) => e.kind === 'file',
  )
  assert.equal(listed.versions[1].leftOut, 'blocked')
  assert.equal(listed.versions[1].path, undefined)
})
