import type { AgentExecutionId, LoopRecordEntry } from '@omne-harness/agent-contract'
import { scriptedLoops, type LoopScript } from '@omne-harness/agent-contract/testing'
import { agentLoopJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import { operationId } from '@omne-harness/session-contract/testing'
import { intakeAccess, ok } from './world.ts'
import { openW2World, type ModelScript, type W2Options, type W2World } from './w2-world.ts'

export const silent: ModelScript = () => {
  throw new Error('this loop asks the Model nothing')
}

/** A world whose session runs the one loop given, already chosen. */
export async function openLoop(
  worlds: W2World[],
  script: LoopScript,
  options: Pick<
    W2Options,
    'model' | 'tool' | 'wrapModels' | 'movableTools' | 'lostContact' | 'root' | 'deployedTenants'
  >,
): Promise<W2World> {
  const loops = scriptedLoops<unknown>({ script })
  const w = await openW2World({ reception: 'routed', ...options, loops })
  worlds.push(w)
  loops.choose('script')
  return w
}

export async function cancelRun(w: W2World, name: string) {
  const { run } = ok(await w.transactions.readWork(intakeAccess))
  if (run.kind !== 'active') throw new Error(`the Run is ${run.kind}`)
  ok(
    await w.intake.work.cancelRun({
      ...intakeAccess,
      operation: operationId(name),
      run: run.run,
      urgency: 'graceful',
    }),
  )
}

export function loopJournal(w: W2World) {
  const journal = w.ctx.get(agentLoopJournalKey)
  if (journal === undefined) throw new Error('no loop journal is assembled')
  return journal
}

/** The record as last read before it was settled, and whether it was settled. */
export async function recordUntilSettled(w: W2World, execution: AgentExecutionId, until: number) {
  const journal = loopJournal(w)
  let last: readonly LoopRecordEntry[] = []
  const deadline = Date.now() + until
  while (Date.now() < deadline) {
    const read = await journal.loadLoop({ ...w.agentAccess, execution })
    if ('failure' in read) return { entries: last, settled: read.failure.kind === 'terminal' }
    last = read.ok.entries
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  return { entries: last, settled: false }
}

/** The entries of the execution's record as it is now. */
export async function entriesOf(w: W2World, execution: AgentExecutionId) {
  const read = await loopJournal(w).loadLoop({ ...w.agentAccess, execution })
  if ('failure' in read) throw new Error(`the record is not readable: ${read.failure.kind}`)
  return read.ok.entries
}

/** The call Tool runs for the one tool call this execution waits for. */
export async function waitedToolCall(w: W2World, execution: AgentExecutionId) {
  const read = await loopJournal(w).loadLoop({ ...w.agentAccess, execution })
  if ('failure' in read) throw new Error(`the record is not readable: ${read.failure.kind}`)
  const pending = read.ok.effects.find(effect => effect.pending?.kind === 'tool')?.pending
  if (pending?.kind !== 'tool' || pending.association !== 'associated')
    throw new Error('the execution waits for no tool call Tool took')
  return pending.reference
}

/** Where the result of the one call the session lists in the background is consumed, once it lists one. */
export async function backgroundConsumption(w: W2World): Promise<string> {
  let found: string | undefined
  await w.until(async () => {
    const { backgroundCalls } = ok(await w.probe.readWork(intakeAccess))
    found = backgroundCalls?.length === 1 ? backgroundCalls[0]?.consumption : undefined
    return found !== undefined
  }, 15_000)
  return String(found)
}

/** Whether the custodian took the result consumed there: the session keeps it as an input. */
export async function takenAsInput(w: W2World, consumption: string): Promise<boolean> {
  const { backgroundCalls } = ok(await w.probe.readWork(intakeAccess))
  return (backgroundCalls ?? []).some(
    call => call.consumption === consumption && call.settled === 'input',
  )
}
