/** What search results and shared links say about DonLoft. */
export const siteDescription = (connected: boolean) =>
  'Keep originals private, share work in progress and publish one approved version.' +
  (connected
    ? ' Withdraw access when the work is done.'
    : ' Explore a local DonLoft workspace with sample files.')
