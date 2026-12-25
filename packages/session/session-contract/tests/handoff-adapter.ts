import type {
  InputFate,
  InputId,
  RoutedInput,
  RunTerminal,
  UndeliveredInput,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { mayHandOff } from '../src/compaction-request.ts'

/** The one place the two searches over a handoff name what Session says of it. */
export type HandoffTask = Extract<WorkSnapshot['tasks'][number], { kind: 'continuity-handoff' }>
type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

export type Undelivered = UndeliveredInput

export const handoffTaskOf = (snapshot: WorkSnapshot): HandoffTask | undefined =>
  snapshot.tasks.find((task): task is HandoffTask => task.kind === 'continuity-handoff')

/** The inputs that went to the task: the held ones are still in the session. */
export const capturedBy = ({ forwarded, held }: HandoffTask): readonly InputId[] =>
  forwarded.filter(input => !held.includes(input))

export const mayHandOffNow = (snapshot: WorkSnapshot): boolean => mayHandOff(snapshot)

/** How the Run that handed off ended; undefined while it goes on. */
export const outcomeOf = (task: HandoffTask): RunTerminal['outcome'] | undefined => task.outcome

/** The fact that settles a handoff, with the inputs that could not go. */
export const settlementOf = (
  { successor, createOperation }: HandoffTask,
  source: WorkSnapshot['source'],
  undelivered: readonly Undelivered[] = [],
) => ({
  kind: 'continuity-handoff' as const,
  successor,
  createOperation,
  source,
  ...(undelivered.length === 0 ? {} : { undelivered }),
})

/** The reason an input could not go; null for any other fate. */
export const undeliveredReason = (fate: InputFate): string | null =>
  fate.kind === 'refused' ? fate.reason : null

/** An input that goes along and starts nothing by itself. */
export const atRest = (value: Ordinary): Ordinary => ({ ...value, wake: false })
