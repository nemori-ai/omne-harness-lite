import type { CallAccount } from '@omne-harness/call-account'
import type { ContinuedCall, DispatchRecord, ModelCallId } from '@omne-harness/model-contract'
import type { DurableEvidence, MaterializationReceipt } from '@omne-harness/model-contract'
import type { FixedRequestHead } from '@omne-harness/model-contract/provider'
import { judgeCache, type CacheUsage } from './judge.ts'

const DECIMAL = /^(0|[1-9][0-9]*)$/u

function known(account: CallAccount | null, name: string): bigint | null {
  const item = account?.usage.find(entry => entry.name === name)
  if (item === undefined || item.state !== 'known' || !DECIMAL.test(item.lexeme)) return null
  return BigInt(item.lexeme)
}

/** An upstream that reports what it read and not what it wrote is taken to have written nothing. */
function usageOf(account: CallAccount | null): CacheUsage | null {
  const input = known(account, 'input')
  const read = known(account, 'cache-read')
  if (input === null || read === null) return null
  return {
    input: String(input),
    read: String(read),
    written: String(known(account, 'cache-write') ?? 0n),
  }
}

/** What a dispatch that continues this one is told of it; null when it recorded no fingerprint. */
export function continuedOf(call: ModelCallId, record: DispatchRecord): ContinuedCall | null {
  const wire = record.materialization?.receipt.wire
  if (wire === undefined) return null
  const usage = usageOf(record.account)
  const written = known(record.account, 'cache-write')
  const total =
    usage === null ? null : BigInt(usage.input) + BigInt(usage.read) + BigInt(usage.written)
  // Without a reported write the cache is implicit: what the request left is all of its input.
  const cached = usage === null ? null : written === null ? total : BigInt(usage.read) + written
  const lifetimes = wire.prefix.marks.flatMap(mark =>
    mark.lifetime === null ? [] : [Number(mark.lifetime)],
  )
  return {
    call,
    cached: cached === null ? null : String(cached),
    total: total === null ? null : String(total),
    bytes: wire.prefix.bytes,
    // No mark: an upstream that caches by itself keeps the request as long as its record measured, if it did.
    lifetime: lifetimes.length === 0 ? (wire.kept ?? null) : String(Math.max(...lifetimes)),
    at: record.instants?.sent ?? null,
    ...(wire.own === undefined ? {} : { own: wire.own }),
    ...(wire.effort === undefined ? {} : { effort: wire.effort }),
    ...(record.unaccepted === undefined ? {} : { unaccepted: [...record.unaccepted] }),
  }
}

/** The record with its cache account as its facts now give it: none before its usage, none when it did not complete. */
export function withCache(
  request: FixedRequestHead | null,
  record: DispatchRecord,
): DispatchRecord {
  if (request === null) return record
  const { cache: _cache, ...rest } = record
  const ended = record.terminal !== null && record.terminal.kind !== 'completed'
  if (request.kind !== 'llm' || record.materialization === null || record.account === null || ended)
    return rest
  const cache = judgeCache({
    wire: record.materialization.receipt.wire ?? null,
    continued: record.continued ?? null,
    declared: request.chain?.change ?? 'none',
    usage: usageOf(record.account),
    sentAt: record.instants?.sent ?? null,
  })
  return { ...rest, cache }
}

/** The record of a dispatch once its request is materialized, with the call it continues when it has one. */
export function materialized(
  record: DispatchRecord,
  input: Readonly<{ receipt: MaterializationReceipt; continued?: ContinuedCall }>,
  source: DurableEvidence,
): DispatchRecord {
  return {
    ...record,
    materialization: { receipt: structuredClone(input.receipt), source: structuredClone(source) },
    ...(input.continued === undefined ? {} : { continued: { ...input.continued } }),
  }
}
