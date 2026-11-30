import type { ContentBlock } from '@omne-harness/content-block'
import type {
  AgentExecutionId,
  AgentInstanceId,
  AgentRuntimeControl,
  Failure,
} from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { AccessGuard } from '../access.ts'
import { agentEvidence } from '../loop/identities.ts'
import type { LoopDrive } from './drive.ts'

/** Whether the runtime still opens executions: a quiesce stops that for good. */
export type Drain = { on: boolean }

export const drainingRefusal = (operation: 'invoke' | 'resume'): Failure => ({
  kind: 'unavailable',
  owner: 'loop-engine',
  diagnostic: `the runtime is draining after quiesce; a new ${operation} is not accepted`,
})

/** A quiesce hands every execution over and is drained once each one is; a handover goes to the drive of its execution. */
export function runtimeControl<P, B extends ContentBlock>(
  guard: AccessGuard<P>,
  instance: AgentInstanceId,
  drives: ReadonlyMap<AgentExecutionId, Readonly<{ drive: LoopDrive<P, B> }>>,
  drain: Drain,
  unresolved: () => readonly AgentExecutionId[],
): AgentRuntimeControl<P> {
  return {
    async quiesce(input) {
      const passed = await guard(input, 'quiesce', { kind: 'instance', instance })
      if ('failure' in passed) return passed
      drain.on = true
      const { operation, reason } = input
      const left = await Promise.all(
        [...drives].map(async ([execution, { drive }]) =>
          'ok' in (await drive.handExecutionOver({ operation, reason })) ? [] : [execution],
        ),
      )
      const remaining = [...left.flat(), ...unresolved()]
      const kind = remaining.length === 0 ? 'drained' : 'unresolved'
      const evidence = agentEvidence(`quiesce/${instance}/${operation}`, {
        kind,
        remaining,
        reason,
      })
      return succeed({ kind, remaining, evidence })
    },
    async handOver(input) {
      const { execution, operation, reason } = input
      const passed = await guard(input, 'detach', { kind: 'execution', execution })
      if ('failure' in passed) return passed
      const running = drives.get(execution)
      return running === undefined
        ? fail({ kind: 'stale-advance' })
        : running.drive.handExecutionOver({ operation, reason })
    },
  }
}
