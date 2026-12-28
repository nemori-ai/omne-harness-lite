/** Runs one at a time. Asked again while one runs, it runs once more after it, however often it was asked. What it
 * gives back settles once a run is over that began after the asking. */
export function oneAtATime(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null
  let next: Promise<void> | null = null
  const start = (): Promise<void> => {
    running = run().finally(() => {
      running = null
    })
    return running
  }
  return () => {
    if (next !== null) return next
    if (running === null) return start()
    next = running.then(() => {
      next = null
      return start()
    })
    return next
  }
}
