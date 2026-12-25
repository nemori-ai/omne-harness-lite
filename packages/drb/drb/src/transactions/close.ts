import type { PendingSettle } from '@omne-harness/drb-contract'
import {
  barredFrom,
  decideClose,
  holdersOf,
  outersOf,
  refusal,
  type Actor,
  type CloseResult as Decision,
  type Drb,
  type DrbId,
  type Instant,
  type Keeps,
  type MemberId,
  type Refusal,
  type SettleEvent,
} from '@omne-harness/drb-contract'
import { graphOf, type DrbTxn } from '../txn.ts'
import { keep } from './keep.ts'
import { endIntentsOf } from './subscribe.ts'

export type CloseCommand = Readonly<{
  action: 'release' | 'delete'
  id: DrbId
  /** The basis the person confirmed, the basis of the impact read now, and the last record entry that impact saw. */
  confirmed: string
  current: string
  seenSeq: number
  /** The calls made through it that had not ended when the impact was read. */
  unsettled: readonly string[]
  /** The system releases it because nobody uses it: only while it is for one consumer, which is not still to select it. */
  unused?: true
  /** The places for reading only that leave those that use it, with it. */
  keeps: readonly Keeps[]
  by: Actor
  at: Instant
}>
export type CloseResult =
  | Readonly<{ kind: 'closed'; drb: Drb; before: Drb; wasOpen: boolean; holders: readonly DrbId[] }>
  | Readonly<{ kind: 'already' }>
  | Extract<Decision, { kind: 'refused' }>
  | Readonly<{ kind: 'refused'; refusal: Refusal<'only-for-another' | 'in-use'>; basis?: never }>

const RECORD_PAGE = 1000

function operationSince(txn: DrbTxn, drb: DrbId, seenSeq: number): boolean {
  return txn.records(drb, seenSeq, RECORD_PAGE).some(entry => entry.what.kind === 'operation')
}

const IN_USE = refusal('in-use', 'it is not only for one consumer, or is still to be selected', '')
const isUnused = (txn: DrbTxn, drb: Drb | undefined): boolean =>
  drb?.definition.onlyFor !== undefined &&
  !txn.outbox().some(item => item.kind === 'select' && item.drb === drb.id)

/** Releases or deletes a DRB in one commit: its life, the record, a snapshot of each operation that has not ended, and what is owed to those that subscribed to it and to the DRBs that hold it. An operation recorded after the impact was read makes the confirmed basis stale. / */
export function closeDrb(txn: DrbTxn, command: CloseCommand): CloseResult {
  const { action, id, confirmed, seenSeq, by, at } = command
  const drb = txn.drb(id) ?? undefined
  const barred = barredFrom(drb, by)
  if (barred !== null) return { kind: 'refused', refusal: barred }
  if (command.unused === true && !isUnused(txn, drb)) return { kind: 'refused', refusal: IN_USE }
  const stale = drb?.life.state === 'open' && operationSince(txn, id, seenSeq)
  const decision = decideClose(
    action,
    drb,
    confirmed,
    stale ? `${command.current}+` : command.current,
  )
  if (decision.kind === 'already') return decision
  if (decision.kind === 'refused')
    return stale
      ? {
          kind: 'refused',
          refusal: refusal(
            'impact-changed',
            'an operation was started through it since the impact was read',
            'read the impact again and confirm the new basis',
          ),
        }
      : decision
  const open = drb as Drb
  const wasOpen = open.life.state === 'open'
  const how = action === 'release' ? 'released' : 'deleted'
  const graph = graphOf(txn)
  const holders = holdersOf(graph, id)
  const revision = open.definition.revision
  if (wasOpen) {
    for (const call of [...new Set(command.unsettled)].sort())
      txn.appendRecord(id, at, by, { kind: 'unsettled-at-release', call })
    endIntentsOf(txn, id, at)
    keep(txn, command.keeps)
    txn.putOutbox({ id: `closed:${id}`, kind: 'source-closed', drb: id, how, at })
  }
  if (action === 'release') txn.appendRecord(id, at, by, { kind: how, revision })
  for (const holder of holders)
    txn.putOutbox({
      id: `life:${holder}:${id}:${how}`,
      kind: 'member-life',
      holder,
      member: id,
      how,
      at,
      outers: outersOf(graph, holder),
    })
  const life = { state: how, at, by } as const
  if (action === 'release') {
    const released: Drb = { ...open, life, updatedAt: at }
    txn.putDrb(released)
    return { kind: 'closed', drb: released, before: open, wasOpen, holders }
  }
  const { sleep } = open.definition
  const emptied = { revision, title: '', purpose: '', scope: '', members: [], sleep }
  const deleted: Drb = { ...open, definition: emptied, life, updatedAt: at }
  txn.dropRecords(id)
  txn.dropAdoptions(id)
  txn.putDrb(deleted)
  txn.bumpGraph()
  return { kind: 'closed', drb: deleted, before: open, wasOpen, holders }
}

export type PendingCommand =
  | Readonly<{ kind: 'put'; pending: PendingSettle }>
  | Readonly<{ kind: 'drop'; drb: DrbId; member: MemberId; event: SettleEvent }>

export function writePending(txn: DrbTxn, command: PendingCommand): null {
  if (command.kind === 'put') txn.putPending(command.pending)
  else txn.dropPending(command.drb, command.member, command.event)
  return null
}

export function dropOutbox(txn: DrbTxn, command: Readonly<{ id: string }>): null {
  txn.dropOutbox(command.id)
  return null
}
