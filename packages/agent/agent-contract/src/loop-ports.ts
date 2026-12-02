import type { Reply } from './evaluation.ts'
import type { Access, AgentExecutionId, AgentOperationId, DurableEvidence } from './identity.ts'
import type { LoopDefinition } from './loop-definition.ts'
import type { LoopData } from './loop-record.ts'

/** The loop the coordinator of an execution has selected now; none goes by the current loop. */
export type LoopChoice = Readonly<{ kind: 'none' }> | Readonly<{ kind: 'named'; name: string }>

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

export interface LoopDefinitions<P> {
  resolve(input: Access<P> & Readonly<{ name: string }>): Reply<ResolvedLoop>
}

export type LoopProgramCall = Readonly<{ ordinal: number; entry: string; argument: LoopData }>
export type LoopProgramOutcome =
  | Readonly<{ kind: 'returned'; value: LoopData | null }>
  | Readonly<{ kind: 'threw'; name: string; message: string }>
  | Readonly<{ kind: 'stopped'; reason: string }>
export type LoopProgramRun = Readonly<{
  outcome: Promise<LoopProgramOutcome>
  /** Answers the call of this ordinal with the value the record fed it. */
  answer(ordinal: number, value: LoopData): void
  abort(): void
}>

/** One run of a decider in the program facility: no clock, randomness or world but what it is given. */
export interface LoopPrograms<P> {
  run(
    input: Access<P> &
      Readonly<{
        execution: AgentExecutionId
        source: string
        entries: readonly string[]
        startedAt: number
        seed: number
        onCall(call: LoopProgramCall): void
        onIdle(issued: number): void
      }>,
  ): Reply<LoopProgramRun>
}
