import { describe, expect, it } from 'vitest'
import type { ContentReference, Media } from '@omne-harness/media-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { createLoopMedia } from '../src/index.ts'

const REF: ContentReference = {
  storage: 'local',
  key: 'k-1',
  mediaType: 'application/pdf',
  bytes: '12',
  digest: 'sha256:aa',
}
const TEXT_REF: ContentReference = { ...REF, key: 'k-2', mediaType: 'text/plain' }
const ORIGIN = { definition: 'pdf', engine: { name: 'pdf.extract-text', revision: '2' } }

function media(over: Partial<Record<'describe' | 'ensure', (input: never) => Promise<unknown>>>) {
  const face = {
    custody: {
      describe: over.describe ?? (async () => succeed({ state: 'held', facts: { pages: 1 } })),
    },
    representations: { ensure: over.ensure ?? (async () => succeed({ kind: 'not-started' })) },
  } as unknown as Pick<Media, 'custody' | 'representations'>
  return createLoopMedia<string>(() => face)
}
const ask = (reads: ReturnType<typeof createLoopMedia<string>>, as: 'original' | 'text') =>
  reads.represent({ principal: 'p', tenant: 't' as never, ref: REF, as })
const done = (representation: unknown) => async () => succeed({ kind: 'done', representation })

describe('a medium as a loop node asks for it (C215)', () => {
  it('answers the original with its reference and the facts custody holds', async () => {
    expect(await ask(media({}), 'original')).toEqual(
      succeed({
        kind: 'result',
        data: { as: 'original', ref: REF, state: 'held', facts: { pages: 1 } },
      }),
    )
  })

  it('answers the text, inline or by its reference, once it is made', async () => {
    const inline = media({
      ensure: done({ outcome: 'converted', text: 'hello', others: [], ...ORIGIN }),
    })
    expect(await ask(inline, 'text')).toEqual(
      succeed({ kind: 'result', data: { as: 'text', text: 'hello' } }),
    )
    const kept = media({
      ensure: done({ outcome: 'converted', text: TEXT_REF, others: [], ...ORIGIN }),
    })
    expect(await ask(kept, 'text')).toEqual(
      succeed({ kind: 'result', data: { as: 'text', ref: TEXT_REF } }),
    )
  })

  it('fails with why when the medium has no text or the conversion failed', async () => {
    const dark = media({
      ensure: done({ outcome: 'inconvertible', reason: 'encrypted', ...ORIGIN }),
    })
    expect(await ask(dark, 'text')).toEqual(
      succeed({ kind: 'failed', reason: 'inconvertible: encrypted' }),
    )
    const broke = media({
      ensure: async () => succeed({ kind: 'failed', reason: 'engine-unavailable' }),
    })
    expect(await ask(broke, 'text')).toEqual(
      succeed({ kind: 'failed', reason: 'engine-unavailable' }),
    )
    const plain = media({ ensure: async () => succeed({ kind: 'not-needed' }) })
    expect(await ask(plain, 'text')).toMatchObject(succeed({ kind: 'failed' }))
  })

  it('fails for a reference it does not hold, as one of another tenant, and is unavailable without media', async () => {
    const gone = async () => fail({ kind: 'invalid-reference' })
    expect(await ask(media({ describe: gone }), 'original')).toEqual(
      succeed({ kind: 'failed', reason: 'invalid-reference' }),
    )
    expect(await ask(media({ ensure: gone }), 'text')).toEqual(
      succeed({ kind: 'failed', reason: 'invalid-reference' }),
    )
    const none = createLoopMedia<string>(() => undefined)
    expect(await ask(none, 'text')).toMatchObject({ failure: { kind: 'unavailable' } })
  })
})
