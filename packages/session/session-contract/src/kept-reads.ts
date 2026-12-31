import type { Message } from '@omne-harness/message'
import { CALL_ANSWER_KINDS, callAnswerReads } from './answered-call.ts'
import { deliveryReads } from './decide-delivery.ts'
import { ingressFacts, ingressLookup, type HeldOperation } from './decide-withdrawal.ts'
import type { CommitReceipt, HistoryEntry } from './faces.ts'
import type { InputId, SessionOperationId } from './identity.ts'
import type { DecideReads } from './judgments.ts'
import type { SessionCommand } from './ports.ts'
import { takeBackReads } from './take-back.ts'
import type { WorkSnapshot } from './values.ts'

type KeptOperation = Readonly<{ form?: 'control'; record: Readonly<{ receipt: CommitReceipt }> }>

/** A session kept in memory: its state, its log from the oldest entry, its operations and its admitted inputs. */
export type KeptSession = Readonly<{
  snapshot: WorkSnapshot
  entries: readonly HistoryEntry[]
  operations: ReadonlyMap<SessionOperationId, KeptOperation>
  inputs: ReadonlyMap<InputId, Readonly<{ message: Message }>>
}>

/** What a command asks of the session beside its state; undefined: the session is not there yet. */
export function keptReads(
  command: SessionCommand,
  kept: KeptSession | undefined,
): Pick<DecideReads, 'delivered' | 'ingress' | 'takeBack' | 'callAnswer'> {
  return {
    ...deliveryReads(command, input => kept?.inputs.get(input)?.message),
    ...ingressReads(command, kept?.operations),
    ...takeBackReads(command, kept?.entries),
    ...(kept === undefined ? {} : answerReads(command, kept)),
  }
}

/** A control admitted nothing: its receipt is not that of an input. */
function ingressReads(
  command: SessionCommand,
  operations: KeptSession['operations'] | undefined,
): Pick<DecideReads, 'ingress'> {
  const lookup = ingressLookup(command)
  if (lookup === undefined) return {}
  const held = (operation: SessionOperationId): HeldOperation => {
    const kept = operations?.get(operation)
    return kept && { admission: kept.form === 'control' ? null : kept.record.receipt }
  }
  return { ingress: ingressFacts(lookup, held) }
}

function answerReads(
  command: SessionCommand,
  { snapshot, entries, operations }: KeptSession,
): Pick<DecideReads, 'callAnswer'> {
  const kinds: readonly string[] = CALL_ANSWER_KINDS
  return callAnswerReads(command, snapshot, {
    newestFirst: () => entries.filter(row => kinds.includes(row.kind)).reverse(),
    receiptAt: revision =>
      [...operations.values()].find(({ record }) => record.receipt.revision === revision)?.record
        .receipt ?? null,
  })
}
