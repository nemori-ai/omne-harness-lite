import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { CallFailure, ToolExecutionContext } from '@omne-harness/tool-contract/provider'
import { imOf, type Reached } from './port.ts'

export const AWAY: CallFailure = {
  kind: 'fault',
  what: 'the IM cannot be reached now',
  effect: 'none',
}
const WHY: Readonly<Record<'unavailable' | 'forbidden' | 'not-set-up', CallFailure>> = {
  unavailable: AWAY,
  forbidden: {
    kind: 'denied',
    why: 'this call does not act for a conversation of this tenant',
    change: null,
  },
  'not-set-up': {
    kind: 'closed',
    why: 'the company IM is not set up here',
    instead: 'ask the user to talk with the colleague',
  },
}
/** The register of the tenant as this conversation reaches it. */
export async function reach(
  context: Pick<ToolExecutionContext, 'signal'>,
): Promise<Outcome<Reached, CallFailure>> {
  const reached = (await imOf(context)?.reach()) ?? 'not-set-up'
  return typeof reached === 'string' ? fail(WHY[reached]) : succeed(reached)
}
