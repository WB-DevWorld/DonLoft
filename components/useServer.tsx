'use client'
// Reading a page's data from the server, with a way to try again. Used by the operator pages.
import { useCallback, useEffect, useState } from 'react'

/** Read something from the server, with a way to read it again. */
export function useServer<T>(read: () => Promise<T>) {
  const [data, set] = useState<T>()
  const [error, fail] = useState('')
  const reload = useCallback(async () => {
    try {
      set(await read())
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }, [read])
  useEffect(() => {
    let open = true
    read().then(
      (x) => {
        if (!open) return
        set(x)
        fail('')
      },
      (e) => open && fail((e as Error).message),
    )
    return () => {
      open = false
    }
  }, [read])
  return { data, error, reload }
}
export function Waiting({ error, reload }: { error: string; reload: () => Promise<void> }) {
  return error ? (
    <p role="alert" className="op-problem">
      {error}{' '}
      <button className="textbtn" onClick={reload}>
        Try again
      </button>
    </p>
  ) : (
    <p role="status">Reading from the server…</p>
  )
}
