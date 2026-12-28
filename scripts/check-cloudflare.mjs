// Compares the list of Cloudflare's addresses in api/src/cloudflare.ts with the one Cloudflare publishes.
// CI runs it once a week; a difference fails that run, which opens an issue.
import { readFileSync } from 'node:fs'

const published = []
for (const list of ['ips-v4', 'ips-v6']) {
  const r = await fetch('https://www.cloudflare.com/' + list, {
    signal: AbortSignal.timeout(20_000),
  })
  const ranges = (await r.text()).split(/\s+/).filter(Boolean)
  if (!r.ok || !ranges.length || !ranges.every((x) => /^[0-9a-f.:]+\/\d+$/.test(x)))
    throw new Error(`Cloudflare's ${list} could not be read (${r.status})`)
  published.push(...ranges)
}
const source = readFileSync(new URL('../api/src/cloudflare.ts', import.meta.url), 'utf8')
const ours = source.match(/const RANGES = \[([^]*?)\n\]/)[1].match(/[0-9a-f.:]+\/\d+/g)
const missing = published.filter((x) => !ours.includes(x))
const gone = ours.filter((x) => !published.includes(x))
if (missing.length || gone.length) {
  console.error(
    'api/src/cloudflare.ts is out of date. Add:',
    missing.join(' ') || 'nothing',
    '- Remove:',
    gone.join(' ') || 'nothing',
  )
  process.exit(1)
}
console.log(`Cloudflare's ${ours.length} address ranges are up to date`)
