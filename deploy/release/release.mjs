// Moves the branch `deploy-staging`, which Dokploy follows. Used by .github/workflows/release.yml.
// With TARGET=production it is the branch `deploy-production`, used by release-production.yml.
//
//   node deploy/release/release.mjs now                              the commit staging was given last
//   node deploy/release/release.mjs show                             its commit and images, a line each
//   node deploy/release/release.mjs publish COMMIT API WEB BACKUP DOCUMENTS   release it; each image as name@sha256:...
//   node deploy/release/release.mjs back [COMMIT]                    the release before, or a named earlier one
//
// The branch is not a place to work. It holds the compose file of the released commit with exact
// images instead of builds, at the same path as on main, and release.json. It only moves forward:
// going back is a new commit too, so nothing is force-pushed and the branch is the list of releases.
// (The idea is CETECH_Medusa's and Complicated-Storefront's.)
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const EXACT = /^[\w.:/-]+@sha256:[0-9a-f]{64}$/
const DOCUMENTS = 'deploy/documents.yml'
const SITE = `    build:
      context: ../..
      dockerfile: deploy/staging/web.Dockerfile
      args:
        SITE_URL: https://\${SITE_HOST:?set SITE_HOST}
`
export const TARGETS = {
  staging: {
    compose: 'deploy/dokploy/docker-compose.yml',
    site: SITE,
    also: ['deploy/scanner.yml'],
  },
  production: {
    compose: 'deploy/production/docker-compose.yml',
    site: `${SITE}        CADDYFILE: deploy/production/Caddyfile
        # The build stops while the Terms and Privacy pages are drafts (app/legal/details.ts).
        REFUSE_DRAFT_LEGAL: \${REFUSE_DRAFT_LEGAL:-1}
`,
    // The weekly schedule runs this one from the released files (docs/ops/production.md, gate 8).
    also: ['deploy/scanner.yml', 'deploy/production/renew-logs.sh'],
  },
}

/** The compose file with finished images, and a database backup before the API is replaced. */
export function render(compose, { commit, api, web, backup }, name = 'staging') {
  /** Replaces the one place where `from` stands, or stops: a silent miss would release a build. */
  const swap = (text, from, to) => {
    if (text.split(from).length !== 2)
      throw new Error(`${TARGETS[name].compose} changed: expected exactly one\n${from}`)
    return text.replace(from, () => to)
  }
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`not a full commit: ${commit}`)
  for (const image of [api, web, backup])
    if (!EXACT.test(image)) throw new Error(`not an exact image: ${image}`)
  let out = `# Release ${commit}. Written by deploy/release/release.mjs: do not edit.\n${compose}`
  out = swap(
    out,
    `    build: ../../api
    restart: unless-stopped
    logging: *logging
    depends_on:
`,
    `    image: ${api}
    restart: unless-stopped
    logging: *logging
    depends_on:
      before-update:
        condition: service_completed_successfully
`,
  )
  out = swap(out, '    build: ../backup\n', `    image: ${backup}\n`)
  out = swap(out, TARGETS[name].site, `    image: ${web}\n`)
  out = swap(
    out,
    '\nvolumes:\n  db:\n',
    `
  # Saves the database before this release touches it. If that fails, the API does not start.
  before-update:
    image: ${backup}
    command: [before-update, '${commit}']
    logging: *logging
    depends_on:
      db:
        condition: service_healthy
    environment:
      PGHOST: db
      PGDATABASE: donloft
      PGUSER: donloft
      PGPASSWORD: \${POSTGRES_PASSWORD}
    volumes:
      - backups:/backups

volumes:
  db:
`,
  )
  if (/^\s+build:/m.test(out)) throw new Error('something would still be built on the server')
  return out
}

/** The document service with its finished image. It is off unless COMPOSE_PROFILES names it. */
export function renderDocuments(text, image) {
  if (!EXACT.test(image)) throw new Error(`not an exact image: ${image}`)
  const built = /^ {4}image: .*\n {4}build: \.\/documents\n/m
  if (!built.test(text)) throw new Error(`${DOCUMENTS} changed: no image and build to replace`)
  const out = text.replace(built, () => `    image: ${image}\n`)
  if (/^\s+build:/m.test(out)) throw new Error('something would still be built on the server')
  return out
}

/**
 * Where "back" goes. `history` lists the commits released, newest first. Without a wish it is the
 * release before the first time the current one came, so going back twice goes back two releases.
 */
export function target(history, wish) {
  const [current, ...older] = history
  if (wish) {
    const at = older.findIndex((commit) => commit.startsWith(wish) && commit !== current)
    if (at < 0) throw new Error(`${wish} is not an earlier release`)
    return at + 1
  }
  const at = history.lastIndexOf(current) + 1
  if (!history[at]) throw new Error('there is no release before this one')
  return at
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [action, commit, api, web, backup, documents] = process.argv.slice(2)
  const remote = process.env.REMOTE ?? 'origin'
  const name = process.env.TARGET || 'staging'
  if (!Object.hasOwn(TARGETS, name)) throw new Error(`unknown target: ${name}`)
  const { compose: COMPOSE, also } = TARGETS[name]
  const branch = `refs/heads/deploy-${name}`
  const git = (args, { input, env } = {}) =>
    execFileSync('git', args, {
      encoding: 'utf8',
      input,
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'inherit'],
    })
  const parent = git(['ls-remote', remote, branch]).split('\t')[0]
  if (parent) git(['fetch', '-q', remote, parent])
  const releases = parent ? git(['rev-list', '--first-parent', parent]).trim().split('\n') : []
  const released = (at) => JSON.parse(git(['show', `${at}:release.json`]))

  const push = (tree, message) => {
    const made = git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message]).trim()
    git(['push', '-q', remote, `${made}:${branch}`])
  }

  if (action === 'now') console.log(parent ? released(parent).commit : '')
  else if (action === 'show') {
    if (!parent) throw new Error(`nothing was released to ${name} yet`)
    for (const [key, value] of Object.entries(released(parent))) console.log(`${key}=${value}`)
  } else if (action === 'publish') {
    const show = (path) => git(['show', `${commit}:${path}`])
    const files = {
      [COMPOSE]: render(show(COMPOSE), { commit, api, web, backup }, name),
      ...Object.fromEntries(also.map((path) => [path, show(path)])),
      [DOCUMENTS]: renderDocuments(show(DOCUMENTS), documents),
      'release.json': `${JSON.stringify({ commit, api, web, backup, documents }, null, 2)}\n`,
    }
    const folder = mkdtempSync(join(tmpdir(), 'release-'))
    try {
      const env = { GIT_INDEX_FILE: join(folder, 'index') }
      for (const [path, text] of Object.entries(files)) {
        const blob = git(['hash-object', '-w', '--stdin'], { input: text }).trim()
        git(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], { env })
      }
      push(git(['write-tree'], { env }).trim(), `Release ${commit} to ${name}`)
    } finally {
      rmSync(folder, { recursive: true })
    }
    console.log(commit)
  } else if (action === 'back') {
    if (!parent) throw new Error('nothing was released yet')
    const history = releases.map((at) => released(at).commit)
    const at = target(history, commit)
    push(git(['rev-parse', `${releases[at]}^{tree}`]).trim(), `Put ${name} back to ${history[at]}`)
    console.log(history[at])
  } else throw new Error(`unknown action: ${action}`)
}
