import {
  admit,
  barredFrom,
  decideAdjust,
  decideRequest,
  definitionProblem,
  namingOf,
  refusal,
  standingOf,
  DRB_KIND,
  UNNAMED_MEMBER,
  type Actor,
  type AdjustResult,
  type Drb,
  type DrbId,
  type Instant,
  type LimitRefusal,
  type MemberId,
  type Naming,
  type PlacedChange,
  type PlacedMember,
  type Refusal,
  type SleepPolicy,
  type TenantId,
} from '@omne-harness/drb-contract'
import type { DrbTxn } from '../txn.ts'
import { oweSubscriptions } from './subscribe.ts'

export type CreateCommand = Readonly<{
  id: DrbId
  tenant: TenantId
  purpose: string
  scope: string
  members: readonly PlacedMember[]
  sleep: SleepPolicy
  derivedFrom: Readonly<{ drb: DrbId; revision: number }> | null
  by: Actor
  at: Instant
  request: string
  intent: string
}> &
  Naming
export type CreateRefusal =
  | Refusal<'request-conflict' | 'not-found' | 'unnamed-member'>
  | LimitRefusal
export type CreateResult =
  | Readonly<{ kind: 'created' | 'recalled'; drb: Drb }>
  | Readonly<{ kind: 'refused'; refusal: CreateRefusal }>

/** The scope of the request keys of create and derive: one key is one DRB in the whole tenant. */
export const TENANT_REQUESTS = 'tenant'

const refuse = (refused: CreateRefusal): CreateResult => ({ kind: 'refused', refusal: refused })
const CONFLICT = refusal(
  'request-conflict',
  'this request key was used for something else',
  'use a new request key for a new intent',
)

/** Creates a DRB once per request key: the same key with the same intent answers the DRB it made. */
export function createDrb(txn: DrbTxn, command: CreateCommand): CreateResult {
  const { id, request, intent, by, at, derivedFrom } = command
  const before = txn.request(TENANT_REQUESTS, request)
  const known = decideRequest(
    before === null ? [] : [{ request, intent: before.intent, call: null }],
    request,
    intent,
  )
  if (known.kind === 'conflict') return refuse(CONFLICT)
  if (known.kind === 'same') {
    const made = txn.drb(before?.result as DrbId)
    return made === null
      ? refuse(refusal('not-found', 'the DRB this request made is gone', 'use a new request key'))
      : { kind: 'recalled', drb: made }
  }
  const inner = command.members.filter(({ ref }) => ref.kind === DRB_KIND)
  if (inner.some(({ ref }) => txn.drb(ref.identity as DrbId)?.definition.onlyFor !== undefined))
    return refuse(UNNAMED_MEMBER)
  const unfit = definitionProblem(command)
  if (unfit !== null) return refuse(unfit)
  if (derivedFrom !== null) {
    const admission = admit('derive', standingOf(txn.drb(derivedFrom.drb) ?? undefined))
    if (admission.kind === 'refused') return refuse(admission.refusal as CreateRefusal)
  }
  const members = command.members.map((member, index) => ({
    id: `m${String(index + 1)}` as MemberId,
    ...member,
  }))
  const { tenant, purpose, scope, sleep } = command
  const drb: Drb = {
    id,
    tenant,
    definition: { ...namingOf(command), revision: 1, purpose, scope, members, sleep },
    minted: members.length,
    createdBy: by,
    derivedFrom,
    life: { state: 'open', sleep: 'awake' },
    createdAt: at,
    updatedAt: at,
  }
  txn.putDrb(drb)
  if (inner.length > 0) txn.bumpGraph()
  txn.appendRecord(id, at, by, { kind: derivedFrom === null ? 'created' : 'derived', revision: 1 })
  txn.putRequest(TENANT_REQUESTS, request, { intent, result: id })
  return { kind: 'created', drb }
}

export type AdjustCommand = Readonly<{
  id: DrbId
  expected: number
  change: PlacedChange
  by: Actor
  at: Instant
}>

/** Adjusts a DRB at the revision the caller read; the member graph is judged and written in this one transaction. */
export function adjustDrb(txn: DrbTxn, command: AdjustCommand): AdjustResult {
  const { id, expected, change, by, at } = command
  const tenant = new Map(txn.live().map(drb => [drb.id, drb]))
  const barred = barredFrom(tenant.get(id), by)
  if (barred !== null) return { kind: 'refused', refusal: barred }
  const result = decideAdjust(tenant, id, expected, change, at)
  if (result.kind !== 'adjusted') return result
  txn.putDrb(result.drb)
  if (result.touchesGraph) txn.bumpGraph()
  oweSubscriptions(txn, command.at)
  txn.appendRecord(id, at, by, { kind: 'adjusted', revision: result.drb.definition.revision })
  return result
}

export type SleepCommand = Readonly<{
  id: DrbId
  to: 'sleeping' | 'awake'
  by: Actor
  at: Instant
}>
export type SleepResult =
  | Readonly<{ kind: 'changed' | 'already'; drb: Drb }>
  | Readonly<{ kind: 'refused'; refusal: Refusal<'not-found' | 'released'> }>

export function sleepDrb(txn: DrbTxn, { id, to, by, at }: SleepCommand): SleepResult {
  const drb = txn.drb(id)
  const admission = admit(to === 'sleeping' ? 'sleep' : 'wake', standingOf(drb ?? undefined))
  if (admission.kind === 'refused') return { kind: 'refused', refusal: admission.refusal }
  if (admission.kind === 'idempotent') return { kind: 'already', drb: drb as Drb }
  const next: Drb = { ...(drb as Drb), life: { state: 'open', sleep: to }, updatedAt: at }
  txn.putDrb(next)
  const kind = to === 'sleeping' ? 'slept' : 'woke'
  txn.appendRecord(id, at, by, { kind, revision: next.definition.revision })
  oweSubscriptions(txn, at)
  return { kind: 'changed', drb: next }
}
