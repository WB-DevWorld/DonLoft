// Where the keyboard goes when a dialog closes: back to the control that opened it.
import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react'
import { useBackCloses } from './back'

// The control last used on the page. Menus close as their dialog opens, so a menu row is never
// remembered: focus returns to the button that opened the menu.
let last: HTMLElement | null = null
if (typeof document !== 'undefined')
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement
    if (!el.closest('.popup, dialog, [role=dialog]')) last = el
  })

/** Remember the control in use now. Call the result when the dialog closes to go back to it. */
function rememberFocus() {
  const active = document.activeElement
  // A dialog opened from another dialog returns to that one.
  const opener =
    active instanceof HTMLElement && active.closest('dialog, [role=dialog]') ? active : last
  return () => {
    opener?.focus({ preventScroll: true })
    // The opener can be gone (its file was moved or deleted): stay in the page's content.
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return
      const main = document.querySelector('main')
      if (!main) return
      main.tabIndex = -1
      main.style.outline = 'none'
      main.focus({ preventScroll: true })
    })
  }
}

// Dialogs open now, the one on top last.
let open: HTMLDialogElement[] = []
const watchers = new Set<() => void>()
function setOpen(next: HTMLDialogElement[]) {
  open = next
  watchers.forEach((f) => f())
}
/** The dialog on top, if any. Nothing outside it can be used or read while it is open. */
export const useTopDialog = () =>
  useSyncExternalStore(
    (f) => {
      watchers.add(f)
      return () => watchers.delete(f)
    },
    () => open.at(-1),
    () => undefined,
  )

/**
 * Open a dialog element as a modal while it is mounted. The clean-up has to be a layout effect:
 * a passive one runs after the dialog has left the page, too late for focus to return.
 */
export function useModalDialog(ref: RefObject<HTMLDialogElement | null>) {
  // The Back button does what Escape does: the dialog itself decides what that closes.
  useBackCloses(true, () => ref.current?.dispatchEvent(new Event('cancel', { cancelable: true })))
  useLayoutEffect(() => {
    const d = ref.current!
    const back = rememberFocus()
    d.showModal()
    setOpen([...open, d])
    return () => {
      setOpen(open.filter((x) => x !== d))
      d.close()
      back()
    }
  }, [ref])
}

/** The same for a panel that is not a dialog element: focus its close button, then go back. */
export function usePanelFocus(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const back = rememberFocus()
    ref.current?.focus()
    return back
  }, [ref])
}
