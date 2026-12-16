import type { Metadata, Viewport } from 'next'
import '@fontsource-variable/inter'
import './globals.css'
export const metadata: Metadata = {
  metadataBase: new URL('https://donloft-v032.elated-stone-6921.chatgpt.site'),
  title: 'DonLoft · Store, share and publish files',
  description:
    'Keep originals private, share work in progress and publish one approved version. Explore a local DonLoft workspace with sample files.',
  icons: { icon: '/mark.svg', apple: '/icon-192.png' },
  manifest: '/manifest.webmanifest',
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#ffffff' }
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
