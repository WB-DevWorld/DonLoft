import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CADDY_CSP } from '../scripts/csp.mjs'

test('both deployments send the tested Content Security Policy', () => {
  for (const f of ['deploy/staging/Caddyfile', 'deploy/production/Caddyfile']) {
    const line = readFileSync(f, 'utf8')
      .split('\n')
      .find((l) => l.includes('Content-Security-Policy'))
    assert.equal(line?.trim(), `?Content-Security-Policy "${CADDY_CSP}"`, f)
  }
})
