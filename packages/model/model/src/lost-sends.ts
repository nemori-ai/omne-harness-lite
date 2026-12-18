// A dispatch whose transport no process holds any more ends as `runtime-lost`: the process that sent it died,
// or its send boundary let go of a send it recorded unknown, so nothing of that send comes back to it.
import type { Termination } from '@omne-harness/model-contract'
import type { ModelCommands, SendDemand } from '@omne-harness/model-contract/provider'

const lost = (diagnostic: string): Termination => ({
  kind: 'failed',
  fault: { cause: 'runtime-lost', diagnostic, upstreamStatus: null },
})

export const RUNTIME_LOST = lost('transport-gone-with-its-process')
export const SENDING_LET_GO = lost('sending-unknown-let-go')

/** The ending of a send that answered unknown: lost once its record says unknown, unended and without a job; null before. */
export async function sentLost<P>(
  commands: Pick<ModelCommands<P>, 'dispatches'>,
  demand: SendDemand<P>,
): Promise<Termination | null> {
  const records = await commands.dispatches(demand)
  if ('failure' in records) return null
  const record = records.ok.find(item => item.dispatch === demand.dispatch)
  const gone = record?.send === 'unknown' && record.terminal === null && record.job === undefined
  return gone ? SENDING_LET_GO : null
}
