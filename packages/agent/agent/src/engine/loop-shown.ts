import {
  loopGraphData,
  type Access,
  type Adoption,
  type AgentExecutionId,
  type AgentInstanceId,
  type LoopAttendance,
  type LoopData,
  type Reply,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import type { LoopEnginePorts } from './drive.ts'
import { runGraph } from './graph-decider.ts'
import {
  chosenLoop,
  recorded,
  type LoopChoosing,
  type LoopInvoke,
  type LoopPin,
} from './runtime.ts'

/** A loop as whoever looks at it is shown it: what pins it, and its graph as data. */
export type ShownLoop = Readonly<{ pin: LoopPin; graph: LoopData }>
export type PinnedLoop = ShownLoop &
  Readonly<{ attendance: LoopAttendance; instance: AgentInstanceId }>

/** The loop an execution pinned and the instance last attached to it, read off its record: the graph it runs, which is the derived one where nobody attends. */
export async function pinnedLoop<P>(
  loops: Pick<LoopEnginePorts<P>, 'journal' | 'definitions' | 'graphs'>,
  at: Access<P>,
  execution: AgentExecutionId,
): Reply<PinnedLoop> {
  const found = await recorded(loops, at, execution)
  if ('failure' in found) return found
  const { attendance, closing: _closing, ...pin } = found.ok.view.adoption
  const graph = loopGraphData(runGraph(found.ok.loop.graph, attendance))
  return succeed({ pin, attendance, graph, instance: found.ok.read.lastAttachment.instance })
}

/** The loop the next execution would adopt, worked out now and pinned by nothing: its graph as written. */
export async function nextLoop<P>(
  ports: LoopChoosing<P>,
  at: Access<P>,
  of: Readonly<{
    definition: Adoption
    loop: LoopInvoke<P>['loop']
    execution?: AgentExecutionId | undefined
    attendance?: LoopAttendance | undefined
  }>,
): Reply<ShownLoop> {
  const found = await chosenLoop(ports, at, of.definition, of.loop, of.execution)
  if ('failure' in found) return found
  const { pin, loop } = found.ok
  return succeed({ pin, graph: loopGraphData(runGraph(loop.graph, of.attendance ?? 'attended')) })
}
