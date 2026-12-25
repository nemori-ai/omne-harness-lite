import type { AdjustRefusal, AttachDone } from '@omne-harness/drb-contract'
import {
  decideRequest,
  type Actor,
  type DrbId,
  type Instant,
  type Json,
  type Keeps,
  type Refusal,
  type Selected,
} from '@omne-harness/drb-contract'
import type { DrbTxn } from '../txn.ts'
import { closeDrb, type CloseCommand, type CloseResult } from './close.ts'
import { keep } from './keep.ts'
import {
  adjustDrb,
  REQUEST_CONFLICT,
  writeNew,
  type AdjustCommand,
  type NewDrb,
  type NewRefusal,
} from './manage.ts'

/** What one change of what is attached came to, kept under its request key: a consumer that is still to select something may do so later than the DRB was written. */
export type AttachRecord = Readonly<{
  done: AttachDone
  /** What the consumer selected when the change was decided: it selects `done.stands` only while that holds. */
  expected: Selected
  made: DrbId | null
  ended: Readonly<{ kind: 'open' | 'done' }> | Readonly<{ kind: 'refused'; refusal: Refusal }>
}>
/** `recorded` and `recalled` carry the record; a revision that is no longer the one seen is `stale`. */
export type AttachResult =
  | Readonly<{ kind: 'recorded' | 'recalled'; record: AttachRecord }>
  | Readonly<{ kind: 'stale' }>
  | Readonly<{ kind: 'refused'; refusal: Refusal<'request-conflict'> | AdjustRefusal | NewRefusal }>

export type AttachCommand = Readonly<{
  consumer: string
  scope: string
  request: string
  intent: string
  by: Actor
  at: Instant
  put:
    | Readonly<{ kind: 'nothing' }>
    | Readonly<{ kind: 'make'; drb: NewDrb }>
    | (Readonly<{ kind: 'adjust' }> & Pick<AdjustCommand, 'id' | 'expected' | 'change'>)
  record: AttachRecord
  keeps: readonly Keeps[]
}>

const owedAs = (scope: string, request: string) => `select:${JSON.stringify([scope, request])}`

/** Writes what a change of what is attached needs in this storage, what it came to, and that the consumer is still to select what was made, in one commit: the same key with the same intent answers that and writes nothing. */
export function attach(txn: DrbTxn, command: AttachCommand): AttachResult {
  const { consumer, scope, request, intent, by, at, put, record, keeps } = command
  const before = txn.request(scope, request)
  if (before !== null) {
    const known = decideRequest([{ request, intent: before.intent, call: null }], request, intent)
    return known.kind === 'same'
      ? { kind: 'recalled', record: before.result as unknown as AttachRecord }
      : { kind: 'refused', refusal: REQUEST_CONFLICT }
  }
  if (put.kind === 'make') {
    const made = writeNew(txn, { ...put.drb, by, at })
    if (made.kind === 'refused') return made
  }
  if (put.kind === 'adjust') {
    const { id, expected, change } = put
    const result = adjustDrb(txn, { id, expected, change, by, at })
    if (result.kind === 'refused')
      return result.refusal.code === 'stale-revision'
        ? { kind: 'stale' }
        : { kind: 'refused', refusal: result.refusal }
  }
  keep(txn, keeps)
  if (record.made !== null) {
    const drb = record.made
    txn.putOutbox({
      id: owedAs(scope, request),
      kind: 'select',
      drb,
      consumer,
      scope,
      request,
      by,
      at,
    })
  }
  txn.putRequest(scope, request, { intent, result: record as unknown as Json })
  return { kind: 'recorded', record }
}

export type AttachEndCommand = Readonly<{
  scope: string
  request: string
  ended: Exclude<AttachRecord['ended'], { kind: 'open' }>
  /** The DRB made for it, when nobody uses it. */
  release: CloseCommand | null
}>

/** Writes how the consumer answered, once: the same key answers that from here on, and what was made and not selected is released in the same commit. */
export function endAttach(txn: DrbTxn, command: AttachEndCommand): CloseResult | null {
  const { scope, request, ended, release } = command
  const kept = txn.request(scope, request)
  if (kept === null) return null
  const record = kept.result as unknown as AttachRecord
  if (record.ended.kind !== 'open') return null
  txn.putRequest(scope, request, { ...kept, result: { ...record, ended } as unknown as Json })
  txn.dropOutbox(owedAs(scope, request))
  return release === null ? null : closeDrb(txn, release)
}
