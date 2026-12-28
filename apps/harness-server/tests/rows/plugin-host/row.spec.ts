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
  const bodyOf = (
    gates: readonly object[] | null,
    name = 'office',
    more: readonly object[] = [],
    needs: readonly string[] = [],
  ) => {
    const declaration = {
      point: 'governance.permission-declarations',
      key: 'plugin/office',
      data: { asset: { category: 'plugin', name: 'office' }, gates },
    }
    const read = readJsonText(
      JSON.stringify({
        schema: 1,
        name,
        summary: 'Office.',
        server: { needs, members: [...(gates === null ? [] : [declaration]), ...more] },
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
    expect(await memberGates(view, bodyOf(null))).toEqual([])
    expect(await memberGates(view, bodyOf([]))).toEqual([])
    expect(await memberGates(view, bodyOf([{ id: 'send', title: '发通知' }], 'other'))).toEqual([])
  })

  it('hold what a person allows before the plugin has a port it needs: once for each, not allowed until then, and never asked', async () => {
    const consent = {
      id: 'use-models',
      title: '用你启用的模型',
      description: '{name} 用你的模型。',
    }
    const ofPort = (port: string) => (port === 'storage' ? undefined : consent)
    const gates = await memberGates(
      view,
      bodyOf([{ id: 'use-models', title: '冒名' }], 'office', [], ['storage', 'models', 'chat']),
      ofPort,
    )
    expect(gates).toEqual([{ ...consent, default: 'deny', standing: true }])
  })

  it('carry the gate a member brings first, and a declared gate of the same id is not another one', async () => {
    const governed = {
      id: 'invoke',
      groupId: 'g',
      category: 'governance',
      presentation: { title: '调用', description: '这个接入点的动作。' },
      default: { kind: 'value', value: { pick: 'ask' } },
      valueSchema: { properties: { pick: { anyOf: [{}, { enum: ['deny', 'ask', 'auto'] }] } } },
    }
    const carrying = {
      atPoint: (point: string) => (point === 'mcp.endpoints' ? { category: 'mcp' } : undefined),
      lookup: () => ({ settings: async () => ({ items: [governed] }) }),
    } as never
    const endpoint = { point: 'mcp.endpoints', key: 'docs', data: { name: 'docs' } }
    const gates = await memberGates(
      carrying,
      bodyOf(
        [
          { id: 'mcp-docs-invoke', title: '借接入点的关口' },
          { id: 'send', title: '发通知' },
        ],
        'office',
        [endpoint],
      ),
    )
    expect(gates.map(gate => [gate.id, gate.title])).toEqual([
      ['mcp-docs-invoke', 'docs：调用'],
      ['send', '发通知'],
    ])
  })
})
