// What the website's pages tell search engines and the apps that show a preview of a shared link.
import type { Metadata } from 'next'

const site = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '')

export function shared(path: string, title: string, description: string): Metadata {
  return {
    title,
    description,
    // One address per page, whatever follows it. Without a known site address there is none to give.
    ...(site ? { alternates: { canonical: path } } : {}),
    openGraph: {
      title,
      description,
      type: 'website',
      siteName: 'DonLoft',
      ...(site ? { url: path } : {}),
      images: [{ url: '/share.jpg', width: 1200, height: 630, alt: 'DonLoft' }],
    },
    twitter: { card: 'summary_large_image' },
  }
}
type Part = (at: (path: string) => string) => Record<string, unknown>
/** Facts in the words of schema.org. Only what the page itself shows; never a price. */
export function StructuredData({ parts }: { parts: Part[] }) {
  if (!site) return null
  const graph = parts.map((part) => part((path) => site + path))
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(
          /</g,
          '\\u003c',
        ),
      }}
    />
  )
}
