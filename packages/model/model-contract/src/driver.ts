import type { Outcome } from '@omne-harness/operation-result'
import type { TenantId } from '@omne-harness/legal-identity'
import type { CallAccess, ModelCallId, ModelInstanceId, ModelOperationId } from './root.ts'
import type { DurableEvidence, ModelFailure, Reply } from './result.ts'
import type { ModelInstanceHost } from './provider-protocol.ts'

export type ModelDriveInput<P> = CallAccess<P> &
  Readonly<{
    instance: ModelInstanceId
    operation: ModelOperationId
    continuity: DurableEvidence
  }>
export interface ModelDriver<P> {
  drive(input: ModelDriveInput<P>, signal: AbortSignal): Reply<void>
  /** The host will not drive the call again until a new wake: let go of what is held for it here. */
  letGo?(target: Readonly<{ tenant: TenantId; call: ModelCallId }>): Promise<void>
}
export interface ModelHostAuthority<P> {
  resolve(input: Readonly<{ tenant: TenantId; call: ModelCallId }>): Reply<ModelDriveInput<P>>
}
export interface ModelDriverBinding {
  close(): Reply<void>
}
export type ModelBindingFailure =
  | Readonly<{ kind: 'conflict' }>
  | Extract<ModelFailure, { kind: 'invalid' | 'unavailable' }>
export interface ModelDriverHost<P> extends ModelInstanceHost<P> {
  bind(driver: ModelDriver<P>): Promise<Outcome<ModelDriverBinding, ModelBindingFailure>>
}
