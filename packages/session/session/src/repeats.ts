import type { SessionDiagnostic } from './diagnostics.ts'
import type { Lifecycle } from './lifecycle.ts'
import type { Scheduling, SessionRef } from './scheduling.ts'

/** How work that is owed until it is done is asked for again: the first repeats at one interval, then ever
 *  further apart, up to a cap. The number of repeats has no limit. */
export type RepeatPolicy = Readonly<{
  intervalMs: number
  steadyRepeats: number
  multiplier: number
  maxIntervalMs: number
}>

export const repeatDelay = (
  { intervalMs, steadyRepeats, multiplier, maxIntervalMs }: RepeatPolicy,
  nth: number,
): number => Math.min(maxIntervalMs, intervalMs * multiplier ** Math.max(0, nth - steadyRepeats))

const capped = (policy: RepeatPolicy, nth: number): boolean =>
  repeatDelay(policy, nth) >= policy.maxIntervalMs

/** Whether the nth wait, counted from 1, is the first of the longest: the moment to say the work is still owed. */
export const firstCapped = (policy: RepeatPolicy, nth: number): boolean =>
  capped(policy, nth) && (nth <= 1 || !capped(policy, nth - 1))

/** Says what of a session is still owed after so many tries. It goes on being asked for. */
export function sayOwed(
  lifecycle: Lifecycle,
  ref: SessionRef,
  owed: Pick<SessionDiagnostic, 'step' | 'run' | 'detail' | 'failure'>,
): void {
  if (lifecycle.closed) return
  lifecycle.diagnose({
    owner: 'C2',
    tenant: ref.tenant,
    session: ref.session,
    reason: 'still-owed',
    ...owed,
  })
}

/** How often work still owed has waited to be asked for again; a try made at once after another does not count. */
export type Waits = { waits: number }

/** Waits before the next try; false when the instance closed or the clock gave no time. */
export async function waitToRepeat<P>(
  scheduling: Scheduling<P>,
  policy: RepeatPolicy,
  work: Waits,
  owed: () => void,
): Promise<boolean> {
  work.waits += 1
  if (firstCapped(policy, work.waits)) owed()
  return (await scheduling.wait(repeatDelay(policy, work.waits))) === 'elapsed'
}
