import {
  onCopy,
  onLodging,
  type CheckpointId,
  type InstanceId,
  type Json,
  type LineOfWork,
  type Lodging,
  type OperationId,
} from '@omne-harness/workspace-contract'
import type { Taking } from '../copy-txn.ts'
import type { WorkspaceTxn } from '../txn.ts'
import { factsAt, lodged, mayGovern, noteOperation } from './copies.ts'
import { putStandingOf, withoutCopy } from './landing-standing.ts'

export type BringBackCommand = Readonly<{
  copy: InstanceId
  tenant: string
  most: number
  /** Under this name it is laid out anew; null: its directory is there still, and it is a copy again at once. */
  token: string | null
  /** How it was on record when its place was looked at. */
  seen: Lodging
  asOfMs: number
  operation: OperationId | null
  atMs: number
}>
export type BringBackResult = Readonly<{
  kind:
    | 'begun'
    | 'open'
    | 'not-permitted'
    | 'not-discarded'
    | 'expired'
    | 'not-built'
    | 'source-gone'
    | 'too-many'
    | 'not-there'
}>
const said = (kind: BringBackResult['kind']): BringBackResult => ({ kind })

/** While it is laid out again it stays closed, so that a stop on the way loses nothing: only its directory is left, and goes later. */
export function bringBack(txn: WorkspaceTxn, command: BringBackCommand): BringBackResult {
  const { copy, tenant, most, token, seen, asOfMs, operation, atMs } = command
  const record = txn.copy(copy)
  if (record === null || !mayGovern(txn, record, tenant)) return said('not-permitted')
  if (record.why?.kind === 'not-built') return said('not-built')
  const decision = onCopy(record.state, 'bring-back', factsAt(atMs, 0))
  if (decision.kind !== 'do')
    return said(
      decision.kind === 'refused' && decision.reason === 'expired' ? 'expired' : 'not-discarded',
    )
  const source = txn.instance(record.origin.source)
  if (source?.state !== 'active') return said('source-gone')
  if (txn.openCopiesOf(record.origin.tenant) >= most) return said('too-many')
  if (record.changedAtMs !== asOfMs) return said('not-there')
  const act =
    token === null
      ? ({ act: 'stand-again' } as const)
      : ({ act: 'lay-anew', token, seen, nowMs: atMs } as const)
  const lodging = onLodging(record.more.lodging, act)
  if (lodging.kind !== 'do') return said('not-there')
  const placed = lodged(record, lodging.next)
  if (token !== null) {
    txn.updateCopy(placed)
    return said('begun')
  }
  txn.setInstanceState(copy, 'active')
  txn.updateCopy({ ...placed, state: decision.next, why: null, changedAtMs: atMs })
  noteOperation(txn, { tenant, operation, kind: 'bring-back', digest: copy })
  return said('open')
}

export type CameBackCommand = Readonly<{
  copy: InstanceId
  tenant: string
  token: string
  occupancy: string
  material: Json
  operation: OperationId | null
  atMs: number
}>

export function cameBack(
  txn: WorkspaceTxn,
  { copy, tenant, token, occupancy, material, operation, atMs }: CameBackCommand,
): Readonly<{ kind: 'open' | 'superseded' }> {
  const record = txn.copy(copy)
  if (record?.state.kind !== 'closed') return { kind: 'superseded' }
  const decision = onLodging(record.more.lodging, { act: 'came', token })
  if (decision.kind !== 'do') return { kind: 'superseded' }
  txn.placeInstance(copy, { occupancy, material })
  txn.setInstanceState(copy, 'active')
  const placed = lodged(record, decision.next)
  txn.updateCopy({ ...placed, state: { kind: 'open' }, why: null, changedAtMs: atMs })
  noteOperation(txn, { tenant, operation, kind: 'bring-back', digest: copy })
  return { kind: 'open' }
}

export type GoBackCommand = Readonly<{
  copy: InstanceId
  tenant: string
  from: CheckpointId
  taking: Taking
  atMs: number
}>

/** To how it was at a checkpoint, and counted from where it was counted then. What it does in the source stays there. */
export function goBack(
  txn: WorkspaceTxn,
  { copy, tenant, from, taking, atMs }: GoBackCommand,
): Readonly<{
  kind:
    | 'begun'
    | 'stale'
    | 'not-permitted'
    | 'not-built'
    | 'landing'
    | 'partly-in-source'
    | 'closed'
}> {
  const record = txn.copy(copy)
  if (record === null || record.origin.tenant !== tenant) return { kind: 'not-permitted' }
  const decision = onCopy(record.state, 'go-back', factsAt(atMs, 0))
  if (decision.kind === 'refused')
    return { kind: decision.reason as 'not-built' | 'landing' | 'partly-in-source' | 'closed' }
  if (decision.kind !== 'do' || record.origin.base !== from || record.more.taking !== null)
    return { kind: 'stale' }
  const standing = txn.standing(record.origin.source)
  if (standing !== null) putStandingOf(txn, withoutCopy(standing, record))
  txn.updateCopy({
    ...record,
    state: { kind: 'open' },
    why: null,
    changedAtMs: atMs,
    more: {
      ...record.more,
      taking,
      ...(record.more.isClashUntold !== true && { clash: null }),
      wentBack: { checkpoint: taking.left, base: record.origin.base },
    },
  })
  return { kind: 'begun' }
}

export type ContinueCopyCommand = Readonly<{
  copy: InstanceId
  tenant: string
  /** Whose it was when it was asked whether a round of that goes on. */
  from: LineOfWork
  line: LineOfWork
  operation: OperationId | null
  atMs: number
}>

/** Another line of work goes on in it, and lands what is in it from here on by what that line may do. */
export function continueCopy(
  txn: WorkspaceTxn,
  { copy, tenant, from, line, operation, atMs }: ContinueCopyCommand,
): Readonly<{
  kind: 'done' | 'stale' | 'no-change' | 'not-permitted' | 'closed' | 'not-built' | 'landing'
}> {
  const record = txn.copy(copy)
  if (record === null || record.origin.tenant !== tenant) return { kind: 'not-permitted' }
  const { state, origin } = record
  if (state.kind === 'closed') return { kind: 'closed' }
  if (state.kind === 'building') return { kind: 'not-built' }
  if (state.kind === 'landing') return { kind: 'landing' }
  if (origin.line === line) return { kind: 'no-change' }
  if (origin.line !== from) return { kind: 'stale' }
  const { held: _held, isLet: _isLet, ...more } = record.more
  txn.updateCopy({ ...record, origin: { ...origin, line }, changedAtMs: atMs, more })
  noteOperation(txn, { tenant, operation, kind: 'continue', digest: `${copy} ${line}` })
  return { kind: 'done' }
}
