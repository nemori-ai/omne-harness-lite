import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { declare } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { misfit, type Shape } from '@omne-harness/shape'
import { GUEST_TOOL_GATES } from '@omne-harness/tool-host-local'
import {
  declarationTarget,
  declaredToolGates,
  permissionDeclarationsContract,
  pluginItemFault,
  registeredPermissionDeclarations,
  registerPermissionDeclaration,
  releasedDeclaration,
} from '../../src/entry/permission-declarations.ts'

it('a released tool declares its permission under its preinstalled settings target, per tenant', () => {
  const asset = {
    name: 'Shell',
    adoption: { owner: 'tool', name: 'Shell', revision: '1', digest: 'd' },
  }
  const governance = { declaration: { enforcementBindings: [] }, interpretations: [] }
  const declaration = releasedDeclaration({ asset, governance } as never)
  expect(declaration).toEqual({
    asset: { category: 'tool', name: 'Shell' },
    definition: asset.adoption,
    governance,
    holdingRef: 'harness.preinstalled.tool.Shell',
    tenantRef: null,
  })
  expect(declarationTarget(declaration, 'tenant-1')).toEqual({
    kind: 'asset',
    scopeRef: 'tenant-1',
    holdingRef: 'harness.preinstalled.tool.Shell',
  })
})

const held = (tenantRef: string, holdingRef: string, gates = 'one') =>
  ({
    asset: { category: 'mcp', name: 'shop' },
    definition: null,
    governance: { declaration: { gates }, interpretations: [] },
    holdingRef,
    tenantRef,
  }) as never

it("a held capability's declaration is read for its tenant alone, and leaves when taken back", async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  root.dynamis.put([declare(permissionDeclarationsContract)])
  const takeBack = registerPermissionDeclaration(root, held('t1', 'h1'))
  expect(registeredPermissionDeclarations(root, 't1')).toEqual([held('t1', 'h1')])
  expect(registeredPermissionDeclarations(root, 't2')).toEqual([])
  takeBack()
  expect(registeredPermissionDeclarations(root, 't1')).toEqual([])
})

it('two declarations of one holding that differ give it none until one leaves', async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  root.dynamis.put([declare(permissionDeclarationsContract)])
  const declaring = (name: string, declaration: never) =>
    root.plugin({
      name,
      inject: ['dynamis'],
      apply: (ctx: Context) =>
        void ctx.effect(() => registerPermissionDeclaration(ctx, declaration)),
    })
  const first = await declaring('first', held('t1', 'h1'))
  await declaring('second', held('t1', 'h1', 'two'))
  expect(registeredPermissionDeclarations(root, 't1')).toEqual([])
  await first.dispose()
  expect(registeredPermissionDeclarations(root, 't1')).toEqual([held('t1', 'h1', 'two')])
})

const OWN = 'a plugin declares for its own tools alone: plugin/<its name>'
const RULES =
  'each gate is { id, title, description?, ceiling? }: an id of lower case letters, digits and -, at most 48, once in the item; invoke is always there under its own title, and takes a ceiling alone'
const copied = JSON.parse(permissionDeclarationsContract.example ?? '{}') as {
  key: string
  id: string
  data: { asset: { category: string; name: string }; gates: unknown[] }
}
const share = { id: 'share', title: '分享笔记' }

it.each<[string, string, unknown, string | null]>([
  ['the member to copy, in a plugin named notes', copied.key, copied.data, null],
  [
    'a default it writes, which is not read',
    copied.key,
    {
      ...copied.data,
      gates: [
        { id: 'invoke', default: 'auto' },
        { ...share, default: 'auto' },
      ],
    },
    null,
  ],
  ['invoke left out', copied.key, { ...copied.data, gates: [share] }, null],
  ['no gates', copied.key, { asset: copied.data.asset }, null],
  [
    'another plugin',
    'plugin/other',
    { ...copied.data, asset: { category: 'plugin', name: 'other' } },
    OWN,
  ],
  [
    'a tool of the release',
    'tool/Shell',
    { ...copied.data, asset: { category: 'tool', name: 'Shell' } },
    OWN,
  ],
  ['its asset under another key', 'plugin/other', copied.data, OWN],
  ['no asset', copied.key, { gates: copied.data.gates }, OWN],
  [
    'a gate with no title',
    copied.key,
    { ...copied.data, gates: [{ id: 'write' }] },
    `write: it has no title of one line (${RULES})`,
  ],
  [
    'a gate twice, and one whose id is not a gate id',
    copied.key,
    { ...copied.data, gates: [share, share, { id: 'Share!', title: 'x' }, 'send'] },
    `share: it is there twice; Share!: its id is not a gate id; gates[3]: its id is not a gate id (${RULES})`,
  ],
  [
    'a description of two lines',
    copied.key,
    { ...copied.data, gates: [{ ...share, description: 'one\ntwo' }] },
    `share: its description is not one line (${RULES})`,
  ],
  [
    'a title of spaces',
    copied.key,
    { ...copied.data, gates: [{ id: 'share', title: '   ' }] },
    `share: it has no title of one line (${RULES})`,
  ],
  [
    'a long title and description, each of one line',
    copied.key,
    {
      ...copied.data,
      gates: [{ id: 'share', title: '分'.repeat(500), description: 'x'.repeat(500) }],
    },
    null,
  ],
])("a plugin notes's item: %s", (_case, key, item, fault) => {
  expect(pluginItemFault(key, item, 'notes')).toBe(fault)
})

it('the gates a plugin declares for its tools are the right ones of its own item, as written, in order', () => {
  const placed = [
    { key: 'plugin/other', data: { asset: { category: 'plugin', name: 'other' }, gates: [share] } },
    {
      key: copied.key,
      data: {
        ...copied.data,
        gates: [
          { id: 'invoke', title: 'its own is the host’s' },
          { id: 'invoke', ceiling: 'ask' },
          { id: 'send', title: '发通知', description: '每次发之前。', default: 'auto' },
          share,
          share,
          { id: 'pay', title: '付款', ceiling: 'ask' },
          { id: 'wide', title: '放宽', ceiling: 'auto' },
          { id: 'bad id', title: 'x' },
        ],
      },
    },
  ]
  expect(declaredToolGates('notes', placed)).toEqual([
    {
      id: 'invoke',
      title: GUEST_TOOL_GATES.gates[0]?.title,
      description: GUEST_TOOL_GATES.gates[0]?.description,
      ceiling: 'ask',
    },
    { id: 'send', title: '发通知', description: '每次发之前。' },
    share,
    { id: 'pay', title: '付款', ceiling: 'ask' },
  ])
  expect(declaredToolGates('other', placed)).toEqual([share])
  expect(declaredToolGates('third', placed)).toEqual([])
})

it('the member to copy declares the one gate it shows beside invoke', () => {
  expect(declaredToolGates('notes', [{ key: copied.key, data: copied.data }])).toEqual([
    { id: 'share', title: '分享笔记', description: '每次把笔记发给别人之前。' },
  ])
})

it('a default a plugin writes for a gate fits the point and is not read', () => {
  const shape = permissionDeclarationsContract.item.shape as Shape
  const data = {
    ...copied.data,
    gates: [
      { id: 'invoke', default: 'auto' },
      { ...share, default: 'allow' },
    ],
  }
  expect(misfit(shape, data)).toBeNull()
  expect(declaredToolGates('notes', [{ key: copied.key, data }])).toEqual([share])
})

it("adds no declaration for an item a plugin put, right or wrong: its tools keep the one the category's template gives", async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  root.dynamis.put([declare(permissionDeclarationsContract)])
  const governed = {
    asset: copied.data.asset,
    definition: null,
    governance: { declaration: { gates: 'one' }, interpretations: [] },
    holdingRef: 'asset-notes',
    tenantRef: 't1',
  } as never
  registerPermissionDeclaration(root, governed)
  const putting: [string, string, unknown][] = [
    [copied.key, copied.id, copied.data],
    [copied.key, 'more', { ...copied.data, gates: [{ id: 'write' }, share] }],
    ['plugin/other', copied.id, { ...copied.data, asset: { category: 'plugin', name: 'other' } }],
    ['mcp/shop', 'h1', held('t1', 'h1')],
  ]
  await root.plugin({
    name: `plugin:${copied.data.asset.name}`,
    inject: ['dynamis'],
    apply: (ctx: Context) =>
      void ctx.dynamis.put(by =>
        putting.map(([key, id, item]) => {
          const at = { point: permissionDeclarationsContract.name, key, id, rank: 0, item }
          return { ...at, scope: ['tenant', 't1'], digest: `${key}#${id}@${by.fiber}` }
        }),
      ),
  })
  expect(registeredPermissionDeclarations(root, 't1')).toEqual([governed])
  expect(registeredPermissionDeclarations(root, 't2')).toEqual([])
})
