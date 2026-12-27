import {
  decide,
  isRecordedFrom,
  onCopy,
  onLodging,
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
  type Lodging,
  type OperationId,
  type OperationKind,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { alsoBrought, landingDueMs, withTaken, type CopyRecord, type Taking } from '../copy-txn.ts'
import type { WorkspaceTxn } from '../txn.ts'
import { putStandingOf, withoutCopy } from './landing-standing.ts'
import { once, type Named, type ScriptResult } from './script.ts'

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
        lodging: { kind: 'whole' },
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

export function takeInEarly(txn: WorkspaceTxn, command: TakeInCommand): TakeInResult {
  const { copy, from, taking, notTaken, atMs } = command
  const record = txn.copy(copy)
  if (record === null || record.origin.base !== from || record.more.taking !== null)
    return { kind: 'stale' }
  if (onCopy(record.state, 'take-in', factsAt(atMs, 0)).kind !== 'do') return { kind: 'stale' }
  const more = withTaken(record.more, taking.brought, notTaken, atMs)
  const unlooked = alsoBrought(more.unlooked, taking.brought)
  txn.updateCopy({ ...record, more: { ...more, taking, unlooked } })
  return { kind: 'begun' }
}

export type RoundBeginsCommand = Readonly<{ copy: InstanceId; run: string }>

export function roundBegins(
  txn: WorkspaceTxn,
  { copy, run }: RoundBeginsCommand,
): Readonly<{ kind: 'changed' | 'stale' }> {
  const record = txn.copy(copy)
  if (record === null || record.state.kind === 'closed') return { kind: 'stale' }
  txn.updateCopy({ ...record, more: { ...record.more, run } })
  return { kind: 'changed' }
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

/** The two always go together: a copy is looked for among those laid out until nothing of it is there. */
export const lodged = (record: CopyRecord, lodging: Lodging): CopyRecord => ({
  ...record,
  isCleared: lodging.kind === 'gone',
  more: { ...record.more, lodging },
})

export type CopyWentCommand = Readonly<{ copy: InstanceId; token: string }>
export type CopyWentResult = Readonly<{ kind: 'cleared' | 'superseded' | 'not-closed' }>

export function copyWent(txn: WorkspaceTxn, { copy, token }: CopyWentCommand): CopyWentResult {
  const record = txn.copy(copy)
  if (record?.state.kind !== 'closed') return { kind: 'not-closed' }
  const decision = onLodging(record.more.lodging, { act: 'went', token })
  if (decision.kind === 'refused') return { kind: 'superseded' }
  if (decision.kind === 'do') txn.updateCopy(lodged(record, decision.next))
  return { kind: 'cleared' }
}

export type CopyGoingCommand = Readonly<{
  copy: InstanceId
  token: string
  seen: Lodging
  /** What it has last, as it was recorded just now; null: nothing was, and what is on record stays. */
  last: CheckpointId | null
  why: CopyWhy | null
  notBrought: readonly RelativePath[]
  /** It is closed as it was when that was recorded, and was not a copy again in between. */
  asOfMs: number
  /** When its place was looked at. */
  sinceMs: number
}>
export type CopyGoingResult = Readonly<{
  kind: 'going' | 'gone' | 'not-closed' | 'coming-back' | 'changed-since'
}>

/** What it had last is settled in the same commit: from here on its directory is no longer looked at, only taken away. */
export function copyGoing(
  txn: WorkspaceTxn,
  { copy, token, seen, last, why, notBrought, asOfMs, sinceMs }: CopyGoingCommand,
): CopyGoingResult {
  const record = txn.copy(copy)
  if (record?.state.kind !== 'closed') return { kind: 'not-closed' }
  if (record.changedAtMs !== asOfMs) return { kind: 'changed-since' }
  const { lodging } = record.more
  const decision = onLodging(lodging, { act: 'go', token, seen, sinceMs })
  if (decision.kind === 'refused')
    return { kind: decision.reason === 'coming-back' ? 'coming-back' : 'changed-since' }
  if (decision.kind === 'unchanged') return { kind: 'gone' }
  const settled =
    isRecordedFrom(lodging) && last !== null
      ? { ...record, last, why, more: { ...record.more, notBrought } }
      : record
  txn.updateCopy(lodged(settled, decision.next))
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
