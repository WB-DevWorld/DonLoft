'use client'

import { useEffect, useState } from 'react'
import type { apiClient } from '../../lib/api'

/**
 * A small square of a photo's smallest served size (about 15 KB instead of the whole original),
 * fetched with the person's sign-in. Private sizes are not kept on the device.
 */
export function Thumb({ api, url }: { api: ReturnType<typeof apiClient>; url: string }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    let made: string | null = null
    api
      .rendition(url)
      .then((b) => {
        if (!live) return
        made = URL.createObjectURL(b)
        setSrc(made)
      })
      .catch(() => {})
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [api, url])
  return src ? (
    <img className="thumb" src={src} alt="" width={20} height={20} />
  ) : (
    <span className="thumb" aria-hidden />
  )
}
