import { rested, type Next, type TimeSource } from '@omne-harness/time-source'
import type { createBodySweep, DueTenants } from './body-sweep.ts'

type Sweep = ReturnType<typeof createBodySweep>
export type SweepRunnerInput = Readonly<{
  sweep: Sweep
  due: DueTenants
  time: TimeSource
  /** The least time from the end of one sweep to the next: what comes due meanwhile is swept together. */
  intervalMs: number
  report(result: Awaited<ReturnType<Sweep['advance']>>): void
  warn(error: unknown): void
}>

const RETRY_CAP_MS = 30_000
const ROUNDS = 'bodies'

/** Sweeps once at the start, then only at an instant something comes due; with nothing due it rests until an entry is noted. */
export function startSweepRunner(input: SweepRunnerInput) {
  const { sweep, due, time, intervalMs } = input
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1 || intervalMs > 2_147_483_647)
    throw new RangeError('sweep intervalMs must be a supported positive timer delay')
  let sweptAt = -Infinity

  const waitFor = (at: number | null): Next => {
    if (at === null) return 'rest'
    const apart = sweptAt + intervalMs - time.elapsed()
    return at > time.now() + apart ? { at } : { after: Math.max(0, apart) }
  }
  const round = async (): Promise<Next> => {
    const at = sweep.next()
    if (at !== null && at <= time.now() && time.elapsed() >= sweptAt + intervalMs) {
      input.report(await sweep.advance())
      sweptAt = time.elapsed()
    }
    return waitFor(sweep.next())
  }

  const rounds = rested<typeof ROUNDS>(
    time,
    () =>
      round().catch((error: unknown) => {
        input.warn(error)
        throw error
      }),
    { retryMs: intervalMs, retryCapMs: Math.max(intervalMs, RETRY_CAP_MS), background: true },
  )
  const unwatch = due.onEarlier(() => rounds.wake(ROUNDS))
  rounds.wake(ROUNDS)
  return Object.freeze({
    close(): Promise<void> {
      unwatch()
      rounds.stop()
      return sweep.close()
    },
  })
}
