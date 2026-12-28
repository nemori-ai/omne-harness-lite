import type { AgentExecutionId, LoopData } from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import type { ExecutionView } from '../journal/index.ts'
import { loopCallOf } from '../testing/execution-progress.ts'
import { readOpenItems } from './item-read.ts'
import { resolvedOf, type JournalStateSource } from './journal-state.ts'

/** What was noted before a step was begun. `calls`: the numbers of the calls of the loop that were made in it; `until` null: it is the latest. */
export type StepNote = Readonly<{
  step: string
  before: LoopData
  calls: Readonly<{ from: number; until: number | null }>
}>
export type StepNotesRead =
  | Readonly<{ kind: 'read'; notes: readonly StepNote[] }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

type StepItem = ExecutionView['steps'][number]

/** The notes of one execution, the earliest step first. A step nothing was noted of is left out. */
export async function readStepNotes(
  options: JournalStateSource,
  target: Readonly<{ tenant: TenantId; session: SessionId; execution: AgentExecutionId }>,
): Promise<StepNotesRead> {
  const resolved = await resolvedOf(options, target.tenant, target.session)
  if ('kind' in resolved) return resolved
  const scope = { ...target, tenant: resolved.tenant }
  const read = await readOpenItems(resolved.read, scope, ['step'], true)
  if (read.kind === 'unavailable') return read
  if (read.kind === 'settled') return { kind: 'read', notes: [] }
  const steps = read.items
    .map(({ body }) => body as StepItem)
    .toSorted((one, other) => one.pub - other.pub)
  return {
    kind: 'read',
    notes: steps.flatMap(({ step, before }, index) => {
      const from = loopCallOf(step)
      if (before === undefined || from === null) return []
      const next = steps[index + 1]
      return [{ step, before, calls: { from, until: next ? loopCallOf(next.step) : null } }]
    }),
  }
}
