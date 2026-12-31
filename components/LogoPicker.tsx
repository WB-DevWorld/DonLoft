'use client'
// Choosing the logo of a client page: by its picture, or one uploaded on the spot.
import { useId, useState } from 'react'
import { Search, Upload } from 'lucide-react'
import { LOGO_TYPES, logoPictures } from '../lib/logos'
import { latest, type Item } from '../lib/types'
import { Look } from './Look'

/** One with this many pictures can be searched. */
const MANY = 12
/** Shown at once. Searching finds the rest. */
const SHOWN = 60

export function LogoPicker({
  items,
  now,
  value,
  change,
  upload,
  busy,
}: {
  items: Item[]
  /** The logo already there, when it is not simply one of the pictures as it is now. */
  now?: { itemId: string; versionId: string }
  /** The ID of a picture, SAME for the one already there, or empty for none. */
  value: string
  change: (id: string) => void
  /** Save it in Private and answer with its ID. */
  upload: (file: File) => Promise<string>
  busy: (on: boolean) => void
}) {
  const [query, search] = useState('')
  const [doing, say] = useState('')
  const [error, fail] = useState('')
  const input = useId()
  const { usable, refused } = logoPictures(items)
  const wanted = query.trim().toLowerCase()
  const found = usable.filter((x) => x.name.toLowerCase().includes(wanted))
  const shown = found.filter((x, i) => i < SHOWN || x.id === value)
  const old = now && items.find((x) => x.id === now.itemId)
  const oldVersion = old?.versions.find((v) => v.id === now?.versionId)
  async function add(f: File) {
    fail('')
    if (!LOGO_TYPES.includes(f.type)) return fail('Choose a PNG, JPEG or WebP picture.')
    say(`Uploading ${f.name}…`)
    busy(true)
    try {
      const id = await upload(f)
      search('')
      change(id)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      say('')
      busy(false)
    }
  }
  const tile = (id: string, name: string, look: React.ReactNode) => (
    <label key={id} title={name}>
      <input type="radio" name="logo" checked={value === id} onChange={() => change(id)} />
      {look}
      <span className="logo-name">{name}</span>
    </label>
  )
  const nothing = <span className="look" aria-hidden="true" />
  return (
    <fieldset className="logo-pick">
      <legend>Logo</legend>
      {usable.length > MANY && (
        <div className="picker-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            aria-label="Find a picture"
            placeholder="Search your pictures"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              // It looks for a picture; it does not send the form.
              if (e.key === 'Enter') e.preventDefault()
            }}
          />
        </div>
      )}
      <div className="logo-tiles">
        {tile('', 'No logo', nothing)}
        {now &&
          tile(
            SAME,
            'The one used now',
            old && oldVersion ? <Look x={{ ...old, versions: [oldVersion] }} /> : nothing,
          )}
        {shown.map((x) => tile(x.id, x.name, <Look x={x} />))}
      </div>
      {wanted && !found.length && <p>No picture with that name.</p>}
      {found.length > SHOWN && <p>The newest {SHOWN} are shown. Search to find another.</p>}
      <div className="logo-add">
        <label className="btn" htmlFor={input}>
          <Upload size={17} /> Upload a logo
        </label>
        <input
          id={input}
          className="logo-upload"
          type="file"
          disabled={!!doing}
          accept={LOGO_TYPES.join()}
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void add(f)
          }}
        />
      </div>
      <p role="status">
        {doing ||
          'PNG, JPEG or WebP. Everyone who opens the page sees it. What you upload is kept in Private.'}
      </p>
      {refused > 0 && (
        <p>
          {refused === 1 ? '1 picture is' : refused + ' pictures are'} not listed, because clients
          may not see {refused === 1 ? 'it' : 'them'}: marked as sensitive, blocked or in a
          department.
        </p>
      )}
      {error && (
        <p role="alert" className="red">
          {error}
        </p>
      )}
    </fieldset>
  )
}
export const SAME = 'same'

/** What the form starts with, given the logo that is there. */
export function firstLogo(items: Item[], now?: { itemId: string; versionId: string }) {
  if (!now) return { value: '' }
  const x = logoPictures(items).usable.find((y) => y.id === now.itemId)
  return x && latest(x)!.id === now.versionId ? { value: x.id } : { value: SAME, now }
}
