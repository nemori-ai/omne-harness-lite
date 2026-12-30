import type { CriterionId } from './body.ts'
import type { GoalLimits } from './limits.ts'
import { ruledOn, type Ruled } from './observe.ts'
import type { GoalRecord } from './record.ts'

/** What the person read of a criterion that is theirs, as evidence that came in. Null: the goal is not live, or that criterion is not theirs. */
export function attested(
  record: GoalRecord,
  input: Readonly<{
    criterion: CriterionId
    holds: boolean
    note: string | null
    written: string
    running: boolean
    limits: GoalLimits
  }>,
): Ruled | null {
  const { state, body, examination } = record
  const { criterion, note, written } = input
  if (state.status !== 'active' && state.status !== 'paused') return null
  const theirs = body.criteria.find(({ id }) => id === criterion)?.evidence.kind === 'person'
  if (!theirs) return null
  const key = { revision: state.revision, written }
  const read = { key, value: input.holds ? 'holds' : 'fails', note, refs: [] } as const
  const told = { ...examination, attested: { ...examination.attested, [criterion]: read } }
  return ruledOn(record, state, told, { ...input, current: true })
}
