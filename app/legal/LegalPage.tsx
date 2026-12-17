import type { Section } from './details'
import { DRAFT, LEGAL } from './details'
import './legal.css'

/** Shared layout for the Terms and Privacy pages: a draft notice, contents and sections. */
export function LegalPage({
  title,
  intro,
  sections,
}: {
  title: string
  intro: string
  sections: Section[]
}) {
  return (
    <div className="legal">
      <header>
        <a href="/#welcome" className="logo">
          <img src="/mark.svg" alt="" />
          DonLoft
        </a>
        <a href="/legal/terms/">Terms</a>
        <a href="/legal/privacy/">Privacy</a>
        <a href="/#help-center">Help center</a>
      </header>
      <main>
        {DRAFT && (
          <p className="draft" role="note">
            <b>Draft.</b> This text has not been approved yet. Bracketed details such as{' '}
            {LEGAL.company} will be filled in before DonLoft launches.
          </p>
        )}
        <h1>{title}</h1>
        <p className="meta">Effective {LEGAL.effective}</p>
        <p className="intro">{intro}</p>
        <nav aria-label="Contents">
          <ol>
            {sections.map((s) => (
              <li key={s.id}>
                <a href={'#' + s.id}>{s.heading}</a>
              </li>
            ))}
          </ol>
        </nav>
        {sections.map((s, n) => (
          <section key={s.id} id={s.id}>
            <h2>
              {n + 1}. {s.heading}
            </h2>
            {s.body.map((b, i) =>
              typeof b === 'string' ? (
                <p key={i}>{b}</p>
              ) : (
                <ul key={i}>
                  {b.map((li) => (
                    <li key={li}>{li}</li>
                  ))}
                </ul>
              ),
            )}
          </section>
        ))}
      </main>
    </div>
  )
}
