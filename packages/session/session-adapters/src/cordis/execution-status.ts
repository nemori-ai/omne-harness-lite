import { Service, type Context } from '@deepseek-ai/cordis'
import type { Access, AgentExecutionId, Reply } from '@omne-harness/agent-contract'
import type { ExecutionStatus } from '../testing/journal.ts'

/** The revision and event positions of an execution, whichever record it keeps. */
export type ReadExecutionStatus<P> = (
  input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
) => Reply<ExecutionStatus>

export const sessionExecutionStatusKey = 'sessionExecutionStatus'
declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionExecutionStatus: SessionExecutionStatus
  }
}

export class SessionExecutionStatus extends Service {
  readonly read: ReadExecutionStatus<unknown>
  constructor(ctx: Context, read: ReadExecutionStatus<unknown>) {
    super(ctx, sessionExecutionStatusKey)
    this.read = read
  }
}
