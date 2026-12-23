import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanAbout, sourceLine, spoken } from '../lib/about'
import { linkItem } from '../lib/access'
import { seed, upload } from '../lib/model'
import { latest } from '../lib/types'

test('what is said about a version is trimmed, and a licence or a gift names who to credit', () => {
  assert.deepEqual(
    cleanAbout({ origin: 'ai', credit: '  ', description: ' Two\r\nlines\u0000 ' }),
    {
      origin: 'ai',
      description: 'Two\nlines',
    },
  )
  assert.deepEqual(cleanAbout({ credit: '', transcript: undefined }), {})
  assert.throws(() => cleanAbout({ origin: 'creator' }), /credit/)
  assert.throws(() => cleanAbout({ origin: 'licensed', credit: 'Ama' }), /licence/)
  assert.throws(() => cleanAbout({ transcript: 'x'.repeat(16001) }), /too long/)
})

test('a screen reader hears the description and the AI note', () => {
  assert.equal(spoken('sea.jpg'), 'sea.jpg')
  assert.equal(spoken('sea.jpg', { origin: 'ai' }), 'sea.jpg (made with AI)')
  assert.equal(
    spoken('sea.jpg', { origin: 'ai', description: 'A beach' }),
    'A beach (made with AI)',
  )
})

test('a public page shows what was said about its own version, never a newer one', () => {
  const file = seed().items.find((x) => x.publicId)!
  const v1 = { ...latest(file)!, about: { origin: 'ai' as const } }
  const said = { ...file, versions: [...file.versions.slice(0, -1), v1] }
  const v2 = { ...v1, id: 'next', src: 'next', size: 5, about: undefined }
  const [edited] = upload([said], v2, file.name, 'personal', null, file.id).items
  assert.equal(latest(edited!)!.about, undefined)
  assert.deepEqual(latest(linkItem([edited!], file.publicId!, false)!)!.about, { origin: 'ai' })
})

test('the line beside a picture names its source, credit and licence, and only what was said', () => {
  assert.equal(sourceLine(undefined), '')
  assert.equal(sourceLine({ description: 'A door' }), '')
  assert.equal(sourceLine({ origin: 'ai' }), 'Made with AI')
  assert.equal(
    sourceLine({ origin: 'licensed', credit: 'Ama', licence: 'CC BY 4.0' }),
    'Used under a licence · Credit: Ama · CC BY 4.0',
  )
})
