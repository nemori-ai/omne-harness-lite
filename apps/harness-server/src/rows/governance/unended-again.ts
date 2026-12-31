import { pauseAfterFailures } from '../../retry-pause.ts'

/** Brings back an attempt that did not come to its end, after a pause that grows with those in a row that did not. At
 * most one waits: one begun for another reason takes its place. */
export function unendedAgain(again: () => void) {
  let failures = 0
  let closed = false
  let waiting: NodeJS.Timeout | undefined
  return {
    async attempt<T extends Readonly<{ whole: boolean }>>(run: () => Promise<T>): Promise<T> {
      clearTimeout(waiting)
      failures += 1
      try {
        const ended = await run()
        if (ended.whole) failures = 0
        return ended
      } finally {
        if (failures > 0 && !closed) {
          waiting = setTimeout(again, pauseAfterFailures(failures))
          waiting.unref()
        }
      }
    },
    close() {
      closed = true
      clearTimeout(waiting)
    },
  }
}
