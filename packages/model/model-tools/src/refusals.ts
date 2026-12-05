import { fail, type Outcome } from '@omne-harness/operation-result'
import type { ToolPrimitiveFailure } from '@omne-harness/tool-contract/provider'

/** A call command that ends without a Model call: the reason comes first, then what to do. */
export type Refusal = Outcome<never, ToolPrimitiveFailure>

export const refused = (reason: string): Refusal => fail({ kind: 'unsupported', reason })
export const unavailable = (reason: string): Refusal =>
  fail({ kind: 'unavailable', operation: 'models', reason })
export const NOW = 'Try again later.'
