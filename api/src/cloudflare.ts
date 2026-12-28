import type { IncomingHttpHeaders } from 'node:http'
import { BlockList, isIP } from 'node:net'

/**
 * Cloudflare's own addresses (https://www.cloudflare.com/ips/, read on 27 December 2026). They change
 * rarely; scripts/check-cloudflare.mjs compares them once a week in CI. While one is missing here, the visitors who arrive through it share one
 * limit, that of the Cloudflare address.
 */
const RANGES = [
  ...['173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18'],
  ...['190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13'],
  ...['104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22'],
  ...['2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32'],
]
/** Addresses inside a server or its own network: the web server, the hosting platform's proxy, a tunnel. */
const INSIDE = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16', '::1/128', 'fc00::/7', 'fe80::/10']

function listOf(ranges: string[]) {
  const l = new BlockList()
  for (const r of ranges) {
    const [net, bits] = r.split('/') as [string, string]
    l.addSubnet(net, Number(bits), net.includes(':') ? 'ipv6' : 'ipv4')
  }
  return l
}
const cloudflare = listOf(RANGES)
const inside = listOf(INSIDE)
const within = (l: BlockList, ip: string) => l.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')
/** An IPv4 address that Node writes as IPv6, as it was. */
const plain = (ip: string) => ip.trim().replace(/^::ffff:(?=\d+\.)/i, '')

export interface Arrival {
  /** 'unknown': every address seen is of the server's own network, so nobody can tell. */
  through: 'cloudflare' | 'elsewhere' | 'unknown'
  /** The first address outside the server's own network; without one, the connection's. */
  from: string
}

/**
 * Where a request entered. Each proxy adds the address it was called from at the end of X-Forwarded-For,
 * so it is read backwards from the connection, past our own proxies. What stands before the first outside
 * address may be made up by the caller and is never read.
 */
export function arrival(connection: string, headers: IncomingHttpHeaders): Arrival {
  const given = headers['x-forwarded-for']
  const chain = (Array.isArray(given) ? given.join(',') : (given ?? '')).split(',').reverse()
  for (const ip of [connection, ...chain].map(plain)) {
    if (!isIP(ip)) break
    if (within(cloudflare, ip)) return { through: 'cloudflare', from: ip }
    if (!within(inside, ip)) return { through: 'elsewhere', from: ip }
  }
  return { through: 'unknown', from: plain(connection) }
}
