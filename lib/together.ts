/**
 * One run of `work` for everyone who asks while another run is still busy. The run that is busy may
 * have started before their change, so they get the next one, together.
 */
export function together(work: () => Promise<void>) {
  let busy: Promise<unknown> = Promise.resolve()
  let next: Promise<void> | undefined
  return () =>
    (next ??= busy
      .catch(() => {})
      .then(() => {
        next = undefined
        const run = work()
        busy = run
        return run
      }))
}
