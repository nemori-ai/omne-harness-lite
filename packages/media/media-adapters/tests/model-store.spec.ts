import { fail } from '@omne-harness/operation-result'
import { describe, expect, it } from 'vitest'
import { createModelProductStore } from '@omne-harness/media-adapters'
import type { Custody } from '@omne-harness/media-contract'
import { ok, png, T1, T2, world } from './world.ts'

const holder = { owner: 'model-tools', work: 'session-1', position: 'call-1', purpose: 'generate' }
const PICTURE = png(4, 3, 1)

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}

function storeOver(custody: Pick<Custody, 'put'> | undefined) {
  return createModelProductStore<string>(() => custody)
}
const store = (
  over: ReturnType<typeof storeOver>,
  bytes: Uint8Array = PICTURE,
  mediaType = 'image/png',
  tenant = T1,
) =>
  over.store(
    {
      principal: 'someone',
      tenant,
      call: 'mcall_1' as never,
      holder,
      mediaType,
      bytes: once(bytes),
    },
    new AbortController().signal,
  )

describe('the store of products of Model over media', () => {
  it('stores what a generation made for the tenant and holds it for the consumer in one step', async () => {
    const w = world()
    const stored = ok(await store(storeOver(w.media.custody)))
    expect(stored).toMatchObject({
      ref: { mediaType: 'image/png', bytes: String(PICTURE.byteLength) },
      facts: { kind: 'image', widthPixels: 4, heightPixels: 3 },
    })
    expect(await w.holders(T1, stored.ref)).toBe(1)
    expect(await w.media.custody.describe({ tenant: T2, ref: stored.ref })).toEqual({
      failure: { kind: 'invalid-reference' },
    })
  })

  it('the same product stored again is the same object, still held once', async () => {
    const w = world()
    const first = ok(await store(storeOver(w.media.custody)))
    const again = ok(await store(storeOver(w.media.custody)))
    expect(again.ref).toEqual(first.ref)
    expect(await w.holders(T1, first.ref)).toBe(1)
  })

  it('passes on a medium that did not answer, an unknown outcome, and a full store', async () => {
    const missing = storeOver({
      put: async () => fail({ kind: 'unavailable', dependency: 'the medium service' }),
    })
    expect(await store(missing)).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'the medium service' },
    })
    const unknown = storeOver({ put: async () => fail({ kind: 'outcome-unknown' }) })
    expect(await store(unknown)).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'outcome-unknown' },
    })
    const full = storeOver({ put: async () => fail({ kind: 'over-budget' }) })
    expect(await store(full)).toEqual({
      failure: { kind: 'refused', reason: 'storage-budget' },
    })
  })

  it('answers unavailable while media is not there, and says for good what media refused', async () => {
    expect(await store(storeOver(undefined))).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'media-absent' },
    })
    const over = storeOver(world().media.custody)
    expect(await store(over, new Uint8Array([...png(4, 3), ...new Uint8Array(60)]))).toEqual({
      failure: { kind: 'refused', reason: 'too-large' },
    })
    expect(await store(over, PICTURE, 'application/x-unknown-thing')).toEqual({
      failure: { kind: 'refused', reason: 'media-type' },
    })
    expect(await store(over, PICTURE, 'image/jpeg')).toEqual({
      failure: { kind: 'refused', reason: 'media-type' },
    })
  })
})
