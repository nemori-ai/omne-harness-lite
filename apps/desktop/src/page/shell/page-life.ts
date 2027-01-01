/** How a page is told from one that is gone: its own name, and which of some pages are gone. */
export type PageLife = Readonly<{
  page: string
  gone(pages: readonly string[]): Promise<readonly string[]>
}>

export const ALONE: PageLife = { page: 'this', gone: pages => Promise.resolve(pages) }

/** A page holds a lock for as long as it is there, and the browser lets go of it however the page ends. Where no lock can be had, every other page counts as gone. */
export function lockedLife(
  locks: Pick<LockManager, 'request' | 'query'> | null | undefined,
): PageLife {
  if (locks === null || locks === undefined) return ALONE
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
  return {
    page,
    async gone(pages) {
      try {
        await (here ??= hold())
        const held = new Set((await locks.query()).held?.map(lock => lock.name))
        return pages.filter(each => !held.has(lockOf(each)))
      } catch {
        return pages
      }
    },
  }
}
