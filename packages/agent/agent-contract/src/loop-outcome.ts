import type { ModelCallId, ModelFault } from '@omne-harness/model-contract'
import type { COMPACTION_FAILURES } from './compaction.ts'
import type { AgentConclusion, Failure } from './evaluation.ts'
import type { DurableEvidence } from './identity.ts'

/** Why a call ends its execution as failed, in the kinds a Run's end tells; the failure's `cause` is what its conclusion cites. */
export type LoopFailureCause =
  | Readonly<{ kind: 'no-reply'; call: ModelCallId; fault: ModelFault | null }>
  | Readonly<{
      kind: 'cannot-fit'
      reason: 'fixed' | 'protected-floor' | 'after-compaction' | 'handoffs-spent'
    }>
  | Readonly<{
      kind: 'compaction-failed'
      reason: (typeof COMPACTION_FAILURES)[number] | 'cancelled'
    }>
  | Readonly<{ kind: 'message-rejected' }>
  | Readonly<{ kind: 'model-refused'; failure: 'denied' | 'invalid' | 'unsupported' }>
export type LoopFailure = Readonly<{ diagnostic: string; at: string; cause: DurableEvidence }> &
  (
    | Readonly<{
        kind: 'node-failed'
        category: 'exception' | 'invariant' | 'rejected'
        failureKind: Failure['kind']
        node?: string
      }>
    /** The request of a model call cannot be made of what it would say; no call was sent. */
    | Readonly<{ kind: 'request-rejected'; field: string; reason: string }>
    | Readonly<{ kind: 'extension-stop' }>
    | Readonly<{ kind: 'guard'; limit: 'calls' | 'transitions' }>
    | LoopFailureCause
  )

export type LoopOutcome =
  | Readonly<{ kind: 'complete' }>
  | Readonly<{ kind: 'cancelled' }>
  | Readonly<{ kind: 'fail'; failure: LoopFailure }>

export const loopConclusion = (outcome: LoopOutcome, basis: DurableEvidence): AgentConclusion =>
  outcome.kind === 'complete'
    ? { kind: 'complete' }
    : { kind: outcome.kind, cause: outcome.kind === 'fail' ? outcome.failure.cause : basis }
