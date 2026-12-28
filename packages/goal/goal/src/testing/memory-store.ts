import {
  outdatedProposals,
  owesExamination,
  type GoalRecord,
  type JudgeModel,
} from '@omne-harness/goal-contract'
import type { GoalStore, LiveGoal, StoreAnswer, StoreRead } from '../store.ts'
import { clearClosure, commitGoal, type GoalTxn } from '../txn.ts'

/** One tenant's goals, every one a session ever had, in the order they were set. */
export type TenantGoals = GoalRecord[]

export function memoryTxn(rows: TenantGoals): GoalTxn {
  const at = (record: GoalRecord) =>
    rows.findIndex(
      row => row.session === record.session && row.state.generation === record.state.generation,
    )
  return {
    latest: session => rows.findLast(row => row.session === session) ?? null,
    generation: (session, generation) =>
      rows.find(row => row.session === session && row.state.generation === generation) ?? null,
    insert(record) {
      const live = rows.some(
        row => row.session === record.session && row.state.status !== 'settled',
      )
      if (at(record) !== -1 || (live && record.state.status !== 'settled'))
        throw new Error('a session has one live goal at most')
      rows.push(record)
    },
    replace: record => void rows.splice(at(record), 1, record),
  }
}

const owes = (row: GoalRecord): boolean =>
  row.wake !== null ||
  row.closure !== null ||
  owesExamination(row.examination) ||
  outdatedProposals(row).length > 0
const liveIn = (rows: TenantGoals): readonly LiveGoal[] =>
  rows
    .filter(row => row.state.status !== 'settled')
    .map(({ session: key, state, examination: { examiner } }) => ({
      key,
      active: state.status === 'active',
      examiner,
    }))
    .sort((left, right) => (left.key < right.key ? -1 : 1))
const examines = (row: GoalRecord, examiner: string): boolean =>
  row.state.status !== 'settled' && row.examination.examiner === examiner

export type MemoryFault = 'unknown-after-commit' | 'unknown-before-commit' | 'rolled-back'

export type MemoryGoalStore = GoalStore &
  Readonly<{
    /** The next commit answers this instead of its result. */
    failNext(fault: MemoryFault): void
    /** Reads answer `unavailable` while this is off. */
    readable(on: boolean): void
    rows(tenant: string): readonly GoalRecord[]
  }>

/** The goals in memory: the same script as the SQL store, with faults a test can ask for. */
export function createMemoryGoalStore(): MemoryGoalStore {
  const tenants = new Map<string, TenantGoals>()
  const choices = new Map<string, JudgeModel>()
  let fault: MemoryFault | null = null
  let canRead = true
  const of = (tenant: string): TenantGoals => {
    const found = tenants.get(tenant) ?? []
    tenants.set(tenant, found)
    return found
  }
  const read = async <T>(tenant: string, run: (rows: TenantGoals) => T): Promise<StoreRead<T>> =>
    canRead ? { kind: 'read', value: run(of(tenant)) } : { kind: 'unavailable' }

  return {
    async commit(tenant, command): Promise<StoreAnswer<ReturnType<typeof commitGoal>>> {
      const pending = fault
      fault = null
      if (pending === 'rolled-back') return { kind: 'rolled-back' }
      if (pending === 'unknown-before-commit') return { kind: 'unknown' }
      const copy = [...of(tenant)]
      try {
        const value = commitGoal(memoryTxn(copy), command)
        tenants.set(tenant, copy)
        return pending === 'unknown-after-commit'
          ? { kind: 'unknown' }
          : { kind: 'committed', value }
      } catch {
        return { kind: 'rolled-back' }
      }
    },
    async closureTold(tenant, session, generation) {
      const pending = fault
      fault = null
      if (pending === 'rolled-back') return { kind: 'rolled-back' }
      if (pending === 'unknown-before-commit') return { kind: 'unknown' }
      clearClosure(memoryTxn(of(tenant)), { session, generation })
      return pending === 'unknown-after-commit'
        ? { kind: 'unknown' }
        : { kind: 'committed', value: null }
    },
    latest: (tenant, session) => read(tenant, rows => memoryTxn(rows).latest(session)),
    owing: tenant => read(tenant, rows => rows.filter(owes)),
    live: tenant => read(tenant, liveIn),
    examinedBy: (tenant, examiner) =>
      read(tenant, rows => rows.findLast(row => examines(row, examiner)) ?? null),
    chosen: (tenant, session) =>
      read(tenant, () => choices.get(JSON.stringify([tenant, session])) ?? null),
    async choose(tenant, session, model) {
      const pending = fault
      fault = null
      if (pending === 'rolled-back') return { kind: 'rolled-back' }
      if (pending === 'unknown-before-commit') return { kind: 'unknown' }
      const key = JSON.stringify([tenant, session])
      if (model === null) choices.delete(key)
      else choices.set(key, model)
      return pending === 'unknown-after-commit'
        ? { kind: 'unknown' }
        : { kind: 'committed', value: null }
    },
    failNext: next => void (fault = next),
    readable: on => void (canRead = on),
    rows: tenant => [...of(tenant)],
  }
}
