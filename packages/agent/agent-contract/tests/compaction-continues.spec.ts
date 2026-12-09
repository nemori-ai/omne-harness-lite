import { describe, expect, it } from 'vitest'
import { decodeCompactionInput, encodeCompactionInput } from '../src/index.ts'
import { sampleCompactionInput } from '../src/testing.ts'

const CALL = 'mcall_0123456789abcdef0123456789abcdef01234567_1'

function roundTrip(input: unknown) {
  const encoded = encodeCompactionInput(input as never)
  if ('failure' in encoded) throw new Error(JSON.stringify(encoded.failure))
  return decodeCompactionInput(encoded.ok)
}

describe('the call a compaction input continues', () => {
  it('is kept with the change the main loop declared', () => {
    const continues = { call: CALL, change: 'tool-set' }
    expect(roundTrip({ ...sampleCompactionInput(), continues })).toMatchObject({
      ok: { continues },
    })
  })

  it('is absent from an input that continues no call', () => {
    const decoded = roundTrip(sampleCompactionInput())
    if (!('ok' in decoded)) throw new Error(JSON.stringify(decoded.failure))
    expect(decoded.ok).not.toHaveProperty('continues')
  })

  it.each([
    ['a change off the vocabulary', { call: CALL, change: 'weather' }],
    ['a call that is no call id', { call: 'call-1', change: 'none' }],
    ['a member nobody declared', { call: CALL, change: 'none', extra: 1 }],
    ['no change', { call: CALL }],
  ])('refuses %s', (_case, continues) => {
    const text = JSON.stringify({
      ...JSON.parse(encodedSample()),
      continues,
    })
    expect(decodeCompactionInput(text)).toMatchObject({ failure: {} })
  })
})

function encodedSample(): string {
  const encoded = encodeCompactionInput(sampleCompactionInput())
  if ('failure' in encoded) throw new Error(JSON.stringify(encoded.failure))
  return encoded.ok
}
