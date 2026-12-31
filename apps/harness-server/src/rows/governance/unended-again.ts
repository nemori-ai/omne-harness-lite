import { pauseAfterFailures } from '../../retry-pause.ts'

/** Brings back what did not come to its end, after a pause that grows with the attempts in a row that did not. At most
 * one attempt waits: one begun for another reason takes its place. */
export function unendedAgain(again: () => void) {
  let failures = 0
  let closed = false
  let waiting: NodeJS.Timeout | undefined
  const drop = () => clearTimeout(waiting)
  return {
    began: drop,
    ended(whole: boolean) {
      failures = whole ? 0 : failures + 1
      if (whole || closed) return
      waiting = setTimeout(again, pauseAfterFailures(failures))
      waiting.unref()
    },
    close() {
      closed = true
      drop()
    },
  }
}
