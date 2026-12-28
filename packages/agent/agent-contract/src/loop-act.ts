import type { ActionId, ConsumptionId, DurableEvidence } from './identity.ts'
import type { CallNo } from './loop-record.ts'
import type { DenialCategory } from './passages.ts'

/** What admission answered for an action: the evidence it judged by, and the notice its tool message ends with. */
export type LoopAdmissionAnswer = Readonly<{
  evidence: DurableEvidence
  notice: string | null
  releaseTarget?: string
}>

/** Why an action was denied; null: this deployment cannot decide it. */
export type LoopDenial =
  | DenialCategory
  | 'undecided-now'
  | 'beside'
  | 'extension'
  | 'asked-again'
  | null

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
      category: LoopDenial
      admission: LoopAdmissionAnswer | null
    }>

export type LoopSlot =
  | Readonly<{ kind: 'received'; consumption: ConsumptionId }>
  | Readonly<{ kind: 'background' }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'refused'; reason: string }>

/** `said`: its tool message went into history, in the order named, once every slot of the batch was filled. */
export type LoopAct = Readonly<{
  call: CallNo
  action: ActionId
  verdict: LoopVerdict | null
  sent: boolean
  slot: LoopSlot | null
  held: boolean
  said: boolean
  /** A member of the end asked for it, and no model did. */
  use?: 'run' | 'judge'
  /** When what a member asked for is taken back, if it still runs then. */
  untilMs?: number
}>
