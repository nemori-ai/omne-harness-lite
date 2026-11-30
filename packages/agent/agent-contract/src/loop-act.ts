import type { ConsumptionId, DurableEvidence } from './identity.ts'
import type { DenialCategory } from './passages.ts'

/** What admission answered for an action: the evidence it judged by, and the notice its tool message ends with. */
export type LoopAdmissionAnswer = Readonly<{ evidence: DurableEvidence; notice: string | null }>

/** `request` is the Tool request kept when a batch action was allowed; a nested action, sent by its program, has none. */
export type LoopVerdict =
  | Readonly<{
      kind: 'allowed'
      concurrent: boolean
      request: DurableEvidence | null
      admission: LoopAdmissionAnswer
    }>
  | Readonly<{
      kind: 'denied'
      by: string
      reason: string
      category: DenialCategory | null
      admission: LoopAdmissionAnswer | null
    }>

export type LoopSlot =
  | Readonly<{ kind: 'received'; consumption: ConsumptionId }>
  | Readonly<{ kind: 'background' }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'refused'; reason: string }>
