import {
  decodeAgentOperationId,
  type AgentOperationId,
  type Failure,
  type ReceivedCommitQuery,
  type ReceivedCommitResult,
} from '@omne-harness/agent-contract'
import type { Outcome } from '@omne-harness/operation-result'
import { minted } from './engine/requests.ts'

const OPERATIONS = 4

/** Every operation one delivery may be saved under, in order. The next is taken only where the one before is excluded for good, so no two of them write. */
export const operationsOf = (first: AgentOperationId): readonly AgentOperationId[] =>
  Array.from({ length: OPERATIONS }, (_, at) => {
    const operation = at === 0 ? first : `${first}-${at}`
    return minted(decodeAgentOperationId(operation), operation)
  })

export type SavingPort = Readonly<{
  query(operation: AgentOperationId): Promise<Outcome<ReceivedCommitQuery, Failure>>
  commit(operation: AgentOperationId): Promise<Outcome<ReceivedCommitResult, Failure>>
}>
type Saving = Readonly<{
  answer: Outcome<ReceivedCommitQuery, Failure>
  /** The answer is what a query read, and not what a commit was given. */
  asked: boolean
}>

/** Saves a delivery, or says where it stands. A commit left unknown is asked about first, and made again only where nothing is known of it: the same operation never writes twice. */
export async function saveDelivery(
  reception: { readonly operation: AgentOperationId; excluded: number },
  asks: boolean,
  port: SavingPort,
  onlyAsks: () => boolean,
): Promise<Saving> {
  const operations = operationsOf(reception.operation)
  let saving: Saving
  do {
    const operation = operations[reception.excluded]!
    saving = asks
      ? { answer: await port.query(operation), asked: true }
      : { answer: await port.commit(operation), asked: false }
    if (stands(saving, 'unknown') && saving.asked && !onlyAsks())
      saving = { answer: await port.commit(operation), asked: false }
    if (!stands(saving, 'excluded')) return saving
    reception.excluded += 1
  } while (reception.excluded < operations.length)
  return saving
}

const stands = ({ answer }: Saving, as: ReceivedCommitQuery['kind']): boolean =>
  'ok' in answer && answer.ok.kind === as
