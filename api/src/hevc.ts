import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * HEVC, the format inside iPhone photos (HEIC) and most iPhone videos. Decoding it on a server may
 * need a patent licence, so DonLoft does it only with DONLOFT_HEVC=on (docs/29-media.md). Without
 * it those files keep only their original.
 */
export const hevcAllowed = () => process.env.DONLOFT_HEVC === 'on'

export const HEIC = 'image/heic'
/** Recorded with files skipped while the setting was off, so that they are made once it is on. */
export const HEVC_OFF = 'HEVC is switched off on this server (DONLOFT_HEVC)'

const require = createRequire(import.meta.url)
const DECODER = require.resolve('libheif-js/libheif-wasm/libheif-bundle.js')
export const HEIC_DECODER = `libheif ${(require('libheif-js/package.json') as { version: string }).version}`
const CHILD = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './heic-child.ts' : './heic-child.js', import.meta.url))
const SECONDS = 60
/** More than any picture the child may send: 50 megapixels in three colours. */
const MAX_OUTPUT = 160 * 1024 * 1024

/** Thrown for a file that is no readable HEIC photo. Anything else may work at another try. */
export class Undecodable extends Error {}

/**
 * Turn a HEIC photo into a PNG that sharp can read: upright, with its colour profile.
 *
 * The decoder has had serious faults that a prepared picture can use, so it never runs in this
 * process. It is WebAssembly, whose memory faults stay inside its own memory, in a process of its
 * own that has none of our settings or keys, may read only the decoder, may write nothing and start
 * nothing, and is stopped after a minute. What comes back is treated like any uploaded picture.
 */
export function decodeHeic(input: Buffer, seconds = SECONDS): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const read = [CHILD, dirname(DECODER)].map((p) => `--allow-fs-read=${p}`)
    const child = spawn(
      'nice',
      // Each one is a new process with one photo to do, so it stays small and leaves nothing behind.
      ['-n', '10', process.execPath, '--permission', ...read, '--no-warnings', '--max-old-space-size=256', CHILD, DECODER],
      { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '' }, cwd: '/' },
    )
    const out: Buffer[] = []
    let size = 0
    let said = ''
    let stopped = ''
    const stop = (why: string) => {
      stopped ||= why
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => stop('it took too long'), seconds * 1000)
    child.stdout.on('data', (d: Buffer) => {
      size += d.length
      if (size > MAX_OUTPUT) stop('it is too large')
      else out.push(d)
    })
    child.stderr.on('data', (d: Buffer) => {
      if (said.length < 2000) said += d.toString()
    })
    // The child may stop reading early; how it ended says why.
    child.stdin.on('error', () => {})
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0 && size && !stopped) return resolve(Buffer.concat(out))
      const why = `Not a readable HEIC photo: ${stopped || said.trim().split('\n').at(-1) || `ended with ${code}`}`
      reject(code === null ? new Error(why) : new Undecodable(why))
    })
    child.stdin.end(input)
  })
}
