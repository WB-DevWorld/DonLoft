import { createHash } from 'node:crypto'
import type { Queryable } from './db.ts'

/** The owner's choices for one public page (migration 0053) and the pages made from them. */
export interface PageSettings {
  title: string | null
  description: string | null
  alt: string | null
  searchable: boolean
  embed: 'off' | 'sites' | 'anywhere'
  sites: string[]
}
/** Without a choice: closed to search engines and to other websites. */
const CLOSED: PageSettings = { title: null, description: null, alt: null, searchable: false, embed: 'off', sites: [] }

export async function pageSettings(q: Queryable, token: string): Promise<PageSettings> {
  const r = await q.query<PageSettings>('SELECT title, description, alt, searchable, embed, sites FROM public_page WHERE token = $1', [token])
  return r.rows[0] ?? CLOSED
}

/** Forget the choices and counts of pages that are no longer published. */
export async function prunePages(q: Queryable) {
  for (const table of ['public_page', 'page_view'])
    await q.query(
      `DELETE FROM ${table} p WHERE NOT EXISTS (SELECT 1 FROM file_link l WHERE l.token = p.token AND l.kind = 'public' AND l.revoked_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM collection c WHERE c.token = p.token AND c.published IS NOT NULL)`,
    )
}

/**
 * A website that may show a page, as frame-ancestors writes it. This text goes into a header, so
 * nothing else gets through: a name with a dot, optionally all its subdomains, optionally a port.
 */
export function siteOrigin(value: string): string | null {
  const m = /^(?:https:\/\/)?((?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9](?::\d{1,5})?)\/?$/.exec(value.trim().toLowerCase())
  return m && m[1]!.length <= 253 ? 'https://' + m[1] : null
}
export const frameAncestors = (s: PageSettings) =>
  s.embed === 'anywhere' ? '*' : s.embed === 'sites' && s.sites.length ? s.sites.join(' ') : "'none'"

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

const STYLE = `*{box-sizing:border-box}body{margin:0;font:16px/1.5 Inter,system-ui,sans-serif;color:#0b1a33;background:#f7f9fd}
main{max-width:1040px;margin:0 auto;padding:32px 20px 48px}header,footer{max-width:1040px;margin:0 auto;padding:20px;display:flex;gap:16px;justify-content:space-between;flex-wrap:wrap}
a{color:#0f52d9}h1{font-size:clamp(1.6rem,4vw,2.5rem);line-height:1.15;overflow-wrap:anywhere;margin:24px 0 8px}p{white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0}
.brand{font-weight:700;font-size:1.25rem;text-decoration:none;color:inherit}.quiet{color:#4c5a72}figure{margin:0}
img,video{display:block;max-width:100%;max-height:80vh;height:auto;margin:0 auto;border-radius:12px;background:#e7ecf5}audio{width:100%}
.button{display:inline-block;padding:12px 20px;border-radius:12px;background:#0f52d9;color:#fff;font-weight:600;text-decoration:none}
a:focus-visible{outline:3px solid #6ea0ff;outline-offset:2px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:20px;list-style:none;padding:0;margin:24px 0}
.grid img{width:100%;aspect-ratio:4/3;object-fit:cover}.embed main,.embed footer{padding:12px}.embed{background:#fff}`
const STYLE_HASH = `'sha256-${createHash('sha256').update(STYLE).digest('base64')}'`

/** These pages run no script and load only this site's own pictures, video and sound. */
export const pagePolicy = (ancestors: string) =>
  `default-src 'none'; img-src 'self'; media-src 'self'; style-src ${STYLE_HASH}; base-uri 'none'; form-action 'none'; frame-ancestors ${ancestors}`

export interface Shown {
  name: string
  mediaType: string
  bytes: number
  alt: string
  description?: string
  source?: string
  transcript?: string
  /** The contents, as a download. */
  content: string
  /** A picture small enough for a page. */
  picture?: string
}
export interface PublicPage {
  token: string
  title: string
  description: string
  files: Shown[]
  gallery: boolean
  searchable: boolean
  /** Too much was sent today, so the contents are not offered. */
  resting: boolean
}

const size = (n: number) => {
  const units = ['bytes', 'KB', 'MB', 'GB']
  let i = 0
  while (n >= 1024 && i < 3) (n /= 1024), i++
  return `${i ? n.toFixed(1) : n} ${units[i]}`
}

function media(f: Shown, lazy = false) {
  const alt = esc(f.alt)
  if (f.picture) return `<img src="${esc(f.picture)}" alt="${alt}"${lazy ? ' loading="lazy"' : ''}>`
  if (/^video\/(mp4|webm|quicktime)$/.test(f.mediaType)) return `<video src="${esc(f.content)}" controls preload="metadata" aria-label="${alt}"></video>`
  if (/^audio\//.test(f.mediaType)) return `<audio src="${esc(f.content)}" controls preload="none" aria-label="${alt}"></audio>`
  return ''
}
const download = (f: Shown) =>
  `<a class="button" href="${esc(f.content)}" download aria-label="Download ${esc(f.name)}">Download</a> <span class="quiet">${esc(size(f.bytes))}</span>`

const shell = (head: string, body: string, embed = false) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head}<style>${STYLE}</style></head><body${embed ? ' class="embed"' : ''}>${body}</body></html>`

/** The page as search engines, other websites and people without DonLoft see it. */
export function pageHtml(p: PublicPage, siteUrl: string, embed: boolean) {
  const app = `${siteUrl}/#${p.gallery ? 'gallery' : 'public'}/${p.token}`
  const self = `${siteUrl}/p/${p.token}`
  const cover = p.files.find((f) => f.picture)
  const one = p.files[0]!
  const meta = (name: string, value: string) => `<meta property="${name}" content="${esc(value)}">`
  const head = [
    `<title>${esc(p.title)}</title>`,
    p.description && `<meta name="description" content="${esc(p.description.slice(0, 300))}">`,
    `<meta name="robots" content="${p.searchable && !embed ? 'index, follow' : 'noindex, nofollow'}">`,
    siteUrl && `<link rel="canonical" href="${esc(self)}">`,
    meta('og:title', p.title),
    p.description && meta('og:description', p.description.slice(0, 300)),
    meta('og:type', 'website'),
    siteUrl && meta('og:url', self),
    ...(cover && siteUrl && !p.resting ? [meta('og:image', siteUrl + cover.picture), meta('og:image:alt', cover.alt)] : []),
  ]
    .filter(Boolean)
    .join('')
  const about = (f: Shown) => (f.source ? `<p class="quiet">${esc(f.source)}</p>` : '')
  const contents = p.resting
    ? '<p role="status">This page has been opened too often today. Try again tomorrow.</p>'
    : p.gallery
      ? `<ul class="grid">${p.files.map((f) => `<li>${media(f, true)}<p><strong>${esc(f.name)}</strong></p>${about(f)}${download(f)}</li>`).join('')}</ul>`
      : `<figure>${media(one)}</figure>`
  const words = `<h1>${esc(p.title)}</h1>${p.description ? `<p>${esc(p.description)}</p>` : ''}${p.gallery ? '' : about(one)}`
  const after = p.gallery || p.resting ? '' : `<p>${download(one)}</p>`
  const transcript = !p.gallery && one.transcript ? `<details><summary>Transcript</summary><p>${esc(one.transcript)}</p></details>` : ''
  if (embed)
    return shell(head, `<main>${contents}${words}${after}${transcript}</main><footer><a href="${esc(self)}" target="_blank" rel="noopener">Shared with DonLoft</a></footer>`, true)
  return shell(
    head,
    `<header><a class="brand" href="${esc(siteUrl)}/">DonLoft</a><a href="${esc(app)}">Open in DonLoft</a></header>` +
      `<main>${p.gallery ? words + contents : contents + words}${after}${transcript}</main>` +
      `<footer class="quiet"><span>Shared with DonLoft. The owner can unpublish this page at any time.</span><a href="${esc(app)}" rel="nofollow">Report this page</a></footer>`,
  )
}

export const goneHtml = (message: string) =>
  shell('<title>Page not available · DonLoft</title><meta name="robots" content="noindex">', `<main><h1>Page not available</h1><p>${esc(message)}</p></main>`)
