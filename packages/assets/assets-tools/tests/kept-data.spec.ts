// What a plugin keeps as data: show tells how much, clear-data deletes it, only for the category whose extensions keep data.
import { describe, expect, it } from 'vitest'
import { NOTE, bound, world, type World } from './world.ts'

const PLUGIN = {
  ...NOTE,
  contract: { ...NOTE.contract, category: 'plugin' },
  point: 'plugin.plugins',
}

async function holdingPlugin(over: Partial<World> = {}) {
  const w = world(over)
  w.categories.contribute(PLUGIN)
  const s = bound(w)
  await s.text('publish', {
    id: 'make-keeper',
    category: 'plugin',
    name: 'keeper',
    data: { text: 'k' },
  })
  return { w, s }
}

describe('show of a plugin', () => {
  it('tells how many keys it keeps, how large, and when it last wrote', async () => {
    const { w, s } = await holdingPlugin()
    w.kept.amounts.set('keeper', { entries: 3, bytes: 2048, updated: Date.UTC(2026, 10, 28, 9) })
    expect(await s.text('show', { category: 'plugin', name: 'keeper' })).toContain(
      'data: 3 keys, 2.0 KiB, last written 2026-11-28T09:00:00.000Z',
    )
  })

  it('says it keeps nothing, or that its data cannot be read now; another category says nothing of data', async () => {
    const { w, s } = await holdingPlugin()
    expect(await s.text('show', { category: 'plugin', name: 'keeper' })).toContain(
      'data: keeps nothing',
    )
    w.kept.amounts.set('keeper', 'unavailable')
    expect(await s.text('show', { category: 'plugin', name: 'keeper' })).toContain(
      'data: cannot be read now',
    )
    w.kept.face = 'absent'
    expect(await s.text('show', { category: 'plugin', name: 'keeper' })).toContain(
      'data: cannot be read now',
    )
    await s.text('publish', { id: 'make-n', category: 'note', name: 'n', data: { text: 'n' } })
    expect(await s.text('show', { category: 'note', name: 'n' })).not.toContain('data:')
  })
})

describe('clear-data', () => {
  it('deletes what a plugin keeps, held or not, and says how many keys went', async () => {
    const { w, s } = await holdingPlugin()
    w.kept.amounts.set('gone', { entries: 4, bytes: 10, updated: 1 })
    expect(await s.text('clear-data', { category: 'plugin', name: 'gone' })).toBe(
      [
        'done OmneExtensions clear-data',
        'cleared: 4 keys that gone kept in this tenant are gone; it starts again with nothing kept',
        'tree rev 7c1f.41',
      ].join('\n'),
    )
    expect(w.kept.cleared).toEqual(['gone'])
  })

  it('is invalid for a category whose extensions keep no data, and asks the data nothing', async () => {
    const { w, s } = await holdingPlugin()
    expect(await s.failure('clear-data', { category: 'note', name: 'n' })).toEqual({
      kind: 'invalid',
      reason: 'clear-data is only for the category plugin; note keeps no data of its own',
    })
    expect(w.kept.cleared).toEqual([])
  })

  it.each([
    ['unavailable', 'unavailable'],
    ['unknown', 'unknown'],
    ['throws', 'unknown'],
  ] as const)('a clear that ends %s answers %s, never done', async (clear, kind) => {
    const { w, s } = await holdingPlugin()
    w.kept.clear = clear
    expect(await s.failure('clear-data', { category: 'plugin', name: 'keeper' })).toMatchObject({
      kind,
    })
  })

  it('without the data of the plugins it is unavailable', async () => {
    const { w, s } = await holdingPlugin()
    w.kept.face = 'absent'
    expect(await s.failure('clear-data', { category: 'plugin', name: 'keeper' })).toMatchObject({
      kind: 'unavailable',
    })
  })
})
