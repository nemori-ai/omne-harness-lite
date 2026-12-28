import type { ContentReference } from '@omne-harness/content-block'
import type { InputBatch, Reply } from './evaluation.ts'
import type { Access, ActionId, AgentExecutionId, Authority, ConsumerRef } from './identity.ts'
import type { LoopData } from './loop-record.ts'
import type { Opening, OpeningRecipient } from './request.ts'

export type LoopRelayed =
  | Readonly<{ kind: 'heard'; said: LoopData; wake: boolean }>
  | Readonly<{
      kind: 'errand'
      id: string
      text: string | null
      media: readonly ContentReference[]
      seq: number | null
    }>

/** The side a live call was opened for. A thing is named by the call and by its number or id in it: given again, it is taken once. */
export interface LoopLiveLine<P> {
  give(
    input: Access<P> & Readonly<{ execution: AgentExecutionId; call: string; item: LoopRelayed }>,
  ): Reply<'taken' | Readonly<{ refused: string }>>
}

/** What a live call is told before it opens: the conversation it is for, which is that of the work this execution is a part of. */
export interface LoopOpenings<P> {
  prepare(
    input: Access<P> &
      Readonly<{
        advance: Authority
        action: ActionId
        position: ConsumerRef
        inputs: InputBatch
        recipient: OpeningRecipient
        instructions: string
      }>,
  ): Reply<Opening>
}
