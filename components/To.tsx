import type { ReactNode } from 'react'
import { addressOf } from '../lib/site-pages'

/**
 * A link to a page of the website, by its real address. Inside the app, `go` opens it without
 * leaving; a new tab or a copied address still leads to the page itself.
 */
export function To({
  route,
  go,
  className,
  label,
  children,
}: {
  route: string
  go: (route: string) => void
  className?: string
  label?: string
  children: ReactNode
}) {
  return (
    <a
      className={'to' + (className ? ' ' + className : '')}
      href={addressOf(route)}
      aria-label={label}
      onClick={(e) => {
        if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        go(route)
      }}
    >
      {children}
    </a>
  )
}
