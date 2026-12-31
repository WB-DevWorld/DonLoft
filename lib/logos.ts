// Pictures a client page may show as its logo, and what happens to those pages when one goes
// (docs/client-pages.md). The server decides again; this is so that nobody picks one it refuses.
import { ancestry, category, descendants } from './model'
import { latest, type Item } from './types'

export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp']

/** Pictures anyone with the link may see, newest first, and how many others cannot be a logo. */
export function logoPictures(items: Item[]) {
  const pictures = items.filter(
    (x) =>
      !x.folder &&
      !x.trash &&
      !x.from &&
      category(x) === 'Images' &&
      LOGO_TYPES.includes(latest(x)!.mime),
  )
  const usable = pictures.filter(
    (x) =>
      !x.sensitive &&
      !x.takenDown &&
      latest(x)!.held !== 'blocked' &&
      !ancestry(items, x.parent).some((y) => y.department),
  )
  return {
    usable: usable.sort((a, b) => b.date - a.date),
    refused: pictures.length - usable.length,
  }
}

/** How many client pages show one of these, or something inside them, as their logo. */
export const logoUses = (items: Item[], ids: string[]) =>
  descendants(items, ids).reduce((n, x) => n + (x.logos ?? 0), 0)

/** What the owner is told before a picture leaves those pages. */
export const logoLoss = (n: number) =>
  `The logo goes from ${n === 1 ? 'a client page' : n + ' client pages'}. Clients see only your name there until you choose another.`
