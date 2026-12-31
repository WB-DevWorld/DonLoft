import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiProblem, type Entry, type Media } from '../lib/api'
import { isNoSize, ownPicture, pictureWidth, whenMade } from '../lib/pictures'

const at = { scope: 's', fileId: 'f', versionId: 'v2' }
const url = (n: number) => `/v1/r/w${n}`
const ready: Media = {
  state: 'ready',
  variants: [360, 720, 1600].map((width) => ({
    name: 'w' + width,
    mediaType: 'image/webp',
    width,
    height: width,
    bytes: width,
    url: url(width),
  })),
}
/** A server that gives these answers about the item, one after the other. */
function server(answers: Partial<Entry>[], sizes = (_url: string) => true) {
  const read: string[] = []
  let asked = 0
  return {
    read,
    asked: () => asked,
    item: async () =>
      ({ versionId: 'v2', ...answers[Math.min(asked++, answers.length - 1)] }) as Entry,
    rendition: async (u: string) => {
      read.push(u)
      if (!sizes(u)) throw new ApiProblem(404, 'not_found', 'No')
      return new Blob([u])
    },
  }
}
const now = async () => {}

test('a place gets a size that fits it, and the smallest with less data', () => {
  assert.equal(pictureWidth(40, 3, false), 360)
  assert.equal(pictureWidth(250, 1, false), 360)
  assert.equal(pictureWidth(190, 3, false), 360)
  assert.equal(pictureWidth(250, 2, false), 720)
  assert.equal(pictureWidth(900, 2, false), 1080)
  assert.equal(pictureWidth(900, 2, true), 360)
})

test('sizes in the list need one request, for the size that fits', async () => {
  const s = server([])
  await ownPicture(s, at, 720, ready, now)
  assert.deepEqual([s.read, s.asked()], [[url(720)], 0])
})

test('a new photo is looked at again until its sizes are made', async () => {
  const s = server([{ media: { state: 'pending' } }, { media: ready }])
  await ownPicture(s, at, 360, { state: 'pending' }, now)
  assert.deepEqual([s.read, s.asked()], [[url(360)], 2])
})

test('looking stops: with sizes that never come, and after signing out', async () => {
  const s = server([{ media: { state: 'pending' } }])
  await assert.rejects(ownPicture(s, at, 360, undefined, now), /Still being made/)
  assert.ok(s.asked() < 10)
  const out = server([])
  const ended = async () => {
    throw Error('signed out')
  }
  await assert.rejects(ownPicture(out, at, 360, { state: 'pending' }, ended), /signed out/)
  assert.equal(out.asked(), 0)
})

test('a file without sizes says so, and an earlier version is asked for by name', async () => {
  await assert.rejects(ownPicture(server([]), at, 360, { state: 'none' }, now), isNoSize)
  const s = server([{ versionId: 'v3', media: ready }])
  await ownPicture(s, at, 360, undefined, now)
  assert.deepEqual(s.read, ['/v1/scopes/s/items/f/versions/v2/renditions/w360'])
  const bare = server([{ versionId: 'v3' }], () => false)
  await assert.rejects(ownPicture(bare, at, 360, undefined, now), isNoSize)
})

test('only "still being made" is worth asking again', async () => {
  let n = 0
  const ask = (code: string) => async () => {
    if (++n < 3) throw new ApiProblem(503, code, '')
    return new Blob(['x'])
  }
  assert.equal(await (await whenMade(ask('preview_pending'), now)).text(), 'x')
  n = 0
  await assert.rejects(whenMade(ask('link_unavailable'), now))
  assert.equal(n, 1)
})
