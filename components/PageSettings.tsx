'use client'
// Connected mode: how one public page is found and shown. Used for a published file (Publish) and
// for a published collection. Everything is off until the owner turns it on.
import { useEffect, useState } from 'react'
import { ChartNoAxesColumn } from 'lucide-react'
import type { PublicPageSettings } from '../lib/api'
import { publicAddress, type RemoteSession } from '../lib/remote'
import { bytes } from '../lib/types'
import { Choice } from './Visual'
import './access-v2.css'

const EMBED = {
  'Not on other websites': 'off',
  'On websites I name': 'sites',
  'On any website': 'anywhere',
} as const
type Draft = {
  title: string
  description: string
  alt: string
  searchable: boolean
  embed: PublicPageSettings['embed']
  sites: string
}
const draftOf = (p: PublicPageSettings): Draft => ({
  title: p.title ?? '',
  description: p.description ?? '',
  alt: p.alt ?? '',
  searchable: p.searchable,
  embed: p.embed,
  sites: p.sites.map((s) => s.replace('https://', '')).join('\n'),
})
const times = (n: number) => (n === 1 ? 'once' : n.toLocaleString('en-GB') + ' times')

export default function PageSettings({
  session,
  token,
  name,
  picture,
  notify,
}: {
  session: RemoteSession
  token: string
  /** Shown on the page while it has no title of its own. */
  name: string
  picture?: boolean
  notify: (message: string) => void
}) {
  const { api, scope } = session
  const [page, setPage] = useState<PublicPageSettings>()
  const [draft, edit] = useState<Draft>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let here = true
    api.publicPage(scope, token).then(
      (p) => {
        if (!here) return
        setPage(p)
        edit(draftOf(p))
      },
      (e) => here && setError((e as Error).message),
    )
    return () => {
      here = false
    }
  }, [api, scope, token])
  if (!page || !draft)
    return error ? (
      <p role="alert" className="error">
        {error}
      </p>
    ) : null
  const set = (change: Partial<Draft>) => edit({ ...draft, ...change })
  const unsaved = JSON.stringify(draft) !== JSON.stringify(draftOf(page))
  const { views, traffic } = page
  const resting = !!traffic.dailyLimit && traffic.bytesToday >= traffic.dailyLimit
  const frame = `<iframe src="${publicAddress(token, true)}" title="${(draft.title || name).replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`)}" width="100%" height="600" style="border:0" loading="lazy" allowfullscreen></iframe>`
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!draft) return
    setBusy(true)
    setError('')
    try {
      const saved = await api.savePublicPage(scope, token, {
        ...(page!.kind === 'file'
          ? {
              title: draft.title.trim() || null,
              description: draft.description.trim() || null,
              alt: draft.alt.trim() || null,
            }
          : {}),
        searchable: draft.searchable,
        embed: draft.embed,
        sites: draft.sites.split(/[\s,]+/).filter(Boolean),
      })
      setPage(saved)
      edit(draftOf(saved))
      notify('Saved the page’s settings')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="dl-page-settings" onSubmit={save} aria-label="Public page settings">
      <p>
        <ChartNoAxesColumn size={15} aria-hidden="true" />{' '}
        {views.total
          ? `Opened ${times(views.last30Days)} in the last 30 days, ${times(views.today)} today.`
          : 'Not opened yet.'}
        {!!views.embedded && ` Shown ${times(views.embedded)} on other websites.`}
      </p>
      {resting && (
        <p role="status">
          <strong>Resting until midnight UTC.</strong> Your links and public pages have sent{' '}
          {bytes(traffic.bytesToday)} today, which is the daily limit.
        </p>
      )}
      {page.kind === 'file' && (
        <details className="dl-link-limits">
          <summary>Title and description</summary>
          <label className="field">
            Title
            <input
              maxLength={120}
              placeholder={name}
              value={draft.title}
              onChange={(e) => set({ title: e.target.value })}
            />
          </label>
          <label className="field">
            Description
            <textarea
              rows={3}
              maxLength={1000}
              value={draft.description}
              onChange={(e) => set({ description: e.target.value })}
            />
          </label>
          {picture && (
            <label className="field">
              What the picture shows
              <input
                maxLength={300}
                value={draft.alt}
                onChange={(e) => set({ alt: e.target.value })}
              />
              <small>Read aloud to people who cannot see it.</small>
            </label>
          )}
        </details>
      )}
      <label className="confirm">
        <input
          type="checkbox"
          checked={draft.searchable}
          onChange={(e) => set({ searchable: e.target.checked })}
        />
        <span>
          Let search engines show this page
          <small>
            Off, they are asked to leave it out. If you turn it off later, it can take them some
            time to remove it.
          </small>
        </span>
      </label>
      <div className="field">
        Other websites
        <Choice
          label="Show this page on other websites"
          value={Object.entries(EMBED).find(([, v]) => v === draft.embed)![0]}
          onChange={(v) => set({ embed: EMBED[v as keyof typeof EMBED] })}
          options={Object.keys(EMBED)}
        />
      </div>
      {draft.embed === 'sites' && (
        <label className="field">
          Websites, one on each line
          <textarea
            rows={2}
            required
            spellCheck={false}
            placeholder={'example.com\n*.example.com'}
            value={draft.sites}
            onChange={(e) => set({ sites: e.target.value })}
          />
        </label>
      )}
      {page.embed !== 'off' && draft.embed !== 'off' && (
        <label className="field">
          Code for the website
          <textarea readOnly rows={3} value={frame} onFocus={(e) => e.target.select()} />
        </label>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {unsaved && (
        <button className="btn primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save page settings'}
        </button>
      )}
    </form>
  )
}
