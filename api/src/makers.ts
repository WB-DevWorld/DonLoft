import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import sharp from 'sharp'
import { DocumentRefused, OFFICE_TYPES, PDF, type Documents } from './documents.ts'

/**
 * DonLoft's own makers for clips, audio and page previews (docs/29-media.md). Small and
 * replaceable: when an Image, Video or Audio Engine exists, it registers its sizes like any app
 * and the profile's maker here is switched off. They run ffmpeg and pdftoppm one job at a time,
 * on one thread, with time limits, and keep no metadata (location, device, names).
 */

export interface Made {
  profile: string
  variant: string
  mediaType: string
  ext: string
  /** Absent for audio. */
  width: number | null
  height: number | null
  durationMs: number | null
  body: Buffer
  processor: string
}

/** Thrown for input that will never make sizes; the job is skipped. */
export class Unmakeable extends Error {}

export const VIDEO_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm'])
export const AUDIO_TYPES = new Set(['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/webm'])

/**
 * The demuxer for each type. Always named, never guessed: a file that only claims to be a video
 * could otherwise be read as a playlist and make ffmpeg open other files or addresses.
 */
const DEMUXER: Record<string, string> = {
  'video/mp4': 'mov',
  'video/quicktime': 'mov',
  'video/webm': 'matroska',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'mov',
  'audio/x-m4a': 'mov',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/webm': 'matroska',
}
/** Input options for an untrusted original of this type. */
export const inputOf = (type: string, file: string) => ['-protocol_whitelist', 'file', '-f', DEMUXER[type] ?? 'mov', '-i', file]

/** Longest clip DonLoft encodes itself. Longer videos get a poster only (docs/29). */
export const MAX_CLIP_MS = 120_000
/** Longest audio made into a voice size. */
export const MAX_AUDIO_MS = 3 * 3600_000
export const MAX_VIDEO_BYTES = 512 * 1024 ** 2
export const MAX_AUDIO_BYTES = 256 * 1024 ** 2
export const MAX_DOCUMENT_BYTES = 100 * 1024 ** 2
const ENCODE_SECONDS = 15 * 60
const PAGE_SECONDS = 60

let found: { ffmpeg: string | null; pdftoppm: string | null } | null = null
/** Which tools this server has. The API image installs them unless built with MEDIA_TOOLS=0. */
export function tools() {
  if (found) return found
  const has = (cmd: string, arg: string) => spawnSync(cmd, [arg], { stdio: 'ignore', timeout: 5000 }).status === 0
  const off = process.env.DONLOFT_MEDIA_MAKERS === 'off'
  const ffmpeg = !off && has('ffmpeg', '-version') && has('ffprobe', '-version') ? (spawnSync('ffmpeg', ['-version']).stdout.toString().split(' ')[2] ?? 'unknown') : null
  const pdftoppm = !off && has('pdftoppm', '-v') ? (/version ([\d.]+)/.exec(spawnSync('pdftoppm', ['-v']).stderr.toString())?.[1] ?? 'unknown') : null
  found = { ffmpeg, pdftoppm }
  return found
}

/** Whether DonLoft can make sizes for this type here. Office files need the document service. */
export function makerFor(type: string, documents: Documents | null = null): 'clip' | 'audio' | 'document' | null {
  const t = tools()
  if (documents && OFFICE_TYPES.has(type)) return 'document'
  if (VIDEO_TYPES.has(type) && t.ffmpeg) return 'clip'
  if (AUDIO_TYPES.has(type) && t.ffmpeg) return 'audio'
  if (type === PDF && (documents || t.pdftoppm)) return 'document'
  return null
}

/** Runs a program on a file from a stranger. It ends after `seconds`, or once it has said `enough` bytes. */
export function run(cmd: string, args: string[], seconds: number, enough = Infinity): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    // Lower priority than the API's answers, on a server shared with other teams.
    const child = spawn('nice', ['-n', '10', cmd, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      // These read files from strangers: never hand them the keys in this process's surroundings.
      env: { PATH: process.env.PATH, LANG: 'C.UTF-8' },
    })
    const out: Buffer[] = []
    let err = ''
    let size = 0
    child.stdout.on('data', (d: Buffer) => {
      if (size > enough) return
      out.push(d)
      size += d.length
      // The rest is not needed.
      if (size > enough) child.kill('SIGKILL')
    })
    child.stderr.on('data', (d: Buffer) => {
      if (err.length < 4000) err += d.toString()
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), seconds * 1000)
    child.on('error', reject)
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      if (code === 0 || size > enough) resolve({ stdout: Buffer.concat(out), stderr: err })
      else reject(new Unmakeable(signal ? `${cmd} took too long` : `${cmd} could not read this file: ${err.split('\n').filter(Boolean).at(-1) ?? code}`))
    })
  })
}

interface Probe {
  durationMs: number
  width: number | null
  height: number | null
  audio: boolean
}
async function probe(input: string[]): Promise<Probe> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', ...input], 60)
  const j = JSON.parse(stdout.toString()) as { format?: { duration?: string }; streams?: { codec_type: string; width?: number; height?: number }[] }
  const video = j.streams?.find((s) => s.codec_type === 'video' && s.width && s.height)
  return {
    durationMs: Math.round(Number(j.format?.duration ?? 0) * 1000),
    width: video?.width ?? null,
    height: video?.height ?? null,
    audio: !!j.streams?.some((s) => s.codec_type === 'audio'),
  }
}

/** Write the original to a private temporary folder, run `work`, and always clean up. */
export async function withSource<T>(source: AsyncIterable<Uint8Array> | Readable, work: (file: string, dir: string) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), 'donloft-media-'))
  try {
    const file = join(dir, 'source')
    await pipeline(Readable.from(source as AsyncIterable<Uint8Array>), createWriteStream(file, { mode: 0o600 }))
    return await work(file, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** A poster (WebP, 720 wide at most) and, for clips up to two minutes, MP4 at 480p and 720p. */
export async function makeClip(type: string, file: string, dir: string): Promise<Made[]> {
  const v = tools().ffmpeg
  const input = inputOf(type, file)
  const p = await probe(input)
  if (!p.width || !p.height) throw new Unmakeable('This video has no picture')
  const out: Made[] = []
  const frameAt = p.durationMs > 2000 ? '1' : '0'
  const { stdout: png } = await run(
    'ffmpeg',
    ['-v', 'error', '-ss', frameAt, ...input, '-frames:v', '1', '-map_metadata', '-1', '-f', 'image2pipe', '-vcodec', 'png', '-threads', '1', 'pipe:1'],
    120,
  )
  const poster = await sharp(png, { limitInputPixels: 100_000_000 }).resize({ width: 720, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer({ resolveWithObject: true })
  out.push({ profile: 'poster', variant: 'w720', mediaType: 'image/webp', ext: 'webp', width: poster.info.width, height: poster.info.height, durationMs: null, body: poster.data, processor: `ffmpeg ${v}; sharp webp q78; v1` })
  if (p.durationMs > MAX_CLIP_MS) return out
  for (const h of [480, 720]) {
    // Skip a size when a smaller one already holds the whole picture.
    if (h === 720 && Math.min(p.width, p.height) <= 480) break
    const target = join(dir, `v${h}.mp4`)
    const landscape = p.width >= p.height
    const scale = landscape ? `scale=-2:'min(${h},ih)'` : `scale='min(${h},iw)':-2`
    await run(
      'ffmpeg',
      [
        '-v', 'error', ...input, '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1',
        '-vf', `${scale},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-profile:v', 'main',
        '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-movflags', '+faststart', '-threads', '1', '-y', target,
      ],
      ENCODE_SECONDS,
    )
    const made = await probe(inputOf('video/mp4', target))
    out.push({
      profile: 'clip',
      variant: `v${h}`,
      mediaType: 'video/mp4',
      ext: 'mp4',
      width: made.width ?? even(p.width),
      height: made.height ?? even(p.height),
      durationMs: made.durationMs,
      body: await readFile(target),
      processor: `ffmpeg ${v}; x264 veryfast crf28 main; aac 96k; v1`,
    })
  }
  return out
}

/** Voice: AAC at 48 kbit/s, mono, in M4A, which every current browser and phone plays. */
export async function makeAudio(type: string, file: string, dir: string): Promise<Made[]> {
  const input = inputOf(type, file)
  const p = await probe(input)
  if (!p.audio) throw new Unmakeable('This file has no sound')
  if (p.durationMs > MAX_AUDIO_MS) throw new Unmakeable('Too long to make a listening copy')
  const target = join(dir, 'a48.m4a')
  await run('ffmpeg', ['-v', 'error', ...input, '-vn', '-map', '0:a:0', '-map_metadata', '-1', '-c:a', 'aac', '-b:a', '48k', '-ac', '1', '-ar', '48000', '-movflags', '+faststart', '-threads', '1', '-y', target], ENCODE_SECONDS)
  return [
    {
      profile: 'voice',
      variant: 'a48',
      mediaType: 'audio/mp4',
      ext: 'm4a',
      width: null,
      height: null,
      durationMs: (await probe(inputOf('audio/mp4', target))).durationMs,
      body: await readFile(target),
      processor: `ffmpeg ${tools().ffmpeg}; aac 48k mono; v1`,
    },
  ]
}

/** The first page as WebP at 720 and 1080 pixels wide. In the closed service when there is one. */
export async function makePage(type: string, file: string, dir: string, documents: Documents | null = null): Promise<Made[]> {
  const png = documents ? await pageElsewhere(documents, type, file) : await pageHere(file, dir)
  const by = documents ? 'document service v1' : `pdftoppm ${tools().pdftoppm}`
  const out: Made[] = []
  for (const w of [720, 1080]) {
    const r = await sharp(png, { limitInputPixels: 100_000_000 }).resize({ width: w, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true })
    out.push({ profile: 'page', variant: `w${w}`, mediaType: 'image/webp', ext: 'webp', width: r.info.width, height: r.info.height, durationMs: null, body: r.data, processor: `${by}; sharp webp q80; v1` })
    if (r.info.width < w) break
  }
  return out
}

async function pageHere(file: string, dir: string) {
  await run('pdftoppm', ['-f', '1', '-l', '1', '-png', '-scale-to', '1600', file, join(dir, 'page')], PAGE_SECONDS)
  const name = (await readdir(dir)).find((f) => f.startsWith('page') && f.endsWith('.png'))
  if (!name) throw new Unmakeable('This document has no pages')
  return readFile(join(dir, name))
}

async function pageElsewhere(documents: Documents, type: string, file: string) {
  const png = await documents.page(type, file).catch((e) => {
    throw e instanceof DocumentRefused ? new Unmakeable(e.message) : e
  })
  // Only ever a PNG: no other decoder gets to see what came back.
  if (!png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Unmakeable('The document service sent no picture')
  return png
}
