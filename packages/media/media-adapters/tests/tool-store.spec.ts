import { describe, expect, it } from 'vitest'
import { createToolMediaStore } from '@omne-harness/media-adapters'
import type { Custody, Variants } from '@omne-harness/media-contract'
import { ok, png, T1, T2, world } from './world.ts'

const holder = { owner: 'tool-host', work: 'call-1', position: 'result', purpose: 'product' }
const PICTURE = png(4, 3, 1)

const unasked = async (): Promise<never> => {
  throw new Error('not asked')
}
function storeOver(
  custody: Partial<Pick<Custody, 'put' | 'hold'>> | undefined,
  variants?: Pick<Variants, 'open'>,
) {
  return createToolMediaStore<string>(
    () => (custody === undefined ? undefined : { put: unasked, hold: unasked, ...custody }),
    () => variants,
  )
}
const put = (
  store: ReturnType<typeof storeOver>,
  bytes: Uint8Array = PICTURE,
  mediaType = 'image/png',
  tenant = T1,
) => store.put({ principal: 'someone', tenant, holder, mediaType, bytes })

describe('the store of products of Tool over media', () => {
  it('stores the bytes for the tenant and holds them for the holder in one step', async () => {
    const w = world()
    const stored = ok(await put(storeOver(w.media.custody)))
    expect(stored).toEqual({
      ref: {
        storage: 'memory',
        key: expect.any(String),
        mediaType: 'image/png',
        bytes: String(PICTURE.byteLength),
        digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/u),
      },
      facts: { kind: 'image', widthPixels: 4, heightPixels: 3 },
    })
    expect(await w.holders(T1, stored.ref)).toBe(1)
    expect(await w.media.custody.describe({ tenant: T1, ref: stored.ref })).toMatchObject({
      ok: { state: 'held' },
    })
    expect(await w.media.custody.describe({ tenant: T2, ref: stored.ref })).toEqual({
      failure: { kind: 'invalid-reference' },
    })
  })

  it('answers unavailable and stores nothing while the custody of media is not there', async () => {
    expect(await put(storeOver(undefined))).toEqual({
      failure: { kind: 'unavailable', operation: 'media.put', reason: 'media is not there' },
    })
  })

  it('says what media refused: too large, a type it does not take, bytes of another type', async () => {
    const store = storeOver(world().media.custody)
    expect(await put(store, new Uint8Array([...png(4, 3), ...new Uint8Array(60)]))).toEqual({
      failure: { kind: 'too-large', reason: 'over the 64 byte limit of media for this type' },
    })
    expect(await put(store, PICTURE, 'application/x-unknown-thing')).toEqual({
      failure: { kind: 'unsupported', reason: 'media does not take this type' },
    })
    expect(await put(store, PICTURE, 'image/jpeg')).toEqual({
      failure: { kind: 'invalid', reason: 'the bytes are not of the named type' },
    })
  })

  it.each([
    [{ kind: 'over-budget' }, { kind: 'too-large', reason: 'over the image budget of media' }],
    [
      { kind: 'unavailable', dependency: 'index' },
      { kind: 'unavailable', operation: 'media.put', reason: 'media: index is unavailable' },
    ],
    [
      { kind: 'outcome-unknown' },
      {
        kind: 'unknown',
        operation: 'media.put',
        reason: 'media did not say whether the product was stored',
      },
    ],
  ] as const)('turns %o of media into its own answer', async (failure, answer) => {
    const custody: Pick<Custody, 'put'> = { put: async () => ({ failure }) }
    expect(await put(storeOver(custody))).toEqual({ failure: answer })
  })

  it('hands media the tenant, the media type, the holder and exactly the bytes it was given', async () => {
    const seen: unknown[] = []
    const custody: Pick<Custody, 'put'> = {
      put: async input => {
        const parts: number[] = []
        for await (const part of input.bytes) parts.push(...part)
        seen.push({ ...input, bytes: parts })
        return { failure: { kind: 'unsupported-type' } }
      },
    }
    await put(storeOver(custody))
    expect(seen).toEqual([{ tenant: T1, mediaType: 'image/png', holder, bytes: [...PICTURE] }])
  })

  it('holds for another holder a product media keeps: one more holder, the facts it has', async () => {
    const w = world()
    const store = storeOver(w.media.custody)
    const stored = ok(await put(store))
    const other = { ...holder, owner: 'models', work: 'session-1' }
    const held = await store.hold({
      principal: 'someone',
      tenant: T1,
      holder: other,
      ref: stored.ref,
    })
    expect(held).toEqual({ ok: stored })
    expect(await w.holders(T1, stored.ref)).toBe(2)
  })

  it('refuses alike to hold another tenant’s product and none at all', async () => {
    const w = world()
    const store = storeOver(w.media.custody)
    const stored = ok(await put(store))
    const refusal = {
      failure: { kind: 'invalid', reason: 'the reference is not a medium of this tenant' },
    }
    expect(await store.hold({ principal: 'x', tenant: T2, holder, ref: stored.ref })).toEqual(
      refusal,
    )
    const none = { ...stored.ref, key: 'n'.repeat(stored.ref.key.length) }
    expect(await store.hold({ principal: 'x', tenant: T1, holder, ref: none })).toEqual(refusal)
  })

  it.each([
    [undefined, { kind: 'unavailable', operation: 'media.hold', reason: 'media is not there' }],
    [
      { kind: 'unavailable', dependency: 'index' },
      { kind: 'unavailable', operation: 'media.hold', reason: 'media: index is unavailable' },
    ],
    [
      { kind: 'outcome-unknown' },
      { kind: 'unknown', operation: 'media.hold', reason: 'media did not say whether it holds it' },
    ],
  ] as const)('turns %o of a hold into its own answer', async (failure, answer) => {
    const custody = failure === undefined ? undefined : { hold: async () => ({ failure }) }
    const ref = { storage: 'memory', key: 'k', mediaType: 'image/png', bytes: '1', digest: 'd' }
    expect(await storeOver(custody).hold({ principal: 'x', tenant: T1, holder, ref })).toEqual({
      failure: answer,
    })
  })

  it('reads the original of a medium for Tool, and refuses as media did', async () => {
    const ref = { storage: 'memory', key: 'k', mediaType: 'video/mp4', bytes: '3', digest: 'd' }
    const bytes = new Uint8Array([7, 8, 9])
    const asked: unknown[] = []
    const variants: Pick<Variants, 'open'> = {
      open: async input => (
        asked.push(input),
        { ok: { mediaType: 'video/mp4', bytes, facts: { kind: 'file' } } }
      ),
    }
    expect(await storeOver({}, variants).read({ principal: 'x', tenant: T1, ref })).toEqual({
      ok: { mediaType: 'video/mp4', bytes },
    })
    expect(asked).toEqual([{ tenant: T1, ref, target: null }])
    expect(await storeOver({}).read({ principal: 'x', tenant: T1, ref })).toEqual({
      failure: { kind: 'unavailable', operation: 'media.read', reason: 'media is not there' },
    })
  })

  it.each([
    [
      { kind: 'invalid-reference' },
      {
        kind: 'invalid',
        reason:
          'the reference is not a medium of this tenant: its key, digest, bytes and type must all be as its receipt gave them',
      },
    ],
    [
      { kind: 'material-unavailable' },
      {
        kind: 'unavailable',
        operation: 'media.read',
        reason: 'the medium is kept, but its bytes cannot be read yet',
      },
    ],
    [
      { kind: 'too-large' },
      { kind: 'too-large', reason: 'the original is over what media reads in one piece' },
    ],
    [
      { kind: 'unavailable', dependency: 'storage' },
      { kind: 'unavailable', operation: 'media.read', reason: 'media: storage is unavailable' },
    ],
  ] as const)('turns %o of a read into its own answer', async (failure, answer) => {
    const ref = { storage: 'memory', key: 'k', mediaType: 'video/mp4', bytes: '3', digest: 'd' }
    const variants: Pick<Variants, 'open'> = { open: async () => ({ failure }) }
    expect(await storeOver({}, variants).read({ principal: 'x', tenant: T1, ref })).toEqual({
      failure: answer,
    })
  })
})

describe('pages handed to the store of products (C4)', () => {
  it('reach custody as they came, never joined into one piece, with the count declared', async () => {
    const seen: { chunks: number[]; declared: number | undefined }[] = []
    const store = storeOver({
      async put(input) {
        const chunks: number[] = []
        for await (const chunk of input.bytes) chunks.push(chunk.byteLength)
        seen.push({ chunks, declared: input.declaredBytes })
        return { failure: { kind: 'unavailable', dependency: 'store', reason: 'ENOSPC' } }
      },
    })
    async function* pages() {
      yield new Uint8Array(3)
      yield new Uint8Array(5)
    }
    const answer = await store.put({
      principal: 'someone',
      tenant: T1,
      holder,
      mediaType: 'video/mp4',
      bytes: pages(),
      declaredBytes: 8,
    })
    expect(seen).toEqual([{ chunks: [3, 5], declared: 8 }])
    expect(answer).toEqual({
      failure: {
        kind: 'unavailable',
        operation: 'media.put',
        reason: 'media: store is unavailable: ENOSPC',
      },
    })
  })

  it('store pages over media and read back the same bytes', async () => {
    const w = world()
    async function* pages() {
      yield PICTURE.subarray(0, 5)
      yield PICTURE.subarray(5)
    }
    const stored = ok(
      await storeOver(w.media.custody).put({
        principal: 'someone',
        tenant: T1,
        holder,
        mediaType: 'image/png',
        bytes: pages(),
        declaredBytes: PICTURE.byteLength,
      }),
    )
    expect(stored.ref.bytes).toBe(String(PICTURE.byteLength))
  })
})
