import { SIGN_IN_REFUSALS } from '../lib/api'
import { connected } from '../lib/remote'
import type { AnnotationAccess } from '../lib/annotations'
import { Scenic } from './Scenic'
import { CodeXml, BookOpen, Inbox, Library, HardDriveDownload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  CirclePlay,
  CloudCheck,
  Download,
  FileClock,
  FileText,
  FolderClosed,
  Globe2,
  History,
  Images,
  LayoutGrid,
  Link2,
  LockKeyhole,
  Menu,
  Search,
  ShieldCheck,
  UsersRound,
  X,
  Building2,
  UserRound,
  Image as Photo,
  Plus,
  Play,
} from 'lucide-react'
import { Logo, Thumb, TypeIcon, Modal } from './Visual'
import Preview from './Preview'
import { Item, Space, bytes, latest } from '../lib/types'
import { sampleFiles } from '../lib/journeys'
import { sourceLine } from '../lib/about'
import { downloadVersion } from '../lib/blobs'
import { peers } from './Actions'
import './front.css'

export type DoorProps = {
  route: string
  signed: boolean
  space: Space
  go: (path: string) => void
  enter: (space: Space, dest?: string) => void
  collect: (id: string, space: Space) => void
  pending?: string
  blocked?: boolean
  /** Connected mode: sign in with AccessLobby, or with a test name on test servers. */
  signIn?: (dest: string, options: { join: boolean; testName?: string }) => Promise<void>
  /** Connected mode: how the server signs people in. */
  signInMode?: 'oidc' | 'dev' | ''
}

function ConnectedEntry({
  signup,
  title,
  pending,
  mode,
  signIn,
  go,
}: {
  signup: boolean
  title: string
  pending?: string
  mode: 'oidc' | 'dev' | ''
  signIn: NonNullable<DoorProps['signIn']>
  go: (path: string) => void
}) {
  const [name, setName] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const refusal = (() => {
    try {
      return new URLSearchParams(location.search).get('signin') ?? ''
    } catch {
      return ''
    }
  })()
  const start = async () => {
    setBusy(true)
    setError('')
    try {
      await signIn(pending || 'home', { join: signup, testName: name })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="entry">
      <div className="entry-copy">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void start()
          }}
        >
          <span className="kicker">{signup ? 'Create your account' : 'Secure sign-in'}</span>
          <h1>{title}</h1>
          <p>
            {signup
              ? 'DonLoft uses AccessLobby for accounts. Create one, then come straight back to your files.'
              : 'Sign in with your AccessLobby account to reach your files.'}
          </p>
          {refusal && SIGN_IN_REFUSALS[refusal] && <p role="alert">{SIGN_IN_REFUSALS[refusal]}</p>}
          {mode === 'dev' && (
            <label className="test-name">
              Test name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="off"
                maxLength={64}
                required
              />
              <small>This test server uses names instead of AccessLobby.</small>
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <button className="fbtn entry-main" disabled={busy || !mode}>
            <ShieldCheck />
            {mode === 'dev'
              ? 'Continue'
              : signup
                ? 'Create account with AccessLobby'
                : 'Continue with AccessLobby'}
          </button>
          <button
            type="button"
            className="plain-link"
            onClick={() =>
              go(signup ? pending || 'signin' : pending ? 'start/' + pending : 'start')
            }
          >
            {signup ? 'Already have an account? Sign in' : 'New to DonLoft? Create an account'}
          </button>
        </form>
      </div>
      <div className="entry-scene" aria-hidden="true" />
    </section>
  )
}
const product = [
  ['How it works', 'tour', CirclePlay],
  ['Compare versions', '/guides/compare/', FileClock],
  ['Public collection', 'collection', Images],
  ['Connected apps', 'integrations', LayoutGrid],
  ['Privacy & access', 'privacy', ShieldCheck],
  ['Collect files', '/guides/requests/', Inbox],
  ['Publish a gallery', '/guides/collections/', Library],
] as const
const platform = [
  ['For developers', '/guides/developers/', CodeXml],
  ['Media delivery', '/guides/media/', Images],
  ['Export & migration', '/guides/migration/', HardDriveDownload],
  ['Privacy & access', '/guides/access/', ShieldCheck],
  ['Release notes', '/guides/releases/', BookOpen],
] as const
const solutions = [
  ['Personal files', 'solutions/personal', UserRound],
  ['Creative projects', 'solutions/creative', Photo],
  ['Teams & businesses', 'solutions/teams', Building2],
] as const
const highlights = [
  {
    icon: LockKeyhole,
    title: 'Private by default',
    body: 'Start with your own copy. You decide who gets access.',
    link: 'tour/private',
  },
  {
    icon: UsersRound,
    title: 'Share on your terms',
    body: 'Send a review link, set an expiry, or take access back.',
    link: 'tour/shared',
  },
  {
    icon: History,
    title: 'Every version, kept',
    body: 'Bring back an earlier edit without losing the latest one.',
    link: 'product/history',
  },
]
const modes = [
  {
    id: 'private',
    label: 'Private',
    icon: LockKeyhole,
    title: 'Start with the original.',
    text: 'Keep the full shoot, notes and early edits together. Only you see this folder in your personal workspace.',
    caption: 'Only you',
    card: 'Private drafts',
    files: [0, 5, 3],
  },
  {
    id: 'shared',
    label: 'Shared',
    icon: UsersRound,
    title: 'Bring someone in.',
    text: 'A reviewer can follow the latest edit through one temporary link. Withdraw it when the review is over. Copies they already downloaded stay with them.',
    caption: 'Link expires in 7 days',
    card: 'Client review',
    files: [0, 2],
  },
  {
    id: 'public',
    label: 'Public',
    icon: Globe2,
    title: 'Choose what goes live.',
    text: 'Publish one approved version. Keep editing the original in Private without changing what your audience sees.',
    caption: 'Published version 1',
    card: 'Coast Studio',
    files: [0, 1, 2],
  },
] as const
const faqs = [
  [
    'How can I request files without sharing a folder?',
    'Open Requests, create a request with a deadline and open its upload page. A contributor can submit files without browsing your folder. This demonstration works in the same browser only.',
  ],
  [
    'Which version will a reviewer see?',
    'A new review link pins one version by default. Pick Follow edits for the newest revision or Follow published versions to show only deliberate releases. Turn on comments for a fixed link to discuss that revision. An expired or withdrawn link stops opening.',
  ],
  [
    'Where can I see which apps use my file?',
    'Choose Inspect file in the file menu. Under Usage you can compare each app, purpose, revision and destination. Manage access removes a single use.',
  ],
  [
    'How can I make a public gallery?',
    'Open Collections, name a collection, choose files and review it before publishing. Only the versions you publish appear on the local gallery page.',
  ],
  [
    'Does restoring an old version cost extra space?',
    'Restoring a revision reuses the retained content of that file. A separate copy counts towards your workspace allowance.',
  ],

  [
    'Where do my files go?',
    'Files added to this preview stay in the current browser profile. They have no cloud backup. Use sample files and export anything you want to keep before clearing site data.',
  ],
  [
    'How do I take back a link?',
    'Open Shared, choose By me and use Manage access on the file. Select Revoke link. For a published version, open Public and choose Manage publication, then Unpublish. Previously downloaded copies remain with the recipient.',
  ],
  [
    'Why can’t I open a link?',
    'This preview opens local links only in the browser profile that made them. A revoked or expired link also stops working. Ask the owner for a new link or try the example collection.',
  ],
  [
    'Can I undo a change?',
    'Open Versions from the file menu, preview an earlier version and restore it. It becomes a new version. Recover deleted files from Trash. Old shares are kept off after a restore.',
  ],
  [
    'Can I work without a connection?',
    'Visit Settings to check that the offline files are ready. Use Make available offline to pin a file. Reopen Offline in the same browser. Your device can still remove browser data.',
  ],
  [
    'How can I take my files with me?',
    'Open Storage and export a ZIP of your own files, versions and a manifest. Save it outside this browser. Files shared with you belong to their owners.',
  ],
  [
    'What happens if an upload stops?',
    'In Transfers, resume a paused upload. After a reload, choose the original file again to restart a transfer. If storage is full, export your files and free space before retrying.',
  ],
]
function Reader({
  item,
  close,
  annotations,
}: {
  item: Item
  close: () => void
  annotations?: AnnotationAccess
}) {
  const [error, setError] = useState('')
  return (
    <>
      <Preview
        item={item}
        readOnly
        annotations={annotations}
        onClose={close}
        onShare={() => {}}
        onRestore={() => {}}
        onPeer={() => {}}
        onUpload={() => {}}
        onStar={() => {}}
        notify={setError}
      />
      {error && (
        <div role="status" className="toast">
          {error}
        </div>
      )}
    </>
  )
}
export function Recipient({
  annotations,
  item,
  review,
  go,
  signed,
}: {
  item?: Item
  annotations?: AnnotationAccess
  review: boolean
  go: (s: string) => void
  signed: boolean
}) {
  const [read, set] = useState(false),
    [error, warn] = useState('')
  const v = item && latest(item)
  return (
    <div className="front recipient">
      <header className="front-inner mast">
        <button onClick={() => go(signed ? 'home' : 'welcome')}>
          <Logo />
        </button>
        <button className="fbtn line" onClick={() => go(signed ? 'home' : 'welcome')}>
          Back to DonLoft
        </button>
      </header>
      <main className="recipient-pane">
        {!item || !v ? (
          <>
            <span className="front-symbol">
              <LockKeyhole />
            </span>
            <h1>Link unavailable</h1>
            <p>
              {connected
                ? 'This link may have expired or been withdrawn. Ask the person who sent it for a new one.'
                : 'This link may have expired or been withdrawn. Local links only open in the browser profile where they were made.'}
            </p>
            <button className="fbtn" onClick={() => go('help-center')}>
              Get help
            </button>
          </>
        ) : (
          <>
            <button
              className="cover-screen"
              aria-label={'Preview ' + item.name}
              onClick={() => set(true)}
            >
              <Thumb x={item} />
            </button>
            <span className="kicker">
              {review
                ? 'Review link · ' + (item.reviewLabel || 'Fixed revision')
                : 'Published file · Fixed revision'}
            </span>
            <h1>{item.name}</h1>
            {v.about?.description && <p className="recipient-about">{v.about.description}</p>}
            {sourceLine(v.about) && <p className="recipient-about">{sourceLine(v.about)}</p>}
            <p>
              {bytes(v.size)} · {connected ? 'Shared from DonLoft' : 'Local link preview'}
            </p>
            {review && annotations && (
              <p>
                Comments are visible to the owner and anyone using this link
                {connected ? '.' : ' in this browser profile.'}
              </p>
            )}
            <div className="front-ctas">
              <button className="fbtn" onClick={() => set(true)}>
                {review && annotations ? 'View and comment' : 'View file'}
              </button>
              <button
                className="fbtn line"
                onClick={() =>
                  downloadVersion(v, item.name).catch(() =>
                    warn(
                      connected
                        ? 'Could not download the file. Try again.'
                        : 'Could not find the file on this device.',
                    ),
                  )
                }
              >
                <Download />
                Download
              </button>
            </div>
            {error && <p role="alert">{error}</p>}
            {read && (
              <Reader
                key={v.id}
                item={item}
                annotations={review ? annotations : undefined}
                close={() => set(false)}
              />
            )}
          </>
        )}
      </main>
    </div>
  )
}

function WalkThrough({
  go,
  open,
  start,
  mode = 'private',
}: {
  go: DoorProps['go']
  open: (x: Item) => void
  start: (dest: string) => void
  mode?: string
}) {
  const [tab, select] = useState(modes.findIndex((v) => v.id === mode))
  const stage = modes[tab < 0 ? 0 : tab]
  return (
    <section className="front-inner walk">
      <div className="walk-copy">
        <span className="kicker">How it works</span>
        <h2>
          One file.
          <br />
          Three ways to use it.
        </h2>
        <div className="steps" aria-label="Explore file access">
          {modes.map(({ label, icon: I, id }, i) => (
            <button key={id} aria-pressed={id === stage.id} onClick={() => select(i)}>
              <I />
              {label}
            </button>
          ))}
        </div>
        <div aria-live="polite">
          <h3>{stage.title}</h3>
          <p>{stage.text}</p>
        </div>
        <button
          className="plain-link"
          onClick={() => (stage.id === 'public' ? go('collection') : start(stage.id))}
        >
          {stage.id === 'public' ? 'View public collection' : 'Try it in the workspace'}
        </button>
      </div>
      <div className={'walk-scene w-' + stage.id}>
        <div className="walk-window">
          <header>
            <span>
              <stage.icon />
              {stage.card}
            </span>
            <small>{stage.caption}</small>
          </header>
          <button
            className="walk-photo"
            aria-label="Preview Coastline.jpg"
            onClick={() => open(sampleFiles[0])}
          >
            <img alt="Turquoise water at a secluded cove" src="/media/coast.jpg" loading="lazy" />
          </button>
          {stage.files.map((i) => (
            <button className="example-row" key={i} onClick={() => open(sampleFiles[i])}>
              <TypeIcon x={sampleFiles[i]} />
              {sampleFiles[i].name}
              <small>{bytes(sampleFiles[i].versions[0].size)}</small>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
function Help({ go }: { go: DoorProps['go'] }) {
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
      <button className="plain-link" onClick={() => go('tour')}>
        Explore the product tour
      </button>
    </section>
  )
}
export default function FrontDoor({
  route,
  signed,
  space,
  go,
  enter,
  collect,
  pending,
  blocked,
  signIn,
  signInMode = '',
}: DoorProps) {
  const [page, sub] = route.split('/')
  const [drawer, toggle] = useState(false),
    [dropdown, show] = useState(''),
    [preview, read] = useState<Item>(),
    [saving, choose] = useState<Item>(),
    [notice, say] = useState('')
  const [workspace, pick] = useState<Space>(space)
  const mast = useRef<HTMLElement>(null)
  const flyButton = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    const dismiss = (e: PointerEvent) => {
      if (!mast.current?.contains(e.target as Node)) {
        show('')
        toggle(false)
      }
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (dropdown) {
          show('')
          flyButton.current?.focus()
        } else if (drawer) {
          toggle(false)
          mast.current?.querySelector<HTMLButtonElement>('.mobile-menu')?.focus()
        }
      }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [dropdown, drawer])
  function jump(to: string) {
    show('')
    toggle(false)
    go(to)
  }
  const start = () => (signed ? jump('home') : jump('start'))
  const demo = (dest = 'home') => (signed ? jump(dest) : enter('personal', dest))
  const auth = page === 'signin' || page === 'start'
  const title = page === 'start' ? 'Get started with DonLoft' : 'Welcome back'
  const signup = page === 'start'
  const menus = [
    ['Product', product],
    ['Solutions', solutions],
    ['Platform', platform],
  ] as const
  const team = sub === 'teams',
    creative = sub === 'creative'
  const history = page === 'product'
  return (
    <div className={page === 'welcome' ? 'front alpineHome' : 'front'}>
      <header ref={mast} className="public-mast">
        <div className="mast front-inner">
          <button className="fbrand" aria-label="DonLoft home" onClick={() => jump('welcome')}>
            <Logo />
          </button>
          {!auth && (
            <nav aria-label="Website" className={drawer ? 'front-nav expanded' : 'front-nav'}>
              {menus.map(([name, links]) => (
                <div className="nav-slot" key={name}>
                  <button
                    aria-expanded={dropdown === name}
                    onClick={(e) => {
                      flyButton.current = e.currentTarget
                      show(dropdown === name ? '' : name)
                    }}
                  >
                    {name}
                    <ChevronDown size={15} />
                  </button>
                  {dropdown === name && (
                    <div className="front-pop">
                      {links.map(([name, url, I]) =>
                        url.startsWith('/') ? (
                          <a key={url} href={url}>
                            <I />
                            {name}
                          </a>
                        ) : (
                          <button key={url} onClick={() => jump(url)}>
                            <I />
                            {name}
                          </button>
                        ),
                      )}
                    </div>
                  )}
                </div>
              ))}
              <button onClick={() => jump('plans')}>Plans</button>
              <button onClick={() => jump('help-center')}>Help center</button>
            </nav>
          )}
          <div className="mast-actions">
            {auth ? (
              <button onClick={() => jump('welcome')}>Back to home</button>
            ) : signed ? (
              <button className="fbtn" onClick={() => jump('home')}>
                Open workspace
              </button>
            ) : (
              <>
                <button className="text-login" onClick={() => jump('signin')}>
                  Sign in
                </button>
                <button className="fbtn" onClick={start}>
                  Get started free
                </button>
              </>
            )}
            {!auth && (
              <button
                className="mobile-menu"
                aria-expanded={drawer}
                aria-label="Menu"
                onClick={() => toggle(!drawer)}
              >
                {drawer ? <X /> : <Menu />}
              </button>
            )}
          </div>
        </div>
      </header>
      <main>
        {page === 'welcome' ? (
          <>
            <Scenic {...{ read, start, signed }} go={jump} />
            <section className="front-inner benefits" aria-label="File controls">
              {highlights.map(({ title, body, icon: I, link }) => (
                <button key={title} onClick={() => jump(link)}>
                  <span className="front-symbol">
                    <I />
                  </span>
                  <span>
                    <b>{title}</b>
                    <span>{body}</span>
                  </span>
                </button>
              ))}
            </section>
            <WalkThrough go={jump} open={read} start={demo} />
            <section className="front-inner collection-pitch">
              <div>
                <span className="kicker">Public collection</span>
                <h2>See the view from the other side.</h2>
                <p>
                  Browse a sample photographer’s collection, preview the shoot, or download a file.
                  No sign-in needed.
                </p>
                <button className="fbtn" onClick={() => jump('collection')}>
                  Explore the collection
                </button>
              </div>
              <div className="pitch-photos">
                {[3, 5, 0].map((i) => (
                  <button
                    key={i}
                    onClick={() => read(sampleFiles[i])}
                    aria-label={'Open ' + sampleFiles[i].name}
                  >
                    <img loading="lazy" src={sampleFiles[i].versions[0].src} alt="" />
                  </button>
                ))}
              </div>
            </section>
            <nav className="front-inner guides3" aria-label="DonLoft guides">
              <h2>Practical guides</h2>
              <div>
                {[...product.filter(([, href]) => href.startsWith('/guides/')), ...platform].map(
                  ([label, href, Icon]) => (
                    <a key={href} href={href}>
                      <Icon size={19} aria-hidden="true" />
                      {label}
                      <ChevronRight size={15} aria-hidden="true" />
                    </a>
                  ),
                )}
              </div>
            </nav>
          </>
        ) : auth && signIn ? (
          <ConnectedEntry
            signup={signup}
            title={title}
            pending={pending}
            mode={signInMode}
            signIn={signIn}
            go={jump}
          />
        ) : auth ? (
          <section className="entry">
            <div className="entry-copy">
              <div>
                <span className="kicker">{signup ? 'Free preview' : 'AccessLobby preview'}</span>
                <h1>{title}</h1>
                <p>
                  {signup
                    ? 'Try a personal workspace or explore team files with a sample profile.'
                    : 'Choose where to continue as Emmanuel.'}
                </p>
                {pending && (
                  <div className="return-info">
                    <FolderClosed />{' '}
                    {pending === 'compare'
                      ? 'Continue to compare two saved versions.'
                      : pending.startsWith('save/')
                        ? 'Continue to save a copy of the example.'
                        : 'Your destination will reopen after sign-in.'}
                  </div>
                )}
                <div className="account-sample">
                  <img src="/media/emmanuel.jpg" alt="" />
                  <span>
                    Emmanuel<small>Sample account</small>
                  </span>
                </div>
                <div className="space-choices">
                  {(['personal', 'cetech'] as const).map((s) => (
                    <button key={s} aria-pressed={workspace === s} onClick={() => pick(s)}>
                      {s === 'personal' ? <UserRound /> : <Building2 />}
                      {s === 'personal' ? 'Personal' : 'CETECH'}
                      {s === workspace && <Check />}
                    </button>
                  ))}
                </div>
                {!blocked ? (
                  <button className="fbtn entry-main" onClick={() => enter(workspace, pending)}>
                    <ShieldCheck />
                    Continue with AccessLobby
                  </button>
                ) : (
                  <div>
                    <p role="alert">Allow browser storage and reload to open a workspace.</p>
                    <button className="fbtn" onClick={() => location.reload()}>
                      Try again
                    </button>
                  </div>
                )}
                <small className="privacy-note">
                  This simulates sign-in. No account is created. Use test files only. They stay in
                  this browser profile and can be lost if site data is cleared.
                </small>
                <button
                  className="plain-link"
                  onClick={() =>
                    jump(signup ? pending || 'signin' : pending ? 'start/' + pending : 'start')
                  }
                >
                  {signup ? 'Already have an account? Sign in' : 'New to DonLoft? Get started free'}
                </button>
              </div>
            </div>
            <div className="entry-scene" aria-hidden="true" />
          </section>
        ) : page === 'tour' ? (
          <>
            <WalkThrough go={jump} open={read} mode={sub} start={demo} />
            <section className="front-inner outro">
              <h2>Ready to try it?</h2>
              <p>Explore a sample workspace. Changes and test files stay in this browser.</p>
              <button className="fbtn" onClick={() => demo()}>
                Open demo workspace
              </button>
            </section>
          </>
        ) : page === 'collection' ? (
          <section className="front-inner gallery">
            <div className="gallery-title">
              <div>
                <span className="kicker">Example public collection</span>
                <h1>Coast Studio</h1>
                <p>
                  Six files from a coastal campaign. Preview, download or save a copy in your own
                  workspace.
                </p>
              </div>
            </div>
            <div className="gallery-grid">
              {sampleFiles.map((x) => (
                <article key={x.id}>
                  <button
                    className="gallery-open"
                    onClick={() => read(x)}
                    aria-label={'Open ' + x.name}
                  >
                    <Thumb x={x} />
                  </button>
                  <div>
                    <button onClick={() => read(x)}>{x.name}</button>
                    <button
                      className="icon"
                      title="Save a copy to DonLoft"
                      aria-label={'Save a copy of ' + x.name}
                      onClick={() => choose(x)}
                    >
                      <Plus />
                    </button>
                    <button
                      className="icon"
                      title="Download"
                      aria-label={'Download ' + x.name}
                      onClick={() =>
                        downloadVersion(latest(x)!, x.name).catch(() =>
                          say('File unavailable. Please try again.'),
                        )
                      }
                    >
                      <Download />
                    </button>
                  </div>
                </article>
              ))}
            </div>
            {saving && (
              <Modal title="Save a copy" close={() => choose(undefined)}>
                <p>Save {saving.name} to Private. The original will stay in the collection.</p>
                {signed ? (
                  <button className="btn primary" onClick={() => collect(saving.id, space)}>
                    Save to {space === 'personal' ? 'Personal' : 'CETECH'}
                  </button>
                ) : (
                  <button className="btn primary" onClick={() => go('save/' + saving.id)}>
                    Sign in to save
                  </button>
                )}
              </Modal>
            )}
          </section>
        ) : page === 'help-center' ? (
          <Help go={jump} />
        ) : page === 'integrations' ? (
          <section className="front-inner explained">
            <span className="kicker">Connected apps</span>
            <h1>Choose what each app can use.</h1>
            <p>
              Try a handoff for a single version. Each example asks for your permission. No files
              leave this browser or use credits.
            </p>
            <div className="peer-grid">
              {peers.map(({ icon: I, name, text }) => (
                <button
                  key={name}
                  onClick={() => {
                    go('apps/' + encodeURIComponent(name))
                  }}
                >
                  <I />
                  <b>{name}</b>
                  <span>{text}</span>
                </button>
              ))}
            </div>
          </section>
        ) : page === 'plans' ? (
          <section className="front-inner explained">
            <span className="kicker">Plans</span>
            <h1>Start free with DonLoft.</h1>
            <p>
              Explore a personal workspace or a team workspace. See how storage, sharing and
              recovery fit the way you work.
            </p>
            <div className="plan-preview">
              {[
                [
                  'Personal',
                  'Organize your photos and documents, find a past version and keep files handy offline.',
                ],
                [
                  'For teams',
                  'Keep business files separate, review access and use an approved version in another app.',
                ],
              ].map(([heading, body], i) => (
                <article key={heading}>
                  {i ? <Building2 /> : <UserRound />}
                  <h2>{heading}</h2>
                  <p>{body}</p>
                  <button
                    className="fbtn"
                    onClick={() =>
                      signed ? go('billing') : enter(i ? 'cetech' : 'personal', 'home')
                    }
                  >
                    {signed ? 'View plan & billing' : i ? 'Try team demo' : 'Try personal demo'}
                  </button>
                </article>
              ))}
            </div>
            <button className="plain-link" onClick={() => go('billing')}>
              {signed ? 'Manage plan & billing' : 'Sign in to see plan and billing details'}
            </button>
          </section>
        ) : (
          <section className="front-inner feature-story">
            <div>
              <span className="kicker">
                {page === 'privacy'
                  ? 'Privacy & access'
                  : history
                    ? 'Version history'
                    : team
                      ? 'For teams'
                      : creative
                        ? 'For creators'
                        : 'For you'}
              </span>
              <h1>
                {page === 'privacy'
                  ? 'Know who has access.'
                  : history
                    ? 'Bring an earlier edit back.'
                    : team
                      ? 'Give work its own space.'
                      : creative
                        ? 'Share the cut you approved.'
                        : 'Keep your favorites close.'}
              </h1>
              <p>
                {page === 'privacy'
                  ? 'Start in Private. Manage access shows people, links, publications and app uses separately. Revoke any of them without deleting the original.'
                  : history
                    ? 'Open a file’s Versions menu. Choose a previous revision and restore it as a new one. The other versions stay available.'
                    : team
                      ? 'Switch between company and personal files. Choose a product photo, review the version and approve a single app use.'
                      : creative
                        ? 'Send a temporary link for feedback. Publish a fixed revision for your audience and keep working on the next edit in Private.'
                        : 'Organize family photos, keep travel documents offline, and find them again by name or tag.'}
              </p>
              <button
                className="fbtn"
                onClick={() =>
                  signed
                    ? jump(history ? 'private' : page === 'privacy' ? 'shared' : 'home')
                    : enter(
                        team ? 'cetech' : 'personal',
                        history ? 'private' : page === 'privacy' ? 'shared' : 'home',
                      )
                }
              >
                {signed ? 'Open workspace' : 'Try in the demo'}
              </button>
              <small className="privacy-note">
                {page === 'privacy'
                  ? 'This demo stores test files in the current browser profile. Anyone using that profile could open them. Signing out keeps local data. No cloud backup, scanning or external invitations are enabled.'
                  : 'The demo uses sample data and stores changes locally.'}
              </small>
            </div>
            <button
              className="story-pic"
              aria-label="Open sample"
              onClick={() => read(sampleFiles[history || team ? 2 : creative ? 1 : 0])}
            >
              <Thumb x={sampleFiles[history || team ? 2 : creative ? 1 : 0]} />
            </button>
          </section>
        )}
      </main>
      {!auth && (
        <footer className="front-inner front-footer">
          <button onClick={() => jump('welcome')}>
            <Logo />
          </button>
          <span>Local preview · v0.3.3</span>
          <button onClick={() => jump('privacy')}>Privacy & access</button>
          <button onClick={() => jump('collection')}>Public collection</button>
          <button onClick={() => jump('help-center')}>Help center</button>
          <a href="/legal/terms/">Terms</a>
          <a href="/legal/privacy/">Privacy notice</a>
        </footer>
      )}
      {preview && <Reader item={preview} close={() => read(undefined)} />}
      {notice && (
        <div role="status" className="toast">
          {notice}
          <button aria-label="Dismiss" onClick={() => say('')}>
            <X />
          </button>
        </div>
      )}
    </div>
  )
}
