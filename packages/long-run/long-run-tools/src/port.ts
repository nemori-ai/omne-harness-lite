import type { LongRunCaller, LongRuns } from '@omne-harness/long-run-contract'
import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

/** Who the call acts as and for which conversation. Nothing of it comes from the model. */
export type LongRunCallSource = Readonly<{
  tenant: string
  /** The reference of this call as Tool names it: what it writes is found again by it. */
  call: string
  /** The reference this call is stopped by, when one can be told. */
  reference: string | undefined
  longRuns(): LongRuns | undefined
  context(): Promise<Readonly<{ caller: LongRunCaller; session: string }> | undefined>
  now(): string
}>
export type Reached = Readonly<{
  longRuns: LongRuns
  caller: LongRunCaller
  session: string
  call: string
  reference: string | undefined
  now(): string
}>
export type BoundLongRun = Readonly<{ reach(): Promise<Reached | 'unavailable' | 'forbidden'> }>

/** Binds a call. A context of another tenant is refused before any service is asked. */
export function bindLongRun(source: LongRunCallSource): BoundLongRun {
  return {
    async reach() {
      const longRuns = source.longRuns()
      if (longRuns === undefined) return 'unavailable'
      const context = await (async () => source.context())().catch(() => undefined)
      if (context === undefined) return 'unavailable'
      if (context.caller.tenant !== source.tenant) return 'forbidden'
      const { call, reference, now } = source
      return { longRuns, ...context, call, reference, now }
    },
  }
}

/** Keyed by the abort signal of the call: a checkpoint segment gets a narrowed context that keeps it. */
const attachments = new WeakMap<AbortSignal, BoundLongRun>()
export const longRunOf = (
  context: Pick<ToolExecutionContext, 'signal'>,
): BoundLongRun | undefined => attachments.get(context.signal)

export function attachLongRun(scope: ToolExecutionScope, bound: BoundLongRun): ToolExecutionScope {
  const { context, limits } = scope
  attachments.set(context.signal, bound)
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context,
    limits,
    finish(exit) {
      finished ??= Promise.resolve().then(() => {
        attachments.delete(context.signal)
        return scope.finish(exit)
      })
      return finished
    },
  }
}
