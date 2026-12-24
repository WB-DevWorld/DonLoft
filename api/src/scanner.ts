import { connect } from 'node:net'
import type { Readable } from 'node:stream'

/** What a virus scanner said about one file. */
export type Verdict =
  | { result: 'clean' }
  | { result: 'found'; name: string }
  /** It stopped at one of its own limits before the end. */
  | { result: 'limit'; name: string }
export interface Scanner {
  scan(body: Readable): Promise<Verdict>
  /** Its name, version and the date of its virus list. */
  version(): Promise<string>
}
/** The scanner itself cannot be reached. It says nothing about the file. */
export class ScannerDown extends Error {}
/** The file could not be read from storage. It says nothing about the file either. */
export class Unreadable extends Error {}

export interface ClamdOptions {
  connectMs?: number
  /** Longest silence while a file is scanned; above clamd's own MaxScanTime. */
  idleMs?: number
}

/**
 * ClamAV's daemon over TCP (https://docs.clamav.net/manual/Usage/ClamdProtocol.html). It has no
 * password, so it must only be reachable on a private network.
 */
export function clamd(host: string, port: number, { connectMs = 5_000, idleMs = 10 * 60_000 }: ClamdOptions = {}): Scanner {
  function ask(command: string, body?: Readable): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = connect({ host, port })
      let connected = false
      let failed: Error | undefined
      const answer: Buffer[] = []
      socket.setTimeout(connectMs, () => socket.destroy(new Error('The scanner did not answer in time')))
      socket.on('error', (e) => (failed ??= e))
      socket.on('data', (d) => answer.push(d))
      socket.on('connect', () => {
        connected = true
        if (body) socket.setTimeout(idleMs)
        send().catch((e) => {
          failed ??= e as Error
          socket.destroy()
        })
      })
      socket.on('close', () => {
        body?.destroy()
        // An answer counts even when the connection broke while we were still sending: that is how
        // clamd refuses a file above its limit.
        const text = Buffer.concat(answer).toString('utf8').replace(/\0.*$/s, '').trim()
        if (text) return resolve(text)
        if (!connected) return reject(new ScannerDown(`The virus scanner cannot be reached: ${failed?.message ?? 'closed'}`))
        reject(failed ?? new Error('The virus scanner closed the connection without an answer'))
      })

      const write = (b: Buffer) =>
        new Promise<void>((ok) => {
          // Not writable any more: the answer, or the lack of one, is handled on close.
          if (socket.destroyed || !socket.writable) return ok()
          if (socket.write(b)) return ok()
          const go = () => {
            socket.off('drain', go)
            socket.off('close', go)
            ok()
          }
          socket.on('drain', go)
          socket.on('close', go)
        })
      async function send() {
        await write(Buffer.from(`z${command}\0`))
        if (!body) return
        try {
          for await (const chunk of body) {
            if (socket.destroyed) return
            const b = chunk as Buffer
            if (!b.length) continue
            const size = Buffer.alloc(4)
            size.writeUInt32BE(b.length)
            await write(size)
            await write(b)
          }
        } catch (e) {
          if (socket.destroyed) return
          throw new Unreadable((e as Error).message)
        }
        await write(Buffer.alloc(4))
      }
    })
  }
  return {
    async scan(body) {
      const text = await ask('INSTREAM', body)
      if (/size limit exceeded/i.test(text)) return { result: 'limit', name: 'StreamMaxLength' }
      const found = /^stream: (.+) FOUND$/.exec(text)?.[1]
      if (found) return { result: /^Heuristics\.Limits\.Exceeded/.test(found) ? 'limit' : 'found', name: found }
      if (text === 'stream: OK') return { result: 'clean' }
      throw new Error(`The virus scanner failed: ${text.slice(0, 200)}`)
    },
    version: () => ask('VERSION'),
  }
}

/** The date of the virus list in a version such as "ClamAV 1.4.3/27800/Wed Dec 23 09:26:11 2026". */
export function listDate(version: string): Date | null {
  const d = new Date((version.split('/')[2] ?? '') + ' UTC')
  return Number.isNaN(d.getTime()) ? null : d
}
