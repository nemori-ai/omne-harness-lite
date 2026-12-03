import { laterRunDelayMs, type DriverStop } from '@omne-harness/tool'

export type Quiet = Readonly<{ failed: number; owed: number; ticksLeft: number }>

export const NOT_RUN: Quiet = { failed: 0, owed: 0, ticksLeft: 0 }

const ticksOf = (retryMs: number, level: number): number =>
  Math.ceil(laterRunDelayMs(retryMs, level) / retryMs)

export function afterRun(retryMs: number, stop: DriverStop, quiet: Quiet): Quiet {
  if (stop.kind === 'failed') {
    const failed = quiet.failed + 1
    return { ...quiet, failed, ticksLeft: ticksOf(retryMs, failed) }
  }
  return { ...quiet, failed: 0, ticksLeft: ticksOf(retryMs, Number.POSITIVE_INFINITY) }
}

export function stillOwed(retryMs: number, quiet: Quiet): Quiet {
  const owed = quiet.owed + 1
  return { ...quiet, owed, ticksLeft: ticksOf(retryMs, owed) }
}

export function nothingOwed(quiet: Quiet): Quiet {
  return { ...quiet, owed: 0 }
}

export function ticked(quiet: Quiet): Readonly<{ due: boolean; quiet: Quiet }> {
  const ticksLeft = quiet.ticksLeft - 1
  return { due: ticksLeft <= 0, quiet: { ...quiet, ticksLeft } }
}
