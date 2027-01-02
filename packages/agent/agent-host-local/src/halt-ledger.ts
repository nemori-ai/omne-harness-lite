import type { AgentExecutionId, Failure } from '@omne-harness/agent-contract'

export const DEFAULT_HALT_LIMIT = 3
export const HALT_LEDGER_EXECUTIONS = 256

/** `closing`: the drive stopped while it closed the record out, not while it advanced it. `said`: words for the person, where the failure has some. */
export type Halt = Readonly<{
  step: string | null
  failure: Failure['kind']
  closing: boolean
  said?: string
}>

export type HaltLedger = Readonly<{
  record(execution: AgentExecutionId, halt: Halt): void
  refusal(execution: AgentExecutionId): Extract<Failure, { kind: 'invalid' }> | null
  /** What the stops say of a closing that reached the limit at one step; null for any other execution. */
  stuckClosing(execution: AgentExecutionId): string | null
  forget(execution: AgentExecutionId): void
}>

type Streak = Readonly<{ last: Halt; count: number }>

const sameStand = (left: Halt, right: Halt): boolean =>
  left.step === right.step && left.closing === right.closing

export function createHaltLedger(
  policy: Readonly<{ limit: number; capacity: number }>,
): HaltLedger {
  const streaks = new Map<AgentExecutionId, Streak>()
  const reached = (execution: AgentExecutionId): string | null => {
    const streak = streaks.get(execution)
    if (streak === undefined || streak.count < policy.limit) return null
    const { step, failure, said } = streak.last
    const where = step === null ? 'before the first step' : `at ${step}`
    return `halted ${String(streak.count)} times ${where} on ${failure}${said === undefined ? '' : `: ${said}`}`
  }
  return {
    record(execution, halt) {
      const before = streaks.get(execution)
      streaks.delete(execution)
      streaks.set(execution, {
        last: halt,
        count: before !== undefined && sameStand(before.last, halt) ? before.count + 1 : 1,
      })
      if (streaks.size <= policy.capacity) return
      for (const oldest of streaks.keys()) {
        streaks.delete(oldest)
        return
      }
    },
    refusal(execution) {
      const reason = reached(execution)
      return reason === null ? null : { kind: 'invalid', field: 'execution', reason }
    },
    stuckClosing(execution) {
      return streaks.get(execution)?.last.closing === true ? reached(execution) : null
    },
    forget(execution) {
      streaks.delete(execution)
    },
  }
}
