import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { FastifyRequest } from 'fastify'
import { arrival } from '../src/cloudflare.ts'
import { clientIp } from '../src/ratelimit.ts'
import { setup } from './helpers.ts'

const CF = '104.16.1.2'
const CADDY = '172.18.0.5'
const TRAEFIK = '10.0.1.4'
const VISITOR = '203.0.113.7'
const from = (ip: string, xff?: string, said?: string, header = 'cf-connecting-ip') =>
  clientIp({ ip, headers: { ...(xff && { 'x-forwarded-for': xff }), ...(said && { [header]: said }) } } as unknown as FastifyRequest, header)

test('the visitor named by Cloudflare counts when Cloudflare called', () => {
  assert.equal(from(CADDY, `${CF}, ${TRAEFIK}`, VISITOR), VISITOR)
  assert.equal(from(`::ffff:${CADDY}`, `${CF},${TRAEFIK}`, '2001:db8::7'), '2001:db8::7')
  assert.equal(from(CADDY, '2606:4700::1111, fd00::2', VISITOR), VISITOR)
  assert.equal(from(CF, undefined, VISITOR), VISITOR)
  // What the visitor wrote in front changes nothing.
  assert.equal(from(CADDY, `198.51.100.1, ${CF}, ${TRAEFIK}`, VISITOR), VISITOR)
})

test('someone who goes past Cloudflare counts by their own address, whatever they write', () => {
  assert.equal(from(CADDY, `${VISITOR}, ${TRAEFIK}`, '1.1.1.1'), VISITOR)
  assert.equal(from(CADDY, `${CF}, ${VISITOR}, ${TRAEFIK}`, '1.1.1.1'), VISITOR)
  assert.equal(from(VISITOR, CF, '1.1.1.1'), VISITOR)
  assert.equal(arrival('172.15.0.1', {}).through, 'elsewhere')
  assert.equal(arrival('104.28.0.1', {}).through, 'elsewhere', 'just past the end of a range')
})

test('where nothing outside is seen the header still counts, if it is an address', () => {
  assert.equal(from(CADDY, TRAEFIK, VISITOR), VISITOR)
  assert.equal(from(CADDY, TRAEFIK, 'x'.repeat(300)), CADDY)
  assert.equal(from(CADDY, TRAEFIK), CADDY)
  assert.equal(from(CADDY, `${CF}, not-an-address`, VISITOR), VISITOR)
  assert.equal(arrival(CADDY, { 'x-forwarded-for': `${CF}, not-an-address` }).through, 'unknown')
})

test('other headers are taken as they are, and none means the connection', () => {
  assert.equal(from(CADDY, VISITOR, 'a', 'x-real-ip'), 'a')
  assert.equal(from(CADDY, VISITOR, 'a', ''), CADDY)
})

let t: Awaited<ReturnType<typeof setup>>
before(async () => {
  t = await setup({ clientIpHeader: 'cf-connecting-ip', signInLimitPerIp: 3 })
})
after(() => t.close())

test('a new made-up address for each try does not get around the limit', async () => {
  const go = (i: number, entry: string) =>
    t.app.inject({ url: '/auth/login', headers: { 'cf-connecting-ip': `198.51.100.${i}`, 'x-forwarded-for': `${entry}, ${TRAEFIK}` } })
  const codes: number[] = []
  for (let i = 1; i <= 4; i++) codes.push((await go(i, VISITOR)).statusCode)
  assert.equal(codes[3], 429)
  assert.ok(!codes.slice(0, 3).includes(429))
  // Through Cloudflare these are different people.
  for (let i = 1; i <= 4; i++) assert.notEqual((await go(i, CF)).statusCode, 429)
})
