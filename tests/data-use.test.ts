import assert from 'node:assert/strict'
import test from 'node:test'
import { lessData, setLessData } from '../lib/dataUse'

const kept = new Map<string, string>()
function browser(saveData?: boolean) {
  kept.clear()
  Object.defineProperty(globalThis, 'window', { value: new EventTarget(), configurable: true })
  Object.defineProperty(globalThis, 'navigator', {
    value: { connection: saveData === undefined ? undefined : { saveData } },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, v),
    },
    configurable: true,
  })
}

test('less data follows the browser until the person chooses', () => {
  browser()
  assert.equal(lessData(), false)
  browser(true)
  assert.equal(lessData(), true)
  assert.equal(setLessData(false), true)
  assert.equal(lessData(), false, 'the person’s own choice wins')
  setLessData(true)
  assert.equal(lessData(), true)
})

test('a browser that refuses to remember says so', () => {
  browser()
  localStorage.setItem = () => {
    throw Error('denied')
  }
  assert.equal(setLessData(true), false)
  assert.equal(lessData(), false)
})
