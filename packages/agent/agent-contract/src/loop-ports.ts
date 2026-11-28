import type { Reply } from './evaluation.ts'
import type { Access, AgentExecutionId } from './identity.ts'

/** The loop the coordinator of an execution has selected now; none goes by the current loop. */
export type LoopChoice = Readonly<{ kind: 'none' }> | Readonly<{ kind: 'named'; name: string }>

export interface LoopSelection<P> {
  read(input: Access<P> & Readonly<{ execution: AgentExecutionId }>): Reply<LoopChoice>
}
