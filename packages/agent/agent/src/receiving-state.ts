import type { Access, AgentOperationId, ReceivedCommitValue } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { canonical } from './canonical.ts'
import type { ReceivedModelDelivery } from './receiving-material.ts'
import type { ModelReceptionTarget } from './receiving-types.ts'

type CommitState =
  | { kind: 'new' | 'unknown' | 'excluded' }
  | { kind: 'saved'; value: ReceivedCommitValue }
export type Reception<P> = {
  access: Access<P>
  target: ModelReceptionTarget
  binding: string
  delivery: ReceivedModelDelivery
  readonly operation: AgentOperationId
  excluded: number
  bytes: number
  attachments: number
  commit: CommitState
}
export type ModelReceptionDiagnostic = Readonly<{ operation: string; reason: string }>
type ScopedDiagnostic = { binding: string | null; value: ModelReceptionDiagnostic }
export class ModelReceiverState<P> {
  readonly receptions = new Map<string, Reception<P>>()
  readonly tasks = new Set<Promise<unknown>>()
  readonly active = new Map<string, number>()
  readonly writing = new Set<string>()
  readonly diagnostics = new Map<string, ScopedDiagnostic>()
}
export const createModelReceiverState = <P>() => new ModelReceiverState<P>()
export type ModelReceiverReport = Readonly<{
  pending: number
  diagnostics: readonly ModelReceptionDiagnostic[]
}>
export function tenantKey<P>(access: Access<P>) {
  const encoded = tenantCodec.encode(access.tenant)
  return encoded.ok ? encoded.value : ''
}
export const bindingKey = <P>(access: Access<P>, target: ModelReceptionTarget) =>
  canonical([
    tenantKey(access),
    target.execution,
    target.instance,
    target.pending.reference,
    target.pending.position,
    target.pending.consumption,
  ])
export function diagnose<P>(
  state: ModelReceiverState<P>,
  operation: string,
  reason: unknown,
  binding: string | null,
) {
  state.diagnostics.set(operation, { binding, value: { operation, reason: canonical(reason) } })
}
export function receptionReport<P>(
  state: ModelReceiverState<P>,
  scope?: ReadonlySet<string>,
): ModelReceiverReport {
  return {
    pending: [...state.receptions.values()].filter(
      item => item.commit.kind === 'unknown' && (!scope || scope.has(item.binding)),
    ).length,
    diagnostics: structuredClone(
      [...state.diagnostics.values()]
        .filter(item => !scope || (item.binding !== null && scope.has(item.binding)))
        .map(item => item.value),
    ),
  }
}
export function retainTask<P, T>(state: ModelReceiverState<P>, task: Promise<T>): Promise<T> {
  state.tasks.add(task)
  void task.then(
    () => state.tasks.delete(task),
    () => state.tasks.delete(task),
  )
  return task
}
