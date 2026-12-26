import { describe, expect, it, vi } from 'vitest'
import { keptPlace, nameOf, PlaceMemory, placeKey, startOf } from '../src/model/place-memory.ts'

const TENANT = 'tenant'
const shop = { kind: 'workspace', workspace: 'wsp_shop', instance: 'wsi_shop' } as const
const paper = { kind: 'drb', drb: 'drb_1' } as const

function device(written: Record<string, string> = {}) {
  const texts = {
    read: (tenant: string) => written[tenant] ?? null,
    write: vi.fn((tenant: string, text: string) => void (written[tenant] = text)),
  }
  return { texts, written }
}

describe('the places a person used last on this device', () => {
  it('keeps the last one and those before it for each tenant, and another page of the device reads them', () => {
    const { texts } = device()
    const memory = new PlaceMemory(texts)
    expect(memory.read(TENANT)).toEqual({ last: null, recent: [] })
    memory.use(TENANT, keptPlace(shop, 'shop'), shop)
    memory.use(TENANT, keptPlace(paper, '写论文'), paper)
    memory.use(TENANT, keptPlace(shop, 'shop'), shop)
    const kept = new PlaceMemory(texts).read(TENANT)
    expect(kept.recent).toEqual([placeKey(shop), placeKey(paper)])
    expect(kept.last && [startOf(kept.last), nameOf(kept.last)]).toEqual([
      { resource: shop, resourceName: 'shop' },
      'shop',
    ])
    expect(new PlaceMemory(texts).read('another')).toEqual({ last: null, recent: [] })
  })

  it('working without a workspace is the last choice too, and is no place used', () => {
    const { texts } = device()
    const memory = new PlaceMemory(texts)
    memory.use(TENANT, keptPlace(shop, 'shop'), shop)
    memory.use(TENANT, keptPlace(null, '不选工作区'), null)
    const { last, recent } = new PlaceMemory(texts).read(TENANT)
    expect(last && [startOf(last), nameOf(last)]).toEqual([{}, null])
    expect(recent).toEqual([placeKey(shop)])
  })

  it('forgets the oldest of many', () => {
    const memory = new PlaceMemory()
    for (let each = 0; each < 12; each += 1) {
      const drb = { kind: 'drb', drb: `drb_${String(each)}` } as const
      memory.use(TENANT, keptPlace(drb, String(each)), drb)
    }
    expect(memory.read(TENANT).recent).toHaveLength(8)
    expect(memory.read(TENANT).recent[0]).toBe(placeKey({ kind: 'drb', drb: 'drb_11' }))
  })

  it.each([
    ['no JSON', '{'],
    ['another shape', '[]'],
    ['a place of a kind not known', '{"last":{"kind":"odd"},"recent":[]}'],
    [
      'a workspace without its instance',
      '{"last":{"kind":"workspaces","workspaces":[{"workspace":"w","name":"n"}]}}',
    ],
    ['no workspace at all', '{"last":{"kind":"workspaces","workspaces":[]}}'],
  ])('what it cannot read is no place: %s', (_name, text) => {
    const { texts } = device({ [TENANT]: text })
    expect(new PlaceMemory(texts).read(TENANT)).toEqual({ last: null, recent: [] })
  })

  it('tells those who listen', () => {
    const memory = new PlaceMemory()
    const heard = vi.fn()
    const stop = memory.subscribe(TENANT, heard)
    memory.use(TENANT, keptPlace(shop, 'shop'), shop)
    stop()
    memory.use(TENANT, keptPlace(paper, '写论文'), paper)
    expect(heard).toHaveBeenCalledTimes(1)
  })
})
