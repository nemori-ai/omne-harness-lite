import { readJsonText } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import { rowDeclarationOf } from '../../../src/row.ts'
import { memberGates, pluginHostRow } from '../../../src/rows/plugin-host/index.ts'
import { rowManifests } from '../../../src/s0/stubs.ts'

describe('the plugin-host row', () => {
  it('declares the manifest of the stub table', () => {
    const declared = rowDeclarationOf(pluginHostRow)
    expect(declared).toMatchObject({
      row: 'plugin-host',
      implementation: 'real',
      lifecycle: { kind: 'none' },
      manifest: { provides: [], injects: ['assetCategories'] },
    })
    const stub = rowManifests.get(declared!.row)
    expect(stub?.provides).toEqual([])
    expect(stub?.injects).toEqual(['s0.assetCategories'])
  })
})

describe('the gates a plugin has beyond invoke', () => {
  const view = { atPoint: () => undefined, lookup: () => undefined } as never
  const bodyOf = (gates: readonly object[], name = 'office') => {
    const read = readJsonText(
      JSON.stringify({
        schema: 1,
        name,
        summary: 'Office.',
        server: {
          members: [
            {
              point: 'governance.permission-declarations',
              key: 'plugin/office',
              data: { asset: { category: 'plugin', name: 'office' }, gates },
            },
          ],
        },
      }),
      {
        maxBytes: 65_536,
        maxDepth: 16,
        maxItems: 256,
        maxMembers: 256,
        maxStringLength: 4096,
        maxNumberLength: 32,
      },
    )
    if (read.kind !== 'ok') throw new Error('not JSON')
    return read.value
  }

  it("are the gates its manifest declares for its tools, asked by default, with the declaration's title and words", async () => {
    const gates = await memberGates(
      view,
      bodyOf([
        { id: 'invoke' },
        { id: 'send', title: '发通知', description: '每次发通知之前问你。', default: 'auto' },
        { id: 'share', title: '分享' },
        { id: 'Bad', title: 'x' },
      ]),
    )
    expect(gates).toEqual([
      { id: 'send', title: '发通知', description: '每次发通知之前问你。', default: 'ask' },
      {
        id: 'share',
        title: '分享',
        description: '{name} 里点名「分享」的工具都按这一项放行。',
        default: 'ask',
      },
    ])
  })

  it('are none for a manifest that declares nothing, or declares for another plugin', async () => {
    expect(await memberGates(view, bodyOf([]))).toEqual([])
    expect(await memberGates(view, bodyOf([{ id: 'send', title: '发通知' }], 'other'))).toEqual([])
  })
})
