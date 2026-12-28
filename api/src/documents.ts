import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { request } from 'node:http'

/**
 * The closed service that opens documents (deploy/documents, docs/document-previews.md). It has no
 * network, so it is reached over a socket in a folder that both containers see. This side trusts
 * nothing it answers: a picture is decoded and drawn again, words are only words.
 */
export interface Documents {
  /** The first page as PNG. */
  page(type: string, file: string): Promise<Buffer>
  /** The words, in UTF-8. */
  text(type: string, file: string): Promise<string>
  /** Whether it answers. */
  up(): Promise<boolean>
}
/** The service is not there, or has too much to do. It says nothing about the file. */
export class DocumentsAway extends Error {}
/** The service looked at the file and cannot open it, and never will. */
export class DocumentRefused extends Error {}

export const PDF = 'application/pdf'
const ooxml = 'application/vnd.openxmlformats-officedocument.'
const odf = 'application/vnd.oasis.opendocument.'
export const OFFICE_TYPES = new Set([
  'application/msword',
  'application/rtf',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  ...['wordprocessingml.document', 'spreadsheetml.sheet', 'presentationml.presentation'].map((x) => ooxml + x),
  ...['text', 'spreadsheet', 'presentation'].map((x) => odf + x),
])

const LARGEST_ANSWER = 64 * 1024 ** 2

export function documentsAt(socketPath: string, { waitMs = 5 * 60_000 } = {}): Documents {
  function ask(method: string, path: string, file?: string, size = 0): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      let connected = false
      const body = file ? createReadStream(file) : null
      const fail = (e: Error) => {
        body?.destroy()
        req.destroy()
        reject(e)
      }
      // A new connection each time: on a kept one, a service that died could not be told from one that was never there.
      const req = request({ socketPath, method, path, agent: false, headers: body ? { 'Content-Length': size } : {} }, (res) => {
        const parts: Buffer[] = []
        let got = 0
        res.on('data', (part: Buffer) => {
          got += part.length
          if (got > LARGEST_ANSWER) return fail(new DocumentRefused('The answer was too large'))
          parts.push(part)
        })
        res.on('error', fail)
        res.on('end', () => {
          const answer = Buffer.concat(parts)
          if (res.statusCode === 200) return resolve(answer)
          const why = answer.toString('utf8').slice(0, 200)
          if (res.statusCode === 503) return fail(new DocumentsAway(why))
          // 413, 415 and 422 are about this file; anything else may go better next time.
          fail(res.statusCode! < 500 ? new DocumentRefused(why) : new Error(why))
        })
      })
      // Others may be before this one, and each may take a minute.
      req.setTimeout(waitMs, () => fail(new Error('The document service did not answer in time')))
      req.on('socket', (s) => s.on('connect', () => (connected = true)))
      req.on('error', (e) => {
        fail(connected ? new Error(`The document service stopped while it read this file: ${e.message}`) : new DocumentsAway(`The document service cannot be reached: ${e.message}`))
      })
      if (body) {
        body.on('error', fail)
        body.pipe(req)
      } else req.end()
    })
  }
  const send = async (what: string, type: string, file: string) => ask('POST', `/${what}?type=${encodeURIComponent(type)}`, file, (await stat(file)).size)
  return {
    page: (type, file) => send('page', type, file),
    text: async (type, file) => (await send('text', type, file)).toString('utf8'),
    up: () => ask('GET', '/health').then(
      () => true,
      () => false,
    ),
  }
}
