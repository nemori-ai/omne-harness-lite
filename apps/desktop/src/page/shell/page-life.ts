/** How a page is told from one that is gone: its own name, and which of some pages are gone. */
export type PageLife = Readonly<{
  page: string
  gone(pages: readonly string[]): Promise<readonly string[]>
}>

/** How long the browser has to say which pages are there: it took 3 to 8 ms as a rule and 41 ms at most when opening pages was measured. Only the plugins wait for it, over a page that is drawn already. */
export const LOCKS_ANSWER_WITHIN_MS = 500

/** Nothing tells this page from the others: every other one counts as gone. */
export const alone = (): PageLife => ({
  page: crypto.randomUUID(),
  gone: pages => Promise.resolve(pages),
})

/** A page holds a lock for as long as it is there, and the browser lets go of it however the page ends. Where the locks do not answer, or not in time, every other page counts as gone. */
export function lockedLife(
  locks: Pick<LockManager, 'request' | 'query'> | null | undefined,
): PageLife {
  if (locks === null || locks === undefined) return alone()
  const page = crypto.randomUUID()
  const lockOf = (name: string): string => `omne.page:${name}`
  let here: Promise<void> | undefined
  const hold = (): Promise<void> =>
    new Promise((done, failed) => {
      const forever = (): Promise<never> => {
        done()
        return new Promise(() => undefined)
      }
      locks.request(lockOf(page), forever).catch(failed)
    })
  const asked = async (pages: readonly string[]): Promise<readonly string[]> => {
    await (here ??= hold())
    const held = new Set((await locks.query()).held?.map(lock => lock.name))
    return pages.filter(each => !held.has(lockOf(each)))
  }
  return {
    page,
    gone: pages =>
      new Promise(done => {
        const giveUp = (): void => done(pages)
        const timer = setTimeout(giveUp, LOCKS_ANSWER_WITHIN_MS)
        void asked(pages)
          .then(done, giveUp)
          .finally(() => clearTimeout(timer))
      }),
  }
}
