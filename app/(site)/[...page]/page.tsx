import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import Entry from '../../../components/Entry'
import { faqsFor } from '../../../lib/help'
import { connected } from '../../../lib/site'
import { sitePages } from '../../../lib/site-pages'
import { StructuredData, shared } from '../about'

type Props = { params: Promise<{ page: string[] }> }
export const dynamicParams = false
export const generateStaticParams = () => sitePages.map((p) => ({ page: p.route.split('/') }))
async function resolvePage({ params }: Props) {
  const route = (await params).page.join('/')
  return sitePages.find((p) => p.route === route) ?? notFound()
}
export async function generateMetadata(props: Props): Promise<Metadata> {
  const { route, title, description } = await resolvePage(props)
  return shared(`/${route}/`, title + ' · DonLoft', description)
}
export default async function SitePage(props: Props) {
  const { route, title } = await resolvePage(props)
  const help = route === 'help-center'
  return (
    <>
      <StructuredData
        parts={[
          (at) => ({
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'DonLoft', item: at('/') },
              { '@type': 'ListItem', position: 2, name: title, item: at(`/${route}/`) },
            ],
          }),
          ...(help
            ? [
                () => ({
                  '@type': 'FAQPage',
                  mainEntity: faqsFor(connected).map(([q, a]) => ({
                    '@type': 'Question',
                    name: q,
                    acceptedAnswer: { '@type': 'Answer', text: a },
                  })),
                }),
              ]
            : []),
        ]}
      />
      <Entry page={route} />
    </>
  )
}
