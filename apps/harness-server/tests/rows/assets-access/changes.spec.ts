import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { declare } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { AssetChangeListener } from '@omne-harness/assets-cordis-contract/cordis'
import {
  permissionDeclarationsContract,
  registerPermissionDeclaration,
} from '../../../src/entry/permission-declarations.ts'
import { settingsChanges } from '../../../src/rows/assets-access/changes.ts'

const held = (tenantRef: string, holdingRef: string) =>
  ({
    asset: { category: 'plugin', name: 'tool-kit' },
    definition: null,
    governance: { declaration: { gates: 'invoke' }, interpretations: [] },
    holdingRef,
    tenantRef,
  }) as never

async function world() {
  const root = new Context()
  await root.plugin(DynamisService)
  root.dynamis.put([declare(permissionDeclarationsContract)])
  const assets: AssetChangeListener[] = []
  const settings = new Map<string, Set<() => void>>()
  const changes = (tenant: string, listener: () => void) => {
    const own = settings.get(tenant) ?? new Set()
    settings.set(tenant, own.add(listener))
    return () => void own.delete(listener)
  }
  const port = settingsChanges(
    root,
    {
      subscribe(_tenant, listener) {
        assets.push(listener)
        return () => assets.splice(assets.indexOf(listener), 1)
      },
    },
    () => changes,
  )
  const settingChanged = (tenant: string) => settings.get(tenant)?.forEach(listener => listener())
  const told = { t1: 0, t2: 0 }
  const listen = (tenant: 't1' | 't2') =>
    port.subscribe(tenant, { changed: () => (told[tenant] += 1), closed() {} })
  return { root, assets, settings, settingChanged, told, listen }
}

it("a permission declaration adopted or retired for a tenant tells that tenant's observers, and no one else", async () => {
  const { root, told, listen } = await world()
  listen('t1')
  listen('t2')
  const retire = registerPermissionDeclaration(root, held('t1', 'h1'))
  expect(told).toEqual({ t1: 1, t2: 0 })
  retire()
  expect(told).toEqual({ t1: 2, t2: 0 })
})

it('a change of the registry that leaves the declarations of the tenant as they were tells nothing', async () => {
  const { root, told, listen } = await world()
  registerPermissionDeclaration(root, held('t1', 'h1'))
  listen('t1')
  root.dynamis.put([declare({ ...permissionDeclarationsContract, name: 'other.point' })])
  expect(told.t1).toBe(0)
})

it('the asset changes still reach the observer, and both stop when it stops', async () => {
  const { root, assets, told, listen } = await world()
  const stop = listen('t1')
  assets[0]?.changed()
  expect(told.t1).toBe(1)
  stop()
  expect(assets).toEqual([])
  registerPermissionDeclaration(root, held('t1', 'h1'))
  expect(told.t1).toBe(1)
})

it("a committed change of a tenant's setting tells that tenant's observers, whoever wrote it, and no one else", async () => {
  const { settings, settingChanged, told, listen } = await world()
  const stop = listen('t1')
  listen('t2')
  settingChanged('t1')
  expect(told).toEqual({ t1: 1, t2: 0 })
  stop()
  settingChanged('t1')
  expect(told).toEqual({ t1: 1, t2: 0 })
  expect(settings.get('t1')?.size).toBe(0)
})
