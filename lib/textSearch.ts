// Files found by the words inside them (docs/text-search.md). The page finds names by itself; the
// server is asked for the rest once the person stops typing.
import { useEffect, useState } from 'react'
import type { Api } from './api'
import { isVisible, type Listing } from './listing'
import type { Item } from './types'

type Asks = { api: Pick<Api, 'search'>; scope: string }
export type TextFound = {
  /** The words this answers. */
  for: string
  /** Best first. */
  ids: string[]
  /** False while the words of some files are still being read. */
  complete: boolean
}
const PAUSE = 350
/** While files are still being read, how often to look again, and how many times. */
const AGAIN = 4000
const TIMES = 8

/** What the server found for `words`, or null while nothing is known. */
export function useTextSearch(where: Asks | null, words: string): TextFound | null {
  const [found, setFound] = useState<TextFound | null>(null)
  const { api, scope } = where ?? {}
  const asked = words.trim().slice(0, 256)
  useEffect(() => {
    if (!api || !scope || asked.length < 2) return
    let dead = false
    let t: ReturnType<typeof setTimeout>
    const ask = (left: number) =>
      api
        .search(scope, asked)
        .then((r) => {
          const ids = r.items.filter((x) => x.match === 'text').map((x) => x.item.id)
          if (!dead) setFound({ for: asked, ids, complete: r.complete })
          if (!dead && !r.complete && left) t = setTimeout(ask, AGAIN, left - 1)
        })
        // Names are still found; the next word asks again.
        .catch(() => {})
    t = setTimeout(ask, PAUSE, TIMES)
    return () => {
      dead = true
      clearTimeout(t)
    }
  }, [api, scope, asked])
  return api && asked.length > 1 && found?.for === asked ? found : null
}

/** Those files on this page: in the server's order, inside the filters, and not already found by name. */
export function textResults(items: Item[], o: Listing, named: Item[], ids: string[]): Item[] {
  if (!o.search.trim() || o.scope === 'Public') return []
  return ids
    .map((id) => items.find((x) => x.id === id))
    .filter((x) => !!x && !named.includes(x) && isVisible(x, items, { ...o, search: '' })) as Item[]
}
