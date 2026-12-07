import type {
  CacheAccount,
  CacheLossPart,
  ContinuedCall,
  DeclaredChange,
  OwnChange,
  WireLayer,
  WireRecord,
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
function permits(declared: DeclaredChange, layer: WireLayer): boolean {
  switch (declared) {
    case 'none':
      return false
    case 'tool-set':
      return true
    case 'system-prompt':
      return layer !== 'tools'
    case 'compaction':
    case 'extension':
    case 'withdrawn':
      return layer === 'history'
    default: {
      const _exhaustive: never = declared
      return _exhaustive
    }
  }
}

function changeLoss(
  declared: DeclaredChange,
  own: readonly OwnChange[],
  layer: WireLayer,
): Pick<CacheLossPart, 'cause' | 'change'> {
  if (permits(declared, layer)) return { cause: 'declared', change: declared }
  const [made] = own
  if (layer === 'history' && made !== undefined) return { cause: 'declared', change: made }
  return { cause: 'unexplained', change: declared === 'none' ? null : declared }
}

function expired(continued: ContinuedCall, sentAt: string | null): boolean {
  if (continued.lifetime === null || continued.at === null || sentAt === null) return false
  const elapsed = Date.parse(sentAt) - Date.parse(continued.at)
  return Number.isFinite(elapsed) && elapsed > Number(continued.lifetime) * 1000
}

type Amounts = Readonly<{ cached: bigint; total: bigint; bytes: bigint }>

function amountsOf(continued: ContinuedCall | null): Amounts | null {
  if (continued === null || continued.cached === null || continued.total === null) return null
  const bytes = BigInt(continued.bytes)
  return bytes > 0n
    ? { cached: BigInt(continued.cached), total: BigInt(continued.total), bytes }
    : null
}

/** The tokens the continued request left before the place where this one leaves it. */
function keptOf(relation: WireRecord['relation'], amounts: Amounts): bigint {
  if (relation.kind !== 'diverges') return amounts.cached
  const before = (amounts.total * min(BigInt(relation.keptBytes), amounts.bytes)) / amounts.bytes
  return min(before, amounts.cached)
}

/** Splits the input of one dispatch into what it read, what is new, and what it should have read and did not. */
export function judgeCache(input: CacheJudgeInput): CacheAccount {
  const { wire, continued, usage } = input
  if (wire === null) return { kind: 'unmeasured', why: 'no-fingerprint' }
  if (usage === null) return { kind: 'unmeasured', why: 'usage-absent' }
  const read = BigInt(usage.read)
  const total = BigInt(usage.input) + read + BigInt(usage.written)
  const amounts = amountsOf(continued)
  if (wire.relation.kind === 'first' || continued === null || amounts === null)
    return {
      kind: 'measured',
      read: String(read),
      fresh: '0',
      first: String(total - read),
      lost: [],
    }
  const readable = min(amounts.cached, total)
  const kept = min(keptOf(wire.relation, amounts), readable)
  const changed = max(readable - max(read, kept), 0n)
  const short = max(kept - read, 0n)
  const lost: CacheLossPart[] = []
  if (wire.relation.kind === 'diverges' && changed > 0n)
    lost.push({
      ...changeLoss(input.declared, wire.own ?? [], wire.relation.layer),
      tokens: String(changed),
    })
  if (short > 0n)
    lost.push({
      cause: expired(continued, input.sentAt) ? 'expired' : 'upstream',
      tokens: String(short),
      change: null,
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
