import { useState } from 'react'
import {
  Globe2,
  UsersRound,
  FolderClosed,
  Grid2x2,
  List,
  PlayCircle,
  Download,
  CircleCheck,
  LockKeyhole,
  X,
  Search,
  Clapperboard,
  FileText,
  Images,
  Check,
} from 'lucide-react'
import { sampleFiles } from '../lib/journeys'
import { bytes, Item, latest } from '../lib/types'
import { Thumb, TypeIcon } from './Visual'
import { downloadVersion } from '../lib/blobs'
import './scenic.css'
const modes = [
  {
    label: 'Private',
    Icon: LockKeyhole,
    ids: [0, 2, 1, 3],
    help: 'Example files · Your own start private too',
  },
  {
    label: 'Shared',
    Icon: UsersRound,
    ids: [3, 5, 2],
    help: 'You choose when a review link ends.',
  },
  {
    label: 'Public',
    Icon: Globe2,
    ids: [5, 0, 3, 1],
    help: 'These examples are in the Coast Studio collection.',
  },
]
export function Scenic({
  read,
  go,
  start,
  signed,
}: {
  read: (x: Item) => void
  go: (d: string) => void
  start: () => void
  signed: boolean
}) {
  const [current, choose] = useState(0)
  const [list, layout] = useState(false)
  const [query, search] = useState('')
  const [filter, show] = useState(false)
  const [error, warn] = useState('')
  const { ids, label, help } = modes[current]
  const files = ids
    .map((i) => sampleFiles[i])
    .filter((x) => x.name.toLowerCase().includes(query.toLowerCase().trim()))
  return (
    <section className="alps3">
      <div className="sky3">
        <h1>
          One home for <span>your files.</span>
        </h1>
        <p>
          Keep originals private, share the right version, and see where your files are used across
          apps.
        </p>
        <div className="skyBtns">
          <button className="fbtn" onClick={start}>
            {signed ? 'Open workspace' : 'Get started free'}
          </button>
          <button className="fbtn tour3" onClick={() => go('tour')}>
            <PlayCircle />
            Take a tour
          </button>
        </div>
      </div>
      <section className="window3" aria-label="Example files">
        <div className="windowHead">
          <div className="tab3">
            {modes.map(({ label, Icon }, i) => (
              <button
                key={label}
                aria-pressed={current === i}
                onClick={() => {
                  choose(i)
                  search('')
                  warn('')
                }}
              >
                <Icon />
                {label}
              </button>
            ))}
          </div>
          <div className="tools3">
            <button
              title="Find an example"
              aria-label="Find an example"
              aria-pressed={filter}
              onClick={() => {
                show(!filter)
                search('')
              }}
            >
              {filter ? <X /> : <Search />}
            </button>
            <button
              title="Grid view"
              aria-label="Grid view"
              aria-pressed={!list}
              onClick={() => layout(false)}
            >
              <Grid2x2 />
            </button>
            <button
              title="List view"
              aria-label="List view"
              aria-pressed={list}
              onClick={() => layout(true)}
            >
              <List />
            </button>
          </div>
        </div>
        {filter && (
          <input
            className="find3"
            autoFocus
            type="search"
            aria-label="Search example files"
            placeholder="Search example files"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        )}
        <div className={list ? 'sample3 list3' : 'sample3'}>
          {files.map((x) => (
            <article key={x.id}>
              <button className="sampleOpen" onClick={() => read(x)}>
                {/* Named by its visible text, so speech users can say what they see (WCAG 2.5.3). */}
                <span className="srOnly">Preview example </span>
                <span className="sampleImg">
                  <Thumb x={x} />
                </span>
                <span className="sampleName">
                  <TypeIcon x={x} />
                  <b>{x.name}</b>
                </span>
                {list && <span>{bytes(latest(x)!.size)}</span>}
              </button>
              {list && (
                <button
                  aria-label={'Download example ' + x.name}
                  onClick={() =>
                    downloadVersion(latest(x)!, x.name).catch(() =>
                      warn('Example unavailable. Please try again.'),
                    )
                  }
                >
                  <Download size={17} />
                </button>
              )}
            </article>
          ))}
          {!files.length && (
            <button className="missing3" onClick={() => search('')}>
              No matches. Clear search
            </button>
          )}
        </div>
        <div className="winFoot">
          <span>
            <CircleCheck size={15} />
            {error || help}
          </span>
          <button onClick={() => go(current === 2 ? 'collection' : label.toLowerCase())}>
            {current === 2 ? 'View collection' : 'Open ' + label}
          </button>
        </div>
      </section>
    </section>
  )
}
