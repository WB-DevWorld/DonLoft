// Small pictures of photos in lists. The server makes a few sizes of every photo once, at upload
// (docs/29-media.md); a list asks for one of those instead of the whole original.
import { ApiProblem, pickVariant, type Api, type Media } from './api'

/** An original this small costs no more than one of its sizes, and needs no waiting. */
export const TINY_BYTES = 32 * 1024
/** How long to wait between looks while the server is still making the sizes, in milliseconds. */
const WAITS = [2000, 4000, 8000, 15_000, 30_000, 30_000]
type Pause = (ms: number) => Promise<unknown>
const pause: Pause = (ms) => new Promise((r) => setTimeout(r, ms))

/** Which of the server's sizes suits a place `css` pixels wide. "Use less data" takes the smallest. */
export function pictureWidth(css: number, ratio: number, less: boolean) {
  const need = less ? 0 : css * Math.min(ratio, 2)
  return need <= 360 ? 360 : need <= 720 ? 720 : 1080
}

const noSize = () => new ApiProblem(404, 'no_size', 'This file has no small picture.')
/** Whether the server has no small picture of this file, now or later. */
export const isNoSize = (e: unknown) => e instanceof ApiProblem && e.code === 'no_size'

const EARLIER = ['w360', 'page/w720', 'poster/w720']
async function earlier(
  api: Pick<Api, 'rendition'>,
  at: { scope: string; fileId: string; versionId: string },
) {
  for (const name of EARLIER)
    try {
      return await api.rendition(
        `/v1/scopes/${at.scope}/items/${at.fileId}/versions/${at.versionId}/renditions/${name}`,
      )
    } catch (e) {
      if (!(e instanceof ApiProblem && e.status === 404)) throw e
    }
  throw noSize()
}

/**
 * A small picture of a version in an open workspace. `known` is what the list said about its sizes.
 * An earlier version is not in the list, so a small size is asked for by name.
 */
export async function ownPicture(
  api: Pick<Api, 'item' | 'rendition'>,
  at: { scope: string; fileId: string; versionId: string },
  width: number,
  known: Media | undefined,
  wait: Pause = pause,
): Promise<Blob> {
  let media = known
  for (let tries = 0; ; tries++) {
    if (!media || (tries && media.state === 'pending')) {
      const e = await api.item(at.scope, at.fileId)
      if (e.versionId !== at.versionId) return earlier(api, at)
      media = e.media
    }
    const size = pickVariant(media, width)
    if (size) return api.rendition(size.url)
    if (media?.state !== 'pending') throw noSize()
    if (tries === WAITS.length) throw new ApiProblem(503, 'preview_pending', 'Still being made.')
    await wait(WAITS[tries]!)
  }
}

/** Ask again while the server says that the picture is still being made. */
export async function whenMade(ask: () => Promise<Blob>, wait: Pause = pause): Promise<Blob> {
  for (let tries = 0; ; tries++) {
    try {
      return await ask()
    } catch (e) {
      const pending = e instanceof ApiProblem && e.code === 'preview_pending'
      if (!pending || tries === WAITS.length) throw e
      await wait(WAITS[tries]!)
    }
  }
}
