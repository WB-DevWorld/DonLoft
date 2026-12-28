import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { render, renderDocuments, target, TARGETS } from '../deploy/release/release.mjs'

const compose = readFileSync('deploy/dokploy/docker-compose.yml', 'utf8')
const commit = 'a'.repeat(40)
const image = (n: string) => `ghcr.io/wb-devworld/donloft@sha256:${n.repeat(64)}`
const release = { commit, api: image('1'), web: image('2'), backup: image('3') }

test('a release names exact images, builds nothing and saves the database before the API', () => {
  const out = render(compose, release)
  assert.doesNotMatch(out, /^\s+build:/m)
  assert.match(
    out,
    / {2}api:\n {4}image: \S+@sha256:1{64}\n[^]*?depends_on:\n {6}before-update:\n {8}condition: service_completed_successfully\n/,
  )
  assert.match(out, / {2}web:\n {4}image: \S+@sha256:2{64}\n/)
  assert.match(out, / {2}backup:\n {4}image: \S+@sha256:3{64}\n/)
  assert.ok(out.includes(`command: [before-update, '${commit}']`))
  // The volumes must keep their names, or staging would start with an empty database.
  assert.equal(
    out.slice(out.indexOf('\nvolumes:\n')),
    compose.slice(compose.indexOf('\nvolumes:\n')),
  )
})

test('a release that is not exact, or a changed compose file, stops', () => {
  assert.throws(() => render(compose, { ...release, commit: 'main' }), /full commit/)
  assert.throws(
    () => render(compose, { ...release, web: 'ghcr.io/wb-devworld/donloft:latest' }),
    /exact image/,
  )
  assert.throws(
    () => render(compose.replace('build: ../../api', 'build: ../../api2'), release),
    /changed/,
  )
  assert.throws(
    () => render(compose.replace('  db:\n', '  extra:\n    build: x\n  db:\n'), release),
    /still be built/,
  )
})

test('the document service is released with its exact image, still without a network', () => {
  const text = readFileSync('deploy/documents.yml', 'utf8')
  const out = renderDocuments(text, image('4'))
  assert.match(out, / {4}image: \S+@sha256:4{64}\n/)
  assert.doesNotMatch(out, /^\s+build:/m)
  assert.match(out, /network_mode: none/)
  assert.throws(() => renderDocuments(text, ''), /exact image/)
  assert.throws(
    () => renderDocuments(text.replace('./documents\n', './x\n'), image('4')),
    /changed/,
  )
})

test('production gets finished images too, keeps its volumes and still refuses an empty address', () => {
  const kit = readFileSync(TARGETS.production.compose, 'utf8')
  const out = render(kit, release, 'production')
  assert.doesNotMatch(out, /^\s+build:/m)
  for (const [part, n] of [
    ['api', 1],
    ['web', 2],
    ['backup', 3],
  ])
    assert.match(out, new RegExp(` {2}${part}:\\n {4}image: \\S+@sha256:${n}{64}\\n`))
  assert.equal(out.slice(out.indexOf('\nvolumes:\n')), kit.slice(kit.indexOf('\nvolumes:\n')))
  assert.match(out, /\$\{SITE_HOST:\?/)
  assert.throws(() => render(compose, release, 'production'), /changed/)
})

test('going back finds the release before, also twice, and a named one', () => {
  assert.equal(target(['c', 'b', 'a']), 1)
  assert.equal(target(['b', 'c', 'b', 'a']), 3)
  assert.equal(target(['c', 'b', 'a'], 'a'), 2)
  assert.throws(() => target(['a']), /no release before/)
  assert.throws(() => target(['a', 'b', 'a']), /no release before/)
  assert.throws(() => target(['c', 'b'], 'x'), /not an earlier/)
})
