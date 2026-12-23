import {
  imageBudget,
  open,
  type ImageBudget,
  type ImageFormat,
  type ImageRejectReason,
  type OpenImageHandle,
} from '@omne-harness/image'
import type { ImageCodec, VariantTarget } from '@omne-harness/media-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { attempts, type Source } from './plan.ts'

/** How large a picture this codec decodes, and how many at once; more wait their turn. */
export type ImageCodecConfig = Readonly<{
  maxWidth: number
  maxHeight: number
  maxDecodedBytes: number
  concurrency: number
}>

type ProbeFailure = 'not-image' | 'unsupported' | 'over-budget'
const REJECTED: Record<ImageRejectReason, ProbeFailure> = {
  empty: 'not-image',
  truncated: 'not-image',
  'not-image': 'not-image',
  decode: 'not-image',
  format: 'unsupported',
  'multi-frame': 'unsupported',
  width: 'over-budget',
  height: 'over-budget',
  'decoded-bytes': 'over-budget',
  'in-flight-bytes': 'over-budget',
}

function budgetOf(config: ImageCodecConfig): ImageBudget {
  const created = imageBudget({
    formats: ['image/png', 'image/jpeg', 'image/webp'],
    maxWidth: config.maxWidth,
    maxHeight: config.maxHeight,
    maxDecodedBytes: config.maxDecodedBytes,
    maxConcurrentDecodes: config.concurrency,
    maxInFlightBytes: config.maxDecodedBytes * config.concurrency,
  })
  if (created.kind !== 'budget') throw new TypeError(`image codec config: ${created.reason}`)
  return created.budget
}

/** The smallest encoding of the first group that has one within the bytes; a tie keeps the earlier. */
async function firstThatFits(handle: OpenImageHandle, source: Source, target: VariantTarget) {
  for (const group of attempts(source, target)) {
    let best: {
      mediaType: string
      bytes: Uint8Array
      widthPixels: number
      heightPixels: number
    } | null = null
    for (const attempt of group) {
      const encoded = await handle.encode(attempt)
      if (encoded.kind !== 'encoded' || encoded.bytes.byteLength > target.maxBytes) continue
      if (best !== null && encoded.bytes.byteLength >= best.bytes.byteLength) continue
      best = {
        mediaType: encoded.mediaType as string,
        bytes: new Uint8Array(encoded.bytes),
        widthPixels: attempt.width,
        heightPixels: attempt.height,
      }
    }
    if (best !== null) return succeed(best)
  }
  return fail({ kind: 'cannot-fit' as const })
}

/** The image port of media over the bounded image member. A config the budget refuses throws here. */
export function createImageCodec(config: ImageCodecConfig): ImageCodec {
  const budget = budgetOf(config)

  async function opened<T>(
    bytes: Uint8Array,
    use: (handle: OpenImageHandle, source: Source) => Promise<T>,
  ) {
    const result = await open({ bytes, budget })
    if (result.kind !== 'opened') return fail({ kind: REJECTED[result.reason] })
    const { declaration, handle, opaque } = result
    try {
      const used = await use(handle, {
        format: declaration.mediaType.slice('image/'.length) as ImageFormat,
        width: declaration.orientedWidth,
        height: declaration.orientedHeight,
        opaque,
      })
      return succeed(used)
    } finally {
      await handle.close()
    }
  }

  return {
    probe: bytes =>
      opened(bytes, async (_, source) => ({
        mediaType: `image/${source.format}`,
        widthPixels: source.width,
        heightPixels: source.height,
      })),
    async fit(bytes, target) {
      const answer = await opened(bytes, (handle, source) => firstThatFits(handle, source, target))
      if ('ok' in answer) return answer.ok
      return fail({ kind: answer.failure.kind === 'not-image' ? 'not-image' : 'cannot-fit' })
    },
  }
}
