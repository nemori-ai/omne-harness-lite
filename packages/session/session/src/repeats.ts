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

/** How long to wait after the `made`-th try, counted from 1. */
export const repeatDelay = (
  { intervalMs, steadyRepeats, multiplier, maxIntervalMs }: RepeatPolicy,
  made: number,
): number => Math.min(maxIntervalMs, intervalMs * multiplier ** Math.max(0, made - steadyRepeats))

const capped = (policy: RepeatPolicy, made: number): boolean =>
  repeatDelay(policy, made) >= policy.maxIntervalMs

/** Whether the wait after this try is the first of the longest ones: the moment to say the work is still owed. */
export const firstCapped = (policy: RepeatPolicy, made: number): boolean =>
  capped(policy, made) && (made <= 1 || !capped(policy, made - 1))

/** Says what of a session is still owed after so many tries. It goes on being asked for. */
export function sayOwed(
  lifecycle: Lifecycle,
  ref: SessionRef,
  owed: Pick<SessionDiagnostic, 'step' | 'run' | 'detail'>,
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

/** Waits before the next try; false when the instance closed or the clock gave no time. */
export async function restAfter<P>(
  scheduling: Scheduling<P>,
  policy: RepeatPolicy,
  made: number,
  owed: () => void,
): Promise<boolean> {
  if (firstCapped(policy, made)) owed()
  return (await scheduling.wait(repeatDelay(policy, made))) === 'elapsed'
}
