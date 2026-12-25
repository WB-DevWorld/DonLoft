import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import sharp from 'sharp'
import { HEVC_OFF, hevcAllowed } from './hevc.ts'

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
export const DOCUMENT_TYPES = new Set(['application/pdf'])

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
export const inputOf = (type: string, file: string, onlyRead = false) => [
  '-protocol_whitelist',
  'file',
  // The second lock: `probe` already refuses a video that is only in HEVC.
  ...(onlyRead || hevcAllowed() ? [] : ['-codec_whitelist', decodersWithoutHevc()]),
  '-f',
  DEMUXER[type] ?? 'mov',
  '-i',
  file,
]
let decoders: string | undefined
/** Every decoder of this ffmpeg except HEVC and its successor VVC, whose licences are alike. */
function decodersWithoutHevc() {
  decoders ??= spawnSync('ffmpeg', ['-v', 'error', '-decoders'])
    .stdout.toString()
    .split('\n')
    .map((l) => /^ [VAS][A-Z.]{5} (\w[\w-]*) /.exec(l)?.[1])
    .filter((name) => name && !/hevc|h265|vvc/i.test(name))
    .join(',')
  return decoders
}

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

/** Whether DonLoft can make sizes for this type here. */
export function makerFor(type: string): 'clip' | 'audio' | 'document' | null {
  const t = tools()
  if (VIDEO_TYPES.has(type) && t.ffmpeg) return 'clip'
  if (AUDIO_TYPES.has(type) && t.ffmpeg) return 'audio'
  if (DOCUMENT_TYPES.has(type) && t.pdftoppm) return 'document'
  return null
}

function run(cmd: string, args: string[], seconds: number): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    // Lower priority than the API's answers, on a server shared with other teams.
    const child = spawn('nice', ['-n', '10', cmd, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let err = ''
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString()).slice(-4000)
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), seconds * 1000)
    child.on('error', reject)
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr: err })
      else reject(new Unmakeable(signal ? `${cmd} took too long` : `${cmd} could not read this file: ${err.split('\n').filter(Boolean).at(-1) ?? code}`))
    })
  })
}

interface Stream {
  index: number
  codec_type: string
  codec_name?: string
  width?: number
  height?: number
  duration?: string
  disposition?: { attached_pic?: number }
}
interface Probe {
  durationMs: number
  width: number | null
  height: number | null
  audio: boolean
  /** The video stream to read, by its number in the file. */
  video: number | null
  /** The only video in it is HEVC, which this server may not decode. */
  hevcOnly: boolean
}
const isHevc = (s: Stream) => /^(hevc|vvc)$/.test(s.codec_name ?? '')
async function look(input: string[], ...options: string[]) {
  const what = 'format=duration:stream=index,codec_type,codec_name,width,height,duration:stream_disposition=attached_pic'
  const { stdout } = await run('ffprobe', ['-v', 'error', ...options, '-show_entries', what, '-of', 'json', ...input], 60)
  return JSON.parse(stdout.toString()) as { format?: { duration?: string }; streams?: Stream[] }
}
async function probe(type: string, file: string): Promise<Probe> {
  // ffprobe decodes a little to learn more, and stops at a stream it may not decode. So the file's
  // own index, which it only reads, says first whether there is HEVC in it. That is enough for those.
  const index = hevcAllowed() ? null : await look(inputOf(type, file, true), '-nofind_stream_info')
  const j = index?.streams?.some(isHevc) ? index : await look(inputOf(type, file))
  const videos = j.streams?.filter((s) => s.codec_type === 'video' && s.width && s.height) ?? []
  // One file can hold the same video in HEVC and in H.264. A cover picture is not the video.
  const readable = hevcAllowed() ? videos : videos.filter((s) => !isHevc(s))
  const video = readable.find((s) => !s.disposition?.attached_pic) ?? (readable.length === videos.length ? readable[0] : undefined)
  return {
    // Read from the index alone, only the streams say how long they are.
    durationMs: Math.round(1000 * (Number(j.format?.duration) || Math.max(0, ...(j.streams ?? []).map((s) => Number(s.duration) || 0)))),
    width: video?.width ?? null,
    height: video?.height ?? null,
    video: video?.index ?? null,
    hevcOnly: !video && videos.length > 0,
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
  const p = await probe(type, file)
  if (p.hevcOnly) throw new Unmakeable(HEVC_OFF)
  if (!p.width || !p.height) throw new Unmakeable('This video has no picture')
  const stream = ['-map', `0:${p.video}`]
  const out: Made[] = []
  const frameAt = p.durationMs > 2000 ? '1' : '0'
  const { stdout: png } = await run(
    'ffmpeg',
    ['-v', 'error', '-ss', frameAt, ...input, ...stream, '-frames:v', '1', '-map_metadata', '-1', '-f', 'image2pipe', '-vcodec', 'png', '-threads', '1', 'pipe:1'],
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
        '-v', 'error', ...input, ...stream, '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1',
        '-vf', `${scale},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-profile:v', 'main',
        '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-movflags', '+faststart', '-threads', '1', '-y', target,
      ],
      ENCODE_SECONDS,
    )
    const made = await probe('video/mp4', target)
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
  const p = await probe(type, file)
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
      durationMs: (await probe('audio/mp4', target)).durationMs,
      body: await readFile(target),
      processor: `ffmpeg ${tools().ffmpeg}; aac 48k mono; v1`,
    },
  ]
}

/** The first page as WebP at 720 and 1080 pixels wide. */
export async function makePage(_type: string, file: string, dir: string): Promise<Made[]> {
  await run('pdftoppm', ['-f', '1', '-l', '1', '-png', '-scale-to', '1600', file, join(dir, 'page')], PAGE_SECONDS)
  const name = (await readdir(dir)).find((f) => f.startsWith('page') && f.endsWith('.png'))
  if (!name) throw new Unmakeable('This document has no pages')
  const png = await readFile(join(dir, name))
  const out: Made[] = []
  for (const w of [720, 1080]) {
    const r = await sharp(png, { limitInputPixels: 100_000_000 }).resize({ width: w, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true })
    out.push({ profile: 'page', variant: `w${w}`, mediaType: 'image/webp', ext: 'webp', width: r.info.width, height: r.info.height, durationMs: null, body: r.data, processor: `pdftoppm ${tools().pdftoppm}; sharp webp q80; v1` })
    if (r.info.width < w) break
  }
  return out
}
