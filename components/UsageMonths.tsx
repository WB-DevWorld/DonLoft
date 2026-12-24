// What a workspace stored and sent each month, as the server measured it.
import { useEffect, useState } from 'react'
import type { UsageHistory } from '../lib/api'
import { counted, countedFrom, kindWords, monthName, sentBytes } from '../lib/operator'
import { bytes } from '../lib/types'

export default function UsageMonths({ load }: { load: () => Promise<UsageHistory> }) {
  const [read] = useState(() => load)
  const [history, set] = useState<UsageHistory>()
  const [failed, fail] = useState(false)
  const [tries, again] = useState(0)
  useEffect(() => {
    let open = true
    read().then(
      (h) => open && set(h),
      () => open && fail(true),
    )
    return () => {
      open = false
    }
  }, [read, tries])
  const now = history?.items[0]
  return (
    <>
      <h3>What you used</h3>
      {!history &&
        (failed ? (
          <p role="alert">
            Your usage could not be read.{' '}
            <button
              className="textbtn"
              onClick={() => {
                fail(false)
                again(tries + 1)
              }}
            >
              Try again
            </button>
          </p>
        ) : (
          <p role="status">Reading your usage…</p>
        ))}
      {history && (
        <>
          <div className="op-scroll" tabIndex={0} role="region" aria-label="What you used">
            <table className="op-table">
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col">Stored on average</th>
                  <th scope="col">Added</th>
                  <th scope="col">Downloaded</th>
                </tr>
              </thead>
              <tbody>
                {history.items.map((m) => (
                  <tr key={m.month}>
                    <th scope="row">
                      {monthName(m.month)}
                      {!m.complete && <small>so far</small>}
                    </th>
                    <td>{bytes(m.averageBytes)}</td>
                    <td>{bytes(m.addedBytes)}</td>
                    <td>
                      {counted(m.month, history) ? bytes(sentBytes(m.transfers)) : 'Not counted'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {now && now.transfers.length > 0 && (
            <details className="op-more">
              <summary>Who downloaded this month</summary>
              <dl>
                {now.transfers.map((t) => (
                  <div key={t.kind}>
                    <dt>{kindWords[t.kind]}</dt>
                    <dd>{bytes(t.bytes)}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          <p>
            {now && countedFrom(now.month, history.transfersSince)} There is no download limit.
            Months follow UTC.
          </p>
        </>
      )}
    </>
  )
}
