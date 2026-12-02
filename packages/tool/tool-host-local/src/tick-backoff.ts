import { laterRunDelayMs, type DriverStop } from '@omne-harness/tool'

export type Quiet = Readonly<{ runs: number; ticksLeft: number }>

export const NOT_RUN: Quiet = { runs: 0, ticksLeft: 0 }

const progressed = (stop: DriverStop): boolean =>
  (stop.kind === 'idle' || stop.kind === 'yielded') && stop.progressed

export function afterRun(retryMs: number, stop: DriverStop, quiet: Quiet): Quiet {
  const runs = progressed(stop) ? 0 : quiet.runs + 1
  return { runs, ticksLeft: Math.ceil(laterRunDelayMs(retryMs, runs) / retryMs) }
}

export function ticked(quiet: Quiet): Readonly<{ due: boolean; quiet: Quiet }> {
  const ticksLeft = quiet.ticksLeft - 1
  return { due: ticksLeft <= 0, quiet: { runs: quiet.runs, ticksLeft } }
}
