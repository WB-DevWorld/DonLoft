// Words that describe the browser preview, where everything is pretended. A site connected to a
// DonLoft server must never show them: words.test.ts reads the texts, export.mjs the built pages
// and e2e/accessibility.mjs what the open screens say.
export const demoWords =
  /simulat|\bdemos?\b|demonstration|\bsamples?\b|imitat|pretend|fictional|disposable|test files?\b|browser profile|same browser|\bthis preview|\blocal (preview|demo|gallery|link|copy|workspace)|operations preview|stores? files locally/i
