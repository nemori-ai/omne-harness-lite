import type {
  LoopData,
  LoopFinalStanding,
  LoopOutcome,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { isLasting, lastingCopy } from '@omne-harness/canonical-json/record'
import type { JsonValue } from '@omne-harness/json-text'
import type { Blob, BlobStore } from './decide.ts'
import { refOf, type Ref } from './facts.ts'

// A loop entry as a fact keeps its shape: free values are blanked and kept together in one block the fact refers to.

type Free = Readonly<{
  data?: LoopData
  chain?: readonly string[]
  text?: string
  state?: JsonValue
  standing?: LoopFinalStanding
}>

type Split = Readonly<{ skeleton: LoopRecordEntry; free: Free | null }>

const blank = (chain: readonly string[]): readonly string[] => chain.map(() => '')

function failed<O extends LoopOutcome>(outcome: O): Readonly<{ outcome: O; text?: string }> {
  if (outcome.kind !== 'fail') return { outcome }
  const { diagnostic } = outcome.failure
  return {
    outcome: { ...outcome, failure: { ...outcome.failure, diagnostic: '' } },
    text: diagnostic,
  }
}

function split(entry: LoopRecordEntry): Split {
  switch (entry.kind) {
    case 'asked':
      return { skeleton: { ...entry, request: null }, free: { data: entry.request } }
    case 'issued': {
      if (entry.target.kind !== 'finish') return { skeleton: entry, free: null }
      const { outcome, text } = failed(entry.target.outcome)
      const skeleton = { ...entry, target: { ...entry.target, outcome } }
      return { skeleton, free: text === undefined ? null : { text } }
    }
    case 'blocked':
      return { skeleton: { ...entry, reason: '' }, free: { text: entry.reason } }
    case 'pass-opened':
      return {
        skeleton: { ...entry, object: null, chain: blank(entry.chain) },
        free: { data: entry.object, chain: entry.chain },
      }
    case 'agent-pass':
      return { skeleton: { ...entry, chain: blank(entry.chain) }, free: { chain: entry.chain } }
    case 'member':
    case 'agent-member':
      return { skeleton: { ...entry, conclusion: null }, free: { data: entry.conclusion } }
    case 'agent-passed':
      return entry.effect === null
        ? { skeleton: entry, free: null }
        : { skeleton: { ...entry, effect: null }, free: { data: entry.effect } }
    case 'fed':
      return entry.answer.kind === 'inline'
        ? {
            skeleton: { ...entry, answer: { kind: 'inline', value: null } },
            free: { data: entry.answer.value },
          }
        : { skeleton: entry, free: null }
    // The standing lists every route of the graph: it grows with the graph, so it is kept in the block.
    case 'finished': {
      const { outcome, text } = failed(entry.outcome)
      const { standing } = entry
      return {
        skeleton: { ...entry, outcome, standing: { exits: [], shares: [], stopped: [] } },
        free: text === undefined ? { standing } : { text, standing },
      }
    }
    case 'judged':
    case 'nested-judged':
      return entry.verdict.kind === 'denied'
        ? {
            skeleton: { ...entry, verdict: { ...entry.verdict, reason: '' } },
            free: { text: entry.verdict.reason },
          }
        : { skeleton: entry, free: null }
    case 'slot':
      return entry.slot.kind === 'refused'
        ? {
            skeleton: { ...entry, slot: { kind: 'refused', reason: '' } },
            free: { text: entry.slot.reason },
          }
        : { skeleton: entry, free: null }
    case 'card-opened':
    case 'member-asked':
    case 'nested-asked':
      return { skeleton: { ...entry, request: null }, free: { data: entry.request } }
    case 'card-answered':
      return { skeleton: { ...entry, answer: null }, free: { data: entry.answer } }
    case 'adopted':
    case 'taken':
    case 'withdrawing':
    case 'reminded':
    case 'truncation-reminded':
    case 'again-reminded':
    case 'sent':
    case 'said':
    case 'card-presented':
    case 'card-closed':
    case 'custody':
    case 'stopping':
    case 'cancelled':
    case 'compacting':
    case 'compacted':
    case 'voided':
    case 'live-ended':
      return { skeleton: entry, free: null }
    // The state of a saved preparation is what is large in it: the fact keeps the rest, the block the state.
    case 'compaction-needed':
      return {
        skeleton: { ...entry, preparation: { ...entry.preparation, state: { kind: 'null' } } },
        free: { state: entry.preparation.state },
      }
  }
}

function joined<O extends LoopOutcome>(outcome: O, text: string | undefined): O {
  return outcome.kind === 'fail' && text !== undefined
    ? { ...outcome, failure: { ...outcome.failure, diagnostic: text } }
    : outcome
}

function join(skeleton: LoopRecordEntry, free: Free): LoopRecordEntry {
  const data = free.data ?? null
  switch (skeleton.kind) {
    case 'asked':
      return { ...skeleton, request: data }
    case 'issued':
      return skeleton.target.kind === 'finish'
        ? {
            ...skeleton,
            target: { ...skeleton.target, outcome: joined(skeleton.target.outcome, free.text) },
          }
        : skeleton
    case 'blocked':
      return { ...skeleton, reason: free.text ?? '' }
    case 'pass-opened':
      return { ...skeleton, object: data, chain: free.chain ?? [] }
    case 'agent-pass':
      return { ...skeleton, chain: free.chain ?? [] }
    case 'member':
    case 'agent-member':
      return { ...skeleton, conclusion: data }
    case 'agent-passed':
      return { ...skeleton, effect: data }
    case 'fed':
      return { ...skeleton, answer: { kind: 'inline', value: data } }
    case 'finished':
      return {
        ...skeleton,
        outcome: joined(skeleton.outcome, free.text),
        standing: free.standing ?? skeleton.standing,
      }
    case 'judged':
    case 'nested-judged':
      return skeleton.verdict.kind === 'denied'
        ? { ...skeleton, verdict: { ...skeleton.verdict, reason: free.text ?? '' } }
        : skeleton
    case 'slot':
      return skeleton.slot.kind === 'refused'
        ? { ...skeleton, slot: { kind: 'refused', reason: free.text ?? '' } }
        : skeleton
    case 'card-opened':
    case 'member-asked':
    case 'nested-asked':
      return { ...skeleton, request: data }
    case 'card-answered':
      return { ...skeleton, answer: data }
    case 'compaction-needed':
      if (free.state === undefined)
        throw new TypeError('the block of a saved preparation holds no state')
      return { ...skeleton, preparation: { ...skeleton.preparation, state: free.state } }
    default:
      return skeleton
  }
}

export type StoredLoopEntry = Readonly<{
  entry: LoopRecordEntry
  values: Ref | null
  blobs: readonly Blob[]
}>

type Whole = Readonly<{ digest: string; entry: LoopRecordEntry }>

const wholeOfSkeleton = new WeakMap<LoopRecordEntry, Whole>()

/** The skeleton a fact holds, the reference to its free values, and the block that keeps them. */
export function storedLoopEntry(entry: LoopRecordEntry): StoredLoopEntry {
  const { skeleton, free } = split(entry)
  if (free === null) return { entry: skeleton, values: null, blobs: [] }
  const values = refOf(free)
  const kept = lastingCopy(skeleton)
  if (isLasting(entry)) wholeOfSkeleton.set(kept, { digest: values.digest, entry })
  return { entry: kept, values, blobs: [[values.digest, free]] }
}

/** The entry back from its skeleton and the block its values reference: a lasting one. */
export function loadedLoopEntry(
  skeleton: LoopRecordEntry,
  values: Ref | null,
  blobs: BlobStore,
): LoopRecordEntry {
  if (values === null) return lastingCopy(skeleton)
  const known = wholeOfSkeleton.get(skeleton)
  if (known?.digest === values.digest) return known.entry
  if (!blobs.has(values.digest))
    throw new TypeError(`the loop record holds no block ${values.digest}`)
  const entry = lastingCopy(join(skeleton, blobs.get(values.digest) as Free))
  if (isLasting(skeleton)) wholeOfSkeleton.set(skeleton, { digest: values.digest, entry })
  return entry
}
