import type { TimeSource } from '@omne-harness/time-source'
import type {
  FileComparer,
  FileComparers,
  FileComparison,
} from '@omne-harness/tool-contract/provider'

/** Who compares files now, and how much of it goes on at a time. */
export type FileComparersSource = Readonly<{
  /** The extensions this deployment means to be compared. */
  extensions: readonly string[]
  lend(
    extension: string,
  ): Readonly<{ comparer: FileComparer; withdrawn: AbortSignal; release(): void }> | null
  /** Comparisons that go on at once; one that gets no turn within `waitMs` is not made. */
  concurrent: number
  waitMs: number
  timeMs: number
  time: Pick<TimeSource, 'after'>
}>

const STOPPED = 'the call was stopped'
const TAKEN_AWAY = 'what compares such files was taken away'
const unmade = (why: string): FileComparison => ({ kind: 'not-compared', why })

/** A turn for each comparison, or undefined when none is free in time or the call is stopped. */
function turnsOf({ concurrent, waitMs, time }: FileComparersSource) {
  const waiting: (() => void)[] = []
  let running = 0
  const leave = (): void => {
    const next = waiting.shift()
    if (next === undefined) running -= 1
    else next()
  }
  return function enter(signal: AbortSignal): Promise<(() => void) | undefined> {
    if (signal.aborted) return Promise.resolve(undefined)
    if (running < concurrent) {
      running += 1
      return Promise.resolve(leave)
    }
    return new Promise(resolve => {
      const settle = (taken: (() => void) | undefined): void => {
        cancel()
        signal.removeEventListener('abort', onGivenUp)
        resolve(taken)
      }
      const turn = (): void => settle(leave)
      const onGivenUp = (): void => {
        waiting.splice(waiting.indexOf(turn), 1)
        settle(undefined)
      }
      const cancel = time.after(waitMs, onGivenUp)
      signal.addEventListener('abort', onGivenUp)
      waiting.push(turn)
    })
  }
}

/** Waits for an answer no longer than a signal lets it; the one who answers is told by the same signal. */
function until<T>(answer: Promise<T>, signal: AbortSignal, otherwise: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => resolve(otherwise())
    if (signal.aborted) return onAbort()
    signal.addEventListener('abort', onAbort, { once: true })
    answer.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

export function createFileComparers(source: FileComparersSource): FileComparers {
  const enter = turnsOf(source)
  return {
    borrow(extension) {
      if (!source.extensions.includes(extension)) return 'none'
      const first = source.lend(extension)
      if (first === null) return 'absent'
      const { maxBytes, meant: written } = first.comparer
      first.release()
      return {
        maxBytes,
        meant: written,
        async compare(input) {
          const leave = await enter(input.signal)
          if (leave === undefined)
            return unmade(
              input.signal.aborted ? STOPPED : 'too many files are compared at this moment',
            )
          const lent = source.lend(extension)
          const late = new AbortController()
          const cancel = source.time.after(source.timeMs, () => late.abort())
          try {
            if (lent === null) return unmade(TAKEN_AWAY)
            const signal = AbortSignal.any([input.signal, lent.withdrawn, late.signal])
            return await until(lent.comparer.compare({ ...input, signal }), signal, () =>
              unmade(
                input.signal.aborted
                  ? STOPPED
                  : lent.withdrawn.aborted
                    ? TAKEN_AWAY
                    : 'it took too long',
              ),
            )
          } finally {
            cancel()
            lent?.release()
            leave()
          }
        },
      }
    },
  }
}
