import { setImmediate as nextTurn } from 'node:timers/promises'

/** Work over a long history is done in stretches this long, so that the other sessions of the process go on between them. */
const STRETCH_MS = 20

/** Runs work that stops between its pieces to its end, giving way whenever a stretch is over. */
export async function inStretches<T>(work: Generator<void, T>): Promise<T> {
  const pause = stretches()
  for (;;) {
    const step = work.next()
    if (step.done === true) return step.value
    await pause()
  }
}

export function atOnce<T>(work: Generator<void, T>): T {
  for (;;) {
    const step = work.next()
    if (step.done === true) return step.value
  }
}

export function stretches(): () => Promise<void> {
  const now = () =>
    /* wall-clock: operation-timing -- how long a stretch has run decides when it gives way; it never reaches a result */ performance.now()
  let since = now()
  return async () => {
    if (now() - since < STRETCH_MS) return
    await nextTurn()
    since = now()
  }
}
