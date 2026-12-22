import { createImageCodec } from '@omne-harness/media-image'
import { expect } from 'vitest'

const probing = createImageCodec({
  maxWidth: 64,
  maxHeight: 64,
  maxDecodedBytes: 64 * 64 * 4,
  concurrency: 1,
})

/** The pictures a request body carries inline, as data addresses or as Messages sources. */
export function sentPictures(body: string): Uint8Array[] {
  const addressed = body.matchAll(/data:image\/[a-z]+;base64,([A-Za-z0-9+/=]+)/gu)
  const sourced = body.matchAll(/"data":"([A-Za-z0-9+/=]+)","media_type":"image\/[a-z]+"/gu)
  return [...addressed, ...sourced].map(
    ([, data]) => new Uint8Array(Buffer.from(data ?? '', 'base64')),
  )
}

/** A conversation sends its pictures with every request: at the pixels of the original, in no more bytes. */
export async function expectSameSize(
  sent: Uint8Array,
  original: Uint8Array,
  [widthPixels, heightPixels]: readonly [number, number],
): Promise<void> {
  expect(sent.byteLength).toBeLessThanOrEqual(original.byteLength)
  expect(await probing.probe(sent)).toMatchObject({ ok: { widthPixels, heightPixels } })
}
