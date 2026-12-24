import type { ChangeAuthor, ChangedFile } from '@omne-harness/workspace-contract'
import type { WorkspaceTxn } from '../txn.ts'

export type RecordChangeCommand = Readonly<{
  tenant: string
  id: string
  workspace: string
  instance: string
  atMs: number
  expiresAtMs: number
  by: ChangeAuthor
  files: readonly ChangedFile[]
  overwritten: string | null
}>

export type UnrecordedChange = Pick<RecordChangeCommand, 'tenant' | 'workspace' | 'instance'>

export type RecordChangeResult =
  | Readonly<{ kind: 'recorded'; position: number }>
  | Readonly<{ kind: 'no-instance' }>

/** So many are forgotten with each one recorded at most, so that they become fewer and no commit grows long. */
const FORGOTTEN_AT_ONCE = 200

/** The change is made whether it is recorded or not, so it asks neither for a relation nor for an active instance. */
export function recordChange(txn: WorkspaceTxn, command: RecordChangeCommand): RecordChangeResult {
  const { workspace, ...change } = command
  const known = txn.change(change.tenant, change.id)
  if (known !== null) return { kind: 'recorded', position: known.position }
  if (txn.instance(change.instance)?.workspace !== workspace) return { kind: 'no-instance' }
  txn.forgetChanges(change.atMs, FORGOTTEN_AT_ONCE)
  const position = txn.changeHead(change.instance).latest + 1
  txn.insertChange({ ...change, position })
  return { kind: 'recorded', position }
}

/** Files may have been changed and no record tells of it: whoever reads on over this position learns that one is missing. */
export function noteUnrecorded(
  txn: WorkspaceTxn,
  { workspace, instance }: UnrecordedChange,
): RecordChangeResult {
  if (txn.instance(instance)?.workspace !== workspace) return { kind: 'no-instance' }
  const position = txn.changeHead(instance).latest + 1
  txn.skipChange(instance, position)
  return { kind: 'recorded', position }
}
