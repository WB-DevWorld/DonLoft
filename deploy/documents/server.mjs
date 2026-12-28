// Turns documents into a picture of their first page, or into their words (docs/document-previews.md).
//
// It opens files that strangers made with large old programs, so it is built to be broken into: it
// runs in a container without a network, without keys and without a disk that lasts. DonLoft's API
// hands it one file at a time over a socket in a shared folder and gets a PNG or plain text back.
//
//   POST /page?type=application/pdf   the file   ->  200 image/png | 422 why not
//   POST /text?type=application/msword the file  ->  200 text/plain | 422 why not
//   GET  /health                                  ->  200
import { spawn } from 'node:child_process'
import { chmodSync, createWriteStream, mkdirSync, rmSync } from 'node:fs'
import { mkdir, mkdtemp, open, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'

const SOCKET = process.env.SOCKET ?? '/run/documents/socket'
const MAX_BYTES = Number(process.env.MAX_BYTES ?? 100 * 1024 ** 2)
const SECONDS = Number(process.env.SECONDS ?? 60)
/** Enough to find a document by its words, and to keep a hostile one from filling the memory. */
const MAX_TEXT = 4 * 1024 ** 2
/** Pages of an old Office file that are read for their words. */
const TEXT_PAGES = '1-100'
/** Ends itself after this many files. Docker starts it again, clean. */
const FILES = Number(process.env.FILES ?? 200)
/** Files that may wait for the one being worked on. */
const WAITING = 8

const o = 'application/vnd.openxmlformats-officedocument.'
const odf = 'application/vnd.oasis.opendocument.'
/** What it opens: the ending LibreOffice gets, and the program that draws it. */
const KINDS = {
  'application/pdf': ['pdf', null],
  'application/msword': ['doc', 'writer'],
  [`${o}wordprocessingml.document`]: ['docx', 'writer'],
  'application/rtf': ['rtf', 'writer'],
  [`${odf}text`]: ['odt', 'writer'],
  'application/vnd.ms-excel': ['xls', 'calc'],
  [`${o}spreadsheetml.sheet`]: ['xlsx', 'calc'],
  [`${odf}spreadsheet`]: ['ods', 'calc'],
  'application/vnd.ms-powerpoint': ['ppt', 'impress'],
  [`${o}presentationml.presentation`]: ['pptx', 'impress'],
  [`${odf}presentation`]: ['odp', 'impress'],
}

/** Something about this file. The answer is 422 and the API does not ask again. */
class Refused extends Error {}

/** Runs a program with nothing of this one's surroundings, and ends it with everything it started. */
function run(command, args, dir) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: dir,
      detached: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        TMPDIR: dir,
        LANG: 'C.UTF-8',
        SAL_USE_VCLPLUGIN: 'svp',
      },
    })
    let said = ''
    let late = false
    child.stderr.on('data', (d) => {
      if (said.length < 2000) said += d
    })
    const end = () => {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        // Already gone.
      }
    }
    const timer = setTimeout(() => {
      late = true
      end()
    }, SECONDS * 1000)
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timer)
      end()
      if (late) reject(new Refused(`${command} took too long`))
      else if (code !== 0)
        reject(
          new Refused(
            `${command} could not read this file: ${said.trim().split('\n').at(-1) || code}`,
          ),
        )
      else resolve()
    })
  })
}

const setting = (path, name, value) =>
  `<item oor:path="/org.openoffice.Office.Common/Security/${path}"><prop oor:name="${name}" oor:op="fuse"><value>${value}</value></prop></item>`
/** No macros, and nothing fetched from elsewhere. There is no network either. */
const SETTINGS = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
${setting('Scripting', 'MacroSecurityLevel', 3)}
${setting('Scripting', 'DisableMacrosExecution', true)}
${setting('Scripting', 'DisableActiveContent', true)}
${setting('Scripting', 'BlockUntrustedRefererLinks', true)}
</oor:items>
`

/** An Office file as a PDF of these pages. A new LibreOffice for each, so none sees the one before. */
async function toPdf(file, program, pages, dir) {
  const profile = join(dir, 'profile')
  await mkdir(join(profile, 'user'), { recursive: true })
  await writeFile(join(profile, 'user', 'registrymodifications.xcu'), SETTINGS)
  const filter = `pdf:${program}_pdf_Export:${JSON.stringify({ PageRange: { type: 'string', value: pages } })}`
  const out = join(dir, 'out')
  await run(
    'soffice',
    [
      `-env:UserInstallation=${pathToFileURL(profile)}`,
      '--headless',
      '--norestore',
      '--nologo',
      '--nodefault',
      '--nolockcheck',
      '--convert-to',
      filter,
      '--outdir',
      out,
      file,
    ],
    dir,
  )
  // It ends well even when it could not read the file. Then there is no PDF.
  const made = (await readdir(out).catch(() => [])).find((f) => f.endsWith('.pdf'))
  if (!made) throw new Refused('LibreOffice could not read this file')
  return join(out, made)
}

async function page(pdf, dir) {
  await run(
    'pdftoppm',
    ['-f', '1', '-l', '1', '-png', '-scale-to', '1600', pdf, join(dir, 'page')],
    dir,
  )
  const made = (await readdir(dir)).find((f) => /^page.*\.png$/.test(f))
  if (!made) throw new Refused('This document has no pages')
  return { type: 'image/png', body: await readFile(join(dir, made)) }
}

async function text(pdf, dir) {
  const out = join(dir, 'words.txt')
  await run('pdftotext', ['-enc', 'UTF-8', '-nopgbrk', pdf, out], dir)
  const file = await open(out)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(MAX_TEXT), 0, MAX_TEXT, 0)
    return { type: 'text/plain; charset=utf-8', body: buffer.subarray(0, bytesRead) }
  } finally {
    await file.close()
  }
}

async function work(what, type, req) {
  const [ending, program] = KINDS[type]
  const dir = await mkdtemp(join(tmpdir(), 'document-'))
  try {
    const file = join(dir, `file.${ending}`)
    let size = 0
    await pipeline(
      req,
      async function* (parts) {
        for await (const part of parts) {
          size += part.length
          if (size > MAX_BYTES) throw new Refused('This file is too large')
          yield part
        }
      },
      createWriteStream(file, { mode: 0o600 }),
    )
    const pdf = program ? await toPdf(file, program, what === 'page' ? '1' : TEXT_PAGES, dir) : file
    return await (what === 'page' ? page(pdf, dir) : text(pdf, dir))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

let last = Promise.resolve()
let waiting = 0
let done = 0

const server = createServer((req, res) => {
  const answer = (status, body, type = 'text/plain; charset=utf-8') => {
    if (res.headersSent || res.destroyed) return
    res.writeHead(status, {
      'Content-Type': type,
      'Content-Length': Buffer.byteLength(body),
      Connection: 'close',
    })
    res.end(body)
  }
  const url = new URL(req.url, 'http://documents')
  if (req.method === 'GET' && url.pathname === '/health') return answer(200, 'ok')
  const what = url.pathname.slice(1)
  const type = url.searchParams.get('type')
  if (req.method !== 'POST' || !['page', 'text'].includes(what)) return answer(404, 'Nothing here')
  if (!Object.hasOwn(KINDS, type ?? '')) return answer(415, 'Not a document this opens')
  if (waiting >= WAITING) return answer(503, 'Busy')
  waiting++
  last = last.then(async () => {
    try {
      if (req.destroyed) return
      const made = await work(what, type, req)
      answer(200, made.body, made.type)
    } catch (e) {
      if (!(e instanceof Refused)) console.error(e)
      answer(e instanceof Refused ? 422 : 500, e instanceof Refused ? e.message : 'Failed')
    } finally {
      waiting--
      if (++done >= FILES) stop()
    }
  })
})
// A file may wait for the ones before it.
server.requestTimeout = 0
server.headersTimeout = 60_000

function stop() {
  server.close(() => process.exit(0))
  // The answer on its way gets there; whoever waits is told to come back by the closed connection.
  setTimeout(() => process.exit(0), 5000).unref()
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)

mkdirSync(join(SOCKET, '..'), { recursive: true })
rmSync(SOCKET, { force: true })
server.listen(SOCKET, () => {
  chmodSync(SOCKET, 0o600)
  console.log(`Documents: listening on ${SOCKET}`)
})
