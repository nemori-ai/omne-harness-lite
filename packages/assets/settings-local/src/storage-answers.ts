import type { SettingsFailure } from '@omne-harness/settings'
import {
  readAnswer,
  requestIsRefused,
  type CommitRejectedV2,
  type JsonValue,
  type NotDone,
  type ReadResult,
} from '@omne-harness/sql-contract'

/** The words of a store that did not do what it was asked, beside the reason a caller acts on. */
export type NotTaken = Readonly<{
  kind: 'rejected'
  reason: Extract<
    SettingsFailure['reason'],
    'closing' | 'operation_conflict' | 'limit_exceeded' | 'unsupported' | 'unavailable'
  >
  diagnostic: string
}>

const reasonOf = (reason: NotDone['reason']): NotTaken['reason'] => {
  if (reason === 'closing') return 'closing'
  if (reason === 'identity_conflict') return 'operation_conflict'
  if (reason === 'command_limit') return 'limit_exceeded'
  return requestIsRefused(reason) ? 'unsupported' : 'unavailable'
}

/** A write the storage did not take: `unavailable` may be made again under the same operation, the rest is refused again. */
export const notTaken = ({ reason, said }: Pick<NotDone, 'reason' | 'said'>): NotTaken => ({
  kind: 'rejected',
  reason: reasonOf(reason),
  diagnostic: said,
})

export const refusedWrite = ({ reason, diagnostic }: CommitRejectedV2): NotTaken =>
  notTaken({ reason, said: diagnostic ?? reason })

export const storeUnavailable = (diagnostic: string): NotTaken => ({
  kind: 'rejected',
  reason: 'unavailable',
  diagnostic,
})

/** Carries what a store did not do out of a chain of steps: nothing of the step it left was written. */
export class StoreNotTaken extends Error {
  readonly failure: NotTaken
  constructor(failure: NotTaken) {
    super(failure.diagnostic)
    this.failure = failure
  }
}

/** Runs a step whose failure is told apart: one a store did not take has not happened, any other is not known. */
export async function attempted<T>(
  step: () => Promise<T>,
): Promise<Readonly<{ done: T }> | Readonly<{ failure: NotTaken }>> {
  try {
    return { done: await step() }
  } catch (error) {
    if (error instanceof StoreNotTaken) return { failure: error.failure }
    throw error
  }
}

export function readOutput(result: ReadResult): JsonValue {
  const answer = readAnswer(result)
  if (answer.kind === 'read') return answer.output
  throw new StoreNotTaken(storeUnavailable(answer.said))
}
