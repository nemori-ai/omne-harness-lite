import { fail, type Outcome } from '@omne-harness/operation-result'
import type { ModelFailure } from '@omne-harness/model-contract'
import type { ToolPrimitiveFailure } from '@omne-harness/tool-contract/provider'

/** A call command that ends without a Model call: the reason comes first, then what to do. */
export type Refusal = Outcome<never, ToolPrimitiveFailure>

export const refused = (reason: string): Refusal => fail({ kind: 'unsupported', reason })
export const unavailable = (reason: string): Refusal =>
  fail({ kind: 'unavailable', operation: 'models', reason })
export const NOW = 'Try again later.'

export function prepareRefusal(failure: ModelFailure, model: string): Refusal {
  switch (failure.kind) {
    case 'unavailable':
      return unavailable(`the request to ${model} cannot be formed now. ${NOW}`)
    case 'unsupported':
      return refused(`${model} does not take ${failure.field}.`)
    case 'invalid':
      return refused(`the request to ${model} is not valid at ${failure.field}: ${failure.reason}.`)
    default:
      return refused(`the request to ${model} was refused: ${failure.kind}.`)
  }
}
