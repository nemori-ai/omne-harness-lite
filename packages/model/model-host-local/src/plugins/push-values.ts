import { askedDispatches, receiptMismatch } from '@omne-harness/model-contract'
import type {
  DispatchRecord,
  ModelDelivery,
  ModelDeliveryFailure,
  ModelFailure,
  ModelResultReceiver,
  ModelSavedReceipt,
} from '@omne-harness/model-contract'

export function frozen<T>(value: T): T {
  const copy = structuredClone(value)
  const freeze = (item: unknown): void => {
    if (typeof item !== 'object' || item === null || Object.isFrozen(item)) return
    Object.freeze(item)
    for (const child of Object.values(item)) freeze(child)
  }
  freeze(copy)
  return copy
}

export type PushAnswer =
  | Readonly<{ saved: ModelSavedReceipt }>
  | Readonly<{ failure: ModelDeliveryFailure; foreign: string | null }>

/** Says which delivery was refused and why, so that the log names it. */
export function refusalOf(delivery: ModelDelivery, failure: ModelDeliveryFailure): string {
  const why = failure.kind === 'invalid' ? `: ${failure.field} ${failure.reason}` : ''
  return `the ${delivery.kind} for ${delivery.consumer.owner} was refused as ${failure.kind}${why}`
}

/** A receipt for another key or owner proves neither a save nor a refusal: its outcome is unknown. */
export function answerOf(
  delivery: ModelDelivery,
  outcome: Awaited<ReturnType<ModelResultReceiver<unknown>['push']>>,
): PushAnswer {
  if (!('ok' in outcome)) return { failure: outcome.failure, foreign: null }
  const differs = receiptMismatch(delivery, outcome.ok)
  if (differs === null) return { saved: frozen(outcome.ok) }
  const foreign = `the ${delivery.kind} for ${delivery.consumer.owner} was answered with a receipt of another ${differs}, given by ${outcome.ok.evidence.owner}`
  return { failure: { kind: 'outcome-unknown' }, foreign }
}

export function laterRevision(next: string, known: string): boolean {
  return BigInt(next) > BigInt(known)
}

export function definite(failure: ModelFailure): boolean {
  return failure.kind !== 'commit-unknown' && failure.kind !== 'unavailable'
}

/** A table of pauses: at least one, each an integer of at least 1 millisecond. */
export function isDelayTable(value: unknown): value is readonly number[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(delay => Number.isSafeInteger(delay) && delay >= 1)
  )
}

export function isLookupSchedule(value: unknown): value is readonly number[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (ms, at) => Number.isSafeInteger(ms) && ms >= 0 && (at === 0 || ms >= value[at - 1]),
    )
  )
}

/** The pause before the next try after `failures` in a row: the next delay of the table, then its last. */
export function delayAfter(delaysMs: readonly number[], failures: number): number {
  return delaysMs[Math.min(failures, delaysMs.length - 1)] ?? 0
}

/** Custody ended either way: acknowledged by a consumer, or abandoned after a refusal. */
export function custodyEnded(acknowledgement: string): boolean {
  return acknowledgement === 'acknowledged' || acknowledgement === 'abandoned'
}

type Held = Readonly<{ standing: Readonly<{ status: string; reason?: string }> }>

export type PushProgress = Readonly<{
  acknowledgement: string
  cleanup: string
  result: Held | null
  accounts: readonly Held[]
}>

export function due({ standing: { status } }: Held): boolean {
  return status === 'pending' || status === 'waiting' || status === 'unknown'
}

export function unfinished(record: PushProgress): boolean {
  return (
    !custodyEnded(record.acknowledgement) ||
    record.cleanup !== 'released' ||
    record.accounts.some(due)
  )
}

function retried({ standing }: Held): boolean {
  return (
    standing.status === 'pending' ||
    standing.status === 'unknown' ||
    (standing.status === 'waiting' && standing.reason !== 'no-receiver')
  )
}

export function unfrozen(record: PushProgress): boolean {
  return record.result === null && !custodyEnded(record.acknowledgement)
}

export function workLeft(record: PushProgress): boolean {
  if (custodyEnded(record.acknowledgement))
    return record.cleanup !== 'released' || record.accounts.some(retried)
  const held = record.result
  return held !== null && (held.standing.status === 'saved' || retried(held))
}

type PushedRecord = Readonly<{
  origin: Readonly<{ consumer: Readonly<{ owner: string }> }> | null
  acknowledgement: string
}>

export function awaitsReceiver(
  record: PushedRecord | undefined,
  resolve: (owner: string) => ModelResultReceiver<unknown> | null,
): boolean {
  if (record?.origin === undefined || record.origin === null) return false
  return !custodyEnded(record.acknowledgement) && resolve(record.origin.consumer.owner) === null
}

/** A keep-alive is no request of the consumer's: the result accounts for the dispatches it asked for. */
export function askedOf(made: readonly DispatchRecord[]) {
  const asked = askedDispatches(made)
  const delivered: Record<string, string | null> = {}
  for (const item of asked) delivered[item.dispatch] = item.account?.revision ?? null
  return {
    accounts: asked.map(item => ({ dispatch: item.dispatch, account: item.account })),
    delivered,
  }
}
