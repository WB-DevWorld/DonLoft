import { readFile, stat } from 'node:fs/promises'
import { inflateRawSync } from 'node:zlib'
import { DocumentRefused, OFFICE_TYPES, PDF, type Documents } from './documents.ts'
import { run, tools, Unmakeable } from './makers.ts'

/**
 * The words in a file, for searching (docs/text-search.md). Newer Office files are zips of XML and are
 * read here, in memory-safe code with limits. A PDF needs pdftotext, and an Office file from before
 * 2007 needs LibreOffice, which only the closed document service has.
 */

/** Characters kept of one file: about 150 pages. */
export const MAX_CHARS = 400_000
/** Larger files are not read for their words. */
export const MAX_READ_BYTES = 50 * 1024 ** 2
/** What one Office file may unpack to while it is read. */
const MAX_UNPACKED = 64 * 1024 ** 2
const MAX_PLAIN_BYTES = 2 * 1024 ** 2

const PLAIN = new Set(['text/plain', 'text/markdown', 'text/csv'])
const word = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const excel = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const powerpoint = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
/** Which parts of a zipped document hold what people wrote. */
const PARTS: Record<string, RegExp> = {
  [word]: /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/,
  [powerpoint]: /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/,
  [excel]: /^xl\/(sharedStrings|workbook|worksheets\/sheet\d+)\.xml$/,
  'application/vnd.oasis.opendocument.text': /^content\.xml$/,
  'application/vnd.oasis.opendocument.spreadsheet': /^content\.xml$/,
  'application/vnd.oasis.opendocument.presentation': /^content\.xml$/,
}

/** Every type with words that DonLoft can read somewhere. */
export const ALL_TYPES = [...new Set([...PLAIN, ...Object.keys(PARTS), PDF, ...OFFICE_TYPES])]

/** The types whose words can be read here. */
export function readableTypes(documents: Documents | null): string[] {
  return [...PLAIN, ...Object.keys(PARTS), ...(documents || tools().pdftoppm ? [PDF] : []), ...(documents ? [...OFFICE_TYPES].filter((t) => !(t in PARTS)) : [])]
}

export async function readWords(type: string, file: string, documents: Documents | null): Promise<string> {
  const { size } = await stat(file)
  if (size > MAX_READ_BYTES) throw new Unmakeable('Too large to read for its words')
  if (PLAIN.has(type)) return plain((await readFile(file)).subarray(0, MAX_PLAIN_BYTES))
  if (type in PARTS) return zipped(type, await readFile(file))
  if (documents)
    return documents.text(type, file).catch((e) => {
      throw e instanceof DocumentRefused ? new Unmakeable(e.message) : e
    })
  if (type !== PDF) throw new Unmakeable('Nothing here reads this kind of file')
  const { stdout } = await run('pdftotext', ['-l', '300', '-enc', 'UTF-8', '-nopgbrk', file, '-'], 60, 4 * MAX_CHARS)
  return stdout.toString('utf8')
}

function plain(b: Buffer) {
  if (b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le', 2)
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.subarray(2, b.length - (b.length % 2))).swap16().toString('utf16le')
  const text = b.toString('utf8')
  // Older programs on Windows wrote one byte for each letter.
  return text.slice(0, 10_000).includes('\ufffd') ? b.toString('latin1') : text
}

/** The files in a zip whose name fits, unpacked, in the order of its list. */
export function* unzip(b: Buffer, wanted: RegExp): Generator<[string, Buffer]> {
  const broken = () => new Unmakeable('This file is damaged')
  const end = b.lastIndexOf('PK\x05\x06', undefined, 'latin1')
  if (end < 0 || end + 22 > b.length) throw broken()
  const count = b.readUInt16LE(end + 10)
  let at = b.readUInt32LE(end + 16)
  let left = MAX_UNPACKED
  for (let i = 0; i < count; i++) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) throw broken()
    const method = b.readUInt16LE(at + 10)
    const packed = b.readUInt32LE(at + 20)
    const name = b.toString('utf8', at + 46, at + 46 + b.readUInt16LE(at + 28))
    const local = b.readUInt32LE(at + 42)
    // A document with a password says so here.
    if (b.readUInt16LE(at + 8) & 1) throw new Unmakeable('This file has a password')
    at += 46 + b.readUInt16LE(at + 28) + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32)
    if (!wanted.test(name)) continue
    if (local + 30 > b.length || b.readUInt32LE(local) !== 0x04034b50) throw broken()
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28)
    const raw = b.subarray(from, from + packed)
    let part: Buffer
    try {
      part = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: left })
    } catch (e) {
      throw (e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? new Unmakeable('This file opens into too much') : broken()
    }
    left -= part.length
    if (left <= 0) throw new Unmakeable('This file opens into too much')
    yield [name, part]
  }
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const entities = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (all, hex?: string, dec?: string, name?: string) => {
    if (name) return ENTITY[name.toLowerCase()]!
    const n = hex ? parseInt(hex, 16) : Number(dec)
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all
  })

/*
 * No part of these patterns can match "<", so a file made of thousands of them costs no more time than
 * any other of its size.
 */
/** What ends a word: a paragraph, a line, a tab, a cell. Other tags can stand inside one. */
const BREAKS = /<\/?(?:w:p|w:br|w:tab|w:cr|w:tc|a:p|a:br|a:tc|si|t|sheet|text:p|text:h|text:s|text:tab|text:line-break|table:table-cell)\b[^<>]*>/g
/** The instructions behind a field, and what was deleted while changes were tracked. */
const HIDDEN = /<w:(?:instrText|delText)\b[^<>]*>[^<]*/g
const TAGS = /<[^<>]*>/g

function zipped(type: string, b: Buffer) {
  let out = ''
  for (const [name, part] of unzip(b, PARTS[type]!)) {
    const xml = part.toString('utf8')
    out += ' ' + (name.startsWith('xl/') ? cells(name, xml) : entities(xml.replace(HIDDEN, '').replace(BREAKS, ' ').replace(TAGS, '')))
    if (out.length > 4 * MAX_CHARS) break
  }
  return out
}

/** Of a spreadsheet: its words, the names of its sheets, and long whole numbers, which are often references. */
function cells(name: string, xml: string) {
  if (name === 'xl/sharedStrings.xml') return entities(xml.replace(BREAKS, ' ').replace(TAGS, ''))
  if (name === 'xl/workbook.xml') return entities([...xml.matchAll(/<sheet\b[^<>]*?\bname="([^"<>]*)"/g)].map((m) => m[1]).join(' '))
  const found: string[] = []
  for (const m of xml.matchAll(/<c\b([^<>]*)>|<v>([^<]*)<\/v>|<t\b[^<>]*>([^<]*)<\/t>/g)) {
    if (m[1] !== undefined) found.push(/\bt="s"/.test(m[1]) ? 's' : '')
    else if (m[3] !== undefined) found.push(m[3])
    // A cell of type "s" holds the number of a shared string, not a number.
    else if (found.at(-1) !== 's' && /^\d{5,}$/.test(m[2]!)) found.push(m[2]!)
  }
  return entities(found.filter((x) => x && x !== 's').join(' '))
}

/**
 * Words as they are stored and as they are looked for: without accents, so "cafe" finds "café", and
 * apart where PostgreSQL would keep them together as an address, a file name or a negative number:
 * "2026" finds "INV-2026/14", and "mensah" finds "mensah@example.com".
 */
export const plainWords = (s: string) =>
  whole(
    s
      .slice(0, 4 * MAX_CHARS)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f\u00ad\u200b-\u200d\ufeff]/g, '')
      .normalize('NFC')
      .replace(/[/\\_@]|(?<=\p{L})[.:](?=[\p{L}\p{N}])|(?<=\p{N})\.(?=\p{L})|(?<=[\p{L}\p{N}])-(?=\p{N})/gu, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\s\u0000-\u001f]+/g, ' ')
      .trim()
      .slice(0, MAX_CHARS),
  )
/** Without half characters, which a cut can leave and PostgreSQL refuses. */
export const whole = (s: string) => s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, ' ')
