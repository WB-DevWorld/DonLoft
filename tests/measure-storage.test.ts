import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { parseInventory } from '../lib/profit'
import { plans } from '../lib/prices'
import {
  childEnvironment,
  inventoryPlans,
  measure,
  parseArgs,
  parseSize,
} from '../scripts/measure-storage.mjs'

const instant = new Date('2026-12-16T17:09:15.000Z')
const sample = JSON.stringify({
  count: 5,
  bytes: 3000000,
  sizeless: 0,
  fs: 'secret:bucket/private',
})
const remote = 'office:sample-zone/customer_a/2026.12'
const args = (plan: string, path = remote) => ['--plan', plan, '--remote', path]

test('inventory recognizes all 21 plans and 20 vendors via configured profiles', () => {
  assert.deepEqual([...inventoryPlans].sort(), plans.map((p) => p.id).sort())
  const mappings = {
    s3: [
      'ovh',
      'r2',
      'ia',
      'e2',
      'hetzner',
      'wasabi',
      'spaces',
      'scaleway',
      'aws',
      'ibm',
      'alibaba',
      'akamai',
      'vultr',
      'ionos',
      'tigris',
      'bunny',
    ],
    azureblob: ['azure'],
    'google cloud storage': ['gcs'],
    oracleobjectstorage: ['oci'],
    storj: ['storj'],
    b2: ['b2'],
  }
  assert.deepEqual([...inventoryPlans].sort(), Object.values(mappings).flat().sort())
  for (const [backend, plans] of Object.entries(mappings)) {
    for (const id of plans) {
      const calls: string[][] = []
      const out = measure(args(id), (argv: string[]) => {
        calls.push(argv)
        return calls.length === 1
          ? 'sandbox:  local\r\noffice:  ' + backend + '  sample\r\n'
          : sample
      })
      assert.equal(out.plan, id)
      assert.deepEqual(parseInventory(JSON.parse(JSON.stringify(out))), out)
      assert.ok(Number.isFinite(Date.parse(out.measuredAt)))
      assert.deepEqual(calls, [
        ['listremotes', '--long'],
        ['size', '--json', '--dry-run', '--checkers=4', '--retries=1', remote],
      ])
    }
  }
})

test('strict projection includes no paths, filenames or provider response fields', () => {
  assert.deepEqual(parseSize(sample, 'ia', instant), {
    schema: 'donloft.inventory.1',
    plan: 'ia',
    bytes: 3000000,
    objects: 5,
    measuredAt: instant.toISOString(),
  })
  assert.equal(parseSize('{"bytes":0,"count":5,"sizeless":0}', 'e2').bytes, 0)
  assert.equal(parseSize('{"bytes":0,"count":0,"sizeless":0}', 'gcs').objects, 0)
})

test('empty scope, traversal, local paths, inline credentials and extra arguments fail before execution', () => {
  for (const path of [
    'a:bucket',
    'C:/file',
    ':s3:bucket',
    'office,env_auth=true:bucket',
    'office:bucket:subdir',
    '--config',
    './files',
    'office:',
    'office:/',
    'office:../data',
    'office:bucket/../data',
    'office:bucket/.',
    'office:bucket//sub',
    'office:bucket/',
    'office:bucket/*',
    'office:bucket?key=secret',
    'office:bucket;echo',
    'office:bucket/secret\n',
    'office:bucket/' + 'x'.repeat(1024),
  ]) {
    let calls = 0
    assert.throws(
      () =>
        measure(args('b2', path), () => {
          calls++
          return sample
        }),
      /Usage/,
    )
    assert.equal(calls, 0)
  }
  assert.throws(() => parseArgs(args('constructor')), /Usage/)
  assert.throws(() => parseArgs([...args('b2'), '--dump', 'auth']), /Usage/)
  assert.throws(() => parseArgs(['--remote', remote, '--plan', 'b2']), /Usage/)
})

test('missing and mismatched profile types block sizing', () => {
  for (const list of [
    '',
    'office: local',
    'office: s3name',
    'office: crypt',
    'office: s3\noffice: s3',
    'other: s3',
    'office: azureblob',
  ]) {
    let calls = 0
    assert.throws(
      () =>
        measure(args('aws'), () => {
          calls++
          return list
        }),
      /profile/,
    )
    assert.equal(calls, 1)
  }
})

test('rejects partial, unknown, malformed, impossible and unsafe quantities', () => {
  for (const raw of [
    '',
    'null',
    'PRIVATE',
    '[]',
    '{"count":1,"bytes":9}',
    ...[
      { bytes: -1 },
      { bytes: 1.25 },
      { bytes: Number.MAX_SAFE_INTEGER + 1 },
      { count: 0 },
      { count: -1 },
      { count: '3' },
      { sizeless: 1 },
      { sizeless: '0' },
    ].map((p) => JSON.stringify({ bytes: 2, count: 3, sizeless: 0, ...p })),
  ]) {
    assert.throws(() => parseSize(raw, 'r2'), /storage/)
  }
})

test('the operator command strips environment overrides and redacts invalid command arguments', () => {
  assert.deepEqual(
    childEnvironment({
      PATH: '/bin',
      RCLONE_LOG_FILE: 'x',
      RCLONE_CONFIG: '/test',
      RCLONE_FILTER: '*',
      RCLONE_CONFIG_PASS: 'sample',
      rclone_config_name_type: 'local',
    }),
    { PATH: '/bin', RCLONE_CONFIG: '/test', RCLONE_CONFIG_PASS: 'sample' },
  )
  const result = spawnSync(
    process.execPath,
    ['scripts/measure-storage.mjs', ...args('aws', 'office:bucket?key=PRIVATE')],
    { encoding: 'utf8' },
  )
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Usage/)
  assert.ok(!result.stderr.includes('PRIVATE'))
  assert.equal(result.stdout, '')
})
