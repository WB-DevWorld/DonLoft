// A key that is held down repeats, and on a button the browser takes every repeat of Enter as one more
// press. So one long press could open "Delete forever?" and answer it, or send the same thing many times.
let held = false

/** Let a held Enter press once. New lines in longer texts still repeat. */
export function onePressOnly(doc: Document): () => void {
  const down = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return
    held = true
    const at = e.target as Partial<HTMLElement> | null
    if (e.repeat && at?.tagName !== 'TEXTAREA' && !at?.isContentEditable) e.preventDefault()
  }
  const up = (e: KeyboardEvent) => {
    if (e.key === 'Enter') held = false
  }
  doc.addEventListener('keydown', down, true)
  doc.addEventListener('keyup', up, true)
  return () => {
    doc.removeEventListener('keydown', down, true)
    doc.removeEventListener('keyup', up, true)
  }
}

/** The browser's own question box, once Enter is up again: a held Enter would say yes to it. */
export async function confirmed(question: string): Promise<boolean> {
  if (held) await new Promise((r) => document.addEventListener('keyup', r, { once: true }))
  return window.confirm(question)
}
