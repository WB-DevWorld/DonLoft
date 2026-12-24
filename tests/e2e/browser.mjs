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
 */
export const isFault = (e) => name !== 'webkit' || !/due to access control checks/.test(e)
