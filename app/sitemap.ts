import type { MetadataRoute } from 'next'
import { guidesFor } from '../lib/guides'
import { connected } from '../lib/site'
import { sitePages } from '../lib/site-pages'
import { DRAFT } from './legal/details'

export const dynamic = 'force-static'
/** Every page of the website. Public pages of people's own files are in /p/sitemap.xml. */
export default function sitemap(): MetadataRoute.Sitemap {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '')
  // A sitemap needs whole addresses.
  if (!site) return []
  return [
    '/',
    ...sitePages.map((p) => `/${p.route}/`),
    ...guidesFor(connected).map(([topic]) => `/guides/${topic}/`),
    ...(DRAFT ? [] : ['/legal/terms/', '/legal/privacy/']),
  ].map((path) => ({ url: site + path }))
}
