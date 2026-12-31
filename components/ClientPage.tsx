'use client'
// What a client sees on their own page (docs/client-pages.md): what was sent to them and what they
// are asked for, under the sender's name and logo. No account is needed.
import { useCallback, useEffect, useState } from 'react'
import { ArrowUpFromLine, ChevronRight, Files } from 'lucide-react'
import { ApiProblem } from '../lib/api'
import { clientLogo, loadClientPage, unlockLink, type ForClient } from '../lib/remote'
import { Recipient } from './FrontDoor'
import { answerWords } from './LinkAnswer'
import { ReportLink } from './Report'
import './delivery.css'
import './client-page.css'

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

export default function ClientPage({
  token,
  signed,
  go,
}: {
  token: string
  signed: boolean
  go: (dest: string) => void
}) {
  const [page, setPage] = useState<ForClient>()
  const [problem, setProblem] = useState<ApiProblem>()
  const [logo, setLogo] = useState('')
  const load = useCallback(
    () =>
      loadClientPage(token).then(
        (p) => {
          setPage(p)
          setProblem(undefined)
        },
        (e) =>
          setProblem(
            e instanceof ApiProblem ? e : new ApiProblem(500, 'error', 'DonLoft did not answer.'),
          ),
      ),
    [token],
  )
  useEffect(() => {
    void load()
  }, [load])
  const hasLogo = !!page?.logo
  useEffect(() => {
    if (!hasLogo) return
    let url = ''
    let gone = false
    clientLogo(token).then(
      (b) => {
        if (gone) return
        url = URL.createObjectURL(b)
        setLogo(url)
      },
      // The name is there without it.
      () => {},
    )
    return () => {
      gone = true
      setLogo('')
      if (url) URL.revokeObjectURL(url)
    }
  }, [token, hasLogo])

  if (problem)
    return (
      <Recipient
        problem={problem}
        review={false}
        go={go}
        signed={signed}
        unlock={async (password) => {
          await unlockLink('client/' + token, password)
          await load()
        }}
      />
    )
  if (!page)
    return (
      <main className="center" aria-busy="true">
        <p>Opening link…</p>
      </main>
    )
  const { deliveries, requests } = page
  return (
    <div className="dlv client-page">
      <header>
        {logo && <img src={logo} alt="" onError={() => setLogo('')} />}
        <strong>{page.sender}</strong>
      </header>
      <main>
        <h1>For {page.name}</h1>
        {page.message && <p className="dlv-message">{page.message}</p>}
        {!deliveries.length && !requests.length && (
          <p className="dlv-facts">Nothing is open here now. New things show on this same page.</p>
        )}
        {!!requests.length && (
          <section aria-label="Asked from you">
            <h2>Asked from you</h2>
            <ul>
              {requests.map((r) => (
                <li key={r.token}>
                  <a className="dlv-open" href={'#drop/' + r.token}>
                    <span className="dlv-look" aria-hidden="true">
                      <ArrowUpFromLine />
                    </span>
                    <span className="dlv-name">
                      <strong>{r.title}</strong>
                      <small>Send files until {day(r.expiresAt)}</small>
                    </span>
                    <ChevronRight className="client-go" aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!deliveries.length && (
          <section aria-label="Sent to you">
            <h2>Sent to you</h2>
            <ul>
              {deliveries.map((d) => (
                <li key={d.token}>
                  <a className="dlv-open" href={'#delivery/' + d.token}>
                    <span className="dlv-look" aria-hidden="true">
                      <Files />
                    </span>
                    <span className="dlv-name">
                      <strong>{d.title}</strong>
                      <small>
                        {d.files === 1 ? '1 file' : d.files + ' files'} · Sent {day(d.sentAt)} ·
                        Open until {day(d.expiresAt)}
                      </small>
                      {d.answers && (
                        <small className="client-state">
                          {d.lastAnswer
                            ? answerWords({ answer: d.lastAnswer })
                            : 'Waiting for your answer'}
                        </small>
                      )}
                    </span>
                    <ChevronRight className="client-go" aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
      <footer>
        <p>
          Private page, open until {day(page.expiresAt)}. Made with DonLoft, which does not check
          who the sender is.
        </p>
        <ReportLink what="link" path={'client/' + token} hidden />
      </footer>
    </div>
  )
}
