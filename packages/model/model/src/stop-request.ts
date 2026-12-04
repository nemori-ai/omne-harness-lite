// A stop the person asked for: asked of the upstream once, then recorded so the call says whether it went out.
import type { ControlState, Reply, Revision } from '@omne-harness/model-contract'
import type {
  ExecutionRef,
  ModelCommands,
  ModelDriveInput,
  ModelSendBoundary,
  SendDemand,
} from '@omne-harness/model-contract/provider'
import { newOperation } from './receive.ts'

type JobEntry<P> = {
  demand: SendDemand<P>
  execution: ExecutionRef
  cancelAsked?: boolean
  cancelPropagation?: 'sent' | 'unavailable'
}

export function createStopAsk<P>(
  deps: Readonly<{
    send: ModelSendBoundary<P>
    commands: ModelCommands<P>
    refresh: (input: ModelDriveInput<P>) => void
  }>,
) {
  return async function askStop(
    entry: JobEntry<P>,
    state: Readonly<{ control: ControlState; revision: Revision }>,
    input: ModelDriveInput<P>,
    signal: AbortSignal,
    overdue: boolean,
  ): Promise<Reply<void>> {
    const control = state.control
    if (!overdue && !(control.kind === 'requested' && control.intent === 'cancel'))
      return { ok: undefined }
    if (control.kind === 'requested' && control.propagation !== 'pending') return { ok: undefined }
    if (entry.cancelAsked !== true) {
      entry.cancelAsked = true
      const answer = await deps.send
        .cancelJob?.(entry.demand, signal)
        .catch(() => 'unavailable' as const)
      entry.cancelPropagation = answer === 'requested' ? 'sent' : 'unavailable'
    }
    if (control.kind !== 'requested') return { ok: undefined }
    const recorded = await deps.commands.recordPropagation({
      ...entry.execution,
      operation: newOperation(),
      expected: state.revision,
      propagation: entry.cancelPropagation ?? 'unavailable',
    })
    if ('failure' in recorded) return recorded
    deps.refresh(input)
    return { ok: undefined }
  }
}
