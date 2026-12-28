// What the person is looking for and how the list is shown: search words, filters, order and
// layout. A saved view is exactly these settings. Moved out of the main page (App.tsx) unchanged.
import { useState } from 'react'
import type { SavedView } from './views'

/** What a list can be ordered by. */
export const sorts = ['Modified', 'Name', 'Size', 'Type']

export function useFilters() {
  const [search, query] = useState(''),
    [filter, filterBy] = useState('All types'),
    [time, since] = useState('Any time'),
    [scope, setScope] = useState('All files'),
    [extra, setExtra] = useState('Any access'),
    [minSize, setMinSize] = useState('Any size')
  const [sort, sortBy] = useState('Modified'),
    [asc, direction] = useState(false),
    [list, layout] = useState(false),
    [compact, setCompact] = useState(false)
  const hasFilters =
    extra !== 'Any access' ||
    minSize !== 'Any size' ||
    time !== 'Any time' ||
    filter !== 'All types' ||
    scope !== 'All files'
  return {
    ...{ search, filter, time, scope, extra, minSize, sort, asc, list, compact },
    ...{ query, filterBy, since, setScope, setExtra, setMinSize },
    ...{ sortBy, direction, layout, setCompact },
    hasFilters,
    searching: Boolean(search.trim()) || hasFilters,
    /** Look for nothing: every file, in the same order and layout. */
    clearFilters() {
      query('')
      filterBy('All types')
      since('Any time')
      setScope('All files')
      setExtra('Any access')
      setMinSize('Any size')
    },
    applyView(v: SavedView) {
      query(v.search)
      filterBy(v.filter)
      setScope(v.scope)
      since(v.time)
      sortBy(v.sort)
      direction(v.asc)
      layout(v.list)
      setCompact(v.compact)
      setExtra(v.extra)
      setMinSize(v.minSize)
    },
  }
}
