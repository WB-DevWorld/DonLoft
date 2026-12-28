// Home's list of what waits for this person, in words.
import type { Waiting } from './api'

/** One line in plain words. */
export function waitingText(w: Waiting) {
  const who = w.who ?? 'Someone',
    name = w.name ?? 'an item'
  switch (w.kind) {
    case 'files':
      return w.count === 1
        ? `1 new file arrived in ${name}`
        : `${w.count} new files arrived in ${name}`
    case 'comments':
      return w.count === 1
        ? `A comment on ${name} waits for an answer`
        : `${w.count} comments on ${name} wait for an answer`
    case 'answers':
      // Their name is what they typed on the page of the link.
      return w.count > 1
        ? `${w.count} answers from clients about ${name}`
        : w.answer === 'approved'
          ? `${who} approved ${name}`
          : `${who} asks for changes to ${name}`
    case 'access':
      return w.count === 1
        ? `${who} is asking for access to ${name}`
        : `${w.count} requests for access are waiting`
    case 'members':
      return w.count === 1
        ? `${who} wants to join the team`
        : `${w.count} people want to join the team`
  }
}
