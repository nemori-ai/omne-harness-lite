import type { GoalKey, GoalRecord, JudgeModel } from '@omne-harness/goal-contract'
import type { CommitCommand, CommitResult } from './txn.ts'

export type NotWritten = Readonly<{ kind: 'rolled-back'; said?: string; lasting?: boolean }>

/** What a commit answered. `unknown`: it is not known whether the facts were written. `lasting`: the store would refuse the same write again. */
export type StoreAnswer<T> =
  | Readonly<{ kind: 'committed'; value: T }>
  | NotWritten
  | Readonly<{ kind: 'unknown' }>
export type StoreRead<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>

export type LiveGoal = Readonly<{ key: GoalKey; active: boolean; examiner: string | null }>

/** The goals of the tenants. A write is one commit of one tenant and runs one script. */
export interface GoalStore {
  commit(tenant: string, command: CommitCommand): Promise<StoreAnswer<CommitResult>>
  /** The closure of that goal was handed over: cleared whatever was written since; cleared twice is cleared once. */
  closureTold(tenant: string, key: GoalKey, generation: number): Promise<StoreAnswer<null>>
  latest(tenant: string, key: GoalKey): Promise<StoreRead<GoalRecord | null>>
  /** The goals that still owe their work a reminder, the examining side a batch, or the outside their closure. */
  owing(tenant: string): Promise<StoreRead<readonly GoalRecord[]>>
  live(tenant: string): Promise<StoreRead<readonly LiveGoal[]>>
  /** The live goal this session examines for, or null when it examines for none. */
  examinedBy(tenant: string, examiner: string): Promise<StoreRead<GoalRecord | null>>
  /** The decision model chosen for the judging of the goals of a session; null when none was. */
  chosen(tenant: string, session: string): Promise<StoreRead<JudgeModel | null>>
  choose(tenant: string, session: string, model: JudgeModel | null): Promise<StoreAnswer<null>>
}
