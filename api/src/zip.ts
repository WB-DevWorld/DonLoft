import type { Readable } from 'node:stream'
import { crc32 } from 'node:zlib'

/**
 * A ZIP written while it is sent, from files whose sizes are known: nothing is kept in memory or on
 * disk, and the size of the whole is known before the first byte. Files are not compressed, because
 * photos, video and documents hardly get smaller. They are written as uncompressed DEFLATE blocks and
 * not as "stored", so programs that read a ZIP from the front can find where each file ends.
 */
export interface ZipFile {
  /** With folders, separated by '/'. */
  path: string
  bytes: number
  modified: Date
}

const BLOCK = 0xffff
const MAX32 = 0xffffffff
const MAX16 = 0xffff
const packed = (bytes: number) => bytes + 5 * Math.max(1, Math.ceil(bytes / BLOCK))

interface Placed extends ZipFile {
  name: Buffer
  packed: number
  offset: number
  /** Too large for 32 bits. */
  large: boolean
}
function place(files: ZipFile[]) {
  let at = 0
  const placed = files.map((f): Placed => {
    const p = { ...f, name: Buffer.from(f.path, 'utf8'), packed: packed(f.bytes), offset: at, large: packed(f.bytes) >= MAX32 }
    at += 30 + p.name.length + (p.large ? 20 : 0) + p.packed + (p.large ? 24 : 16)
    return p
  })
  return { placed, directoryAt: at }
}
/** The fields of the ZIP64 part of a directory entry, in the order the format asks for. */
const wide = (p: Placed) => [...(p.large ? [p.bytes, p.packed] : []), ...(p.offset >= MAX32 ? [p.offset] : [])]
const directorySize = (placed: Placed[]) =>
  placed.reduce((n, p) => n + 46 + p.name.length + (wide(p).length ? 4 + 8 * wide(p).length : 0), 0)
const needs64 = (count: number, at: number, size: number) => count >= MAX16 || at >= MAX32 || size >= MAX32

export function zipSize(files: ZipFile[]) {
  const { placed, directoryAt } = place(files)
  const size = directorySize(placed)
  return directoryAt + size + (needs64(files.length, directoryAt, size) ? 76 : 0) + 22
}

/** Little-endian numbers of 2, 4 or 8 bytes in a row. */
function fields(...parts: [2 | 4 | 8, number][]) {
  const b = Buffer.alloc(parts.reduce((n, [size]) => n + size, 0))
  let at = 0
  for (const [size, value] of parts) {
    if (size === 8) b.writeBigUInt64LE(BigInt(value), at)
    else b.writeUIntLE(value, at, size)
    at += size
  }
  return b
}
/** The time and date of the format: UTC, two seconds exact, from 1980. */
function stamp(d: Date): [number, number] {
  if (d.getUTCFullYear() < 1980) return [0, 33]
  return [
    (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  ]
}
/** Bit 3: checksum and sizes follow the file. Bit 11: names are UTF-8. */
const FLAGS = 0x0808
const DEFLATE = 8

/** The ZIP's bytes. `open` is asked for each file when its turn comes; if it throws, the ZIP breaks off. */
export async function* zip(files: ZipFile[], open: (index: number) => Promise<Readable>): AsyncGenerator<Buffer> {
  const { placed, directoryAt } = place(files)
  const sums: number[] = []
  for (const [i, p] of placed.entries()) {
    const body = await open(i)
    try {
      const [time, date] = stamp(p.modified)
      const size = p.large ? MAX32 : 0
      yield Buffer.concat([
        fields([4, 0x04034b50], [2, p.large ? 45 : 20], [2, FLAGS], [2, DEFLATE], [2, time], [2, date], [4, 0], [4, size], [4, size], [2, p.name.length], [2, p.large ? 20 : 0]),
        p.name,
        ...(p.large ? [fields([2, 1], [2, 16], [8, 0], [8, 0])] : []),
      ])
      let sum = 0
      let left = p.bytes
      let inBlock = 0
      const block = () => {
        inBlock = Math.min(BLOCK, left)
        return Buffer.concat([Buffer.from([inBlock === left ? 1 : 0]), fields([2, inBlock], [2, inBlock ^ BLOCK])])
      }
      if (!left) yield block()
      for await (const part of body) {
        let chunk = Buffer.from(part as Uint8Array)
        if (chunk.length > left) throw new Error('A file in a ZIP is longer than its record says.')
        sum = crc32(chunk, sum)
        while (chunk.length) {
          if (!inBlock) yield block()
          const take = chunk.subarray(0, inBlock)
          yield take
          inBlock -= take.length
          left -= take.length
          chunk = chunk.subarray(take.length)
        }
      }
      if (left) throw new Error('A file in a ZIP is shorter than its record says.')
      sums.push(sum)
      const long = p.large ? 8 : 4
      yield fields([4, 0x08074b50], [4, sum], [long, p.packed], [long, p.bytes])
    } finally {
      body.destroy()
    }
  }
  for (const [i, p] of placed.entries()) {
    const [time, date] = stamp(p.modified)
    const extra = wide(p)
    const version = extra.length ? 45 : 20
    yield Buffer.concat([
      fields(
        [4, 0x02014b50], [2, version], [2, version], [2, FLAGS], [2, DEFLATE], [2, time], [2, date], [4, sums[i]!],
        [4, p.large ? MAX32 : p.packed], [4, p.large ? MAX32 : p.bytes], [2, p.name.length], [2, extra.length ? 4 + 8 * extra.length : 0],
        [2, 0], [2, 0], [2, 0], [4, 0], [4, Math.min(p.offset, MAX32)],
      ),
      p.name,
      ...(extra.length ? [fields([2, 1], [2, 8 * extra.length], ...extra.map((n): [8, number] => [8, n]))] : []),
    ])
  }
  const size = directorySize(placed)
  const n = placed.length
  if (needs64(n, directoryAt, size))
    yield Buffer.concat([
      fields([4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, n], [8, n], [8, size], [8, directoryAt]),
      fields([4, 0x07064b50], [4, 0], [8, directoryAt + size], [4, 1]),
    ])
  yield fields([4, 0x06054b50], [2, 0], [2, 0], [2, Math.min(n, MAX16)], [2, Math.min(n, MAX16)], [4, Math.min(size, MAX32)], [4, Math.min(directoryAt, MAX32)], [2, 0])
}
