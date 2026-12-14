import type { Metadata, Viewport } from 'next'
import '@fontsource-variable/inter'
import './globals.css'
export const metadata: Metadata = {
  title: 'DonLoft · Files',
  description: 'Open your workspace and manage files, versions and access.',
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
