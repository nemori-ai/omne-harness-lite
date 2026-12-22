import { createImageCodec } from '@omne-harness/media-image'
import { expect } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'

const probing = createImageCodec({
  maxWidth: 64,
  maxHeight: 64,
  maxDecodedBytes: 64 * 64 * 4,
  concurrency: 1,
})

/** The pictures a request carries inline. */
export const sentPictures = (asked: Asked): Uint8Array[] =>
  asked.media.flatMap(({ kind, url }) => {
    const data = kind === 'image' ? /^data:[^,]*;base64,(.*)$/su.exec(url)?.[1] : undefined
    return data === undefined ? [] : [new Uint8Array(Buffer.from(data, 'base64'))]
  })

/** A conversation sends its pictures with every request: at the pixels of the original, in no more bytes. */
export async function expectSameSize(
  sent: Uint8Array,
  original: Uint8Array,
  [widthPixels, heightPixels]: readonly [number, number],
): Promise<void> {
  expect(sent.byteLength).toBeLessThanOrEqual(original.byteLength)
  expect(await probing.probe(sent)).toMatchObject({ ok: { widthPixels, heightPixels } })
}
