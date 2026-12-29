import Entry from '../../components/Entry'
import { siteDescription } from '../../lib/about-site'
import { configuredApi, connected } from '../../lib/site'
import { openingScript } from '../../lib/opening'
import { HOME_TITLE } from '../../lib/site-pages'
import { shared, StructuredData } from './about'

export const metadata = shared('/', HOME_TITLE, siteDescription(connected))

export default function Page() {
  return (
    <>
      {connected && <script dangerouslySetInnerHTML={{ __html: openingScript(configuredApi) }} />}
      <StructuredData
        parts={[
          (at) => ({
            '@type': 'Organization',
            '@id': at('/#organization'),
            name: 'DonLoft',
            url: at('/'),
            logo: at('/icon-512.png'),
          }),
          (at) => ({
            '@type': 'WebSite',
            name: 'DonLoft',
            url: at('/'),
            description: siteDescription(connected),
            publisher: { '@id': at('/#organization') },
          }),
        ]}
      />
      <Entry />
    </>
  )
}
