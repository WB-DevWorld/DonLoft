import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Operations, OperatorUsage } from '../lib/api'
import { estimate, validateWork } from '../lib/costs'
import {
  attention,
  billTotals,
  costShare,
  countedFrom,
  damageWords,
  measuredWork,
  monthsSince,
  parseAmount,
  parseGB,
} from '../lib/operator'
import { base } from '../lib/prices'

const quiet: Operations = {
  asOf: '2026-12-23T00:00:00Z',
  people: 1,
  workspaces: 1,
  nearlyFull: 0,
  storage: { usedBytes: 0, reservedBytes: 0, allowedBytes: 1 },
  countMismatches: 0,
  webhooksOff: 0,
  openReports: 0,
  accounts: [
    {
      id: 'local-disk',
      adapter: 'disk',
      use: 'new',
      files: 1,
      fileBytes: 1,
      previewBytes: 0,
      freeBytes: 50,
      totalBytes: 100,
    },
  ],
  uploads: [],
  queues: [{ name: 'photo_sizes', waiting: 2, failed: 0, oldestSeconds: 5 }],
  jobs: [{ name: 'expire-uploads', failures: 0, finishedSecondsAgo: 30 }],
}

test('operators are told what is wrong, and nothing when all is well', () => {
  assert.deepEqual(attention(quiet), [])
  const bad = attention({
    ...quiet,
    accounts: [
      {
        ...quiet.accounts[0],
        freeBytes: 5,
        check: { at: quiet.asOf, leftovers: 3, leftoverBytes: 9, missing: 1, wrongSize: 1 },
      },
    ],
    jobs: [{ name: 'expire-uploads', failures: 1 }],
    countMismatches: 2,
  })
  assert.equal(bad.length, 4)
  const health = { at: quiet.asOf, milliseconds: 9, failures: 1, failingSince: quiet.asOf }
  const failing = (failures: number) =>
    attention({ ...quiet, accounts: [{ ...quiet.accounts[0], health: { ...health, failures } }] })
  assert.deepEqual(failing(1), [], 'one bad check may be a hiccup')
  assert.match(failing(2)[0], /^This server’s disk has not worked since /)
  assert.match(bad[0], /^2 stored files or previews are missing or damaged/)
  assert.match(bad[1], /only 5 B free/)
  assert.match(bad[3], /^Expire uploads failed 1 time in a row/)
  const reread = { at: quiet.asOf, copies: 9, damaged: 1, unproven: 0 }
  const reading = (r: object) =>
    attention({ ...quiet, accounts: [{ ...quiet.accounts[0], reread: { ...reread, ...r } }] })
  assert.deepEqual(reading({}), [
    '1 stored copy on this server’s disk can no longer be read as saved. Nothing was deleted; see Damaged copies below.',
  ])
  assert.deepEqual(reading({ damaged: 0 }), [])
  assert.match(reading({ damaged: 0, unproven: 2 })[0], /^2 stored copies differ on this server/)
  // The daily job is not late after 15 minutes, nor are objects without a record an alarm.
  const job = { name: 'storage-report', failures: 0, finishedSecondsAgo: 80_000 }
  const check = { at: quiet.asOf, leftovers: 3, leftoverBytes: 9, missing: 0, wrongSize: 0 }
  const fine = { ...quiet, jobs: [job], accounts: [{ ...quiet.accounts[0], check }] }
  assert.deepEqual(attention(fine), [])
  assert.equal(attention({ ...fine, jobs: [{ ...job, finishedSecondsAgo: 200_000 }] }).length, 1)
})

test('each damaged copy says what people get, and only a replaced one can go', () => {
  const copy = {
    workspaceId: 'w',
    copyId: 'c',
    storage: 'a',
    key: 'k',
    bytes: 1,
    found: 'contents' as const,
    foundAt: quiet.asOf,
    served: false,
    others: ['b'],
    deleting: false,
  }
  const say = (part: object) => damageWords({ ...copy, ...part }, (s) => s.toUpperCase())
  assert.deepEqual(say({}), {
    what: 'other contents than were saved',
    now: 'People get the good copy on B.',
    canDelete: true,
  })
  assert.equal(say({ deleting: true }).canDelete, false)
  assert.equal(say({ others: [] }).canDelete, false)
  assert.equal(say({ served: true }).canDelete, false)
  assert.match(say({ served: true, others: [] }).now, /only copy/)
})

test('bills in different currencies are never added together', () => {
  assert.deepEqual(
    billTotals([
      { currency: 'EUR', amountMinor: 1000 },
      { currency: 'USD', amountMinor: 5 },
      { currency: 'EUR', amountMinor: 549 },
    ]),
    [
      { currency: 'USD', minor: 5 },
      { currency: 'EUR', minor: 1549 },
    ],
  )
  assert.equal(costShare({ averageBytes: 25 }, 100), 0.25)
  assert.equal(costShare({ averageBytes: 0 }, 0), 0)
})

test('amounts and sizes are read exactly or refused', () => {
  assert.equal(parseAmount('15.49'), 1549)
  assert.equal(parseAmount('1,200.5'), 120050)
  assert.equal(parseAmount('12,345,678'), 1234567800)
  // A comma before the decimals is refused: "12,50" once became 1250.
  for (const x of ['', '0', '-3', '1.234', 'ten', '12,50', '12 50', '1,2345', '1.200,50', ',5'])
    assert.equal(parseAmount(x), undefined, x)
  assert.equal(parseGB('2'), 2147483648)
  assert.equal(parseGB('1,024'), 1024 ** 4)
  for (const x of ['', '-1', 'x', '2,5', '2 5', '0,5']) assert.equal(parseGB(x), undefined, x)
})

test('months run from the first with data to now', () => {
  assert.deepEqual(monthsSince('2026-11', new Date('2027-01-02T00:00:00Z')), [
    '2027-01',
    '2026-12',
    '2026-11',
  ])
  assert.equal(countedFrom('2027-01', '2026-12-24T00:00:00Z'), '')
  assert.match(countedFrom('2026-12', '2026-12-24T00:00:00Z'), /from 24 December 2026/)
  assert.match(countedFrom('2026-11', '2026-12-24T00:00:00Z'), /not counted yet/)
})

test('measured usage becomes a 30-day workload the calculator accepts', () => {
  const usage: OperatorUsage = {
    month: '2026-12',
    from: '2026-12-01T00:00:00Z',
    to: '2026-12-16T00:00:00Z',
    complete: false,
    firstMonth: '2026-12',
    transfersSince: '2026-12-01T00:00:00Z',
    totals: {
      averageBytes: 100e9,
      addedBytes: 0,
      endBytes: 100e9,
      transfers: [
        { kind: 'files', bytes: 10e9, requests: 100 },
        { kind: 'links', bytes: 5e9, requests: 100 },
      ],
    },
    workspaceCount: 0,
    workspaces: [],
  }
  const w = measuredWork(usage, 1e9, new Date('2026-12-16T00:00:00Z'))
  validateWork(w)
  assert.deepEqual([w.originals, w.derivatives, w.direct, w.public], [100, 1, 20, 10])
  assert.ok(estimate(base('b2'), w).total! > 0)
})
