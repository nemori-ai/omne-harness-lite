import type { TenantId } from '@omne-harness/legal-identity'
import { rejected, invalid, sourceOf, tenantTextOf } from './decision-support.ts'
import { encodeEntry } from './entries.ts'
import type { SessionId, SessionOperationId } from './identity.ts'
import type { CommitReceipt, HistoryEntry, InputWithdrawal } from './faces.ts'
import type { Decision, DecideReads, IngressFacts } from './judgments.ts'
import { ingressOperations, withdrawalOf, type IngressOperations } from './operations.ts'
import type { SessionCommand } from './ports.ts'
import { takeBackReads } from './take-back.ts'

/** The operations a store reads for a command that names an input; an accept knows no command. */
export type IngressLookup = Readonly<{
  message: SessionOperationId
  command: SessionOperationId | null
  withdrawal: SessionOperationId
}>

type Withdrawal = Extract<SessionCommand, { kind: 'withdrawInput' }>

function operationsOf(tenant: TenantId, session: SessionId, acceptId: string): IngressOperations {
  return ingressOperations(tenantTextOf(tenant), session, acceptId)
}

export function ingressLookup(command: SessionCommand): IngressLookup | undefined {
  switch (command.kind) {
    case 'accept':
    case 'interrupt': {
      const message = command.input.operation
      return { message, command: null, withdrawal: withdrawalOf(message) }
    }
    case 'recordCommand':
    case 'withdrawInput':
      return operationsOf(command.input.tenant, command.input.session, command.input.acceptId)
    default:
      return undefined
  }
}

/** How a store holds one operation: absent, or held with the receipt of the admission it made. */
export type HeldOperation = Readonly<{ admission: CommitReceipt | null }> | undefined

export function ingressFacts(
  lookup: IngressLookup,
  held: (operation: SessionOperationId) => HeldOperation,
): IngressFacts {
  const admittedBy = (operation: SessionOperationId | null) =>
    operation === null ? null : (held(operation)?.admission ?? null)
  return {
    withdrawn: held(lookup.withdrawal) !== undefined,
    admitted: admittedBy(lookup.message) ?? admittedBy(lookup.command),
  }
}

type KeptOperation = Readonly<{ form?: 'control'; record: Readonly<{ receipt: CommitReceipt }> }>

/** The reads of a writer that keeps its operations in a map, where a control admitted nothing, and its log beside. */
export function ingressReads(
  command: SessionCommand,
  operations: ReadonlyMap<SessionOperationId, KeptOperation> | undefined,
  log: readonly HistoryEntry[] | undefined,
): Pick<DecideReads, 'ingress' | 'takeBack'> {
  const lookup = ingressLookup(command)
  if (lookup === undefined) return takeBackReads(command, log)
  const held = (operation: SessionOperationId): HeldOperation => {
    const kept = operations?.get(operation)
    return kept && { admission: kept.form === 'control' ? null : kept.record.receipt }
  }
  return { ingress: ingressFacts(lookup, held) }
}

// A store that gives no facts for such a command is an assembly error: refuse, never admit.
const NO_FACTS = rejected({
  kind: 'unavailable',
  owner: '@omne-harness/session-contract',
  diagnostic: 'the store gave no facts of the input this command names',
})

/** Refuses a withdrawn input; it runs after recall, so the original admission still recalls. */
export function ingressGate(command: SessionCommand, reads: DecideReads): Decision | null {
  const lookup = ingressLookup(command)
  if (lookup === undefined || command.kind === 'withdrawInput') return null
  if (command.kind === 'recordCommand' && command.input.operation !== lookup.command)
    return invalid('operation', 'not the command operation of its accept id')
  if (reads.ingress === undefined) return NO_FACTS
  return reads.ingress.withdrawn
    ? rejected({ kind: 'conflict', operation: command.input.operation })
    : null
}

export function withdrawalAnswer(
  found: Pick<IngressFacts, 'admitted'>,
  receipt: CommitReceipt,
): InputWithdrawal {
  return found.admitted === null
    ? { kind: 'withdrawn', receipt }
    : { kind: 'already-accepted', receipt, admitted: found.admitted }
}

export function decideWithdrawal(command: Withdrawal, reads: DecideReads): Decision {
  const { tenant, session, acceptId, operation } = command.input
  const { message, withdrawal } = operationsOf(tenant, session, acceptId)
  if (operation !== withdrawal) return invalid('operation', 'not the withdrawal of its accept id')
  if (reads.ingress === undefined) return NO_FACTS
  const { admitted } = reads.ingress
  const origin = {
    owner: 'session',
    via: 'direct',
    source: sourceOf(operation, 'withdraw-input'),
  } as const
  const entry =
    admitted === null
      ? encodeEntry({ kind: 'intake.withdrawn', original: message }, origin)
      : encodeEntry(
          { kind: 'intake.acceptance-confirmed', original: message, admitted: admitted.operation },
          origin,
        )
  return { kind: 'entries', entries: [entry], withdrawal: { admitted } }
}
