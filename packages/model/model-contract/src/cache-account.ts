import type { MessageId } from '@omne-harness/message'
import type { Adoption, ModelCallId } from './root.ts'

export type FollowUp = 'expected' | 'opening' | 'none'
export const DECLARED_CHANGES = [
  'none',
  'system-prompt',
  'tool-set',
  'compaction',
  'extension',
  'withdrawn',
  'media-heard',
] as const
export type DeclaredChange = (typeof DECLARED_CHANGES)[number]
/** What the caller of a request states for its cache account; a call it does not continue is the first of a chain. */
export type RequestChain = Readonly<{
  followUp: FollowUp
  change: DeclaredChange
  continues?: ModelCallId
  basis?: ChainBasis
}>
/** The continued call as its caller could read it when the request was fixed, and the supplier it was sent to. */
export type ChainBasis =
  | Readonly<{ kind: 'unreadable' }>
  | Readonly<{
      kind: 'known'
      supplier: Adoption
      prefix: WirePrefix
      continued: ContinuedCall
      unaccepted?: readonly MessageId[]
      requestBytes?: string
    }>
export const OWN_CHANGES = ['media-omitted', 'replay-dropped'] as const
export type OwnChange = (typeof OWN_CHANGES)[number]
export const EFFORT_CHANGED = 'effort-changed'
export const CACHE_LOSSES = ['declared', 'expired', 'upstream', 'unexplained'] as const
export type CacheLoss = (typeof CACHE_LOSSES)[number]
export const WIRE_LAYERS = ['tools', 'system', 'history'] as const
export type WireLayer = (typeof WIRE_LAYERS)[number]

export type LayerMark = Readonly<{ blocks: number; digest: string }>
/** A cache mark: the blocks before it and their digest, and for how many seconds its entry lives. */
export type PlacedMark = Readonly<{ at: number; digest: string; lifetime: string | null }>
export type WirePrefix = Readonly<{
  blocks: number
  whole: string
  tools: LayerMark
  /** The end of the system blocks, counted from the first block of the request. */
  system: LayerMark
  marks: readonly PlacedMark[]
  bytes: string
}>
export type WireRelation =
  | Readonly<{ kind: 'first'; why: 'declared' | 'unreadable' }>
  | Readonly<{ kind: 'extends' }>
  | Readonly<{ kind: 'diverges'; layer: WireLayer; kept: number; keptBytes: string }>
export type WireRecord = Readonly<{
  prefix: WirePrefix
  opening?: LayerMark
  relation: WireRelation
  own?: readonly OwnChange[]
  kept?: string | null
  effort?: string | null
}>
/** What a dispatch knew of the call it continues when it was sent; the amounts are null when that call reported none. */
export type ContinuedCall = Readonly<{
  call: ModelCallId
  cached: string | null
  total: string | null
  bytes: string
  lifetime: string | null
  at: string | null
  own?: readonly OwnChange[]
  effort?: string | null
  unaccepted?: readonly MessageId[]
}>
export type CacheLossPart = Readonly<{
  cause: CacheLoss
  tokens: string
  change: DeclaredChange | OwnChange | typeof EFFORT_CHANGED | null
}>
export type CacheAccount =
  | Readonly<{ kind: 'unmeasured'; why: 'usage-absent' | 'no-fingerprint' }>
  | Readonly<{
      kind: 'measured'
      read: string
      fresh: string
      first: string
      lost: readonly CacheLossPart[]
    }>

/** The chain a request states, as its assembled input gave it, with what was read of the call it continues. */
export function chainOf(
  assembled: Readonly<{
    followUp: FollowUp
    change: DeclaredChange
    continues: ModelCallId | null
  }>,
  basis?: ChainBasis,
): RequestChain {
  const { followUp, change, continues } = assembled
  if (continues === null) return { followUp, change }
  return { followUp, change, continues, basis: basis ?? { kind: 'unreadable' } }
}
