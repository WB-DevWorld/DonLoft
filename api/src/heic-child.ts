// Runs by itself, never imported: one HEIC photo on stdin, one PNG on stdout. See src/hevc.ts for
// why it is a process of its own. It may read no file but this one and the decoder, so it imports
// nothing else of ours.
import { createRequire } from 'node:module'
import { crc32, deflateSync } from 'node:zlib'

/** The parts of libheif's C interface used here. Every number is an address or a plain value. */
interface Heif {
  HEAPU8: Uint8Array
  _malloc(bytes: number): number
  _heif_context_alloc(): number
  _heif_context_get_security_limits(context: number): number
  _heif_context_read_from_memory_without_copy(error: number, context: number, at: number, bytes: number, options: number): void
  _heif_context_get_primary_image_handle(error: number, context: number, out: number): void
  _heif_image_handle_get_width(handle: number): number
  _heif_image_handle_get_height(handle: number): number
  _heif_image_handle_get_raw_color_profile_size(handle: number): number
  _heif_image_handle_get_raw_color_profile(error: number, handle: number, out: number): void
  _heif_image_handle_get_number_of_metadata_blocks(handle: number, type: number): number
  _heif_image_handle_get_list_of_metadata_block_IDs(handle: number, type: number, out: number, count: number): number
  _heif_image_handle_get_metadata_content_type(handle: number, id: number): number
  _heif_image_handle_get_metadata_size(handle: number, id: number): number
  _heif_image_handle_get_metadata(error: number, handle: number, id: number, out: number): void
  _heif_decode_image(error: number, handle: number, out: number, colorspace: number, chroma: number, options: number): void
  _heif_image_get_plane_readonly(image: number, channel: number, stride: number): number
}
const RGB = 1
const INTERLEAVED_RGB = 10
const INTERLEAVED = 10

/** iPhones make 12, 24 and 48 megapixels. */
const MAX_PIXELS = 50_000_000
const MAX_MEMORY = 512n * 1024n * 1024n
const MAX_EXTRA = 1024 * 1024
/** The largest size made from a photo; more than twice that is made smaller here, to save memory. */
const WIDEST = 1600

function fail(why: string): never {
  process.stderr.write(why + '\n')
  process.exit(1)
}

async function main() {
  const parts: Buffer[] = []
  for await (const d of process.stdin) parts.push(d as Buffer)
  const input = Buffer.concat(parts)

  // The decoder's own messages would end up in the picture.
  console.log = console.info = () => {}
  const lib = (createRequire(import.meta.url)(process.argv[2]!) as () => Heif)()
  const need = (bytes: number) => lib._malloc(bytes) || fail('not enough memory')
  // The decoder's memory moves when it grows, so it is looked up each time.
  const view = () => new DataView(lib.HEAPU8.buffer)
  const u32 = (at: number) => view().getUint32(at, true)
  const copy = (at: number, bytes: number) => Buffer.from(lib.HEAPU8.slice(at, at + bytes))
  const text = (at: number) => {
    let end = at
    while (at && end - at < 200 && lib.HEAPU8[end]) end++
    return copy(at, end - at).toString('latin1')
  }
  const error = need(16)
  const out = need(8)
  const check = () => {
    if (u32(error)) fail(text(u32(error + 8)) || `error ${u32(error)}`)
  }

  const context = lib._heif_context_alloc()
  // struct heif_security_limits: the largest picture, then the largest block and all memory together.
  const limits = lib._heif_context_get_security_limits(context)
  view().setBigUint64(limits + 8, BigInt(MAX_PIXELS), true)
  view().setBigUint64(limits + 40, MAX_MEMORY, true)
  view().setBigUint64(limits + 64, MAX_MEMORY, true)

  const at = need(input.length || 1)
  lib.HEAPU8.set(input, at)
  lib._heif_context_read_from_memory_without_copy(error, context, at, input.length, 0)
  check()
  lib._heif_context_get_primary_image_handle(error, context, out)
  check()
  const photo = u32(out)
  const width = lib._heif_image_handle_get_width(photo)
  const height = lib._heif_image_handle_get_height(photo)
  if (width < 1 || height < 1) fail('it has no size')
  if (width * height > MAX_PIXELS) fail('it has too many pixels')

  // The colours are meant for this profile (Display P3 on an iPhone).
  let profile: Buffer | undefined
  const bytes = lib._heif_image_handle_get_raw_color_profile_size(photo)
  if (bytes > 0 && bytes <= MAX_EXTRA) {
    const p = need(bytes)
    lib._heif_image_handle_get_raw_color_profile(error, photo, p)
    if (!u32(error)) profile = copy(p, bytes)
  }
  // Whether an AI made the picture stands here; src/renditions.ts keeps that and nothing else.
  let xmp: Buffer | undefined
  const blocks = Math.min(lib._heif_image_handle_get_number_of_metadata_blocks(photo, 0), 20)
  const ids = need(4 * blocks || 4)
  const found = lib._heif_image_handle_get_list_of_metadata_block_IDs(photo, 0, ids, blocks)
  for (let i = 0; i < found; i++) {
    const id = u32(ids + 4 * i)
    const size = lib._heif_image_handle_get_metadata_size(photo, id)
    if (text(lib._heif_image_handle_get_metadata_content_type(photo, id)) !== 'application/rdf+xml' || size < 1 || size > MAX_EXTRA) continue
    const p = need(size)
    lib._heif_image_handle_get_metadata(error, photo, id, p)
    if (!u32(error)) xmp = copy(p, size)
  }

  // The decoder turns the photo upright itself.
  lib._heif_decode_image(error, photo, out, RGB, INTERLEAVED_RGB, 0)
  check()
  const plane = lib._heif_image_get_plane_readonly(u32(out), INTERLEAVED, error)
  const stride = u32(error)
  if (!plane || stride < width * 3 || plane + stride * height > lib.HEAPU8.length) fail('it has no picture')

  // Average whole blocks of pixels; the exact sizes are made from the result.
  const n = Math.max(1, Math.floor(width / WIDEST))
  const w = Math.floor(width / n)
  const h = Math.max(1, Math.floor(height / n))
  const deep = Math.min(n, height)
  const rows = Buffer.alloc((w * 3 + 1) * h)
  const from = lib.HEAPU8
  for (let y = 0, o = 0; y < h; y++) {
    o++ // Each PNG row starts with its filter: none.
    if (n === 1) {
      rows.set(from.subarray(plane + y * stride, plane + y * stride + w * 3), o)
      o += w * 3
      continue
    }
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++) {
        let sum = 0
        for (let j = 0; j < deep; j++) {
          const p = plane + (y * n + j) * stride + x * n * 3 + c
          for (let i = 0; i < n; i++) sum += from[p + i * 3]!
        }
        rows[o++] = Math.round(sum / (n * deep))
      }
  }

  const chunk = (name: string, ...data: Buffer[]) => {
    const body = Buffer.concat([Buffer.from(name, 'latin1'), ...data])
    const head = Buffer.alloc(4)
    head.writeUInt32BE(body.length - 4)
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc32(body))
    return Buffer.concat([head, body, tail])
  }
  const size = Buffer.alloc(13)
  size.writeUInt32BE(w, 0)
  size.writeUInt32BE(h, 4)
  size.set([8, 2, 0, 0, 0], 8)
  const png = Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', size),
    ...(profile ? [chunk('iCCP', Buffer.from('p\0\0', 'latin1'), deflateSync(profile))] : []),
    ...(xmp ? [chunk('iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0', 'latin1'), xmp)] : []),
    chunk('IDAT', deflateSync(rows, { level: 1 })),
    chunk('IEND'),
  ])
  process.stdout.write(png, () => process.exit(0))
}

main().catch((e) => fail(e instanceof Error ? e.message : 'the decoder stopped'))
