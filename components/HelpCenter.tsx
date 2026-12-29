import { useState } from 'react'
import { ChevronDown, Search, X } from 'lucide-react'
import { faqsFor } from '../lib/help'
import { connected } from '../lib/site'
import { To } from './To'

const faqs = faqsFor(connected)
/** The Help center: questions, answers and a search through them. */
export default function HelpCenter({ go }: { go: (path: string) => void }) {
  const [q, search] = useState('')
  const filtered = faqs.filter((pair) =>
    pair.join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  )
  return (
    <section className="front-inner faqs">
      <h1>How can we help?</h1>
      <label>
        <Search />
        <input
          value={q}
          onChange={(e) => search(e.target.value)}
          placeholder="Search help"
          aria-label="Search help"
        />
        {q && (
          <button aria-label="Clear" onClick={() => search('')}>
            <X />
          </button>
        )}
      </label>
      {filtered.map(([q, a]) => (
        <details key={q}>
          <summary>
            {q}
            <ChevronDown />
          </summary>
          <p>{a}</p>
        </details>
      ))}
      {!filtered.length && <p>No answers found. Try “link”, “restore” or “offline”.</p>}
      <To className="plain-link" route="tour" go={go}>
        Explore the product tour
      </To>
    </section>
  )
}
