import {
  deriveSessionOperation,
  type AgentDrivePort,
  type SessionFaces,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { Scheduling, SessionRef } from './scheduling.ts'

type ControlRequest = Parameters<AgentDrivePort['control']>[0]
const UNSETTLED: ReadonlySet<string> = new Set(['unavailable', 'commit-unknown'])

/** The Agent refused a control for good: Session judges from its own index whether the execution is read out. False: make the hand-off again. */
export function createRefusalHandOff<P>(
  input: Readonly<{
    read(ref: SessionRef): Promise<WorkSnapshot | null>
    scheduling: Scheduling<P>
    coordinator: SessionFaces<P>
  }>,
) {
  const { read, scheduling, coordinator } = input
  return async (request: ControlRequest): Promise<boolean> => {
    const ref = { tenant: request.tenant, session: request.session }
    const snapshot = await read(ref)
    const held = snapshot?.executions?.find(item => item.execution.execution === request.execution)
    if (held === undefined || held.terminal === null) return snapshot !== null
    const principal = await scheduling.principal('coordinator', ref)
    if ('failure' in principal) return false
    const fact = {
      kind: 'control-refused',
      control: request.control,
      execution: request.execution,
      source: held.terminal.evidence,
    } as const
    const answer = await coordinator.reconciliation.receive({
      principal: principal.ok,
      ...ref,
      operation: deriveSessionOperation({ kind: 'fact', fact }),
      fact,
    })
    return 'ok' in answer || !UNSETTLED.has(answer.failure.kind)
  }
}
