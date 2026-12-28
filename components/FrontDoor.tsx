import {
  ApiProblem,
  configuredApi,
  noAnswer,
  SIGN_IN_REFUSALS,
  switchAccountUrl,
  SWITCHING_KEY,
} from '../lib/api'
import { faqsFor } from '../lib/help'
import { connected, signInMode, type SendAnswer } from '../lib/remote'
import type { AnnotationAccess } from '../lib/annotations'
import { Scenic } from './Scenic'
import { CloudOff, CodeXml, BookOpen, Inbox, Library, HardDriveDownload } from 'lucide-react'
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
import { label } from '../lib/model'
import { sourceLine } from '../lib/about'
import { downloadVersion } from '../lib/blobs'
import { peers } from './Actions'
import { ReportLink } from './Report'
import { AnswerLink } from './LinkAnswer'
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
  /** A short message from the workspace, such as why the sign-in ended. */
  message?: string
  dismiss?: () => void
  /** Connected mode: sign in with AccessLobby, or with a test name on test servers. */
  signIn?: (dest: string, options: { join: boolean; testName?: string }) => Promise<void>
}

function ConnectedEntry({
  signup,
  title,
  pending,
  signIn,
  go,
}: {
  signup: boolean
  title: string
  pending?: string
  signIn: NonNullable<DoorProps['signIn']>
  go: (path: string) => void
}) {
  const [name, setName] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    // Until the server says otherwise, people sign in with AccessLobby. The button never waits.
    [mode, setMode] = useState<'oidc' | 'dev'>('oidc')
  // Ask how the server signs people in, and again when they come back to the page or the network
  // does, so that a problem that has passed does not stay on the page.
  useEffect(() => {
    let gone = false
    const ask = () =>
      signInMode().then(
        (m) => {
          if (gone) return
          setMode(m)
          setError('')
        },
        (e) => {
          if (!gone) setError((e as Error).message)
        },
      )
    void ask()
    window.addEventListener('focus', ask)
    window.addEventListener('online', ask)
    return () => {
      gone = true
      window.removeEventListener('focus', ask)
      window.removeEventListener('online', ask)
    }
  }, [])
  // Where they are going says why they are here: an invitation, or a link to one item.
  const invited = !!pending?.startsWith('invite/'),
    linked = !signup && !!pending?.startsWith('open/')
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
          <h1>{invited ? 'You were invited' : title}</h1>
          <p>
            {invited
              ? signup
                ? 'Someone shared a file or folder with you on DonLoft. Create a free AccessLobby account to open it. You come straight back to it.'
                : 'Someone shared a file or folder with you on DonLoft. Sign in with your AccessLobby account to open it.'
              : linked
                ? 'This link opens a file or folder on DonLoft. Sign in with your AccessLobby account to open it.'
                : signup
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
          <button className="fbtn entry-main" disabled={busy}>
            <ShieldCheck />
            {mode === 'dev'
              ? 'Continue'
              : signup
                ? 'Create account with AccessLobby'
                : 'Continue with AccessLobby'}
          </button>
          {(refusal === 'denied' || refusal === 'suspended') && (
            <a
              className="plain-link"
              href={switchAccountUrl(configuredApi)}
              onClick={() => {
                try {
                  sessionStorage.setItem(SWITCHING_KEY, '1')
                } catch {}
              }}
            >
              Use another account
            </a>
          )}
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
const faqs = faqsFor(connected)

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
function LinkPassword({ unlock }: { unlock: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)
  return (
    <>
      <span className="front-symbol">
        <LockKeyhole />
      </span>
      <h1>This link has a password</h1>
      <p>Enter the password you were given. If you do not have it, ask whoever sent the link.</p>
      <form
        className="recipient-password"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          try {
            await unlock(password)
          } catch (e) {
            setError(e instanceof ApiProblem ? e.message : 'Could not check it. Try again.')
            setBusy(false)
            field.current?.select()
          }
        }}
      >
        <label>
          Password
          <input
            ref={field}
            type="password"
            autoComplete="off"
            required
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="fbtn" disabled={busy || !password}>
          Open link
        </button>
      </form>
    </>
  )
}
/** A visitor's link could not be read. Never say that it ended: nobody knows yet. */
function NoAnswer() {
  return (
    <>
      <span className="front-symbol">
        <CloudOff />
      </span>
      <h1>DonLoft did not answer</h1>
      <p>This says nothing about the link. Check your connection and try again.</p>
      <button className="fbtn" onClick={() => location.reload()}>
        Try again
      </button>
    </>
  )
}
export function Recipient({
  annotations,
  item,
  problem,
  unlock,
  answer,
  review,
  go,
  signed,
  token,
}: {
  item?: Item
  /** Why the link did not open. */
  problem?: ApiProblem
  unlock?: (password: string) => Promise<void>
  /** Sends an answer, on a link that asks for one. */
  answer?: SendAnswer
  /** The link's own code, to report what it shows. */
  token?: string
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
        {problem?.code === 'password_required' && unlock ? (
          <LinkPassword unlock={unlock} />
        ) : problem && (noAnswer(problem) || problem.status >= 500) ? (
          <NoAnswer />
        ) : !item || !v ? (
          <>
            <span className="front-symbol">
              <LockKeyhole />
            </span>
            <h1>
              {problem?.code === 'download_limit'
                ? 'Download limit reached'
                : problem?.code === 'being_checked'
                  ? 'Still being checked'
                  : 'Link unavailable'}
            </h1>
            <p>
              {problem?.code === 'download_limit'
                ? 'This link could be used a set number of times, and all of them are used. Ask the person who sent it for a new one.'
                : problem?.code === 'being_checked'
                  ? 'DonLoft is still checking this file for viruses. Open the link again in a few minutes.'
                  : problem?.status === 429
                    ? problem.message
                    : connected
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
              disabled={item.spent}
              onClick={() => set(true)}
            >
              {item.limited ? <TypeIcon x={item} /> : <Thumb x={item} />}
            </button>
            <span className="kicker">
              {review
                ? 'Review link · ' + (item.reviewLabel || 'Fixed version')
                : 'Published file · Fixed version'}
            </span>
            <h1>{item.pageTitle || item.name}</h1>
            {(item.pageDescription || v.about?.description) && (
              <p className="recipient-about">{item.pageDescription || v.about?.description}</p>
            )}
            {sourceLine(v.about) && <p className="recipient-about">{sourceLine(v.about)}</p>}
            <p>
              {bytes(v.size)} · {connected ? 'Shared from DonLoft' : 'Local link preview'}
            </p>
            {item.limited && (
              <p>
                {item.spent
                  ? 'All downloads of this link are used, so the file cannot be opened here again. You can still answer.'
                  : 'This link has a download limit. Viewing the file counts as a download.'}
              </p>
            )}
            {review && annotations && (
              <p>
                Comments are visible to the owner and anyone using this link
                {connected ? '.' : ' in this browser profile.'}
              </p>
            )}
            {!item.spent && (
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
            )}
            {error && <p role="alert">{error}</p>}
            {item.asks && answer && <AnswerLink send={answer} answered={item.asks.answered} />}
            {connected && token && <ReportLink what="file" path={token} hidden={review} />}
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
          {stage.id === 'public'
            ? 'View public collection'
            : connected
              ? 'Open ' + stage.label
              : 'Try it in the workspace'}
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
  message,
  dismiss,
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
  // Connected DonLoft has accounts, not a sample workspace: lead to signing up, then back here.
  const demo = (dest = 'home', to: Space = 'personal') =>
    signed ? jump(dest) : connected ? jump('start/' + dest) : enter(to, dest)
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
                  Browse an example photographer’s collection, preview the shoot, or download a
                  file. No sign-in needed.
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
              <p>
                {connected
                  ? 'Create a free account and add your first files.'
                  : 'Explore a sample workspace. Changes and test files stay in this browser.'}
              </p>
              <button className="fbtn" onClick={() => demo()}>
                {!connected
                  ? 'Open demo workspace'
                  : signed
                    ? 'Open workspace'
                    : 'Get started free'}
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
                  <button className="gallery-open" onClick={() => read(x)}>
                    <span className="srOnly">Open {x.name}</span>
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
                    Save to {label(space)}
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
              {connected
                ? 'You choose one version of a file, the app that may download it and for how long. You can stop it at any time. An app appears on your Apps page only once it is connected.'
                : 'Try a handoff for a single version. Each example asks for your permission. No files leave this browser or use credits.'}
            </p>
            {connected ? (
              <button className="btn primary" onClick={() => go('apps')}>
                Open Apps
              </button>
            ) : (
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
            )}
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
                      signed ? go('billing') : demo('home', i ? 'cetech' : 'personal')
                    }
                  >
                    {signed
                      ? 'View plan & billing'
                      : connected
                        ? 'Get started free'
                        : i
                          ? 'Try team demo'
                          : 'Try personal demo'}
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
                  ? 'Start in Private. Manage access shows people, links, publications and app uses separately. End any of them without deleting the original.'
                  : history
                    ? 'Open a file’s Versions menu. Choose a previous version and restore it as a new one. The other versions stay available.'
                    : team
                      ? 'Switch between company and personal files. Choose a product photo, review the version and approve a single app use.'
                      : creative
                        ? 'Send a temporary link for feedback. Publish a fixed version for your audience and keep working on the next edit in Private.'
                        : 'Organize family photos, keep travel documents offline, and find them again by name or tag.'}
              </p>
              <button
                className="fbtn"
                onClick={() =>
                  demo(
                    history ? 'private' : page === 'privacy' ? 'shared' : 'home',
                    team ? 'cetech' : 'personal',
                  )
                }
              >
                {signed ? 'Open workspace' : connected ? 'Get started free' : 'Try in the demo'}
              </button>
              <small className="privacy-note">
                {connected
                  ? page === 'privacy'
                    ? 'Your files are kept on DonLoft’s servers. Do not count on DonLoft to catch viruses: take care with files from people you do not know. Copies that people already downloaded stay with them.'
                    : 'Free during early access. No payment method needed.'
                  : page === 'privacy'
                    ? 'This demo stores test files in the current browser profile. Anyone using that profile could open them. Signing out keeps local data. No cloud backup, scanning or external invitations are enabled.'
                    : 'The demo uses sample data and stores changes locally.'}
              </small>
            </div>
            <button
              className="story-pic"
              aria-label="Open example"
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
          <span>{connected ? 'Early access' : 'Local preview'} · v0.3.3</span>
          <button onClick={() => jump('privacy')}>Privacy & access</button>
          <button onClick={() => jump('collection')}>Public collection</button>
          <button onClick={() => jump('help-center')}>Help center</button>
          <a href="/legal/terms/">Terms</a>
          <a href="/legal/privacy/">Privacy notice</a>
        </footer>
      )}
      {preview && <Reader item={preview} close={() => read(undefined)} />}
      {message && !notice && (
        <div role="status" className="toast">
          {message}
          <button aria-label="Dismiss" onClick={dismiss}>
            <X />
          </button>
        </div>
      )}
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
