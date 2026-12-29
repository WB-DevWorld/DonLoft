// Home: what other people did that needs this person, in every workspace they are in.
import { Hand, Inbox, MessageSquare, Stamp, UserRoundPlus, X } from 'lucide-react'
import type { Waiting } from '../lib/api'
import { waitingText } from '../lib/waiting'
import './waiting.css'

const icons = {
  files: Inbox,
  comments: MessageSquare,
  answers: Stamp,
  access: Hand,
  members: UserRoundPlus,
}
const actions = {
  files: 'See files',
  comments: 'See comments',
  answers: 'Read answer',
  access: 'Answer',
  members: 'Decide',
}

export function WaitingList(p: {
  items: Waiting[]
  /** The name of the workspace something is in, when it is not the open one. */
  place: (scopeId: string) => string | undefined
  open: (w: Waiting) => void
  done: (w: Waiting) => void
}) {
  if (!p.items.length) return null
  return (
    <section className="wt" aria-labelledby="wt-title">
      <h2 id="wt-title">Waiting for you</h2>
      <ul>
        {p.items.map((w) => {
          const Icon = icons[w.kind]
          const text = waitingText(w),
            place = p.place(w.scopeId)
          return (
            <li key={w.scopeId + w.kind + (w.itemId ?? w.deliveryId ?? '')}>
              <Icon aria-hidden="true" />
              <span>
                {text}
                {place && <small>{place}</small>}
              </span>
              <button
                className="btn"
                aria-label={actions[w.kind] + ': ' + text}
                onClick={() => p.open(w)}
              >
                {actions[w.kind]}
              </button>
              {w.kind !== 'access' && w.kind !== 'members' && (
                <button
                  className="icon"
                  title="Take off this list"
                  aria-label={'Take off this list: ' + text}
                  onClick={() => p.done(w)}
                >
                  <X />
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
