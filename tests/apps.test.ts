import assert from 'node:assert/strict'
import test from 'node:test'
import {
  accessLobbyId,
  appState,
  fitsPick,
  handoffAppWords,
  handoffWords,
  pickReturn,
} from '../lib/apps'
import type { Handoff } from '../lib/api'

const id = '7b68bd90-040e-46b1-9411-686aa8fffe76'

test('finds the app’s ID in what people paste', () => {
  for (const text of [
    id,
    ` ${id.toUpperCase()} `,
    'machine-' + id,
    `https://staging.accesslobby.com/apps/manage/agents/${id}/?saved=1#key`,
  ])
    assert.equal(accessLobbyId(text), id)
  for (const text of ['', 'Tool Tracker', id.slice(1), id + '0', id + '/edit'])
    assert.equal(accessLobbyId(text), null)
})

test('says what an app’s owner has to know', () => {
  const now = Date.parse('2026-12-24T00:00:00Z')
  const on = { state: 'on' as const, lastSeenAt: '2026-12-23T00:00:00Z', access: 'write' as const }
  assert.equal(appState({ state: 'on' }, now).label, 'Waiting for the app')
  assert.equal(appState({ ...on, state: 'off' }, now).label, 'Switched off')
  assert.deepEqual(appState({ ...on, identityEndsAt: '2027-12-01T00:00:00Z' }, now), {
    label: 'Connected',
    note: '',
    tone: 'good',
  })
  assert.match(appState({ ...on, access: 'read' }, now).note, /read files, not store/)
  assert.match(appState({ ...on, identityEndsAt: '2026-12-25T00:00:00Z' }, now).note, /in 1 day\./)
  assert.equal(
    appState({ ...on, identityEndsAt: '2026-12-23T00:00:00Z' }, now).label,
    'Registration ended',
  )
})

test('only an app that has signed in is called connected', () => {
  const states = ['ready', 'waiting', 'off', 'ended'] as const
  assert.deepEqual(
    states.filter((state) => handoffAppWords({ state }).label === 'Connected'),
    ['ready'],
  )
})

test('says what became of a file given to an app', () => {
  const given = {
    app: { id, name: 'Tool Tracker', state: 'ready' },
    state: 'active',
    expiresAt: '2026-12-31T00:00:00Z',
  } as Handoff
  const fetchedAt = '2026-12-25T00:00:00Z'
  assert.match(handoffWords(given), /^Not downloaded yet · Until /)
  assert.match(handoffWords({ ...given, fetchedAt }), /^Downloaded .* · Until /)
  assert.match(
    handoffWords({ ...given, app: { ...given.app, state: 'off' } }),
    /^Not downloaded yet · On hold: switched off$/,
  )
  assert.match(handoffWords({ ...given, state: 'expired' }), /^Not downloaded · Ended /)
  assert.match(
    handoffWords({ ...given, state: 'ended', fetchedAt, endedAt: fetchedAt }),
    /^Downloaded .* · Stopped /,
  )
})

test('goes back to the app’s own address with the answer, and offers only what it takes', () => {
  const back = new URL(
    pickReturn('https://app.example/done?x=1&donloft_result=given#top', 'p1', 'cancelled'),
  )
  assert.equal(back.origin + back.pathname + back.hash, 'https://app.example/done#top')
  assert.deepEqual(Object.fromEntries(back.searchParams), {
    x: '1',
    donloft_result: 'cancelled',
    donloft_pick: 'p1',
  })
  assert.ok(fitsPick([], ''))
  assert.ok(fitsPick(['image/*', 'application/pdf'], 'application/pdf; charset=x'))
  assert.ok(fitsPick(['image/*'], 'image/png'))
  assert.ok(!fitsPick(['image/*'], 'imagery/png'))
})
