import {
  admit,
  decideRequest,
  outersOf,
  refusal,
  standingOf,
  type Actor,
  type DrbId,
  type Instant,
  type MemberPath,
  type RecordWhat,
  type Refusal,
} from '@omne-harness/drb-contract'
import { graphOf, type DrbTxn } from '../txn.ts'

export type OperationCommand = Readonly<{
  drb: DrbId
  member: MemberPath
  operation: string
  request: string | null
  intent: string
  by: Actor
  at: Instant
}>
export type OperationRefusal = Refusal<'not-found' | 'released' | 'request-conflict'>
export type OperationResult =
  | Readonly<{ kind: 'recorded'; seq: number }>
  | Readonly<{ kind: 'recalled'; seq: number; call: string | 'none' | null }>
  | Readonly<{ kind: 'refused'; refusal: OperationRefusal }>

const scopeOf = (drb: DrbId) => `drb:${drb}`

/** Records an operation before its call is made, in the transaction that checks the DRB is in use: a release commits either before it (the operation is refused) or after it (the operation is in the impact). / */
export function recordOperation(txn: DrbTxn, command: OperationCommand): OperationResult {
  const { drb, member, operation, request, intent, by, at } = command
  const admission = admit('work', standingOf(txn.drb(drb) ?? undefined))
  if (admission.kind === 'refused') return { kind: 'refused', refusal: admission.refusal }
  if (request !== null) {
    const before = txn.request(scopeOf(drb), request)
    const known = decideRequest(
      before === null ? [] : [{ request, intent: before.intent, call: null }],
      request,
      intent,
    )
    if (known.kind === 'conflict')
      return {
        kind: 'refused',
        refusal: refusal(
          'request-conflict',
          'this request key was used for another operation or another input',
          'use a new request key for a new intent; history shows what the old one did',
        ),
      }
    if (known.kind === 'same') {
      const seq = before?.result as number
      const call = txn.operations(drb).find(entry => entry.seq === seq)?.call ?? null
      return { kind: 'recalled', seq, call }
    }
  }
  const seq = txn.appendRecord(drb, at, by, {
    kind: 'operation',
    member,
    operation,
    request,
    intent,
  })
  if (request !== null) txn.putRequest(scopeOf(drb), request, { intent, result: seq })
  return { kind: 'recorded', seq }
}

export type NoteCommand = Readonly<{
  drb: DrbId
  by: Actor
  at: Instant
  what: Extract<RecordWhat, { kind: 'call' | 'no-call' | 'handoff' | 'used' | 'left' }>
}>
export type NoteResult =
  | Readonly<{ kind: 'noted'; seq: number }>
  | Readonly<{ kind: 'refused'; refusal: Refusal<'not-found' | 'released'> }>

/** The operation a call note closes, owed to Notification while the DRB is awake: the source tells only while in use. */
function owedOperation(txn: DrbTxn, drb: DrbId, what: NoteCommand['what']): void {
  if (what.kind !== 'call' && what.kind !== 'no-call') return
  if (standingOf(txn.drb(drb) ?? undefined) !== 'awake') return
  const entry = txn.records(drb, what.of - 1, 1)[0]
  if (entry?.seq !== what.of || entry.what.kind !== 'operation') return
  const { member, operation } = entry.what
  const call = what.kind === 'call' ? what.call : null
  const id = `operation:${drb}:${entry.seq}`
  txn.putOutbox({
    id,
    kind: 'operation',
    drb,
    seq: entry.seq,
    by: entry.by,
    member,
    operation,
    call,
    at: entry.at,
    outers: outersOf(graphOf(txn), drb),
  })
}

/** Appends what happened around a DRB. Starting to use it, handing over and the call of an operation need it in use; the rest only that it is there. */
export function noteRecord(txn: DrbTxn, { drb, by, at, what }: NoteCommand): NoteResult {
  const needsUse = what.kind === 'used' || what.kind === 'handoff'
  // The record of a released DRB stops at the release: a call made through it afterwards is not noted.
  const stops = what.kind === 'call' || what.kind === 'no-call'
  const operation = needsUse || stops ? 'work' : 'view'
  const admission = admit(operation, standingOf(txn.drb(drb) ?? undefined))
  if (admission.kind === 'refused') return { kind: 'refused', refusal: admission.refusal }
  // A handoff to one consumer under one request key is one handoff: delivered again, its record is recalled.
  const key = what.kind === 'handoff' ? ([`handoff:${drb}:${what.to}`, what.input] as const) : null
  const before = key === null ? null : txn.request(...key)
  if (before !== null) return { kind: 'noted', seq: before.result as number }
  const seq = txn.appendRecord(drb, at, by, what)
  if (key !== null) txn.putRequest(...key, { intent: key[0], result: seq })
  owedOperation(txn, drb, what)
  return { kind: 'noted', seq }
}
