import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { ApiProblem, type Api, type Entry, type ServerActivity } from '../lib/api'
import { deviceStay, readSnapshot } from '../lib/blobs'
import { label, nameTeam, ownerOf } from '../lib/model'
import {
  activityOf,
  forgetWorkspace,
  itemOf,
  loadWorkspace,
  rememberWorkspace,
  roleIn,
  sessionIn,
  teamClosed,
  teamIn,
  type RemoteSession,
} from '../lib/remote'

const saved = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  },
})

const ama = { id: 'p-ama', name: 'Ama' }
const kojo = { id: 'p-kojo', name: 'Kojo' }
const plan = {
  id: 'f1',
  versionId: 'v2',
  kind: 'file',
  parentId: null,
  name: 'plan.txt',
  bytes: 2,
  updatedAt: '2026-12-01T00:00:00Z',
  addedBy: ama,
  versionBy: kojo,
} as Entry
let asked: string[] = []
const session = (): RemoteSession => ({
  scope: 'mine',
  home: 'mine',
  space: 'personal',
  team: { scope: 'ours', name: 'CETECH', role: 'editor' },
  me: kojo.id,
  name: 'Kojo',
  operator: false,
  accountId: 'kojo',
  mode: 'dev',
  stay: deviceStay(),
  api: {
    list: async (scope: string, o: { view: string }) => {
      asked.push(scope)
      return scope === 'ours' && o.view === 'all' ? [plan] : []
    },
    shared: async () => {
      asked.push('shared')
      return []
    },
    collections: async () => [],
    requests: async () => [],
    threads: async () => [],
    activity: async () => [],
  } as unknown as Api,
})
beforeEach(async () => {
  asked = []
  await forgetWorkspace()
})

test('the team’s workspace comes from the organization scope only', () => {
  assert.equal(teamIn([{ id: 'a', label: 'Kojo', kind: 'personal', role: 'owner' }]), undefined)
  assert.deepEqual(
    teamIn([
      { id: 'a', label: 'Kojo', kind: 'personal', role: 'owner' },
      { id: 'b', label: 'CETECH', kind: 'organization', role: 'viewer' },
    ]),
    { scope: 'b', name: 'CETECH', role: 'viewer' },
  )
})

test('switching opens the other scope, and a person without a team stays in their own', () => {
  const s = session()
  const team = sessionIn(s, 'cetech')
  assert.deepEqual([team.space, team.scope, roleIn(team)], ['cetech', 'ours', 'editor'])
  const back = sessionIn(team, 'personal')
  assert.deepEqual([back.space, back.scope, roleIn(back)], ['personal', 'mine', 'owner'])
  const alone = sessionIn({ ...s, team: undefined }, 'cetech')
  assert.deepEqual([alone.space, alone.scope], ['personal', 'mine'])
})

test('team files belong to the team and say who added them', () => {
  nameTeam('CETECH')
  const s = sessionIn(session(), 'cetech')
  const x = itemOf(plan, undefined, s)
  assert.equal(x.space, 'cetech')
  assert.equal(ownerOf(x), 'CETECH · added by Ama')
  assert.equal(x.versions[0]!.by, 'You', 'the current version is this person’s')
  const theirs = itemOf(plan, undefined, { ...s, me: 'someone else' })
  assert.equal(theirs.versions[0]!.by, 'Kojo')
  assert.equal(label('cetech'), 'CETECH')
})

test('a team’s files leave no copies or lists on the device', async () => {
  const pins = JSON.stringify({ other: { src: 'api:other/v1' } })
  saved.set('donloft.offline', pins)
  const s = sessionIn(session(), 'cetech')
  const { items } = await loadWorkspace(s, new Map())
  await rememberWorkspace(s, items)
  assert.deepEqual(
    items.map((x) => x.name),
    ['plan.txt'],
  )
  assert.ok(!asked.includes('mine') && !asked.includes('shared'), 'personal files are not read')
  assert.equal(saved.get('donloft.offline'), pins, 'offline copies of personal files stay')
  assert.equal(await readSnapshot(), undefined)
})

test('a closed team is told apart from a server that is down', () => {
  assert.ok(teamClosed(new ApiProblem(404, 'not_found', '')))
  assert.ok(teamClosed(new ApiProblem(403, 'team_sign_in', '')))
  assert.ok(teamClosed(new ApiProblem(503, 'team_unconfirmed', '')))
  assert.ok(!teamClosed(new ApiProblem(503, 'error', '')))
  assert.ok(!teamClosed(new TypeError('Failed to fetch')))
})

test('team history says who joined, changed and left', () => {
  const line = (action: string, by: string, detail = {}) =>
    activityOf(
      {
        id: '1',
        at: '2026-12-01T00:00:00Z',
        action,
        by,
        itemName: 'Kojo',
        detail,
      } as ServerActivity,
      'cetech',
    ).message
  assert.equal(line('member.joined', 'Kojo'), 'Kojo joined the workspace')
  assert.equal(line('member.left', 'Kojo'), 'Kojo left the workspace')
  assert.equal(line('member.left', 'you'), 'Removed Kojo from the workspace')
  assert.equal(line('member.left', 'Ama'), 'Ama removed Kojo from the workspace')
  assert.equal(line('member.changed', 'you', { access: 'editor' }), 'Gave Kojo editing access')
  assert.equal(line('department.created', 'you'), 'Made Kojo a department')
  assert.equal(line('department.opened', 'Ama'), 'Ama opened Kojo to the whole team')
})

test('a file read again after its virus check is no longer held by its older history', () => {
  const entry = { ...plan, safety: 'clean' as const }
  const at = plan.updatedAt
  const old = {
    id: plan.versionId!,
    fileId: plan.id,
    number: 1,
    bytes: 1,
    sha256: '',
    mediaType: 'text/plain',
  }
  const history = [{ ...old, createdAt: at, safety: 'pending' as const }]
  assert.equal(itemOf(entry, history).versions[0]!.held, undefined)
  assert.equal(itemOf({ ...entry, safety: 'blocked' }, history).versions[0]!.held, 'blocked')
  assert.equal(itemOf({ ...entry, safety: 'pending' }).versions[0]!.held, 'checking')
})
