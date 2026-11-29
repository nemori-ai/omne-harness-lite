import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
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
    const remove = await putAs(root, 'lends', [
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
    await plain()
  })
})
