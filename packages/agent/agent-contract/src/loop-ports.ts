import type { InputBatch, Reply } from './evaluation.ts'
import type {
  Access,
  ActionId,
  AgentExecutionId,
  AgentOperationId,
  Authority,
  ConsumerRef,
  DurableEvidence,
} from './identity.ts'
import type { LoopDefinition } from './loop-definition.ts'
import type { LoopAsks, LoopFacts } from './loop-fit.ts'
import type { LoopNamedCall } from './loop-named.ts'
import type { LoopData } from './loop-record.ts'
import type { Opening, OpeningRecipient } from './request.ts'
import type {
  FixedModelRequest,
  ModelModality,
  ResultPart,
  Termination,
} from '@omne-harness/model-contract'
import type { ToolCallId } from '@omne-harness/tool-contract'
import type { ContentBlock, ContentReference } from '@omne-harness/content-block'

/** The loop the coordinator of an execution has selected now; none goes by the current loop. */
export type LoopChoice =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'named'; name: string }>
  | Readonly<{ kind: 'graph'; digest: string }>

export interface LoopSelection<P> {
  read(input: Access<P> & Readonly<{ execution: AgentExecutionId }>): Reply<LoopChoice>
}

/** A loop definition by name: the exact version held now. */
export type ResolvedLoop = Readonly<{ name: string; version: string; definition: LoopDefinition }>

/** The owner of the Run took the request to cancel it, or the Run had already ended. */
export type RunCancelAnswer = 'requested' | 'ended'

/** Asks the owner of the Run an execution advances to cancel it: what a member's stop as cancelled is (Agent SPEC 293). */
export interface RunCancels<P> {
  request(
    input: Access<P> &
      Readonly<{
        execution: AgentExecutionId
        operation: AgentOperationId
        reason: DurableEvidence
      }>,
  ): Reply<RunCancelAnswer>
}

export interface LoopGraphs<P> {
  read(
    input: Access<P> & Readonly<{ digest: string; execution?: AgentExecutionId }>,
  ): Reply<LoopData>
}

export interface LoopDefinitions<P> {
  /** The loop of this name in force; with `version`, that version of it as it was pinned, or the basis is unavailable. */
  resolve(input: Access<P> & Readonly<{ name: string; version?: string }>): Reply<ResolvedLoop>
  facts(input: Access<P> & Readonly<{ asks: LoopAsks }>): Reply<LoopFacts>
}

export type LoopLiveModel =
  | (Readonly<{ kind: 'live' }> & OpeningRecipient)
  | Readonly<{ kind: 'refused'; text: string }>

export type LoopDecisionsModel =
  | Readonly<{ kind: 'decisions'; route: string }>
  | Readonly<{ kind: 'refused'; text: string }>

export type LoopNamedFormed =
  | Readonly<{ kind: 'formed'; request: FixedModelRequest; fixed: DurableEvidence }>
  | Readonly<{ kind: 'refused'; text: string }>

/** The other end of the nodes that call a model by its name. Agent issues the call and waits for it; this names the tool action whose gate the call is judged by, forms its request and reads what came back as the answer of the node. */
export interface LoopNamedCalls<P> {
  gate(call: LoopNamedCall): Readonly<{ name: string; arguments: LoopData }>
  form(
    input: Access<P> &
      Readonly<{ execution: AgentExecutionId; action: ActionId; call: LoopNamedCall }>,
  ): Reply<LoopNamedFormed>
  read(
    input: Readonly<{
      call: LoopNamedCall
      termination: Termination
      parts: readonly ResultPart[]
    }>,
  ): LoopData
  live(input: Access<P> & Readonly<{ model: string | null }>): Reply<LoopLiveModel>
  decisions?(input: Access<P>): Reply<LoopDecisionsModel>
}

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

export interface LoopCallDestinations<P> {
  of(
    input: Access<P> & Readonly<{ tool: string; arguments: LoopData; call: ToolCallId }>,
  ): Reply<Readonly<Record<string, LoopData>> | null>
}

export type LoopContextRead =
  | Readonly<{
      kind: 'read'
      values: Readonly<Record<string, LoopData>>
      missing: readonly Readonly<{ block: string; cause: string }>[]
    }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

export interface LoopContextReads<P> {
  read(
    input: Access<P> & Readonly<{ execution: AgentExecutionId; blocks: readonly string[] }>,
  ): Reply<LoopContextRead>
}

export type LoopMediaAnswer =
  | Readonly<{ kind: 'result'; data: Readonly<Record<string, LoopData>> }>
  | Readonly<{ kind: 'failed'; reason: string }>

export interface LoopMedia<P> {
  represent(
    input: Access<P> & Readonly<{ ref: ContentReference; as: 'original' | 'text' }>,
  ): Reply<LoopMediaAnswer>
}

export interface ResultRepresentations<P> {
  prepare(
    input: Access<P> &
      Readonly<{
        blocks: readonly ContentBlock[]
        capability: Readonly<{ input: readonly ModelModality[]; fileTypes: readonly string[] }>
        signal: AbortSignal
      }>,
  ): Reply<readonly ContentBlock[]>
}
