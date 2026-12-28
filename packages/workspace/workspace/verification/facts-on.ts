import type { TypeName } from '@omne-harness/workspace-contract'
import type {
  CopyRecord,
  LandingRecord,
  OwedTelling,
  SourceStanding,
  WorkInHand,
} from '../src/copy-txn.ts'
import type { OperationRecord, WorkspaceTxn } from '../src/txn.ts'

type Named<T> = Readonly<Record<string, T>>
/** Every fact the scripts of the copies change, as plain data. */
export type Held = Readonly<{
  copies: Named<CopyRecord>
  /** Of the one source. */
  standing: SourceStanding | null
  dueMs: number | null
  work: WorkInHand | null
  landings: Named<LandingRecord>
  tellings: Named<OwedTelling>
  ends: Named<OperationRecord>
}>

const without = <T>(all: Named<T>, name: string): Named<T> =>
  Object.fromEntries(Object.entries(all).filter(([each]) => each !== name))

/** What these scripts ask of a store, over the facts of one source; whatever else they ask for throws. */
export function txnOn(held: Held): { now: Held; txn: WorkspaceTxn } {
  const on = { now: held }
  const put = (change: Partial<Held>) => void (on.now = { ...on.now, ...change })
  const putCopy = (record: CopyRecord) => {
    // The marks are only told of, and no script goes by how many there are. Nothing left to remove is as none told of.
    const { taking, removalsLeft = [], ...more } = record.more
    const left = removalsLeft.length > 0 ? { removalsLeft } : {}
    const kept = { ...record, more: { ...more, marks: [], ...left, taking } }
    put({ copies: { ...on.now.copies, [record.copy]: kept } })
  }
  const putLanding = (record: LandingRecord) =>
    put({ landings: { ...on.now.landings, [record.landing]: record } })
  const txn: Partial<WorkspaceTxn> = {
    operation: (_tenant, operation) => on.now.ends[operation] ?? null,
    insertOperation: record => put({ ends: { ...on.now.ends, [record.operation]: record } }),
    relation: () => ({ role: 'owner' }),
    workspace: workspace => ({ workspace, type: 'plain' as TypeName, revision: 1 }),
    setRevision: () => undefined,
    instance: instance =>
      ({ instance, workspace: 'w', state: 'active' }) as ReturnType<WorkspaceTxn['instance']>,
    occupant: () => null,
    insertInstance: () => undefined,
    setInstanceState: () => undefined,
    copy: copy => on.now.copies[copy] ?? null,
    insertCopy: putCopy,
    updateCopy: putCopy,
    openCopiesOf: () => 0,
    standing: () => on.now.standing,
    putStanding: (standing, dueMs) => put({ standing, dueMs }),
    workInHand: () => on.now.work,
    putWork: work => put({ work }),
    endWork: () => put({ work: null }),
    landing: landing => on.now.landings[landing] ?? null,
    latestLanding: () => Object.keys(on.now.landings).length,
    insertLanding: putLanding,
    updateLanding: putLanding,
    telling: telling => on.now.tellings[telling] ?? null,
    insertTelling: telling => put({ tellings: { ...on.now.tellings, [telling.telling]: telling } }),
    endTelling: telling => put({ tellings: without(on.now.tellings, telling) }),
  }
  return Object.assign(on, { txn: txn as WorkspaceTxn })
}

export const NOTHING: Held = {
  copies: {},
  standing: null,
  dueMs: null,
  work: null,
  landings: {},
  tellings: {},
  ends: {},
}
