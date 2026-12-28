import type { Readable } from 'node:stream'
import { mediaTypeFor } from './media.ts'
import type { BlobStore, ByteRange } from './storage.ts'

/**
 * What a file really is, from its first bytes, and whether an archive opens into far more than it
 * should. Both look at a few parts of the file, never all of it, so an upload does not wait for them.
 */

const HEAD_BYTES = 8192
/** An archive is refused when it says it opens into more than this... */
export const BOMB_BYTES = 1024 ** 3
/** ...and more than this many times its own size. Office files and photos stay far below 100. */
export const BOMB_RATIO = 200
export const BOMB_ENTRIES = 1_000_000

/** Reads one range of the file being checked. */
type Reader = (range: ByteRange) => Promise<Buffer>

async function collect(from: Readable) {
  const chunks: Buffer[] = []
  for await (const c of from) chunks.push(c as Buffer)
  return Buffer.concat(chunks)
}

const ascii = (b: Buffer, at: number, text: string) => b.toString('latin1', at, at + text.length) === text
const starts = (b: Buffer, ...bytes: number[]) => b.length >= bytes.length && bytes.every((x, i) => b[i] === x)

/** The type the first bytes show, or null when they show nothing. */
export function sniff(b: Buffer): string | null {
  if (ascii(b, 0, '%PDF')) return 'application/pdf'
  if (starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (starts(b, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return 'image/gif'
  if (ascii(b, 0, 'RIFF')) {
    if (ascii(b, 8, 'WEBP')) return 'image/webp'
    if (ascii(b, 8, 'WAVE')) return 'audio/wav'
    if (ascii(b, 8, 'AVI ')) return 'video/x-msvideo'
  }
  if (starts(b, 0x49, 0x49, 0x2a, 0x00) || starts(b, 0x4d, 0x4d, 0x00, 0x2a)) return 'image/tiff'
  if (ascii(b, 4, 'ftyp')) {
    const brand = b.toString('latin1', 8, 12)
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
    if (/^(hei[cxms]|hev[cxms]|mif1|msf1)$/.test(brand)) return 'image/heic'
    if (brand === 'qt  ') return 'video/quicktime'
    if (/^M4[AB] $/.test(brand)) return 'audio/mp4'
    return 'video/mp4'
  }
  if (starts(b, 0x1a, 0x45, 0xdf, 0xa3)) return b.subarray(0, 64).includes('webm') ? 'video/webm' : 'video/x-matroska'
  if (ascii(b, 0, 'OggS')) return 'audio/ogg'
  if (ascii(b, 0, 'fLaC')) return 'audio/flac'
  if (ascii(b, 0, 'ID3') && b.length > 3 && b[3]! < 0x10) return 'audio/mpeg'
  // An MPEG audio frame of layer II or III. Text in UTF-16 starts with FF FE, which is neither.
  if (b.length > 1 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && [1, 2].includes((b[1]! >> 1) & 3)) return 'audio/mpeg'
  if (ascii(b, 0, 'PK\x03\x04') || ascii(b, 0, 'PK\x05\x06') || ascii(b, 0, 'PK\x07\x08')) return 'application/zip'
  if (ascii(b, 0, '{\\rtf')) return 'application/rtf'
  if (starts(b, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return OLE
  if (starts(b, 0x1f, 0x8b)) return 'application/gzip'
  if (ascii(b, 0, 'Rar!\x1a\x07')) return 'application/vnd.rar'
  if (starts(b, 0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c)) return 'application/x-7z-compressed'
  // Some writers put a few bytes in front of a PDF, and readers accept it.
  if (b.subarray(0, 1024).includes('%PDF-') && b.subarray(0, 1024).includes(0)) return 'application/pdf'
  return null
}
/** Office files from before 2007, and newer ones with a password. */
const OLE = 'application/x-ole-storage'
const kind = (type: string) => type.split('/')[0]!

/** The type to record: what the name says when the bytes agree, otherwise what the bytes show. */
export function realType(name: string, head: Buffer): string {
  const named = mediaTypeFor(name)
  const found = head.length ? sniff(head) : named
  const unknown = 'application/octet-stream'
  // Many formats are a zip inside (.odt, .apk), so an unknown name is not called an archive.
  if (named === unknown) return found && (found === 'application/pdf' || /^(image|audio|video)\//.test(found)) ? found : unknown
  if (found === named) return named
  const loose = /^(audio|video)\//
  const text = kind(named) === 'text' || named === 'application/json' || named === 'image/svg+xml'
  // Sound and film come in more shapes than these signatures; text has none.
  if (!found) return loose.test(named) || text ? named : unknown
  if (loose.test(named) && loose.test(found)) return named
  if (/officedocument|opendocument|msword|ms-excel|ms-powerpoint/.test(named) && (found === 'application/zip' || found === OLE)) return named
  return found === OLE ? unknown : found
}

/** Whether the file is a Windows, Linux or Mac program. */
async function isProgram(head: Buffer, size: number, read: Reader) {
  if (starts(head, 0x7f, 0x45, 0x4c, 0x46)) return true
  if (head.length >= 8) {
    const magic = head.readUInt32BE(0)
    if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(magic)) return true
    // Mac programs for several processors; the number of them tells it from a Java class.
    if (magic === 0xcafebabe && head.readUInt32BE(4) < 20) return true
  }
  if (!ascii(head, 0, 'MZ') || head.length < 64) return false
  const at = head.readUInt32LE(0x3c)
  if (at + 4 > size) return false
  const mark = at + 4 <= head.length ? head.subarray(at, at + 4) : await read({ start: at, end: at + 3 })
  return ascii(mark, 0, 'PE\0\0')
}

/** Names inside an archive that Windows runs when they are opened, and the part of an Office file that holds macros. */
const RUNS = /\.(exe|scr|com|pif|bat|cmd|msi|lnk|hta|vbs|vbe|jse|wsf|ps1|cpl)[. ]*$|(^|\/)vbaProject\.bin$/i

/** What a zip says is inside it, from the list at its end. Null when that list cannot be read. */
async function zipContents(size: number, read: Reader, stream: (range: ByteRange) => Promise<Readable>) {
  const from = Math.max(0, size - 65_557 - 20)
  const tail = await read({ start: from, end: size - 1 })
  const eocd = tail.lastIndexOf('PK\x05\x06', undefined, 'latin1')
  if (eocd < 0 || eocd + 22 > tail.length) return null
  let entries = tail.readUInt16LE(eocd + 10)
  let length = tail.readUInt32LE(eocd + 12)
  let start = tail.readUInt32LE(eocd + 16)
  if ((entries === 0xffff || length === 0xffffffff || start === 0xffffffff) && eocd >= 20 && ascii(tail, eocd - 20, 'PK\x06\x07')) {
    const at = Number(tail.readBigUInt64LE(eocd - 12))
    if (at + 56 > size) return null
    const big = await read({ start: at, end: at + 55 })
    if (!ascii(big, 0, 'PK\x06\x06')) return null
    entries = Number(big.readBigUInt64LE(32))
    length = Number(big.readBigUInt64LE(40))
    start = Number(big.readBigUInt64LE(48))
  }
  if (entries > BOMB_ENTRIES) return { entries, bytes: 0, runs: false }
  // Something put in front of the zip shifts everything, so count back from the end instead.
  if (start + length > size || length === 0) return length === 0 ? { entries, bytes: 0, runs: false } : null
  let bytes = 0
  let seen = 0
  let runs = false
  let rest: Buffer = Buffer.alloc(0)
  for await (const chunk of await stream({ start, end: start + length - 1 })) {
    rest = rest.length ? Buffer.concat([rest, chunk as Buffer]) : (chunk as Buffer)
    let at = 0
    while (at + 46 <= rest.length) {
      if (!ascii(rest, at, 'PK\x01\x02')) return seen ? { entries: seen, bytes, runs } : null
      const name = rest.readUInt16LE(at + 28)
      const extra = rest.readUInt16LE(at + 30)
      const next = at + 46 + name + extra + rest.readUInt16LE(at + 32)
      if (next > rest.length) break
      let full = rest.readUInt32LE(at + 24)
      if (full === 0xffffffff) {
        // The real size is in the zip64 field, where it always comes first.
        const end = at + 46 + name + extra
        for (let x = at + 46 + name; x + 12 <= end; x += 4 + rest.readUInt16LE(x + 2))
          if (rest.readUInt16LE(x) === 1) {
            full = Number(rest.readBigUInt64LE(x + 4))
            break
          }
      }
      bytes += full
      runs ||= RUNS.test(rest.toString('latin1', at + 46, at + 46 + name))
      if (++seen > BOMB_ENTRIES) return { entries: seen, bytes, runs }
      at = next
    }
    rest = rest.subarray(at)
  }
  return { entries: seen, bytes, runs }
}

async function isBomb(type: string | null, size: number, read: Reader, stream: (range: ByteRange) => Promise<Readable>) {
  const tooMuch = (bytes: number) => bytes > BOMB_BYTES && bytes > size * BOMB_RATIO
  if (type === 'application/zip' && size >= 22) {
    const inside = await zipContents(size, read, stream)
    return !!inside && (inside.entries > BOMB_ENTRIES || tooMuch(inside.bytes))
  }
  // A gzip ends with the size of what it holds, up to 4 GB.
  if (type === 'application/gzip' && size >= 18)
    return tooMuch((await read({ start: size - 4, end: size - 1 })).readUInt32LE(0))
  return false
}

export type Refusal = 'disguised_program' | 'archive_bomb' | 'program_inside' | 'cannot_check'
export interface Looked {
  mediaType: string
  refused?: Refusal
}

/**
 * Look at a stored file before it becomes one of somebody's files. An archive states its own sizes
 * and can lie, and an archive inside another is not opened here: the virus scanner covers both.
 */
export async function inspect(store: BlobStore, key: string, size: number, name: string): Promise<Looked> {
  if (!size) return { mediaType: mediaTypeFor(name) }
  const stream = (range: ByteRange) => store.read(key, range)
  const read: Reader = async (range) => collect(await stream(range))
  const head = await read({ start: 0, end: Math.min(size, HEAD_BYTES) - 1 })
  const mediaType = realType(name, head)
  if (mediaTypeFor(name) !== 'application/octet-stream' && (await isProgram(head, size, read)))
    return { mediaType, refused: 'disguised_program' }
  if (await isBomb(sniff(head), size, read, stream)) return { mediaType, refused: 'archive_bomb' }
  return { mediaType }
}

/**
 * Look harder at a file from somebody without an account. The virus scanner may be switched off, so
 * what runs by itself is refused here, also inside a ZIP or an Office file, and so is what hides it.
 */
export async function inspectSent(store: BlobStore, key: string, size: number, name: string): Promise<Looked> {
  const looked = await inspect(store, key, size, name)
  if (looked.refused || !size) return looked
  const stream = (range: ByteRange) => store.read(key, range)
  const read: Reader = async (range) => collect(await stream(range))
  const head = await read({ start: 0, end: Math.min(size, HEAD_BYTES) - 1 })
  if (await isProgram(head, size, read)) return { ...looked, refused: 'disguised_program' }
  const found = sniff(head)
  // An Office file from before 2007 under a newer name, or one with a password.
  if (found === OLE) return { ...looked, refused: 'cannot_check' }
  if (found !== 'application/zip') return looked
  const inside = size >= 22 ? await zipContents(size, read, stream) : null
  return !inside ? { ...looked, refused: 'cannot_check' } : inside.runs ? { ...looked, refused: 'program_inside' } : looked
}

export const REFUSED: Record<Refusal, string> = {
  disguised_program: 'This file is a program, but its name says it is something else. It was not saved.',
  archive_bomb: 'This archive opens into far more than its size, which can stop a computer. It was not saved.',
  program_inside: 'This file holds a program or a macro, which a file request does not take. It was not saved.',
  cannot_check: 'DonLoft could not check this file: it is damaged, has a password or is in an old Office format. It was not saved.',
}
