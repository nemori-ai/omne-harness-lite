import type { ModelFailure, ModelFault } from '@omne-harness/model-contract'
import { thrownWords } from '../thrown.ts'

type Preparing = { signal: AbortSignal; input: Readonly<{ keepAlive?: true }>; threw: number }

export type PrepareThrow = Readonly<{ failure: ModelFailure; fault?: ModelFault }>

/** What a throw while preparing means for its send, from which nothing left: one more try, or, with a fault, its end. */
export function prepareThrew(attempt: Preparing, thrown: unknown, attempts: number): PrepareThrow {
  const diagnostic = `transport-prepare-threw: ${thrownWords(thrown)}`
  if (!attempt.signal.aborted && attempt.input.keepAlive !== true) attempt.threw += 1
  if (attempt.threw < attempts)
    return { failure: { kind: 'unavailable', dependency: 'model-send', diagnostic } }
  return {
    failure: { kind: 'invalid', field: 'request', reason: 'transport-prepare-threw' },
    fault: { cause: 'unclassified', diagnostic, upstreamStatus: null },
  }
}
