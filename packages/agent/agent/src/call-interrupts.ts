import type {
  Access,
  ControlRecord,
  ExecutionControl,
  PendingCall,
} from '@omne-harness/agent-contract'
import { invocationParts } from './identities.ts'
import { toolCallOf } from './tool-calls.ts'

export function cancelInterrupt<P>(
  access: Access<P>,
  control: ControlRecord,
  pending: PendingCall,
): Readonly<{ stage: string; command: ExecutionControl }> | null {
  const reason = control.stages.accepted.source
  if (pending.kind === 'model') {
    const call = invocationParts(pending.reference, access.tenant).call
    return { stage: `interrupt/${call}`, command: { kind: 'interrupt-model', call, reason } }
  }
  if (pending.association !== 'associated') return null
  const call = toolCallOf(access, pending)
  return { stage: `withdraw-tool/${call}`, command: { kind: 'withdraw-tool', call, reason } }
}
