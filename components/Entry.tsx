'use client'
// The first page. It shows the website by itself and downloads the app only for someone who needs
// it: a signed-in person, someone signing in, or a visitor with a link.
import { Suspense, useEffect, useLayoutEffect, useState, type ComponentType } from 'react'
import '../app/release.css'
import { configuredApi, connected } from '../lib/site'
import { sessionKey } from '../lib/journeys'
import { isWebsite, keepInstallOffer, signedBefore } from '../lib/opening'
import { addressOf, HOME_TITLE, sitePage } from '../lib/site-pages'
import Website from './Website'

const inBrowser = typeof window !== 'undefined'
const address = () => location.hash.slice(1)
let loading: Promise<ComponentType> | undefined
function loadApp() {
  const load = () => import('./App').then((m) => m.default)
  loading ??= load()
    // One lost answer is common on a weak connection.
    .catch(() => new Promise((r) => setTimeout(r, 1500)).then(load))
    .catch((e) => {
      loading = undefined
      throw e
    })
  return loading
}
/** Without a server everything is in the browser, so the app always opens. */
const needsApp = () =>
  location.pathname === '/' &&
  (!connected ||
    !isWebsite(address()) ||
    (!address() && signedBefore()) ||
    // Files from the phone's share menu.
    location.search.includes('shared='))
if (inBrowser) {
  keepInstallOffer()
  // Start before the page is interactive: this is the longest wait.
  if (needsApp()) loadApp().catch(() => {})
}
const titleOf = (route: string) => {
  const page = sitePage(route)
  return page ? page.title + ' · DonLoft' : HOME_TITLE
}
/** Signed in at DonLoft in another tab or app, although this browser holds no note of it. */
async function signedInHere() {
  const r = await fetch(configuredApi + '/auth/session', { credentials: 'include' })
  return r.ok && Boolean(((await r.json()) as { signedIn?: boolean }).signedIn)
}

/** `standby`: in the page, but shown only once lib/opening.ts has hidden the website. */
export function Opening({ standby, says }: { standby?: boolean; says?: string }) {
  return (
    <main className={'center opening' + (standby ? ' standby' : '')} aria-busy="true">
      <p>{says ?? 'Opening DonLoft…'}</p>
    </main>
  )
}

/** `page`: the page of the website at this address; none at the start address. */
export default function Entry({ page = '' }: { page?: string }) {
  const [App, open] = useState<ComponentType>()
  const [route, setRoute] = useState(page)
  const [signed, setSigned] = useState(false)
  const [failed, fail] = useState(false)
  const [wanted, want] = useState(false)
  useEffect(() => {
    if (App) return
    let live = true
    const start = () => {
      want(true)
      fail(false)
      loadApp().then(
        (x) => live && open(() => x),
        () => live && fail(true),
      )
    }
    const look = () => {
      if (needsApp()) start()
      else if (!isWebsite(address())) location.replace('/#' + address())
      else {
        setRoute(address() || page)
        document.title = titleOf(address() || page)
      }
    }
    look()
    if (page) setSigned(connected ? signedBefore() : localStorage.getItem(sessionKey) === 'active')
    else if (!needsApp())
      signedInHere().then(
        (yes) => live && yes && start(),
        () => {},
      )
    window.addEventListener('hashchange', look)
    return () => {
      live = false
      window.removeEventListener('hashchange', look)
    }
  }, [App, page])
  // From here on, React decides what is on the screen.
  useLayoutEffect(() => {
    if (App || failed || (wanted && !isWebsite(address())))
      delete document.documentElement.dataset.open
  }, [App, failed, wanted])
  if (App) return <App />
  if (failed)
    return (
      <main className="center">
        <h1>DonLoft did not load</h1>
        <p>Check your connection, then try again.</p>
        <button className="btn primary" onClick={() => location.reload()}>
          Try again
        </button>
      </main>
    )
  // Pages of the website open by their own address, everything else at the start address.
  const go = (path: string) => location.assign(addressOf(path))
  if (connected && wanted && !isWebsite(address())) return <Opening />
  return (
    <>
      {/* A boundary, so that opening the app does not first bring the hidden website to life. */}
      <Suspense>
        <Website
          key={route}
          route={route || 'welcome'}
          signed={signed}
          space="personal"
          go={go}
          enter={() => go('start')}
          collect={(id) => go('save/' + id)}
        />
      </Suspense>
      {connected && <Opening standby />}
    </>
  )
}
