import type { Metadata, Viewport } from 'next'
import '@fontsource-variable/inter'
import './globals.css'
import { siteDescription } from '../lib/about-site'
import { OnePress } from '../components/OnePress'
import { HOME_TITLE } from '../lib/site-pages'
// The public address comes from the deploy environment, so the same build works on
// any preview, staging or production host. Without it, links stay relative.
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim()
export const metadata: Metadata = {
  ...(siteUrl ? { metadataBase: new URL(siteUrl) } : {}),
  title: HOME_TITLE,
  description: siteDescription(Boolean(process.env.NEXT_PUBLIC_API_URL)),
  icons: { icon: '/mark.svg', apple: '/icon-192.png' },
  manifest: '/manifest.webmanifest',
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#ffffff' }
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <OnePress />

        {children}
      </body>
    </html>
  )
}
