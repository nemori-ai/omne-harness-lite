import type { ImLink, ImProvider, LinkInput } from './provider.ts'

export const PULL_EVERY_MS = 10_000
export type PullTimes = Readonly<{
  everyMs: number
  /** How long it waits at most after it failed again and again. */
  atMostMs: number
  after(delayMs: number, fire: () => void): () => void
}>

/** Hears by asking: what came is asked for again and again from where it was last written down, so nothing is lost while nobody asks, and what comes twice is known by its id. */
export async function pulledLink(
  on: LinkInput,
  pull: NonNullable<ImProvider['pull']>,
  { everyMs, atMostMs, after }: PullTimes,
): Promise<ImLink> {
  const { account, options, keys, signal } = on
  let cursor = on.cursor
  let isClosed = false
  let failed = 0
  let cancel = (): void => {}

  /** The cursor moves once all of a page is written down; a page that is not comes again. */
  async function looks(): Promise<void> {
    const page = await pull({ account, options, keys, signal, cursor })
    if (isClosed) return
    if (failed > 0) on.state('linked')
    failed = 0
    for (const heard of page.heard) {
      const isTaken = await on.taken(heard, cursor).then(
        () => true,
        () => false,
      )
      if (!isTaken || isClosed) return
    }
    cursor = page.cursor
  }
  const rests = (ms: number): void => {
    if (!isClosed) cancel = after(ms, () => void (working = again()))
  }
  async function again(): Promise<void> {
    try {
      await looks()
      rests(everyMs)
    } catch {
      if (!isClosed && failed === 0) on.state('away')
      rests(Math.min(everyMs * 2 ** failed, atMostMs))
      failed += 1
    }
  }

  await looks()
  on.state('linked')
  let working: Promise<void> = Promise.resolve()
  rests(everyMs)
  return {
    cursor: () => cursor,
    async close() {
      isClosed = true
      cancel()
      await working
    },
  }
}

/** Starts to hear on a platform, whichever way it is heard. */
export function listensTo(
  { connect, pull }: Pick<ImProvider, 'connect' | 'pull'>,
  on: LinkInput,
  times: PullTimes,
): Promise<ImLink> {
  if (connect !== undefined) return connect(on)
  if (pull !== undefined) return pulledLink(on, pull, times)
  return Promise.reject(new TypeError('this platform can be heard in no way'))
}
