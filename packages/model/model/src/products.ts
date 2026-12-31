import { createHash } from 'node:crypto'
import type { BlockId, ContentBlock, MediaFacts } from '@omne-harness/content-block'
import { mediaLimitMetric, type ModelFault } from '@omne-harness/model-contract'
import type {
  JobAnswer,
  JobFollow,
  ModelProductStore,
  ProductFact,
  SentFact,
  TransportFact,
} from '@omne-harness/model-contract/provider'

export type CurrentProductStore<P> = () => ModelProductStore<P> | null

type Ended = Extract<TransportFact, { kind: 'ended' }>
const ended = (diagnostic: string): Ended => {
  const fault: ModelFault = {
    cause: 'output-unavailable',
    diagnostic,
    upstreamStatus: null,
    made: true,
  }
  return { kind: 'ended', termination: { kind: 'failed', fault } }
}

const BLOCK_KIND = { image: 'image', voice: 'voice', video: 'file' } as const

function blockOf(
  demand: JobFollow<unknown>,
  fact: ProductFact,
  stored: Readonly<{ ref: Extract<ContentBlock, { ref: unknown }>['ref']; facts: MediaFacts }>,
): Extract<ContentBlock, { ref: unknown }> {
  const id = createHash('sha256')
    .update(JSON.stringify(['model-product', demand.call, demand.dispatch, fact.index]))
    .digest('hex')
  return {
    kind: BLOCK_KIND[fact.output],
    id: `blk_${id.slice(0, 32)}` as BlockId,
    visibility: { toHuman: true, toModel: true },
    ref: stored.ref,
    transcript: null,
    facts: stored.facts,
  } as Extract<ContentBlock, { ref: unknown }>
}

const LIMIT_OF_OUTPUT = { image: 'image-bytes', voice: 'voice-bytes', video: 'file-bytes' } as const
/** Whether what media stored is of the modality the model makes: a video is a file of `video/*`. */
function ofOutput(fact: ProductFact, mediaType: string): boolean {
  if (mediaLimitMetric(mediaType) !== LIMIT_OF_OUTPUT[fact.output]) return false
  return fact.output !== 'video' || mediaType.startsWith('video/')
}

/** The facts of a transport that has nowhere to keep a product: a product ends the call, its bytes kept nowhere. */
export async function* withoutProducts(
  source: AsyncIterable<SentFact>,
): AsyncGenerator<TransportFact, void, undefined> {
  for await (const fact of source) {
    if (fact.kind === 'product') {
      yield ended('product-store-absent')
      return
    }
    yield fact
  }
}

type Kept = TransportFact | Readonly<{ unkept: string }>

/** Keeps one product for the call's consumer: the block that names it, the end of the call, or why not now. */
async function keep<P>(
  fact: ProductFact,
  demand: JobFollow<P>,
  current: CurrentProductStore<P> | undefined,
  signal: AbortSignal,
): Promise<Kept> {
  const store = current?.() ?? null
  if (store === null) return ended('product-store-absent')
  const stored = await store
    .store(
      {
        principal: demand.principal,
        tenant: demand.tenant,
        call: demand.call,
        holder: demand.consumer,
        mediaType: fact.mediaType ?? 'application/octet-stream',
        bytes: fact.bytes,
      },
      signal,
    )
    .catch(() => ({ failure: { kind: 'unavailable', diagnostic: 'threw' } }) as const)
  if ('failure' in stored) {
    const { failure } = stored
    return failure.kind === 'refused' ? ended(failure.reason) : { unkept: failure.diagnostic }
  }
  if (!ofOutput(fact, stored.ok.ref.mediaType)) return ended('not-the-output-of-the-model')
  return { kind: 'block-seal', index: fact.index, block: blockOf(demand, fact, stored.ok) }
}

/** Each product of a synchronous answer is kept first, and goes on as a block that names it: there is no second answer. */
export async function* storingProducts<P>(
  source: AsyncIterable<SentFact>,
  demand: JobFollow<P>,
  current: CurrentProductStore<P> | undefined,
  signal: AbortSignal,
): AsyncGenerator<TransportFact, void, undefined> {
  for await (const fact of source) {
    if (fact.kind !== 'product') {
      yield fact
      continue
    }
    const kept = await keep(fact, demand, current, signal)
    yield 'unkept' in kept ? ended(`store-${kept.unkept}`) : kept
    if ('unkept' in kept || kept.kind === 'ended') return
  }
}

/** A finished job is told once all its products are kept. The upstream still has them: one not kept now leaves the job as it is. */
export async function keepingProducts<P>(
  source: AsyncIterable<SentFact>,
  demand: JobFollow<P>,
  current: CurrentProductStore<P> | undefined,
  signal: AbortSignal,
): Promise<JobAnswer> {
  const facts: TransportFact[] = []
  for await (const fact of source) {
    const kept = fact.kind === 'product' ? await keep(fact, demand, current, signal) : fact
    if ('unkept' in kept) return { kind: 'unkept', diagnostic: kept.unkept }
    facts.push(kept)
    if (fact.kind === 'product' && kept.kind === 'ended') break
  }
  return { kind: 'finished', facts: toldOf(facts) }
}

async function* toldOf(facts: readonly TransportFact[]): AsyncGenerator<TransportFact> {
  yield* facts
}
