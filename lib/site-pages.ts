// The pages of the website that have an address of their own, so that search engines and people who
// share a link can find each one. The old addresses, such as /#plans, still work.
import { isWebsite } from './opening'

export type SitePage = { route: string; title: string; description: string }
export const HOME_TITLE = 'DonLoft · Store, share and publish files'

/** Say only what is true with and without a server, and no prices: those are for signed-in people. */
export const sitePages: SitePage[] = [
  {
    route: 'tour',
    title: 'How it works',
    description:
      'One file, three ways to use it: keep it private, share it for review with a link you can take back, or publish one approved version.',
  },
  {
    route: 'plans',
    title: 'Plans',
    description:
      'Start free with a personal workspace for photos and documents, or a team workspace that keeps business files separate.',
  },
  {
    route: 'collection',
    title: 'Public collection',
    description:
      'See what visitors see: browse an example photographer’s collection, preview the shoot and download a file. No sign-in needed.',
  },
  {
    route: 'product',
    title: 'Version history',
    description:
      'Bring an earlier edit back. Restore a previous version of a file as a new one, while the other versions stay available.',
  },
  {
    route: 'privacy',
    title: 'Privacy & access',
    description:
      'Know who has access. See people, links, publications and app uses separately, and end any of them without deleting the original.',
  },
  {
    route: 'integrations',
    title: 'Connected apps',
    description:
      'Choose what each app can use: one version of a file, for one purpose, for as long as you allow it.',
  },
  {
    route: 'solutions/personal',
    title: 'For personal files',
    description:
      'Organize family photos, keep travel documents offline, and find them again by name or tag.',
  },
  {
    route: 'solutions/creative',
    title: 'For creative projects',
    description:
      'Send a temporary link for feedback, publish a fixed version for your audience and keep working on the next edit in Private.',
  },
  {
    route: 'solutions/teams',
    title: 'For teams & businesses',
    description:
      'Give work its own space. Keep company and personal files apart, review a version and approve a single use of it.',
  },
  {
    route: 'help-center',
    title: 'Help center',
    description:
      'Answers about sharing, links, versions, uploads, offline files and taking your files with you.',
  },
]
/** The page with an address of its own that shows this part of the website. */
export const sitePage = (route: string) =>
  sitePages.find((p) => p.route === route) ??
  sitePages.find((p) => p.route === route.split('/')[0]) ??
  (route.startsWith('solutions')
    ? sitePages.find((p) => p.route === 'solutions/personal')
    : undefined)
/** Where a part of DonLoft is found. A variant of a page, like tour/shared, is told after the #. */
export function addressOf(route: string) {
  if (route === 'welcome' || !route) return '/'
  const page = isWebsite(route) ? sitePage(route) : undefined
  if (!page) return '/#' + route
  return `/${page.route}/${page.route === route ? '' : '#' + route}`
}
