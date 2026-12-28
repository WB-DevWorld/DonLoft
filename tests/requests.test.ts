import { test } from 'node:test'
import assert from 'node:assert/strict'
import { IDBFactory } from 'fake-indexeddb'
import { lifecycle } from '../lib/model'
import {
  createRequest,
  closeRequest,
  activeRequest,
  reconcileRequests,
  receiveFiles,
  validateSubmission,
  requestLimit,
} from '../lib/requests'
import { getBlob } from '../lib/blobs'
import { type Model } from '../lib/types'
Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory() })
const fresh = () => ({ ...createRequest([], [], 'cetech', 'Client photos', 7), events: [] })
const txt = () => new File(['Hello!'], 'notes.txt', { type: 'text/plain' })

test('an upload request expires, closes independently and stays closed after folder recovery', () => {
  const model = fresh(),
    r = model.requests[0],
    token = r.token!
  assert.equal(activeRequest(model, token, r.expires - 1), r)
  assert.equal(activeRequest(model, token, r.expires), undefined)
  assert.equal(activeRequest(model, ''), undefined)
  assert.equal(closeRequest(model.requests, 'personal', r.id)[0].token, token)
  assert.equal(
    activeRequest({ ...model, requests: closeRequest(model.requests, r.space, r.id) }, token),
    undefined,
  )
  const gone = lifecycle(model.items, r.space, [r.folderId], 'trash')
  const restored = lifecycle(gone, r.space, [r.folderId], 'restore')
  assert.equal(activeRequest({ ...model, items: gone }, token), undefined)
  assert.equal(
    activeRequest(
      { events: [], items: restored, requests: reconcileRequests(gone, model.requests) },
      token,
    ),
    undefined,
  )
  assert.throws(() => createRequest([], [], 'personal', '../invalid', 1))
  assert.throws(() => createRequest([], [], 'personal', 'brief', -1))
})
test('request writes only to its own private folder, protects original names and saves both bodies', async () => {
  const model = fresh(),
    r = model.requests[0]
  let committed: Model = model
  await receiveFiles(model, r.token!, [txt(), txt()], (items, requests, _msg, space) => {
    assert.equal(space, 'cetech')
    committed = { items, requests, events: [] }
    return true
  })
  assert.equal(committed.requests?.[0].received, 2)
  const files = committed.items.filter((x) => x.parent === r.folderId)
  assert.deepEqual(
    files.map((x) => x.name),
    ['notes.txt', 'notes (1).txt'],
  )
  for (const file of files) {
    assert.equal(file.space, r.space)
    assert.equal(file.publicId, undefined)
    assert.equal(file.link, undefined)
    assert.equal(await (await getBlob(file.versions[0].src)).text(), 'Hello!')
  }
})
test('invalid or oversized drops are rejected before writing', () => {
  assert.throws(() => validateSubmission([new File(['test'], 'bad.svg')]))
  assert.throws(() => validateSubmission([new File(['test'], 'x.png', { type: 'text/html' })]))
  assert.throws(() => validateSubmission([new File(['test'], '../bad.txt')]))
  assert.throws(() => validateSubmission([new File([], 'empty.txt')]))
  assert.throws(() => validateSubmission([{ size: requestLimit + 1 } as File]), /25 MB/)
  assert.throws(() => validateSubmission(Array.from({ length: 11 }, txt)))
})
test('failed or superseded request commit rolls back staged bytes', async () => {
  const model = fresh(),
    token = model.requests[0].token!
  let staged: string[] = []
  await assert.rejects(
    receiveFiles(model, token, [txt(), txt()], (items) => {
      staged = items.flatMap((x) => x.versions.map((v) => v.src))
      return false
    }),
    /changed/,
  )
  assert.equal(staged.length, 2)
  for (const src of staged) await assert.rejects(getBlob(src), /missing/)
  await assert.rejects(
    receiveFiles(model, 'unknown', [txt()], () => true),
    /closed/,
  )
  const stop = new AbortController()
  stop.abort()
  await assert.rejects(
    receiveFiles(model, token, [txt()], () => true, stop.signal),
    { name: 'AbortError' },
  )
})

test('a real request says before sending what it does not take', () => {
  const takes = { types: ['docx', 'zip', 'heic'], bytes: 5 * 1024 ** 3, files: 2 }
  const file = (name: string, size = 10) => ({ name, size, type: 'anything/else' }) as File
  validateSubmission([file('IMG_1.HEIC', 40 * 1024 ** 2), file('all.zip', takes.bytes)], takes)
  assert.throws(() => validateSubmission([file('a.zip', takes.bytes + 1)], takes), /up to 5 GB/)
  assert.throws(() => validateSubmission([file('cv.doc')], takes), /Save cv.doc as .docx or PDF/)
  for (const name of ['a.exe', 'zip'])
    assert.throws(() => validateSubmission([file(name)], takes), /cannot be sent here/)
  assert.throws(() => validateSubmission([file('a.zip', 0)], takes), /is empty/)
  assert.throws(
    () =>
      validateSubmission(
        [1, 2, 3].map((n) => file(n + '.zip')),
        takes,
      ),
    /up to 2 files/,
  )
})
