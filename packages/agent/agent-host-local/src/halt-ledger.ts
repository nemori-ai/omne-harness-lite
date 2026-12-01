import type { AgentExecutionId, Failure } from '@omne-harness/agent-contract'

export const DEFAULT_HALT_LIMIT = 3
export const HALT_LEDGER_EXECUTIONS = 256

export type Halt = Readonly<{ step: string | null; node: string | null; failure: Failure['kind'] }>

export type HaltLedger = Readonly<{
  record(execution: AgentExecutionId, halt: Halt): void
  refusal(execution: AgentExecutionId): Extract<Failure, { kind: 'invalid' }> | null
  forget(execution: AgentExecutionId): void
}>

type Streak = Readonly<{ last: Halt; count: number }>

export function createHaltLedger(
  policy: Readonly<{ limit: number; capacity: number }>,
): HaltLedger {
  const streaks = new Map<AgentExecutionId, Streak>()
  return {
    record(execution, halt) {
      const before = streaks.get(execution)
      streaks.delete(execution)
      streaks.set(execution, {
        last: halt,
        count: before !== undefined && before.last.step === halt.step ? before.count + 1 : 1,
      })
      if (streaks.size <= policy.capacity) return
      for (const oldest of streaks.keys()) {
        streaks.delete(oldest)
        return
      }
    },
    refusal(execution) {
      const streak = streaks.get(execution)
      if (streak === undefined || streak.count < policy.limit) return null
      const { step, node, failure } = streak.last
      const where = step === null ? 'before the first step' : `at ${step}`
      return {
        kind: 'invalid',
        field: 'execution',
        reason: `halted ${String(streak.count)} times ${where}, last at ${node ?? 'no node'} on ${failure}`,
      }
    },
    forget(execution) {
      streaks.delete(execution)
    },
  }
}
