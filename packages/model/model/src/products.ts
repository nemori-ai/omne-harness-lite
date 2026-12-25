import { createHash } from 'node:crypto'
import type { BlockId, ContentBlock, MediaFacts } from '@omne-harness/content-block'
import { mediaLimitMetric, type ModelFault } from '@omne-harness/model-contract'
import type {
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

/** Each product is kept in media for the call's consumer first, and goes on as a block that names it. */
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
    const store = current?.() ?? null
    if (store === null) {
      yield ended('product-store-absent')
      return
    }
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
      yield ended(failure.kind === 'refused' ? failure.reason : `store-${failure.diagnostic}`)
      return
    }
    if (!ofOutput(fact, stored.ok.ref.mediaType)) {
      yield ended('not-the-output-of-the-model')
      return
    }
    yield { kind: 'block-seal', index: fact.index, block: blockOf(demand, fact, stored.ok) }
  }
}
