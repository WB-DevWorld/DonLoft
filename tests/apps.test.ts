import assert from 'node:assert/strict'
import test from 'node:test'
import { accessLobbyId, appState, handoffAppWords, handoffWords } from '../lib/apps'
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
