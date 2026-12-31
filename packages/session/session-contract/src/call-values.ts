import type { AttemptId, ConsumerRef, ConsumptionId, DurableEvidence } from './identity.ts'
import type { CallBinding, ProducerRef } from './values.ts'

export type SessionCallRegistration =
  | Readonly<{
      kind: 'associated'
      binding: CallBinding & Readonly<{ producer: Extract<ProducerRef, { kind: 'model' }> }>
      purpose: 'main' | 'compaction' | 'extension' | 'live' | 'named'
    }>
  | Readonly<{
      kind: 'associated'
      binding: CallBinding & Readonly<{ producer: Extract<ProducerRef, { kind: 'tool' }> }>
      purpose: 'action'
    }>
  | Readonly<{
      kind: 'tool-intent'
      action: string
      consumer: ConsumerRef
      request: DurableEvidence
      initiatingAttempt: AttemptId | null
      purpose: 'action'
    }>
export type SessionCallRecord = Readonly<{
  consumption: ConsumptionId
  registration: SessionCallRegistration
  registered: DurableEvidence
  association: DurableEvidence | null
  /** Agent voided the call: it is out, and what comes for it later is kept under it. */
  voided?: DurableEvidence
}>
export type SessionCallWait = Readonly<{ consumption: ConsumptionId; position: string }>
