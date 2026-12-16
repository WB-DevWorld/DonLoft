// Operator-side utility. No storage credentials, bucket paths or filenames in exports.
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const s3 = ['s3']
const profiles = new Map([
  ['b2', ['b2', 's3']],
  ['ovh', s3],
  ['r2', s3],
  ['ia', s3],
  ['e2', s3],
  ['hetzner', s3],
  ['wasabi', s3],
  ['spaces', s3],
  ['scaleway', s3],
  ['aws', s3],
  ['azure', ['azureblob']],
  ['gcs', ['google cloud storage', 'gcs']],
  ['oci', ['oracleobjectstorage', 's3']],
  ['ibm', s3],
  ['alibaba', s3],
  ['akamai', s3],
  ['vultr', s3],
  ['ionos', s3],
  ['storj', ['storj', 's3']],
  ['tigris', s3],
  ['bunny', s3],
])
export const inventoryPlans = Object.freeze([...profiles.keys()])

const usage =
  'Usage: node scripts/measure-storage.mjs --plan <plan> --remote <profile>:<bucket>[/prefix]'
class InventoryError extends Error {}

export function parseArgs(args) {
  const [a, plan, b, remote] = args
  if (args.length !== 4 || a !== '--plan' || b !== '--remote' || !profiles.has(plan))
    throw new InventoryError(usage)
  // No on-the-fly config, inline connection parameters, Windows drive paths,
  // globs, shell operators, absolute paths, empty components or parent traversal.
  if (typeof remote !== 'string' || remote.length > 1024) throw new InventoryError(usage)
  const parts = remote.split(':')
  const [name, path] = parts
  if (parts.length !== 2 || !/^[A-Za-z][A-Za-z0-9_-]{1,62}$/.test(name))
    throw new InventoryError(usage)
  const components = path.split('/')
  if (
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/.test(components[0]) ||
    components.some((p) => !/^[A-Za-z0-9_.-]{1,255}$/.test(p) || p === '.' || p === '..')
  )
    throw new InventoryError(usage)
  return { plan, remote, name }
}

// Do not pass ambient rclone filters, log destinations, remote overrides or flags.
// Configure the approved profile in the operator's normal rclone configuration.
export function childEnvironment(env) {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([key]) => !/^RCLONE_/i.test(key) || /^RCLONE_CONFIG(_PASS)?$/i.test(key),
    ),
  )
}

function readRclone(args) {
  const result = spawnSync(
    'rclone',
    [...args, '--ask-password=false', '--stats=0', '--log-level=ERROR'],
    {
      env: childEnvironment(process.env),
      encoding: 'utf8',
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 1024 * 1024,
      timeout: 15 * 60 * 1000,
      killSignal: 'SIGKILL',
    },
  )
  if (result.error?.code === 'ENOENT') throw new InventoryError('Install rclone and check PATH.')
  if (result.error || result.status !== 0 || result.signal)
    throw new InventoryError(
      'No complete measurement. Check profile access, scope and timeout locally.',
    )
  return String(result.stdout)
}

function ensureBackend(list, name, plan) {
  // --long displays "remote:   backend   description". Never print the list.
  const matches = list.split(/\r?\n/).filter((line) => line.startsWith(name + ':'))
  const kind = matches.length === 1 ? matches[0].slice(name.length + 1).trim() : ''
  if (
    !profiles
      .get(plan)
      ?.some((type) => kind === type || kind.startsWith(type + ' ') || kind.startsWith(type + '\t'))
  ) {
    throw new InventoryError(
      'Missing, ambiguous or incompatible profile. Verify the backend and plan.',
    )
  }
}

export function parseSize(raw, plan, time = new Date()) {
  if (!profiles.has(plan)) throw new InventoryError(usage)
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    throw new InventoryError('The storage command returned invalid JSON.')
  }
  const { bytes, count, sizeless } = data ?? {}
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < 0 ||
    !Number.isSafeInteger(count) ||
    count < 0 ||
    (bytes > 0 && count === 0) ||
    sizeless !== 0
  )
    throw new InventoryError(
      'Missing, unknown or out-of-range storage totals. No inventory generated.',
    )
  return {
    schema: 'donloft.inventory.1',
    plan,
    bytes,
    objects: count,
    measuredAt: time.toISOString(),
  }
}

export function measure(args, read = readRclone) {
  const { plan, name, remote } = parseArgs(args)
  ensureBackend(read(['listremotes', '--long']), name, plan)
  const raw = read(['size', '--json', '--dry-run', '--checkers=4', '--retries=1', remote])
  return parseSize(raw, plan)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(measure(process.argv.slice(2))))
  } catch (error) {
    console.error(error instanceof InventoryError ? error.message : 'No inventory generated.')
    process.exitCode = 1
  }
}
