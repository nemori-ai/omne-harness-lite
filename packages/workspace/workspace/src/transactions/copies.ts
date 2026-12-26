import {
  decide,
  leaveQueue,
  onCopy,
  reason,
  standingOf,
  type CheckpointId,
  type CopyFacts,
  type CopyOrigin,
  type CopyRefusal,
  type InstanceId,
  type Json,
} from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import type { WorkspaceTxn } from '../txn.ts'
import { putStandingOf } from './landing-standing.ts'
import { once, type Named, type ScriptResult } from './script.ts'

export type BeginCopyCommand = Named &
  Readonly<{
    copy: InstanceId
    workspace: string
    origin: Omit<CopyOrigin, 'tenant'>
    branch: string | null
    directory: string
    /** How many a tenant may have that are not closed. */
    most: number
    atMs: number
  }>
export type BeginCopyResult = ScriptResult<Readonly<{ copy: InstanceId }>>

/** Before anything is laid out: it takes its place among those the tenant may have, and a stop leaves word of it. */
export function beginCopy(txn: WorkspaceTxn, command: BeginCopyCommand): BeginCopyResult {
  return once(txn, command, 'copy', () => {
    const { tenant, copy, workspace, origin, branch, directory, atMs } = command
    if (decide(standingOf(txn.relation(workspace, tenant)), 'attach') !== 'allow')
      return { kind: 'not-permitted' }
    const source = txn.instance(origin.source)
    if (source?.workspace !== workspace || source.state !== 'active')
      return { kind: 'not-permitted' }
    const above = txn.copy(origin.source)
    if (above !== null && above.origin.tenant !== tenant) return { kind: 'not-permitted' }
    if (txn.openCopiesOf(tenant) >= command.most)
      return { kind: 'not-performed', reason: reason('too-many-copies') }
    txn.insertCopy({
      copy,
      workspace,
      origin: { ...origin, tenant },
      branch,
      directory,
      state: { kind: 'building' },
      reason: null,
      last: null,
      changedAtMs: atMs,
    })
    return { kind: 'done', value: { copy }, changed: true }
  })
}

export type CopyBuiltCommand = Readonly<{
  tenant: string
  copy: InstanceId
  node: string
  occupancy: string
  address: string
  material: Json
  atMs: number
}>
export type CopyBuiltResult = Readonly<{ kind: 'built' | 'not-building' | 'occupied' }>

/** One commit: from here on it is an instance like any other. */
export function copyBuilt(txn: WorkspaceTxn, command: CopyBuiltCommand): CopyBuiltResult {
  const { copy, tenant, node, occupancy, address, material, atMs } = command
  const record = txn.copy(copy)
  if (record === null || record.origin.tenant !== tenant) return { kind: 'not-building' }
  if (record.state.kind === 'open') return { kind: 'built' }
  if (record.state.kind !== 'building') return { kind: 'not-building' }
  if (txn.occupant(node, occupancy) !== null) return { kind: 'occupied' }
  const { workspace } = record
  txn.insertInstance({
    instance: copy,
    workspace,
    node,
    occupancy,
    address,
    material,
    state: 'active',
  })
  txn.setRevision(workspace, txn.workspace(workspace)!.revision + 1)
  txn.updateCopy({ ...record, state: { kind: 'open' }, changedAtMs: atMs })
  return { kind: 'built' }
}

export type CloseCopyCommand = Readonly<{
  /** Whoever governs the workspace may discard the copies of others as well. */
  tenant: string
  copy: InstanceId
  last: CheckpointId | null
  reason: string | null
  keepMs: number
  atMs: number
}>
export type CloseCopyResult =
  | Readonly<{ kind: 'closed'; copy: CopyRecord }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'refused'; reason: CopyRefusal }>

const factsAt = (atMs: number, keepMs: number): CopyFacts => ({
  hasChanges: false,
  hasMarkers: false,
  nowMs: atMs,
  keepMs,
})

function mayGovern(txn: WorkspaceTxn, record: CopyRecord, tenant: string): boolean {
  const standing = standingOf(txn.relation(record.workspace, tenant))
  return (
    standing !== 'none' &&
    (record.origin.tenant === tenant || decide(standing, 'dissociate') === 'allow')
  )
}

/** A landing that has nothing on record goes with it. */
export function closeCopy(txn: WorkspaceTxn, command: CloseCopyCommand): CloseCopyResult {
  const { copy, tenant, atMs, keepMs } = command
  const record = txn.copy(copy)
  if (record === null || !mayGovern(txn, record, tenant)) return { kind: 'not-permitted' }
  const decision = onCopy(record.state, 'discard', factsAt(atMs, keepMs))
  if (decision.kind === 'refused') return decision
  if (decision.kind === 'unchanged') return { kind: 'closed', copy: record }
  const closed: CopyRecord = {
    ...record,
    state: decision.next,
    last: command.last ?? record.last,
    reason: command.reason,
    changedAtMs: atMs,
  }
  txn.updateCopy(closed)
  if (txn.instance(copy) !== null) txn.setInstanceState(copy, 'dissociated')
  const standing = txn.standing(record.origin.source)
  if (standing !== null)
    putStandingOf(txn, {
      ...standing,
      queue: leaveQueue(standing.queue, copy),
      asks: standing.asks.filter(ask => ask.copy !== copy),
    })
  return { kind: 'closed', copy: closed }
}

export type ChangeBaseCommand = Readonly<{
  copy: InstanceId
  /** The base this was worked out from: another one now means that it is worked out again. */
  from: CheckpointId
  base: CheckpointId
  atMs: number
}>
export type ChangeBaseResult = Readonly<{ kind: 'changed' | 'stale' }>

/** The source was taken in, or the copy went back to a checkpoint: what it changed is counted from here. */
export function changeBase(txn: WorkspaceTxn, command: ChangeBaseCommand): ChangeBaseResult {
  const record = txn.copy(command.copy)
  if (record === null || record.origin.base !== command.from) return { kind: 'stale' }
  if (record.state.kind === 'closed' || record.state.kind === 'building') return { kind: 'stale' }
  txn.updateCopy({
    ...record,
    origin: { ...record.origin, base: command.base },
    changedAtMs: command.atMs,
  })
  return { kind: 'changed' }
}
