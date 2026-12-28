import type { GoalKey, GoalRecord } from '@omne-harness/goal-contract'

/** One tenant's goals inside one storage transaction. Synchronous: a script runs to completion in the storage worker. */
export interface GoalTxn {
  /** The latest goal under this key, live or settled. */
  latest(key: GoalKey): GoalRecord | null
  generation(key: GoalKey, generation: number): GoalRecord | null
  insert(record: GoalRecord): void
  replace(record: GoalRecord): void
}

export type CommitCommand = Readonly<{
  session: GoalKey
  /** The version the decision was made on: zero when no goal stood under the key yet. */
  expected: number
  next: GoalRecord
}>
export type CommitResult =
  | Readonly<{ kind: 'written'; record: GoalRecord }>
  | Readonly<{ kind: 'stale'; current: GoalRecord | null }>

export type ClosureTold = Readonly<{ session: GoalKey; generation: number }>

/** Clears the closure a goal owed: no version is taken, and a goal that owes none, or is not there, is left as it is. */
export function clearClosure(txn: GoalTxn, { session, generation }: ClosureTold): void {
  const row = txn.generation(session, generation)
  if (row !== null && row.closure !== null) txn.replace({ ...row, closure: null })
}

/** The one write: it stands only on the version it was decided on, and takes the next version. */
export function commitGoal(txn: GoalTxn, command: CommitCommand): CommitResult {
  const current = txn.latest(command.session)
  if ((current?.version ?? 0) !== command.expected) return { kind: 'stale', current }
  const cleared =
    current !== null &&
    current.state.generation === command.next.state.generation &&
    current.state.status === 'settled' &&
    current.closure === null &&
    command.next.closure !== null
  const record = {
    ...command.next,
    ...(cleared ? { closure: null } : {}),
    version: command.expected + 1,
  }
  if (current !== null && current.state.generation === record.state.generation) txn.replace(record)
  else {
    // The cards still up go with the goal that stands now: only that one is written from here on.
    if (current !== null && current.proposals.length > 0) txn.replace({ ...current, proposals: [] })
    txn.insert(record)
  }
  return { kind: 'written', record }
}
