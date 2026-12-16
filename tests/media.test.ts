import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceTrial, fitImage, mediaRows, type MediaRow } from '../lib/media'
import { seed } from '../lib/model'

test('Media searches intersect tags, names, app uses and dates without exposing incoming files or trash', () => {
  const rows: MediaRow[] = seed()
    .items.filter((x) => x.space === 'personal')
    .map((file) => ({
      file,
      linked: file.name === 'Coastline.jpg',
      published: !!file.publicId,
      shared: false,
      keywords: file.name === 'Coastline.jpg' ? ['Matlao'] : [],
    }))
  const file = rows.find((r) => r.linked)!
  rows.push({ ...file, file: { ...file.file, trash: 500 } })
  const found = mediaRows(rows, 'MATLAO ocean', 'Images', 'In apps', 'Newest')
  assert.deepEqual(found, [file])
  assert.deepEqual(mediaRows(rows, 'location scouting', 'Images', 'All usage', 'Name'), [])
  assert.deepEqual(mediaRows(rows, 'matlao', 'Images', 'No active uses', 'Oldest'), [])
  assert.deepEqual(mediaRows(rows, '', 'Video', 'Published', 'Oldest'), [])
  const original = rows.slice()
  const timeline = mediaRows(rows, 'travel', 'All media', 'All usage', 'Oldest')
  assert.equal(timeline.length, 2)
  assert.ok(timeline[0].file.date < timeline[1].file.date)
  assert.deepEqual(rows, original)
})
test('Rendition keeps aspect ratio, handles portrait, and never enlarges the original', () => {
  assert.deepEqual(fitImage(3000, 4000, 720), { width: 540, height: 720 })
  assert.deepEqual(fitImage(90, 30, 320), { width: 90, height: 30 })
  assert.deepEqual(fitImage(16000, 1, 320), { width: 320, height: 1 })
  assert.throws(() => fitImage(0, 10, 320))
})
test('Media trial can retry an interruption but never reactivates from a late completion', () => {
  const next = advanceTrial('Processing', 'interrupt')
  assert.equal(next, 'Interrupted')
  assert.equal(advanceTrial(advanceTrial(next, 'start'), 'complete'), 'Ready')
  assert.equal(advanceTrial(advanceTrial('Processing', 'withdraw'), 'complete'), 'Withdrawn')
  assert.equal(advanceTrial('Withdrawn', 'start'), 'Withdrawn')
})
