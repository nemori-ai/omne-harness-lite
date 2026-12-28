import type { Access, AgentExecutionId } from './identity.ts'
import type { LoopData } from './loop-record-shape.ts'

/** `isMore`: inputs came in, and are read anew. `before`: what stood when the step began, as whoever told it writes it; it goes on record with the step, and nobody here reads it. */
export type Arrived = Readonly<{ isMore: boolean; before?: LoopData }>

/** Whoever keeps the inputs of an execution may put in what came from elsewhere, just before a step takes them. It holds the step for a bounded time at most, and never fails it. */
export interface InputArrivals<P> {
  bringIn(
    input: Access<P> & Readonly<{ execution: AgentExecutionId; signal: AbortSignal }>,
  ): Promise<Arrived>
}
