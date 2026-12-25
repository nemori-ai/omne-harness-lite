export type Timers = Readonly<{
  /** Milliseconds that only go forward. */
  now: () => number
  after: (ms: number, then: () => void) => () => void
}>

export const systemTimers: Timers = {
  now: () =>
    /* wall-clock: operation-timing -- How long work on the desktop waits. */ performance.now(),
  after(ms, then) {
    const timer = setTimeout(then, ms)
    return () => clearTimeout(timer)
  },
}
