// The browser the journeys run in: Chromium, or with E2E_BROWSER=webkit the engine Safari uses.
// That engine is not Safari itself, and a computer is not an iPhone: both still need a person.
import playwright from 'playwright'

const name = process.env.E2E_BROWSER || 'chromium'
if (!['chromium', 'webkit', 'firefox'].includes(name))
  throw new Error(`Unknown E2E_BROWSER: ${name}`)
export const browserType = playwright[name]

/**
 * For pages whose requests a journey answers itself. In WebKit, Playwright does not see requests from
 * a page that has a service worker, so there it goes without one; the other journeys keep theirs.
 */
export const ownAnswers = name === 'webkit' ? { serviceWorkers: 'block' } : {}

/**
 * Whether a page error is a fault of the page. WebKit also reports requests that were cut off because
 * the page was left, as "due to access control checks". Real cross-origin faults stop the journeys.
 * A part of the app whose download was cut off like that ends as a rejection with a bare event, a few
 * milliseconds before the next page (seen in 2 of 25 runs). A part that fails while the page stays is
 * caught in components/Late.tsx, and Chromium, which holds the page to this, would show it.
 */
export const isFault = (e) =>
  name !== 'webkit' ||
  !/due to access control checks|Unhandled Promise Rejection: \[object Event\]/.test(e)

/**
 * The name a download is saved under. Playwright's WebKit for Linux was seen saving "Report 04.txt" as
 * "Report_04.txt", so there an underscore counts as a space. Chromium holds the page to the exact name.
 */
export const savedName = (download) =>
  name === 'webkit'
    ? download.suggestedFilename().replaceAll('_', ' ')
    : download.suggestedFilename()
