import { describe, expect, it, vi } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import { originRef, type EnvironmentLease } from '@omne-harness/execution-environment-contract'
import type { ToolMediaProduct, ToolMediaStore } from '@omne-harness/tool-contract/provider'
import { createAuthorEnvironment } from '../../src/author-environment.ts'
import { callId, principalA, tenantA } from '../coordinator-values.ts'

const lease: EnvironmentLease = {
  placement: {
    kind: 'placement',
    binding: { kind: 'host_machine' },
    provider: { name: 'fixture', generation: '1', version: '1' },
    quotaDomain: 'fixture',
    continuity: { kind: 'not_guaranteed' },
    requirement: { allowedBindings: [{ kind: 'host_machine' }], isolation: [], facilities: [] },
  },
  instance: { id: 'instance', generation: '1' },
  continuity: { kind: 'not_guaranteed' },
  facility: () => undefined,
  invalidated: new Promise(() => {}),
  release: async () => ({ kind: 'released' }),
}

const product: ToolMediaProduct = {
  ref: {
    storage: 'media',
    key: 'k'.repeat(64),
    mediaType: 'image/png',
    bytes: '3',
    digest: `sha256:${'d'.repeat(64)}`,
  },
  facts: { kind: 'image', widthPixels: 2, heightPixels: 1 },
}
const png = { mediaType: 'image/png', bytes: new Uint8Array([1, 2, 3]) }

type Store = ToolMediaStore<typeof principalA>
const unasked = async (): Promise<never> => {
  throw new Error('not asked')
}
const storeOf = (parts: Partial<Store>): Store => ({
  put: unasked,
  hold: unasked,
  read: unasked,
  ...parts,
})

function environment(media: () => Store | undefined, call = 'call') {
  return createAuthorEnvironment({
    access: { principal: principalA, tenant: tenantA, call: callId(call) },
    origin: originRef('original'),
    lease,
    naming: { name: vi.fn() },
    facts: { system: 'fixture', release: '1', architecture: 'fixture', facilities: [] },
    media,
  })
}

describe('the author hands a product over through the environment (TL-60)', () => {
  it('stores it for the tenant of the call and holds it for this call, whatever the author passes', async () => {
    const put = vi.fn<Store['put']>(async () => succeed(product))
    const value = environment(() => storeOf({ put }))
    const sneaky = { ...png, holder: { owner: 'x', work: 'y', position: 'z', purpose: 'w' } }
    expect(await value.media.put(sneaky)).toEqual({ ok: product })
    expect(put.mock.calls).toEqual([
      [
        {
          principal: principalA,
          tenant: tenantA,
          holder: {
            owner: '@omne-harness/tool-host-local/products',
            work: 'call',
            position: 'result',
            purpose: 'product',
          },
          mediaType: 'image/png',
          bytes: png.bytes,
        },
      ],
    ])
    await environment(() => storeOf({ put }), 'other-call').media.put(png)
    expect(put.mock.calls[1]?.[0].holder.work).toBe('other-call')
  })

  it('passes pages and their declared count to the provider as they are', async () => {
    const put = vi.fn<Store['put']>(async () => succeed(product))
    async function* pages() {
      yield png.bytes
    }
    const bytes = pages()
    await environment(() => storeOf({ put })).media.put({
      mediaType: 'video/mp4',
      bytes,
      declaredBytes: png.bytes.byteLength,
    })
    expect(put.mock.calls[0]?.[0]).toMatchObject({
      mediaType: 'video/mp4',
      declaredBytes: png.bytes.byteLength,
    })
    expect(put.mock.calls[0]?.[0].bytes).toBe(bytes)
  })

  it('takes the provider anew at each put: absent answers unavailable and stores nothing', async () => {
    const put = vi.fn<Store['put']>(async () => succeed(product))
    let current: Store | undefined
    const value = environment(() => current)
    expect(await value.media.put(png)).toEqual({
      failure: {
        kind: 'unavailable',
        operation: 'media.put',
        reason: 'no provider stores products on this host',
      },
    })
    current = storeOf({ put })
    expect(await value.media.put(png)).toEqual({ ok: product })
    current = undefined
    expect(await value.media.put(png)).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(put).toHaveBeenCalledTimes(1)
  })

  it('gives the provider’s refusal back as it is', async () => {
    const refusal = { kind: 'too-large', reason: 'over the image budget' } as const
    const value = environment(() => storeOf({ put: async () => fail(refusal) }))
    expect(await value.media.put(png)).toEqual({ failure: refusal })
  })

  it('answers unknown when the provider throws: the product may or may not be stored', async () => {
    const value = environment(() =>
      storeOf({
        put: async () => {
          throw new Error('connection lost')
        },
      }),
    )
    expect(await value.media.put(png)).toEqual({
      failure: { kind: 'unknown', operation: 'media.put', reason: 'the store did not answer' },
    })
  })

  it('holds a product another owner stored for this call, in the tenant of the call', async () => {
    const hold = vi.fn<Store['hold']>(async () => succeed(product))
    const value = environment(() => storeOf({ hold }))
    expect(await value.media.hold({ ref: product.ref })).toEqual({ ok: product })
    expect(hold.mock.calls).toEqual([
      [
        {
          principal: principalA,
          tenant: tenantA,
          holder: {
            owner: '@omne-harness/tool-host-local/products',
            work: 'call',
            position: 'result',
            purpose: 'product',
          },
          ref: product.ref,
        },
      ],
    ])
  })

  it('answers a hold with no provider unavailable, a refusal as it is, a throw unknown', async () => {
    expect(await environment(() => undefined).media.hold({ ref: product.ref })).toEqual({
      failure: {
        kind: 'unavailable',
        operation: 'media.hold',
        reason: 'no provider stores products on this host',
      },
    })
    const refusal = {
      kind: 'invalid',
      reason: 'the reference is not a medium of this tenant',
    } as const
    const refusing = environment(() => storeOf({ hold: async () => fail(refusal) }))
    expect(await refusing.media.hold({ ref: product.ref })).toEqual({ failure: refusal })
    const throwing = environment(() => storeOf({}))
    expect(await throwing.media.hold({ ref: product.ref })).toEqual({
      failure: { kind: 'unknown', operation: 'media.hold', reason: 'the store did not answer' },
    })
  })
  it('reads the original of a reference in the tenant of the call, and gives the bytes back as they are', async () => {
    const read = vi.fn<Store['read']>(async () => succeed(png))
    const value = environment(() => storeOf({ read }))
    expect(await value.media.read({ ref: product.ref })).toEqual({ ok: png })
    expect(read.mock.calls).toEqual([
      [{ principal: principalA, tenant: tenantA, ref: product.ref }],
    ])
  })

  it('answers a read with no provider unavailable, a refusal as it is, a throw unavailable: nothing was changed', async () => {
    expect(await environment(() => undefined).media.read({ ref: product.ref })).toEqual({
      failure: {
        kind: 'unavailable',
        operation: 'media.read',
        reason: 'no provider keeps media on this host',
      },
    })
    const refusal = {
      kind: 'invalid',
      reason: 'the reference is not a medium of this tenant',
    } as const
    const refusing = environment(() => storeOf({ read: async () => fail(refusal) }))
    expect(await refusing.media.read({ ref: product.ref })).toEqual({ failure: refusal })
    const throwing = environment(() => storeOf({}))
    expect(await throwing.media.read({ ref: product.ref })).toEqual({
      failure: { kind: 'unavailable', operation: 'media.read', reason: 'media did not answer' },
    })
  })
})

describe('the reader of a call is made over the products of that call', () => {
  const reader = { describe: unasked, read: unasked }

  it('is in the environment when the host has a way to read, made from the environment own sink', () => {
    const made = vi.fn(() => reader)
    const value = createAuthorEnvironment({
      access: { principal: principalA, tenant: tenantA, call: callId('call') },
      origin: originRef('original'),
      lease,
      naming: { name: vi.fn() },
      facts: { system: 'fixture', release: '1', architecture: 'fixture', facilities: [] },
      media: () => storeOf({}),
      reader: made,
    })
    expect(value.reader).toBe(reader)
    expect(made.mock.calls).toEqual([[value.media]])
  })

  it('is absent when the host reads no video', () => {
    expect(environment(() => storeOf({}))).not.toHaveProperty('reader')
  })
})
