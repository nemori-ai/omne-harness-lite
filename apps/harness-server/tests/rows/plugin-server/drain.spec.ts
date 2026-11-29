import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import type { Registry } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { putAs } from '../../../src/rows/plugin-server/index.ts'

const entry = (key: string, item: object) => ({
  point: 'probe.items',
  key,
  id: '',
  scope: ['tenant', 't1'],
  rank: 0,
  digest: key,
  item,
})

describe('the entries of a plugin leave', () => {
  it('once each item that closes has settled what it lent; an item that does not close holds nothing back', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    let release = () => {}
    const settled = new Promise<void>(resolve => {
      release = resolve
    })
    const order: string[] = []
    const { dispose: remove } = await putAs(root, 'lends', [
      entry('engine', {
        close: async () => {
          order.push('closing')
          await settled
          order.push('closed')
        },
      }),
      entry('plain', {}),
    ])
    const gone = Promise.resolve(remove()).then(() => order.push('gone'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(order).toEqual(['closing'])
    release()
    await gone
    expect(order).toEqual(['closing', 'closed', 'gone'])

    const plain = await putAs(root, 'plain', [entry('other', {})])
    await plain.dispose()
  })
})

describe('a new version of a plugin', () => {
  it('takes the place of the old one in one step: at no change of the registry both versions are placed', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    const versions = (registry: Registry) =>
      registry.placed
        .filter(placed => placed.point === 'probe.items')
        .map(placed => (placed.item as { v: string }).v)
    const seen: string[][] = []
    root.on('dynamis-cordis/changed', (registry: Registry) => void seen.push(versions(registry)))
    const first = await putAs(root, 'plugin:probe', [entry('a', { v: 'one' })])
    const second = await putAs(root, 'plugin:probe', [entry('a', { v: 'two' })], first.fiber)
    await first.dispose()
    const from = seen.findIndex(each => each.length > 0)
    expect(from).toBeGreaterThanOrEqual(0)
    // From the first version on: never both versions, never a gap.
    expect(seen.slice(from).filter(each => each.length !== 1)).toEqual([])
    expect(seen.at(-1)).toEqual(['two'])
    await second.dispose()
  })
})
