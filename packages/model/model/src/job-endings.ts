// How a followed job ends when its upstream gives no result of its own.
import { JOB_DEADLINE_DIAGNOSTIC } from '@omne-harness/model-contract'
import type { TransportFact } from '@omne-harness/model-contract/provider'

type Ending = Extract<TransportFact, { kind: 'ended' }>['termination']

const failed = (cause: 'upstream-unavailable' | 'output-unavailable', diagnostic: string): Ending =>
  Object.freeze({
    kind: 'failed',
    fault: Object.freeze({ cause, diagnostic, upstreamStatus: null }),
  })
const CANCELLED_UPSTREAM = failed('output-unavailable', 'job-cancelled-upstream')

export async function* pastDeadline(): AsyncGenerator<TransportFact, void, undefined> {
  yield { kind: 'ended', termination: failed('upstream-unavailable', JOB_DEADLINE_DIAGNOSTIC) }
}

/** The end of a job as its upstream tells it; cancelled there while no one here asked to stop it, it failed. */
export const endOf = (facts: AsyncIterable<TransportFact>, control: Readonly<{ kind: string }>) =>
  control.kind === 'none' ? unasked(facts) : facts

async function* unasked(
  facts: AsyncIterable<TransportFact>,
): AsyncGenerator<TransportFact, void, undefined> {
  for await (const fact of facts)
    yield fact.kind === 'ended' && fact.termination.kind === 'interrupted'
      ? { kind: 'ended', termination: CANCELLED_UPSTREAM }
      : fact
}
