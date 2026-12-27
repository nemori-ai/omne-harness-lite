import {
  decide,
  onCopy,
  reason,
  standingOf,
  type CheckpointId,
  type ClashMet,
  type CopyFacts,
  type CopyOrigin,
  type CopyRefusal,
  type CopyWhy,
  type DirectoryKind,
  type InstanceId,
  type Json,
  type LandingId,
  type OperationId,
  type OperationKind,
} from '@omne-harness/workspace-contract'
import { landingDueMs, withTaken, type CopyRecord, type Taking } from '../copy-txn.ts'
import type { WorkspaceTxn } from '../txn.ts'
import { putStandingOf, withoutCopy } from './landing-standing.ts'
import { once, type Named, type ScriptResult } from './script.ts'

/** Asked again by the same name, it is known to be done. */
export function noteOperation(
  txn: WorkspaceTxn,
  {
    operation,
    ...of
  }: Readonly<{
    tenant: string
    operation: OperationId | null
    kind: OperationKind
    digest: string
  }>,
): void {
  if (operation === null || txn.operation(of.tenant, operation) !== null) return
  txn.insertOperation({ ...of, operation, value: null })
}

export type BeginCopyCommand = Named &
  Readonly<{
    copy: InstanceId
    workspace: string
    origin: Omit<CopyOrigin, 'tenant'>
    branch: string | null
    directory: string
    as: DirectoryKind
    most: number
    atMs: number
  }>
export type BeginCopyResult = ScriptResult<Readonly<{ copy: InstanceId }>>

/** Before anything is laid out: it takes its place among those the tenant may have, and a stop leaves word of it. */
export function beginCopy(txn: WorkspaceTxn, command: BeginCopyCommand): BeginCopyResult {
  return once(txn, command, 'copy', () => {
    const { tenant, copy, workspace, origin, branch, directory, as, atMs } = command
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
      as,
      state: { kind: 'building' },
      why: null,
      last: null,
      changedAtMs: atMs,
      isCleared: false,
      more: {
        startedAtMs: atMs,
        prepared: null,
        clash: null,
        taking: null,
        said: null,
        wentBack: null,
        goingAtMs: null,
        backAtMs: null,
        settling: [],
        marks: [],
      },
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
  why: CopyWhy
  keepMs: number
  operation: OperationId | null
  /** Closed only as it was when it was looked at; null: however it is. */
  asOfMs: number | null
  atMs: number
}>
export type CloseCopyResult =
  | Readonly<{ kind: 'closed'; copy: CopyRecord }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'changed-since' }>
  | Readonly<{ kind: 'refused'; reason: CopyRefusal }>

export const factsAt = (atMs: number, keepMs: number): CopyFacts => ({
  hasChanges: false,
  hasMarkers: false,
  nowMs: atMs,
  keepMs,
})

/** Whoever it was built for, and whoever governs the workspace: they see it, discard it and bring it back. */
export function maySteer(
  relation: Parameters<typeof standingOf>[0],
  { origin }: Pick<CopyRecord, 'origin'>,
  tenant: string,
): boolean {
  const standing = standingOf(relation)
  return (
    standing !== 'none' && (origin.tenant === tenant || decide(standing, 'dissociate') === 'allow')
  )
}
export const mayGovern = (txn: WorkspaceTxn, record: CopyRecord, tenant: string): boolean =>
  maySteer(txn.relation(record.workspace, tenant), record, tenant)

export function closeCopy(txn: WorkspaceTxn, command: CloseCopyCommand): CloseCopyResult {
  const { copy, tenant, atMs, keepMs } = command
  const record = txn.copy(copy)
  if (record === null || !mayGovern(txn, record, tenant)) return { kind: 'not-permitted' }
  if (command.asOfMs !== null && command.asOfMs !== record.changedAtMs)
    return { kind: 'changed-since' }
  const decision = onCopy(record.state, 'discard', factsAt(atMs, keepMs))
  if (decision.kind === 'refused') return decision
  const asked = { tenant, operation: command.operation, kind: 'discard' as const, digest: copy }
  if (decision.kind === 'unchanged') {
    noteOperation(txn, asked)
    return { kind: 'closed', copy: record }
  }
  const closed: CopyRecord = {
    ...record,
    state: decision.next,
    last: command.last ?? record.last,
    why: command.why,
    changedAtMs: atMs,
  }
  txn.updateCopy(closed)
  if (record.state.kind === 'building' && command.why.kind === 'not-built')
    txn.forgetOperation(record.origin.tenant, 'copy', { copy })
  if (txn.instance(copy) !== null) txn.setInstanceState(copy, 'dissociated')
  const standing = txn.standing(record.origin.source)
  if (standing !== null) putStandingOf(txn, withoutCopy(standing, record))
  noteOperation(txn, asked)
  return { kind: 'closed', copy: closed }
}

export type TakeInCommand = Readonly<{
  copy: InstanceId
  /** The base this was worked out from: another one now means that it is worked out again. */
  from: CheckpointId
  taking: Taking
  notTaken: readonly ClashMet[]
  atMs: number
}>
export type TakeInResult = Readonly<{ kind: 'begun' | 'stale' }>

/** Before the first file is written: whoever comes after a stop knows how the copy was. */
export function takeInEarly(txn: WorkspaceTxn, command: TakeInCommand): TakeInResult {
  const { copy, from, taking, notTaken, atMs } = command
  const record = txn.copy(copy)
  if (record === null || record.origin.base !== from || record.more.taking !== null)
    return { kind: 'stale' }
  if (onCopy(record.state, 'take-in', factsAt(atMs, 0)).kind !== 'do') return { kind: 'stale' }
  const more = withTaken(record.more, taking.brought, notTaken, atMs)
  txn.updateCopy({ ...record, more: { ...more, taking } })
  return { kind: 'begun' }
}

export type TookInCommand = Readonly<{
  copy: InstanceId
  from: CheckpointId
  base: CheckpointId
  atMs: number
}>

export function tookIn(
  txn: WorkspaceTxn,
  { copy, from, base, atMs }: TookInCommand,
): Readonly<{ kind: 'changed' | 'stale' }> {
  const record = txn.copy(copy)
  if (record === null || record.more.taking === null) return { kind: 'stale' }
  const more = { ...record.more, taking: null }
  if (record.origin.base !== from || record.state.kind === 'closed') {
    txn.updateCopy({ ...record, more })
    return { kind: 'stale' }
  }
  txn.updateCopy({ ...record, more, origin: { ...record.origin, base }, changedAtMs: atMs })
  return { kind: 'changed' }
}

/** Longer than it may take to lay one out: whoever began and has not ended by then is gone. */
const BACK_WITHIN_MS = 10 * 60_000

export type CopyClearedCommand = Readonly<{ copy: InstanceId; atMs: number }>
export type CopyClearedResult = Readonly<{ kind: 'cleared' | 'noted' | 'not-closed' }>

export function clearedCopy(txn: WorkspaceTxn, { copy }: CopyClearedCommand): CopyClearedResult {
  const record = txn.copy(copy)
  if (record?.state.kind !== 'closed') return { kind: 'not-closed' }
  const more = { ...record.more, goingAtMs: null }
  if (!record.isCleared) txn.updateCopy({ ...record, isCleared: true, more })
  return { kind: 'cleared' }
}

/** Before its directory is taken away: from here on nobody has it back as it stands. Nor is one taken away that is laid out again now. */
export function goingCopy(
  txn: WorkspaceTxn,
  { copy, atMs }: CopyClearedCommand,
): Readonly<{ kind: 'going' | 'not-closed' | 'coming-back' }> {
  const record = txn.copy(copy)
  if (record?.state.kind !== 'closed') return { kind: 'not-closed' }
  const { backAtMs } = record.more
  if (backAtMs !== null && atMs - backAtMs < BACK_WITHIN_MS) return { kind: 'coming-back' }
  txn.updateCopy({ ...record, more: { ...record.more, goingAtMs: atMs, backAtMs: null } })
  return { kind: 'going' }
}

export type LetGoCommand = Readonly<{
  landings: readonly LandingId[]
  copies: readonly InstanceId[]
  atMs: number
}>

export function letGo(
  txn: WorkspaceTxn,
  { landings, copies, atMs }: LetGoCommand,
): Readonly<{ kind: 'acted' }> {
  for (const landing of landings) {
    const record = txn.landing(landing)
    if (record === null || landingDueMs(record) > atMs) continue
    if (record.isLetGo === true) txn.forgetLanding(landing)
    else txn.updateLanding({ ...record, rounds: [], isLetGo: true })
  }
  for (const copy of copies) {
    const record = txn.copy(copy)
    if (record?.isCleared === true && record.state.kind === 'closed')
      if (record.state.keptUntilMs <= atMs) txn.forgetCopy(copy)
  }
  return { kind: 'acted' }
}

export type LastOfCopyCommand = Readonly<{
  copy: InstanceId
  last: CheckpointId
  why: CopyWhy | null
  atMs: number
}>

export function lastOfCopy(
  txn: WorkspaceTxn,
  { copy, last, why }: LastOfCopyCommand,
): CopyClearedResult {
  const record = txn.copy(copy)
  if (record?.state.kind !== 'closed') return { kind: 'not-closed' }
  if (record.isCleared) return { kind: 'cleared' }
  txn.updateCopy({ ...record, last, why })
  return { kind: 'noted' }
}
