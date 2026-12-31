import type { DurableEvidence, PendingCall } from '@omne-harness/agent-contract'
import type { ExecutionCommon, ExecutionProgress } from './journal.ts'
export const referenceOf = (pending: PendingCall): string | null =>
  pending.kind === 'tool' && pending.association === 'associated' ? pending.reference : null

// A Tool call is associated anew each time Tool takes it under a reference its origin does not name.
function newAssociation(prior: PendingCall, value: PendingCall): boolean {
  const reference = referenceOf(value)
  return reference !== null && prior.kind === 'tool' && referenceOf(prior) !== reference
}

/** The event a call was first registered by, and the one it was last associated by. */
export type CallOrigin = Readonly<{
  first: string
  pending: PendingCall
  association: Readonly<{ sequence: string; pending: PendingCall; source: DurableEvidence }> | null
  /** Its association was taken back since: the next one is new under any reference. */
  unbound?: true
}>

export function associatesAnew(origin: CallOrigin, value: PendingCall): boolean {
  if (origin.unbound === true) return referenceOf(value) !== null
  const held = origin.association?.pending
  return (
    newAssociation(origin.pending, value) && (held === undefined || newAssociation(held, value))
  )
}

export const takenBack = (origin: CallOrigin): CallOrigin => ({
  ...origin,
  association: null,
  unbound: true,
})

export function takeBack(
  origins: Map<string, CallOrigin>,
  execution: string,
  consumption: string,
): void {
  const key = `${execution}\0${consumption}`
  const origin = origins.get(key)
  if (origin !== undefined) origins.set(key, takenBack(origin))
}

export function pendingCalls(
  execution: Pick<ExecutionCommon, 'effects'> & ExecutionProgress,
): PendingCall[] {
  return execution.effects.map(effect => effect.pending)
}
