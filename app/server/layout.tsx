import type { Metadata } from 'next'

/** A tool for people who run or test a server, so search engines leave it out. */
export const metadata: Metadata = {
  title: 'Server files · DonLoft',
  robots: { index: false, follow: false },
}
export default function ServerLayout({ children }: { children: React.ReactNode }) {
  return children
}
