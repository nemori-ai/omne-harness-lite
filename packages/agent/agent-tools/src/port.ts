import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

/** Why a name is not selected; `unfit`: the Agent definition of the session does not allow the loop or cannot give what it uses; `unknown`: a change was sent and whether it landed is not known. */
export type LoopsFailure =
  | Readonly<{ kind: 'refused'; reason: 'unknown-name' | 'disabled' }>
  | Readonly<{ kind: 'unfit'; missing: string }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'unknown' }>
export type LoopsReply<T> = Promise<Readonly<{ ok: T }> | Readonly<{ failure: LoopsFailure }>>

export type LoopSummary = Readonly<{ name: string; summary: string; version: string }>
export type LoopPoint = Readonly<{
  name: string
  side: 'before' | 'after'
  allows: readonly string[]
}>
export type LoopDetail = LoopSummary &
  Readonly<{ description: string; points: readonly LoopPoint[] }>

/** The loops this call's tenant holds, and the selection of the session the call is in. */
export type BoundLoops = Readonly<{
  list(): LoopsReply<readonly LoopSummary[]>
  show(name: string): LoopsReply<LoopDetail>
  /** The name the session selected; null: the built-in loop. */
  current(): LoopsReply<string | null>
  /** Selects a loop for the next runs of the session; `default` names the built-in loop. */
  use(name: string): LoopsReply<'selected' | 'unchanged'>
  /** Clears the selection of the session: its next runs take the loop of its Agent definition. */
  clear(): LoopsReply<'cleared' | 'unchanged'>
}>

const attachments = new WeakMap<ToolExecutionContext, BoundLoops>()
export function loopsOf(context: ToolExecutionContext): BoundLoops | undefined {
  return attachments.get(context)
}

/** Attach after other context-producing attachments. Finish removes the port before delegation. */
export function attachLoops(scope: ToolExecutionScope, loops: BoundLoops): ToolExecutionScope {
  const context = scope.context
  attachments.set(context, loops)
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
