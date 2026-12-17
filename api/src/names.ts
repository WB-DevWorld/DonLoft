import { badRequest } from './errors.ts'

/**
 * Same rule as the review frontend (lib/model.ts `clean`): 1–255 characters after trimming and
 * NFC normalization, no slashes or control characters, and not a dot segment.
 */
export function cleanName(raw: unknown): { display: string; normalized: string } {
  if (typeof raw !== 'string') throw badRequest('invalid_name', 'Choose a name.')
  const display = raw.trim().normalize('NFC')
  if (
    !display ||
    display === '.' ||
    display === '..' ||
    /[\/\\\u0000-\u001f\u007f]/.test(display) ||
    display.length > 255
  )
    throw badRequest('invalid_name', 'Choose a name of 1–255 characters without slashes or control characters.')
  // Sibling names are unique regardless of letter case, as in the frontend.
  return { display, normalized: display.toLowerCase() }
}
