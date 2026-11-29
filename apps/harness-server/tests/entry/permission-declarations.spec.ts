import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { declare } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  declarationTarget,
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
const FIXED = 'the gates of the category plugin are fixed: invoke'
const copied = JSON.parse(permissionDeclarationsContract.example ?? '{}') as {
  key: string
  id: string
  data: { asset: { category: string; name: string }; gates: unknown[] }
}

it.each<[string, string, unknown, string | null]>([
  ['the member to copy, in a plugin named notes', copied.key, copied.data, null],
  [
    'a default it writes, which is not read',
    copied.key,
    { ...copied.data, gates: [{ id: 'invoke', default: 'auto' }] },
    null,
  ],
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
  ['a gate of its own', copied.key, { ...copied.data, gates: [{ id: 'write' }] }, FIXED],
  [
    'a gate more',
    copied.key,
    { ...copied.data, gates: [{ id: 'invoke' }, { id: 'write' }] },
    FIXED,
  ],
  ['no gates', copied.key, { asset: copied.data.asset }, FIXED],
])("a plugin notes's item: %s", (_case, key, item, fault) => {
  expect(pluginItemFault(key, item, 'notes')).toBe(fault)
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
    [copied.key, 'more', { ...copied.data, gates: [{ id: 'write' }] }],
    ['plugin/other', copied.id, { ...copied.data, asset: { category: 'plugin', name: 'other' } }],
    ['mcp/shop', 'h1', held('t1', 'h1')],
  ]
  await root.plugin({
    name: `plugin:${copied.data.asset.name}@v1`,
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
