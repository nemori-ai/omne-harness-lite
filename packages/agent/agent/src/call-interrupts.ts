import type {
  Access,
  ControlRecord,
  DurableEvidence,
  ExecutionControl,
  PendingCall,
} from '@omne-harness/agent-contract'
import { invocationParts } from './identities.ts'
import { toolCallOf } from './tool-calls.ts'

type Interrupt = Readonly<{ stage: string; command: ExecutionControl }>

function interruptOf<P>(
  access: Access<P>,
  pending: PendingCall,
  reason: DurableEvidence,
  reach: Readonly<{ reach?: 'all' }>,
): Interrupt | null {
  if (pending.kind === 'model') {
    const call = invocationParts(pending.reference, access.tenant).call
    return { stage: `interrupt/${call}`, command: { kind: 'interrupt-model', call, reason } }
  }
  if (pending.association !== 'associated') return null
  const call = toolCallOf(access, pending)
  return {
    stage: `withdraw-tool/${call}`,
    command: { kind: 'withdraw-tool', call, reason, ...reach },
  }
}

export const cancelInterrupt = <P>(
  access: Access<P>,
  control: ControlRecord,
  pending: PendingCall,
) => interruptOf(access, pending, control.stages.accepted.source, {})

// A cancel that withdraws reaches each call wherever it runs, also in the background (「收口处置」).
export const withdrawalInterrupt = <P>(
  access: Access<P>,
  control: ControlRecord,
  pending: PendingCall,
) => interruptOf(access, pending, control.stages.accepted.source, { reach: 'all' })

// A loser of a first-wins region is withdrawn wherever it runs, also in the background.
export const loserWithdrawal = <P>(
  access: Access<P>,
  pending: PendingCall,
  reason: DurableEvidence,
) => interruptOf(access, pending, reason, { reach: 'all' })
