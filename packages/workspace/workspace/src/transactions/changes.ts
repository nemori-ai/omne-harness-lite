import type {
  ChangeAuthor,
  ChangedFile,
  InstanceId,
  PutAside,
} from '@omne-harness/workspace-contract'
import type { InstanceRecord, WorkspaceTxn } from '../txn.ts'

export type RecordChangeCommand = Readonly<{
  tenant: string
  id: string
  workspace: string
  instance: string
  atMs: number
  expiresAtMs: number
  by: ChangeAuthor
  files: readonly ChangedFile[]
}> &
  PutAside

export type UnrecordedChange = Pick<RecordChangeCommand, 'tenant' | 'workspace' | 'instance'>

/** `beside` is the instance now in use where the one that was changed used to be: its record says that one is missing. */
export type RecordChangeResult =
  | Readonly<{ kind: 'recorded'; position: number; beside: InstanceId | null }>
  | Readonly<{ kind: 'no-instance' }>

/** So many are forgotten with each one recorded at most, so that they become fewer and no commit grows long. */
const FORGOTTEN_AT_ONCE = 200

function skipNext(txn: WorkspaceTxn, instance: string): number {
  const position = txn.changeHead(instance).latest + 1
  txn.skipChange(instance, position)
  return position
}

function noteBeside(txn: WorkspaceTxn, given: InstanceRecord): InstanceId | null {
  if (given.state === 'active') return null
  const now = txn.occupant(given.node, given.occupancy)
  if (now === null) return null
  skipNext(txn, now.instance)
  return now.instance
}

/** The change is made whether it is recorded or not, so it asks neither for a relation nor for an active instance. */
export function recordChange(txn: WorkspaceTxn, command: RecordChangeCommand): RecordChangeResult {
  const { workspace, ...change } = command
  const known = txn.change(change.tenant, change.id)
  if (known !== null) return { kind: 'recorded', position: known.position, beside: null }
  const given = txn.instance(change.instance)
  if (given?.workspace !== workspace) return { kind: 'no-instance' }
  txn.forgetChanges(change.atMs, FORGOTTEN_AT_ONCE)
  const position = txn.changeHead(change.instance).latest + 1
  txn.insertChange({ ...change, position })
  return { kind: 'recorded', position, beside: noteBeside(txn, given) }
}

/** Files may have been changed and no record tells of it: whoever reads on over this position learns that one is missing. */
export function noteUnrecorded(
  txn: WorkspaceTxn,
  { workspace, instance }: UnrecordedChange,
): RecordChangeResult {
  const given = txn.instance(instance)
  if (given?.workspace !== workspace) return { kind: 'no-instance' }
  return { kind: 'recorded', position: skipNext(txn, instance), beside: noteBeside(txn, given) }
}
