import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import type {
  UsageBucket,
  UsageDimension,
  UsageInstant,
  UsageRecordPage,
  UsageResult,
} from '@omne-harness/usage-contract'

/** Another tenant's session and one that does not exist answer alike: the tool cannot tell them apart. */
export type UsageToolFailure =
  | Readonly<{ kind: 'not-found' }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'invalid'; field: string; reason: string }>
  | Readonly<{ kind: 'too-large'; limit: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
export type UsageToolReply<T> = Promise<
  Readonly<{ ok: T }> | Readonly<{ failure: UsageToolFailure }>
>

/** What a read names; a null session is the calling one, a null end of the range is open. */
export type UsageToolSpan = Readonly<{
  session: string | null
  from: string | null
  to: string | null
}>
/** What a read was made over: the session and the range the binding settled on. */
export type UsageToolRead = Readonly<{ session: string; from: UsageInstant; to: UsageInstant }>

export type UsageToolQueryInput = UsageToolSpan &
  Readonly<{ zone: string; bucket: UsageBucket; groupBy: readonly UsageDimension[] }>
export type UsageToolRecordsInput = UsageToolSpan &
  Readonly<{ cursor: string | null; limit: number }>

/** The reads a person makes of one session's usage, bound to one call's principal and tenant. */
export type BoundUsage = Readonly<{
  query(
    input: UsageToolQueryInput,
  ): UsageToolReply<UsageToolRead & Readonly<{ result: UsageResult }>>
  records(
    input: UsageToolRecordsInput,
  ): UsageToolReply<UsageToolRead & Readonly<{ page: UsageRecordPage }>>
}>

const attachments = new WeakMap<ToolExecutionContext, BoundUsage>()
export function usageOf(context: ToolExecutionContext): BoundUsage | undefined {
  return attachments.get(context)
}

/** Attach after other context-producing attachments. Finish removes the reads before delegation. */
export function attachUsage(scope: ToolExecutionScope, usage: BoundUsage): ToolExecutionScope {
  const context = scope.context
  attachments.set(context, usage)
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context,
    limits: scope.limits,
    finish(exit) {
      if (finished !== undefined) return finished
      attachments.delete(context)
      finished = Promise.resolve().then(() => scope.finish(exit))
      return finished
    },
  }
}
