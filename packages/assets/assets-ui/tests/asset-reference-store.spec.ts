import { readTenantText } from '@omne-harness/public-contract'
import type { AssetsProtocol } from '@omne-harness/assets-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { describe, expect, it, vi } from 'vitest'
import { AssetReferencesStore } from '../src/model/asset-reference-store.ts'

const tenant = readTenantText(
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}',
)!

const row = (name: string) => ({
  category: 'web-search',
  name,
  holding: name,
  version: '1',
  selection: 'follow',
  enabled: true,
  origin: 'official',
  summary: null,
})
const answer = (names: string[], next: string | null = null) => ({
  outcome: 'succeeded',
  body: { items: names.map(row), next, completeness: 'complete' },
})
const storeFor = (read: ReturnType<typeof vi.fn>) =>
  new AssetReferencesStore(
    { 'list-assets': read } as unknown as ClientOf<AssetsProtocol>,
    tenant,
    'web-search',
  )

describe('search configuration snapshot', () => {
  it('reads every page for the acting tenant', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(answer(['Exa'], 'next'))
      .mockResolvedValueOnce(answer(['A', 'B']))
    const store = storeFor(read)
    await store.read()
    expect(store.getSnapshot().items.map(item => item.name)).toEqual(['Exa', 'A', 'B'])
    expect(read.mock.calls.map(([body]) => body)).toEqual([
      { tenant, category: 'web-search', after: null, limit: 100 },
      { tenant, category: 'web-search', after: 'next', limit: 100 },
    ])
  })
  it('keeps the successful snapshot when a refresh is partial or fails', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(answer(['Exa', 'A']))
      .mockResolvedValueOnce({
        outcome: 'succeeded',
        body: { items: [], next: null, completeness: 'partial' },
      })
      .mockRejectedValueOnce(new Error('offline'))
    const store = storeFor(read)
    await store.read()
    await store.read()
    expect(store.getSnapshot()).toMatchObject({
      state: 'stale',
      items: [{ name: 'Exa' }, { name: 'A' }],
    })
    await store.read()
    expect(store.getSnapshot().items).toHaveLength(2)
  })
  it('coalesces changes during a read into a complete reread', async () => {
    let resolve: ((value: unknown) => void) | undefined
    const read = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise(done => {
            resolve = done
          }),
      )
      .mockResolvedValue(answer(['Exa', 'B']))
    const store = storeFor(read)
    const first = store.read()
    await store.read()
    resolve?.(answer(['Exa']))
    await first
    await vi.waitFor(() => expect(store.getSnapshot().items).toHaveLength(2))
    expect(read).toHaveBeenCalledTimes(2)
  })
  it('rereads on reconnect even when the new stream sends no change frame', async () => {
    vi.useFakeTimers()
    const read = vi.fn().mockResolvedValue(answer(['Exa']))
    const observe = vi
      .fn()
      .mockImplementationOnce(async function* () {
        yield undefined
      })
      .mockImplementation((_body: unknown, { signal }: { signal: AbortSignal }) =>
        (async function* () {
          await new Promise<void>(resolve =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          )
          yield undefined
        })(),
      )
    const store = new AssetReferencesStore(
      {
        'list-assets': read,
        observe: { 'observe-assets': observe },
      } as unknown as ClientOf<AssetsProtocol>,
      tenant,
      'web-search',
    )
    try {
      store.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(store.getSnapshot().items.map(item => item.name)).toEqual(['Exa'])
      read.mockResolvedValue(answer(['Exa', 'B']))
      await vi.advanceTimersByTimeAsync(1000)
      expect(observe).toHaveBeenCalledTimes(2)
      expect(store.getSnapshot().items.map(item => item.name)).toEqual(['Exa', 'B'])
    } finally {
      store.stop()
      vi.useRealTimers()
    }
  })
})
