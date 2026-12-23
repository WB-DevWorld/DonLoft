// What the owner says about one version of a file: where it came from, whom to credit, what it
// shows and the words spoken in it. It belongs to the version, so a new upload starts without it.
// Everyone who may open the version can read it. The server keeps the same rules (api/src/about.ts).
export type Origin = 'own' | 'ai' | 'licensed' | 'creator'
export type About = {
  origin?: Origin
  credit?: string
  licence?: string
  description?: string
  transcript?: string
}
export const origins: Record<Origin, string> = {
  own: 'Made by the owner',
  ai: 'Made with AI',
  licensed: 'Used under a licence',
  creator: 'Given by its creator',
}
export const aboutLimits = { credit: 200, licence: 500, description: 1000, transcript: 16000 }
const texts = ['credit', 'licence', 'description', 'transcript'] as const

/** Trim, drop what is empty and check what the origin needs. Throws what the person should fix. */
export function cleanAbout(a: About): About {
  const out: About = a.origin ? { origin: a.origin } : {}
  for (const k of texts) {
    const value = a[k]
      ?.replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .trim()
    if (!value) continue
    if (value.length > aboutLimits[k])
      throw Error(
        `The ${k} is too long. Keep it under ${aboutLimits[k].toLocaleString('en-US')} characters.`,
      )
    out[k] = value
  }
  if ((out.origin === 'licensed' || out.origin === 'creator') && !out.credit)
    throw Error('Name who to credit for this file.')
  if (out.origin === 'licensed' && !out.licence) throw Error('Say which licence covers this file.')
  return out
}

/** The name a screen reader gives the file: its description where it has one, and the AI note. */
export function spoken(name: string, about?: About) {
  return (about?.description ?? name) + (about?.origin === 'ai' ? ' (made with AI)' : '')
}

/** Where a version came from in one line, to stand beside its picture. Empty when unsaid. */
export function sourceLine(about?: About) {
  return [
    about?.origin && origins[about.origin],
    about?.credit && 'Credit: ' + about.credit,
    about?.licence,
  ]
    .filter(Boolean)
    .join(' · ')
}
