import type { SessionEntry, SessionEntryKind } from './entries.ts'
import type { InputId, RunId } from './identity.ts'
import type { RunTerminal, WorkSnapshot } from './values.ts'

type Inputs = readonly InputId[]

/** What a Run has of its inputs. What it delivered it took, though the input stays in `pending` until the log tells of the take. `tail`: delivered since the last reply, by whichever Run. */
export type Bracket = Readonly<Record<'pending' | 'taken' | 'unanswered' | 'tail', Inputs>>
type Told = 'message.delivered' | 'run.batch-taken' | 'run.started' | 'intake.handed-over'
type BracketEntry =
  | Readonly<{ kind: 'message.delivered'; input: InputId }>
  | Extract<SessionEntry, { kind: Exclude<Told, 'message.delivered'> }>
  | Readonly<{ kind: Exclude<SessionEntryKind, Told> }>

const without = (list: Inputs, removed: Inputs): Inputs =>
  list.filter(input => !removed.includes(input))

// What a batch takes stands in the order of the batch, whenever each was delivered.
function took(at: Bracket, batch: Inputs): Bracket {
  const now = without(batch, at.taken).filter(input => at.pending.includes(input))
  const open = now.filter(input => at.tail.includes(input))
  const placed = (before: Inputs, more: Inputs): Inputs => [
    ...without(before, batch),
    ...batch.filter(input => before.includes(input) || more.includes(input)),
  ]
  return { ...at, taken: placed(at.taken, now), unanswered: placed(at.unanswered, open) }
}

/** The bracket after one more entry, while `active` runs. A Run takes with its start what an earlier one delivered and nothing answered: it delivers none of that again. A take told after the end of its Run changes nothing. */
export function bracketAfter(at: Bracket, entry: BracketEntry, active: RunId | null): Bracket {
  switch (entry.kind) {
    case 'run.started':
      return took(
        at,
        entry.initial.filter(input => at.tail.includes(input)),
      )
    case 'intake.handed-over': {
      if (entry.result.kind !== 'rejected') return at
      const left = (list: Inputs) => list.filter(input => input !== entry.input)
      const { pending, taken, unanswered } = at
      return {
        ...at,
        pending: left(pending),
        taken: left(taken),
        unanswered: left(unanswered),
      }
    }
    case 'message.delivered': {
      const delivered = { ...at, tail: [...at.tail, entry.input] }
      return active === null ? delivered : took(delivered, [entry.input])
    }
    case 'run.batch-taken': {
      const { ordered } = entry.batch
      return entry.run === active
        ? { ...took(at, ordered), pending: without(at.pending, ordered) }
        : at
    }
    case 'message.assistant':
      return { ...at, unanswered: [], tail: [] }
    case 'session.opened':
      return { ...at, tail: [] }
    default:
      return at
  }
}

/** The inputs no Run took yet. */
export const untaken = ({ pending, taken = [] }: Pick<WorkSnapshot, 'pending' | 'taken'>) =>
  without(pending, taken)

/** What is still to be taken once a Run ended. A stop ends what the Run began with, taken or not: the person does not see it start over. What only rode along is not work to stop, and waits on. */
export function pendingAfterTerminal(
  snapshot: Pick<WorkSnapshot, 'pending' | 'taken' | 'unanswered' | 'ridingInputs'>,
  initial: Inputs,
  outcome: RunTerminal['outcome'],
): Inputs {
  const { unanswered = [], ridingInputs: riding = [] } = snapshot
  const waits = untaken(snapshot)
  if (outcome === 'cancelled')
    return waits.filter(input => !initial.includes(input) || riding.includes(input))
  if (outcome !== 'failed') return waits
  const back = [...unanswered, ...waits]
  return [...initial.filter(input => back.includes(input)), ...without(back, initial)]
}
