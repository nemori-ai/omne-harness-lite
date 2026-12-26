import type { Access, AgentExecutionId } from './identity.ts'

/** Whoever keeps the inputs of an execution may put in what came from elsewhere, just before a step takes them. It holds the step for a bounded time at most, and never fails it; true: the inputs are read anew. */
export interface InputArrivals<P> {
  bringIn(
    input: Access<P> & Readonly<{ execution: AgentExecutionId; signal: AbortSignal }>,
  ): Promise<boolean>
}
