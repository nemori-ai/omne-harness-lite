import type { ToolInstanceId, ToolStartRecord } from '@omne-harness/tool-contract'
import type {
  CallAccess,
  StartProgress,
  ToolRecovery,
  ToolStartAuthority,
} from '@omne-harness/tool-contract/provider'
import type { DriverStop } from './driver.ts'
import { endOfStarting } from './ledger-unstarted.ts'

type Step<P> = CallAccess<P> & Readonly<{ instance: ToolInstanceId; signal: AbortSignal }>
type Result = DriverStop | Readonly<{ kind: 'continue'; progressed: boolean }>
type Starting<P, More extends readonly unknown[] = []> = (
  step: Step<P>,
  recovery: ToolRecovery,
  start: ToolStartRecord,
  ...more: More
) => Promise<Result>

export type StartActions<P> = Readonly<{
  authority: Pick<ToolStartAuthority<P>, 'inspect'>
  fence: Starting<P>
  recordStart: Starting<P, [StartProgress]>
  rejectUnstarted: Starting<P, [string]>
}>

/** A call asked to end before its start was accepted has that start excluded, unless it was accepted after all. */
export function createStartStep<P>({
  authority,
  fence,
  recordStart,
  rejectUnstarted,
}: StartActions<P>) {
  return async (step: Step<P>, recovery: ToolRecovery): Promise<Result> => {
    const { start, state, tasks } = recovery
    if (start === null || !tasks.some(task => task.kind === 'start')) return { kind: 'idle' }
    if (endOfStarting(state, tasks) === undefined) return fence(step, recovery, start)
    const { principal, tenant, call } = step
    const standing = await authority.inspect({ principal, tenant, call, start })
    if ('failure' in standing) return { kind: 'failed', failure: standing.failure }
    return standing.ok.kind === 'started' || standing.ok.kind === 'rejected'
      ? recordStart(step, recovery, start, standing.ok)
      : rejectUnstarted(step, recovery, start, 'ended before it started')
  }
}
