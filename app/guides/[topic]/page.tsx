import { notFound } from 'next/navigation'
import { guidesFor } from '../../../lib/guides'
import './guide.css'
// Built for a DonLoft server: files live in accounts, and links work for anyone who has them.
const connected = Boolean(process.env.NEXT_PUBLIC_API_URL)
const guides = guidesFor(connected)

type Props = { params: Promise<{ topic: string }> }
export const dynamicParams = false
export function generateStaticParams() {
  return guides.map(([topic]) => ({ topic }))
}
async function resolveGuide({ params }: Props) {
  const { topic } = await params
  return guides.find((row) => row[0] === topic) ?? notFound()
}
export async function generateMetadata(props: Props) {
  const [slug, , heading, , , img, desc] = await resolveGuide(props)
  return {
    title: heading + ' · DonLoft',
    description: desc.split('|')[1],
    alternates: { canonical: '/guides/' + slug + '/' },
    openGraph: { title: heading, images: [img] },
  }
}
export default async function Guide(props: Props) {
  const [slug, name, title, cta, route, img, ...content] = await resolveGuide(props)
  return (
    <div className="read3">
      <header>
        <a href="/#welcome" className="logo">
          <img src="/mark.svg" alt="" />
          DonLoft
        </a>
        <a href="/#help-center">Help center</a>
        <a href="/#home">Open workspace</a>
      </header>
      <main>
        <section>
          <div>
            <small>{name}</small>
            <h1>{title}</h1>
            <a href={'/#' + route}>{cta}</a>
          </div>
          <img alt="" src={img} />
        </section>
        <div className="copy3">
          <article>
            {content.map((c) => {
              const [h, p] = c.split('|')
              return (
                <div key={h}>
                  <h2>{h}</h2>
                  <p>{p}</p>
                </div>
              )
            })}
            {slug === 'releases' && !connected && (
              <p>
                <a href="https://donloft-review.elated-stone-6921.chatgpt.site">Review v0.1.1</a> ·{' '}
                <a href="https://donloft-v02.elated-stone-6921.chatgpt.site">Review v0.2</a> ·{' '}
                <a href="https://donloft-v03.elated-stone-6921.chatgpt.site">Review v0.3</a>
              </p>
            )}
          </article>
          <nav aria-label="More guides">
            <b>DonLoft guides</b>
            {guides.map(([s, n]) => (
              <a key={s} aria-current={slug === s ? 'page' : undefined} href={'/guides/' + s + '/'}>
                {n}
              </a>
            ))}
          </nav>
        </div>
      </main>
      <footer>DonLoft v0.3.3 · {connected ? 'Early access' : 'Local frontend preview'}</footer>
    </div>
  )
}
