import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { declare } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  declarationTarget,
  permissionDeclarationsContract,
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

it("reads a plugin's declaration for its own capability as its tenant's, and not one that is malformed or for another capability", async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  root.dynamis.put([declare(permissionDeclarationsContract)])
  const copied = JSON.parse(permissionDeclarationsContract.example ?? '{}') as {
    key: string
    id: string
    data: { asset: { name: string }; holdingRef: string }
  }
  const other = { ...copied.data, asset: { category: 'plugin', name: 'other' } }
  const putting: [string, string, unknown][] = [
    [copied.key, copied.id, copied.data],
    ['plugin/other', copied.id, other],
    [copied.key, 'broken', { ...copied.data, holdingRef: 'broken', governance: {} }],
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
  expect(registeredPermissionDeclarations(root, 't1')).toEqual([
    { ...copied.data, definition: null, tenantRef: 't1' },
  ])
  expect(registeredPermissionDeclarations(root, 't2')).toEqual([])
})
