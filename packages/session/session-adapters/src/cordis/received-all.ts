import { createHash } from 'node:crypto'
import type {
  AgentExecutionId,
  AgentJournal,
  AgentOperationId,
  Failure,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  Reply,
  RunExecution,
  SessionAccess,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { canonical } from '../testing/canonical.ts'
import { agentFailure } from './entries-window.ts'
import type { ReadExecutionStatus } from './execution-status.ts'
import type { Answered } from './interpretation-retry.ts'

export type ReceivedAllPorts<P> = Readonly<{
  readWork(access: SessionAccess<P>): Reply<WorkSnapshot>
  status: ReadExecutionStatus<P>
  acknowledge: AgentJournal<P>['acknowledge']
}>

export type ReceivedAllTarget = Readonly<{ tenantText: string; execution: AgentExecutionId }>

export function receivedAll(snapshot: WorkSnapshot, execution: string): RunExecution | null {
  if (snapshot.run.kind === 'active' && snapshot.run.execution.execution === execution) return null
  const held = snapshot.executions?.find(item => item.execution.execution === execution)
  if (held === undefined || held.terminal === null) return null
  if (snapshot.consumptions.some(item => item.binding.consumer.work === execution)) return null
  return held
}

function acknowledgementOf(tenantText: string, execution: string, through: string) {
  const digest = createHash('sha256')
    .update(canonical(['session-received-all/1', tenantText, execution, through]))
    .digest('hex')
  return `received_${digest}` as AgentOperationId
}

const settled = (answer: Outcome<unknown, Failure>): boolean =>
  'failure' in answer && (answer.failure.kind === 'terminal' || answer.failure.kind === 'denied')

/** Acknowledges an execution the Session received in full, so that its record settles; the journal interpretation asks until this is answered. */
export async function acknowledgeReceived<P>(
  ports: ReceivedAllPorts<P>,
  access: SessionAccess<P>,
  target: ReceivedAllTarget,
): Promise<Answered<null>> {
  const { execution } = target
  const work = await ports.readWork(access)
  if ('failure' in work) return work
  const held = receivedAll(work.ok, execution)
  if (held === null) return succeed(null)
  const through = held.execution.readThrough
  const reading = { principal: access.principal, tenant: access.tenant, execution }
  const loaded = await ports.status(reading)
  if (settled(loaded)) return succeed(null)
  if ('failure' in loaded) return agentFailure('status', loaded.failure)
  const { output } = loaded.ok
  if (output.emittedThrough !== through || output.acknowledgedThrough === through)
    return succeed(null)
  const answer = await ports.acknowledge({
    ...reading,
    operation: acknowledgementOf(target.tenantText, execution, through),
    through,
    receipt: held.execution.evidence,
  })
  return 'ok' in answer || settled(answer)
    ? succeed(null)
    : agentFailure('acknowledge', answer.failure)
}
