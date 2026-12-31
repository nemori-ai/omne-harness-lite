import type {
  Access,
  AgentExecutionId,
  AgentOperationId,
  AgentReceivedRecords,
  ModelReceptionTargets,
  ReceivedCommitQuery,
  ReceivedCommitValue,
  Reply,
} from '@omne-harness/agent-contract'
import type {
  ConsumerRef,
  DurableEvidence,
  Handoff,
  ModelCallId,
  ModelDeliveryKey,
  ModelFailure,
  ModelInvocationRef,
  ResultVersion,
} from '@omne-harness/model-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { canonical } from './canonical.ts'
import { AGENT_OWNER, positionExecution } from './identities.ts'
import { receptionOperation } from './receiving.ts'
import { operationsOf } from './reception-operations.ts'
import { SETTLED_RECORD, settledReceipt } from './settled-receipt.ts'

export type AgentCustodyQuestion<P> = Readonly<{
  principal: P
  tenant: TenantId
  call: ModelCallId
  consumer: ConsumerRef
  reference: ModelInvocationRef
  result: ResultVersion
  evidence: Handoff
}>

export interface AgentCustodyEvidence<P> {
  verify(input: AgentCustodyQuestion<P>): Promise<Outcome<DurableEvidence, ModelFailure>>
}

const DEPENDENCY = 'consumer-evidence'
const unavailable = (diagnostic: string) =>
  fail<ModelFailure>({ kind: 'unavailable', dependency: DEPENDENCY, diagnostic })
const forged = (reason: string) => fail<ModelFailure>({ kind: 'handoff-invalid', reason })

type ResultKey = Extract<ModelDeliveryKey, { kind: 'result' }>

function located<P>(
  input: AgentCustodyQuestion<P>,
): Readonly<{ saved: DurableEvidence; execution: AgentExecutionId; key: ResultKey }> | string {
  if (input.evidence.kind !== 'retained') return 'not-retained-evidence'
  const saved = input.evidence.custody
  if (input.consumer.owner !== AGENT_OWNER || saved.owner !== AGENT_OWNER)
    return 'not-the-agent-consumer'
  const execution = positionExecution(input.consumer)
  if (execution === null) return 'no-execution-in-the-consumer-position'
  return {
    saved,
    execution,
    key: { kind: 'result', reference: input.reference, result: input.result },
  }
}

function sameRecord(
  value: ReceivedCommitValue,
  key: ResultKey,
  consumer: ConsumerRef,
  saved: DurableEvidence,
): boolean {
  return (
    value.entry.delivery.producer === 'model' &&
    canonical(value.entry.delivery.key) === canonical(key) &&
    canonical(value.entry.consumer) === canonical(consumer) &&
    canonical(value.saved) === canonical(saved)
  )
}

type Settlements<P> = Pick<ModelReceptionTargets<P>, 'resolve'>

type Located = Exclude<ReturnType<typeof located>, string>

/** The settlement of the execution a delivery is consumed by, asked now. */
async function settlementOf<P>(
  settlements: Settlements<P> | undefined,
  input: AgentCustodyQuestion<P>,
  found: Located,
): Promise<Outcome<DurableEvidence | null, ModelFailure>> {
  if (settlements === undefined) return unavailable('settlement-read-absent')
  let resolved
  try {
    resolved = await settlements.resolve({
      access: { principal: input.principal, tenant: input.tenant },
      consumer: input.consumer,
      reference: input.reference,
      execution: found.execution,
    })
  } catch (error) {
    return unavailable(`settlement-read-threw: ${String(error)}`)
  }
  if ('failure' in resolved) return unavailable(`settlement-${resolved.failure.kind}`)
  return succeed('kind' in resolved.ok ? resolved.ok.evidence : null)
}

/** A settled receipt is proven by making it anew from the settlement. */
async function settledProof<P>(
  settlements: Settlements<P> | undefined,
  input: AgentCustodyQuestion<P>,
  found: Located,
): Promise<Outcome<DurableEvidence, ModelFailure>> {
  const settlement = await settlementOf(settlements, input, found)
  if ('failure' in settlement) return settlement
  if (settlement.ok === null) return forged('execution-not-settled')
  const expected = settledReceipt(input.consumer, found.key, settlement.ok)
  return canonical(expected) === canonical(found.saved)
    ? succeed(structuredClone(found.saved))
    : forged('settled-receipt-differs')
}

/** The settlement deleted the record: nothing of the delivery is owed to the execution, so its receipt stands. */
async function goneProof<P>(
  settlements: Settlements<P> | undefined,
  input: AgentCustodyQuestion<P>,
  found: Located,
): Promise<Outcome<DurableEvidence, ModelFailure>> {
  const settlement = await settlementOf(settlements, input, found)
  if ('failure' in settlement) return settlement
  return settlement.ok === null
    ? unavailable('received-record-terminal')
    : succeed(structuredClone(found.saved))
}

/** The record of a delivery under the operation that wrote it: that an earlier one was excluded may not be known any more. */
async function writtenRecord<P>(
  records: AgentReceivedRecords<P>,
  at: Access<P> & Readonly<{ execution: AgentExecutionId }>,
  first: AgentOperationId,
): Reply<ReceivedCommitQuery> {
  let read: Awaited<Reply<ReceivedCommitQuery>> = succeed({ kind: 'unknown' })
  for (const operation of operationsOf(first)) {
    read = await records.query({ ...at, operation })
    if ('failure' in read || read.ok.kind === 'committed') return read
  }
  return read
}

export function createAgentCustodyEvidence<P>(
  records: AgentReceivedRecords<P>,
  settlements?: Settlements<P>,
): AgentCustodyEvidence<P> {
  return Object.freeze({
    async verify(input: AgentCustodyQuestion<P>) {
      const found = located(input)
      if (typeof found === 'string') return forged(found)
      if (found.saved.record.startsWith(SETTLED_RECORD))
        return settledProof(settlements, input, found)
      const access = { principal: input.principal, tenant: input.tenant }
      const at = { ...access, execution: found.execution }
      let read
      try {
        read = await writtenRecord(records, at, receptionOperation(access, found.key))
      } catch (error) {
        return unavailable(`received-record-read-threw: ${String(error)}`)
      }
      if ('failure' in read)
        return read.failure.kind === 'terminal'
          ? goneProof(settlements, input, found)
          : unavailable(`received-record-${read.failure.kind}`)
      if (read.ok.kind !== 'committed') return unavailable(`received-record-${read.ok.kind}`)
      return sameRecord(read.ok.value, found.key, input.consumer, found.saved)
        ? succeed(structuredClone(found.saved))
        : forged('received-record-differs')
    },
  })
}
