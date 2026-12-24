import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import test from 'node:test'

// Keeps the documents findable (DOCUMENTATION_MAINTENANCE.md). Whether they are true needs a reader.
const INDEX = 'PROJECT_KNOWLEDGE_INDEX.md'
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.md'], {
  encoding: 'utf8',
})
  .split('\n')
  .filter((f) => f && existsSync(f))
const text = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]))

/** Everything but code, where brackets are not links. */
const prose = (md: string) =>
  md
    .replace(/^\s*(```|~~~)[\s\S]*?^\s*\1/gm, '')
    .replace(/`[^`\n]*`/g, (code) => code.replace(/[[\]]/g, ''))

/** The address GitHub gives each heading; a repeated one gets -1, -2 and so on. */
function anchors(md: string) {
  const seen = new Map<string, number>()
  const found = new Set<string>()
  for (const [, heading] of md
    .replace(/^\s*(```|~~~)[\s\S]*?^\s*\1/gm, '')
    .matchAll(/^#{1,6} +(.+)$/gm)) {
    const slug = heading!
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, '')
      .replaceAll(' ', '-')
    const n = seen.get(slug) ?? 0
    seen.set(slug, n + 1)
    found.add(n ? `${slug}-${n}` : slug)
  }
  return found
}

/** Links to files in this repository, as [target, path from the root, anchor]. */
const links = (file: string) =>
  [...prose(text.get(file)!).matchAll(/\]\((?![a-z]+:)<?([^)\s>]+)>?(?: "[^"]*")?\)/g)].map(
    ([, target]) => {
      const [path, anchor] = target!.split('#') as [string, string?]
      const full = path ? normalize(join(dirname(file), decodeURIComponent(path))) : file
      return { target: target!, path: full.replace(/\/$/, ''), anchor }
    },
  )

test('links between documents lead somewhere', () => {
  const broken: string[] = []
  for (const file of files)
    for (const { target, path, anchor } of links(file)) {
      if (!existsSync(path)) broken.push(`${file}: ${target} does not exist`)
      else if (anchor && text.has(path) && !anchors(text.get(path)!).has(anchor))
        broken.push(`${file}: ${target} has no such heading`)
    }
  assert.deepEqual(broken, [])
})

test('documents hold no key, token or server address', () => {
  const secret =
    /-----BEGIN [A-Z ]*PRIVATE KEY|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_\w{30,}|\bgithub_pat_\w{30,}|\bsk_live_\w+|\bre_[A-Za-z0-9]{8,}_\w{10,}/
  // This computer, private networks and the addresses reserved for examples are fine.
  const harmless =
    /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|192\.0\.2|198\.51\.100|203\.0\.113)\./
  const found: string[] = []
  for (const [file, md] of text) {
    if (secret.test(md)) found.push(`${file}: looks like a key`)
    for (const [ip] of md.matchAll(/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g))
      if (ip.split('.').every((n) => Number(n) < 256) && !harmless.test(ip))
        found.push(`${file}: an address (${ip.split('.')[0]}.…)`)
  }
  assert.deepEqual(found, [])
})

// Reported and not refused until the pull requests open on 24 December 2026 have landed.
test('every document can be reached from the index', () => {
  const listed = new Set(links(INDEX).map((l) => l.path))
  const skip = [INDEX, '.github/pull_request_template.md']
  assert.deepEqual(
    files.filter((f) => !skip.includes(f) && !listed.has(f)),
    [],
    `Add these to ${INDEX}`,
  )
})

test('every setting the API reads is described', () => {
  const guide = readFileSync('docs/guide/CONFIGURATION.md', 'utf8')
  const read = new Set<string>()
  const constants = new Set<string>()
  for (const f of readdirSync('api/src', { recursive: true, encoding: 'utf8' }))
    if (f.endsWith('.ts')) {
      const code = readFileSync(join('api/src', f), 'utf8')
      for (const [name] of code.matchAll(/\bDONLOFT_[A-Z0-9_]+\b/g)) read.add(name)
      for (const [, name] of code.matchAll(/\bconst (DONLOFT_[A-Z0-9_]+)\b/g)) constants.add(name!)
    }
  assert.deepEqual(
    [...read].filter((name) => !constants.has(name) && !guide.includes('`' + name + '`')),
    [],
    'Add these to docs/guide/CONFIGURATION.md',
  )
})

test('every table is described', () => {
  const guide = readFileSync('docs/guide/DATABASE.md', 'utf8')
  const tables = readdirSync('api/migrations').flatMap((f) =>
    [
      ...readFileSync(join('api/migrations', f), 'utf8').matchAll(
        /^CREATE (?:UNLOGGED )?TABLE (?:IF NOT EXISTS )?(\w+)/gim,
      ),
    ].map((m) => m[1]!),
  )
  assert.ok(tables.length > 50)
  assert.deepEqual(
    tables.filter((t) => !guide.includes('`' + t + '`')),
    [],
    'Add these to docs/guide/DATABASE.md',
  )
})
