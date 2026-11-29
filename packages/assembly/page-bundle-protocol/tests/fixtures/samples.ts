import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import type { Codec } from '@omne-harness/public-contract'
import { expect } from 'vitest'

export const limits: JsonLimits = {
  maxBytes: 200_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 100_000,
  maxNumberLength: 100,
}

type AnyCodec = Codec<any>

export function readSample(codec: AnyCodec, sample: unknown) {
  const read = readJsonText(JSON.stringify(sample), limits)
  if (read.kind !== 'ok') throw new Error('sample is not JSON')
  return codec.read(read.value, limits)
}

export function expectRoundTrip(codec: AnyCodec, sample: unknown): unknown {
  const read = readSample(codec, sample)
  if (!read.ok) throw new Error(`sample not accepted: ${JSON.stringify(sample)}`)
  const written = codec.write(read.value, limits)
  if (!written.ok) throw new Error('read value not written')
  expect(JSON.parse(writeJsonText(written.value))).toEqual(sample)
  return read.value
}
