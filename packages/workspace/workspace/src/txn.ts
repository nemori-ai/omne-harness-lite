import type {
  ChangeAuthor,
  ChangedFile,
  InstanceId,
  Json,
  OperationKind,
  PutAside,
  Relation,
  RulesReach,
  SourcePackage,
  TypeName,
} from '@omne-harness/workspace-contract'
import type { CopyTxn } from './copy-txn.ts'

/** Facts cross to the storage worker as plain data: a workspace and a tenant are their text here. */
export type WorkspaceRecord = Readonly<{
  workspace: string
  type: TypeName
  revision: number
}>

export type InstanceRecord = Readonly<{
  instance: InstanceId
  workspace: string
  node: string
  occupancy: string
  address: string
  material: Json
  state: 'active' | 'dissociated'
}>

export type OperationRecord = Readonly<{
  tenant: string
  operation: string
  kind: OperationKind
  digest: string
  value: Json
}>

export type ReadingRecord = Readonly<{
  workspace: string
  tenant: string
  revision: number
  instance: InstanceId
  packages: readonly SourcePackage[]
}>

/** A key a caller gave and the reading it points at; revision 0 is the empty reading. */
export type AdoptionRecord = Readonly<{
  workspace: string
  tenant: string
  key: string
  instance: InstanceId
  revision: number
  fresh: boolean
  reason: string | null
}>

export type ChangeRecord = Readonly<{
  instance: string
  position: number
  tenant: string
  id: string
  atMs: number
  expiresAtMs: number
  by: ChangeAuthor
  files: readonly ChangedFile[]
}> &
  PutAside

export type ChangeHead = Readonly<{ latest: number; forgotten: number }>

/** One storage transaction. Synchronous: a script runs to completion in the storage worker. */
export interface WorkspaceTxn extends CopyTxn {
  operation(tenant: string, operation: string): OperationRecord | null
  insertOperation(record: OperationRecord): void
  /** What gave this value was not done after all: the same name does it anew. */
  forgetOperation(tenant: string, kind: OperationKind, value: Json): void

  workspace(workspace: string): WorkspaceRecord | null
  insertWorkspace(record: WorkspaceRecord): void
  setRevision(workspace: string, revision: number): void

  relation(workspace: string, tenant: string): Relation | null
  putRelation(workspace: string, tenant: string, relation: Relation): void
  rulesReach(workspace: string, tenant: string): RulesReach
  /** Of a relation that is there; it ends with it. */
  setRulesReach(workspace: string, tenant: string, rules: RulesReach): void
  endRelation(workspace: string, tenant: string): void
  endRelations(workspace: string): void

  sourceRevision(workspace: string, tenant: string): number
  bumpSource(workspace: string, tenant: string): void
  bumpSources(workspace: string): void

  latestReading(workspace: string, tenant: string): ReadingRecord | null
  reading(workspace: string, tenant: string, revision: number): ReadingRecord | null
  insertReading(record: ReadingRecord): void
  adoption(tenant: string, key: string): AdoptionRecord | null
  insertAdoption(record: AdoptionRecord): void

  instance(instance: string): InstanceRecord | null
  /** The active instance at this position, whatever workspace it belongs to. */
  occupant(node: string, occupancy: string): InstanceRecord | null
  insertInstance(record: InstanceRecord): void
  placeInstance(instance: string, at: Pick<InstanceRecord, 'occupancy' | 'material'>): void
  setInstanceState(instance: string, state: InstanceRecord['state']): void
  dissociateInstances(workspace: string): void

  changeHead(instance: string): ChangeHead
  change(tenant: string, id: string): ChangeRecord | null
  insertChange(record: ChangeRecord): void
  /** Uses up a position that nothing is read at. */
  skipChange(instance: string, position: number): void
  forgetChanges(atMs: number, most: number): void
}
