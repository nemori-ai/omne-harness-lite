import {
  EFFORT_CHANGED,
  type CacheAccount,
  type CacheLossPart,
  type ContinuedCall,
  type DeclaredChange,
  type OwnChange,
  type WireLayer,
  type WireRecord,
} from '@omne-harness/model-contract'

export type CacheUsage = Readonly<{ input: string; read: string; written: string }>
export type CacheJudgeInput = Readonly<{
  /** The fingerprint this dispatch recorded; null when it recorded none. */
  wire: WireRecord | null
  continued: ContinuedCall | null
  declared: DeclaredChange
  usage: CacheUsage | null
  sentAt: string | null
}>

const min = (left: bigint, right: bigint): bigint => (left < right ? left : right)
const max = (left: bigint, right: bigint): bigint => (left > right ? left : right)

/** The layers a declared reason may change: the tool set changes everything, the system prompt all after the tools. */
const PERMITTED: Readonly<Record<DeclaredChange, readonly WireLayer[]>> = {
  none: [],
  'tool-set': ['tools', 'system', 'history'],
  'system-prompt': ['system', 'history'],
  compaction: ['history'],
  extension: ['history'],
  withdrawn: ['history'],
  'media-heard': ['history'],
}

function changeLoss(
  declared: DeclaredChange,
  own: readonly OwnChange[],
  layer: WireLayer,
): Pick<CacheLossPart, 'cause' | 'change'> {
  if (PERMITTED[declared].includes(layer)) return { cause: 'declared', change: declared }
  const [made] = own
  if (layer === 'history' && made !== undefined) return { cause: 'declared', change: made }
  return { cause: 'unexplained', change: declared === 'none' ? null : declared }
}

/** Why less was read of what the request still begins with: the entry ran out, the effort is another, or the upstream. */
function shortLoss(
  expired: boolean,
  now: WireRecord['effort'],
  before: ContinuedCall['effort'],
): Pick<CacheLossPart, 'cause' | 'change'> {
  if (expired) return { cause: 'expired', change: null }
  if (now !== undefined && before !== undefined && now !== before)
    return { cause: 'declared', change: EFFORT_CHANGED }
  return { cause: 'upstream', change: null }
}

type Basis = Readonly<{ cached: bigint; total: bigint; bytes: bigint; expired: boolean }>

/** What the continued request left, when it reported it; an unknown moment is not past the lifetime. */
function basisOf(continued: ContinuedCall | null, sentAt: string | null): Basis | null {
  if (continued === null || continued.cached === null || continued.total === null) return null
  const bytes = BigInt(continued.bytes)
  if (bytes === 0n) return null
  const elapsed = Date.parse(sentAt ?? '') - Date.parse(continued.at ?? '')
  const { lifetime } = continued
  return {
    cached: BigInt(continued.cached),
    total: BigInt(continued.total),
    bytes,
    expired: lifetime !== null && elapsed > Number(lifetime) * 1000,
  }
}

/** Splits the input of one dispatch into what it read, what is new, and what it should have read and did not. */
export function judgeCache(input: CacheJudgeInput): CacheAccount {
  const { wire, usage } = input
  if (wire === null) return { kind: 'unmeasured', why: 'no-fingerprint' }
  if (usage === null) return { kind: 'unmeasured', why: 'usage-absent' }
  const read = BigInt(usage.read)
  const total = BigInt(usage.input) + read + BigInt(usage.written)
  const { relation } = wire
  const basis = relation.kind === 'first' ? null : basisOf(input.continued, input.sentAt)
  if (basis === null)
    return {
      kind: 'measured',
      read: String(read),
      fresh: '0',
      first: String(total - read),
      lost: [],
    }
  const readable = min(basis.cached, total)
  const lost: CacheLossPart[] = []
  let kept = readable
  if (relation.kind === 'diverges') {
    const before = (basis.total * min(BigInt(relation.keptBytes), basis.bytes)) / basis.bytes
    kept = min(before, readable)
    const changed = readable - max(read, kept)
    if (changed > 0n)
      lost.push({
        ...changeLoss(
          input.declared,
          [...(wire.own ?? []), ...(input.continued?.own ?? [])],
          relation.layer,
        ),
        tokens: String(changed),
      })
  }
  const short = kept - read
  if (short > 0n)
    lost.push({
      ...shortLoss(basis.expired, wire.effort, input.continued?.effort),
      tokens: String(short),
    })
  const lostTotal = lost.reduce((sum, part) => sum + BigInt(part.tokens), 0n)
  return {
    kind: 'measured',
    read: String(read),
    fresh: String(total - read - lostTotal),
    first: '0',
    lost,
  }
}
