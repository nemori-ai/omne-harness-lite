import type { SettingsTarget } from '@omne-harness/settings'
import { localDurableFiles } from '@omne-harness/sqlite-provider'
import { ownerSources } from './sources.ts'
import { afterEach, expect, it } from 'vitest'
import { lookupOf } from './lookup.ts'
const { openCatalogWorld } = (await import(
  new URL('../tests/catalog-world.ts', import.meta.resolve('@omne-harness/settings-local')).href
)) as typeof import('../../settings-local/tests/catalog-world.ts')
import {
  assetsSqlMaterials,
  assetsSettingsProjectionCommand,
  createAssetsLocal,
} from '../src/index.ts'
import { categories, pinned, definition, definitionRef } from './world.ts'
import { contractsFor } from '@omne-harness/assets'
const opened: Awaited<ReturnType<typeof open>>[] = []
/** `registry`: the target's definition comes from the settings registry, as a release tool's does. */
async function open(options: { registry?: boolean } = {}) {
  let registryTargets: readonly SettingsTarget[] = []
  const w = await openCatalogWorld({
    assets: {
      materials: assetsSqlMaterials(),
      command: binding => assetsSettingsProjectionCommand(binding, { excluded: [] }),
    },
    registryTargets: () => registryTargets,
  })
  const assets = createAssetsLocal({
    packageDurability: localDurableFiles,
    ...w.terminalOptions,
    categories: contractsFor(categories, null),
  })
  expect(
    await assets.publish({
      operationId: 'publish',
      assetRef: 'asset-1',
      pinned: pinned(),
      expectedRevision: 0,
    }),
  ).toMatchObject({ kind: 'committed' })
  const target = {
    kind: 'asset' as const,
    holdingRef: 'holding-1',
    scopeRef: w.change.target.scopeRef,
  }
  expect(
    await assets.hold({
      operationId: 'hold',
      holdingRef: target.holdingRef,
      scopeRef: target.scopeRef,
      assetRef: 'asset-1',
      selection: { kind: 'follow' },
      sources: ownerSources('tenant'),
      grants: [{ sourceId: 'tenant', actions: ['set', 'clear', 'lock', 'unlock'] }],
    }),
  ).toMatchObject({ kind: 'committed' })
  w.registry.registerContribution(definition())
  if (options.registry === true) registryTargets = [target]
  return {
    ...w,
    assets,
    target,
    async close() {
      await assets.close()
      await w.close()
    },
  }
}
afterEach(async () => {
  for (const w of opened.splice(0)) await w.close()
})
it('a capture names the asset of each asset target by its holding, in the one commit that reads it; an independent target has none', async () => {
  const w = await open()
  opened.push(w)
  const basis = await w.catalog.read(w.principal, { ...w.view, targets: [] })
  if ('kind' in basis) throw new Error(basis.reason)
  expect(
    basis.views
      .map(({ target, asset }) => ({ kind: target.kind, asset }))
      .sort((a, b) => a.kind.localeCompare(b.kind)),
  ).toEqual([
    { kind: 'asset', asset: { category: 'service', name: 'example' } },
    { kind: 'independent', asset: undefined },
  ])
})
it('uses one public application for standalone and real asset targets with real Identity', async () => {
  const w = await open()
  opened.push(w)
  const page = await w.service.queries.readCatalog(w.principal, {
    view: w.view,
    filter: '',
    locale: 'zh-CN',
    pageSize: 10,
    cursor: null,
  })
  expect(page).toMatchObject({
    kind: 'catalog',
    completeness: 'complete',
    entries: [{ target: { kind: 'asset' } }, { target: { kind: 'independent' } }],
  })
  const command = {
    ...w.change,
    operationId: 'asset-change',
    target: w.target,
    definitionRef: definitionRef(),
  }
  expect(await w.write(w.principal, command)).toMatchObject({
    kind: 'committed',
    revision: 1,
  })
  expect(await w.write(w.principal, w.change)).toMatchObject({
    kind: 'committed',
    revision: 1,
  })
  expect(
    await w.assets.changeHolding({
      operationId: 'remove',
      holdingRef: w.target.holdingRef,
      scopeRef: w.target.scopeRef,
      expectedRevision: 1,
      change: { kind: 'remove' },
    }),
  ).toMatchObject({ kind: 'committed' })
  expect(
    await w.write(w.principal, {
      ...command,
      operationId: 'late',
      expectedRevision: 1,
    }),
  ).toEqual({ kind: 'rejected', reason: 'forbidden' })
  expect(
    await w.prepared.getOperation(w.principal, {
      target: w.target,
      operationId: command.operationId,
    }),
  ).toEqual({ kind: 'rejected', reason: 'forbidden' })
  expect(await w.remove()).toEqual({ kind: 'succeeded' })
  expect(
    await w.service.queries.readCatalog(w.principal, {
      view: w.view,
      filter: '',
      locale: 'zh-CN',
      pageSize: 10,
      cursor: null,
    }),
  ).toEqual({ kind: 'rejected', reason: 'forbidden' })
})
it('keeps the value of a disabled holding for management and still writes it', async () => {
  const w = await open()
  opened.push(w)
  const command = {
    ...w.change,
    operationId: 'asset-change',
    target: w.target,
    definitionRef: definitionRef(),
  }
  expect(await w.write(w.principal, command)).toMatchObject({ kind: 'committed', revision: 1 })
  expect(
    await w.assets.changeHolding({
      operationId: 'disable',
      holdingRef: w.target.holdingRef,
      scopeRef: w.target.scopeRef,
      expectedRevision: 1,
      change: { kind: 'setEnabled', enabled: false },
    }),
  ).toMatchObject({ kind: 'committed', revision: 2 })
  expect(
    await w.service.queries.evaluate(w.principal, { ...w.view, targets: [w.target] }),
  ).toMatchObject({ kind: 'complete', entries: [{ revision: 1 }] })
  expect(
    await w.write(w.principal, {
      ...command,
      operationId: 'while-disabled',
      expectedRevision: 1,
      action: { kind: 'clear' },
    }),
  ).toMatchObject({ kind: 'committed', revision: 2 })
})
it('keeps the value of a withdrawn holding: while withdrawn nobody writes it; restored, it reads back as it was', async () => {
  const w = await open()
  opened.push(w)
  const command = {
    ...w.change,
    operationId: 'asset-change',
    target: w.target,
    definitionRef: definitionRef(),
  }
  expect(await w.write(w.principal, command)).toMatchObject({ kind: 'committed', revision: 1 })
  const change = (operationId: string, expectedRevision: number, kind: 'withdraw' | 'restore') =>
    w.assets.changeHolding({
      operationId,
      holdingRef: w.target.holdingRef,
      scopeRef: w.target.scopeRef,
      expectedRevision,
      change: { kind },
    })
  expect(await change('withdraw', 1, 'withdraw')).toMatchObject({ kind: 'committed', revision: 2 })
  expect(
    await w.write(w.principal, { ...command, operationId: 'while-withdrawn', expectedRevision: 1 }),
  ).toEqual({ kind: 'rejected', reason: 'forbidden' })
  expect(await change('restore', 2, 'restore')).toMatchObject({ kind: 'committed', revision: 3 })
  expect(
    await w.service.queries.evaluate(w.principal, { ...w.view, targets: [w.target] }),
  ).toMatchObject({ kind: 'complete', entries: [{ revision: 1 }] })
})

it('refuses a holding that does not exist and the same reference under another policy', async () => {
  const w = await open()
  opened.push(w)
  for (const wrong of [
    { ...w.target, holdingRef: 'missing' },
    {
      kind: 'independent' as const,
      providerId: 'example',
      definitionId: w.target.holdingRef,
      scopeRef: w.target.scopeRef,
    },
  ])
    expect(
      await w.write(w.principal, {
        ...w.change,
        operationId: `wrong-${wrong.kind}`,
        target: wrong,
        definitionRef: definitionRef(),
      }),
    ).toEqual({ kind: 'rejected', reason: 'forbidden' })
})
it('a target whose definition the holding stored needs no registration: a new version needs re-adoption at once', async () => {
  const w = await open()
  opened.push(w)
  const command = {
    ...w.change,
    operationId: 'asset-change',
    target: w.target,
    definitionRef: definitionRef(),
  }
  expect(await w.write(w.principal, command)).toMatchObject({ kind: 'committed' })
  expect(
    await w.assets.publish({
      operationId: 'v2',
      assetRef: 'asset-1',
      pinned: pinned('2', true),
      expectedRevision: 1,
    }),
  ).toMatchObject({ kind: 'committed' })
  expect(await w.service.queries.evaluate(w.principal, { ...w.view, targets: [w.target] })).toEqual(
    { kind: 'rejected', reason: 'definition_changed' },
  )
})
it('changes the actual selected asset definition and requires explicit re-adoption', async () => {
  const w = await open({ registry: true })
  opened.push(w)
  const command = {
    ...w.change,
    operationId: 'asset-change',
    target: w.target,
    definitionRef: definitionRef(),
  }
  expect(await w.write(w.principal, command)).toMatchObject({ kind: 'committed' })
  expect(
    await w.assets.publish({
      operationId: 'v2',
      assetRef: 'asset-1',
      pinned: pinned('2', true),
      expectedRevision: 1,
    }),
  ).toMatchObject({ kind: 'committed' })
  expect(await w.service.queries.evaluate(w.principal, { ...w.view, targets: [w.target] })).toEqual(
    { kind: 'rejected', reason: 'unavailable' },
  )
  w.registry.registerContribution(definition('2', true))
  expect(await w.service.queries.evaluate(w.principal, { ...w.view, targets: [w.target] })).toEqual(
    { kind: 'rejected', reason: 'definition_changed' },
  )
  expect(
    await w.rebase({
      protocol: 'settings-rebase/1',
      requestId: 'rebase',
      operationId: 'rebase',
      target: w.target,
      from: definitionRef(),
      to: definitionRef('2', true),
      expectedRevision: 1,
      assignments: [{ sourceId: 'tenant', itemId: 'enabled', disposition: 'retain' }],
    }),
  ).toMatchObject({ kind: 'committed', revision: 2 })
  expect(
    await w.service.queries.evaluate(w.principal, { ...w.view, targets: [w.target] }),
  ).toMatchObject({ kind: 'complete', entries: [{ definitionRef: { version: '2' }, revision: 2 }] })
})
it('omits legitimately undeclared assets from management without denying unrelated settings', async () => {
  const w = await open()
  opened.push(w)
  const registry = lookupOf({
    category: 'service',
    schema: { kind: 'null' },
    judge: () => ({ ok: true }),
    deriveDeclarations: () => ({ entries: [] }),
    references: () => [],
  })
  const owner = createAssetsLocal({
    packageDurability: localDurableFiles,
    ...w.terminalOptions,
    categories: registry,
  })
  try {
    expect(
      await owner.publish({
        operationId: 'plain-publish',
        assetRef: 'plain',
        pinned: pinned('1', false, 'plain'),
        expectedRevision: 0,
      }),
    ).toMatchObject({ kind: 'committed' })
    expect(
      await owner.hold({
        operationId: 'plain-hold',
        assetRef: 'plain',
        holdingRef: 'plain',
        scopeRef: w.target.scopeRef,
        selection: { kind: 'follow' },
        sources: ownerSources('tenant'),
        grants: [],
      }),
    ).toMatchObject({ kind: 'committed' })
    const page = await w.service.queries.readCatalog(w.principal, {
      view: w.view,
      filter: '',
      locale: 'zh-CN',
      pageSize: 10,
      cursor: null,
    })
    expect(page).toMatchObject({ kind: 'catalog', completeness: 'complete' })
    if (page.kind === 'catalog') expect(page.entries).toHaveLength(2)
    expect(
      await w.service.queries.evaluate(w.principal, {
        ...w.view,
        targets: [{ ...w.target, holdingRef: 'plain' }],
      }),
    ).toEqual({ kind: 'rejected', reason: 'forbidden' })
  } finally {
    await owner.close()
  }
})

it('shows disabled asset settings through the public catalog but refuses runtime selection', async () => {
  const w = await open()
  opened.push(w)
  const selected = await w.selections.select(w.principal, [w.target])
  if (selected.kind !== 'selected') throw new Error('selection failed')
  const runtime = {
    ...w.view,
    mode: 'runtime' as const,
    targets: [w.target],
    selectionRef: selected.selectionRef,
  }
  expect(
    await w.assets.changeHolding({
      operationId: 'disable',
      holdingRef: w.target.holdingRef,
      scopeRef: w.target.scopeRef,
      expectedRevision: 1,
      change: { kind: 'setEnabled', enabled: false },
    }),
  ).toMatchObject({ kind: 'committed', revision: 2 })
  const command = {
    ...w.change,
    operationId: 'configure-disabled',
    target: w.target,
    definitionRef: definitionRef(),
  }
  expect(await w.write(w.principal, command)).toMatchObject({ kind: 'committed' })
  const page = await w.service.queries.readCatalog(w.principal, {
    view: { ...w.view, targets: [w.target] },
    filter: '',
    locale: 'en',
    pageSize: 10,
    cursor: null,
  })
  expect(page).toMatchObject({
    kind: 'catalog',
    entries: [{ target: w.target, targetEnabled: false, revision: 1 }],
  })
  expect(await w.service.queries.evaluate(w.principal, runtime)).toEqual({
    kind: 'rejected',
    reason: 'forbidden',
  })
  expect(
    await w.assets.changeHolding({
      operationId: 'enable',
      holdingRef: w.target.holdingRef,
      scopeRef: w.target.scopeRef,
      expectedRevision: 2,
      change: { kind: 'setEnabled', enabled: true },
    }),
  ).toMatchObject({ kind: 'committed', revision: 3 })
  expect(await w.service.queries.evaluate(w.principal, runtime)).toMatchObject({
    kind: 'complete',
    entries: [{ target: w.target, targetEnabled: true, revision: 1 }],
  })
})

it('blocks old assignments when the same asset source id belongs to a different owner', async () => {
  const w = await open()
  opened.push(w)
  const change = { ...w.change, target: w.target, definitionRef: definitionRef() }
  expect(await w.write(w.principal, change)).toMatchObject({
    kind: 'committed',
    revision: 1,
  })
  const sources = ownerSources('tenant').map(source => ({
    ...source,
    ownerRef: 'replacement-owner',
  }))
  expect(
    await w.assets.changeHolding({
      operationId: 'replace-source-owner',
      holdingRef: w.target.holdingRef,
      scopeRef: w.target.scopeRef,
      expectedRevision: 1,
      change: {
        kind: 'updateSources',
        sources,
        grants: [{ sourceId: 'tenant', actions: ['set', 'clear'] }],
      },
    }),
  ).toMatchObject({ kind: 'committed', revision: 2 })
  const view = { ...w.view, targets: [w.target] }
  expect(await w.service.queries.evaluate(w.principal, view)).toEqual({
    kind: 'rejected',
    reason: 'basis_changed',
  })
  expect(
    await w.write(w.principal, {
      ...change,
      operationId: 'late-write',
      expectedRevision: 1,
    }),
  ).toEqual({ kind: 'rejected', reason: 'basis_changed' })
  const rebase = {
    protocol: 'settings-rebase/1' as const,
    requestId: 'rebase',
    operationId: 'rebase',
    target: w.target,
    from: change.definitionRef,
    to: change.definitionRef,
    expectedRevision: 1,
    assignments: [{ sourceId: 'tenant', itemId: 'enabled', disposition: 'retain' as const }],
  }
  expect(await w.rebase(rebase)).toMatchObject({ kind: 'aborted', reason: 'incompatible' })
  expect(
    await w.rebase({
      ...rebase,
      operationId: 'discard',
      assignments: [{ sourceId: 'tenant', itemId: 'enabled', disposition: 'discard' }],
    }),
  ).toMatchObject({ kind: 'committed', revision: 2 })
  expect(await w.service.queries.evaluate(w.principal, view)).toMatchObject({
    kind: 'complete',
    entries: [{ sources, resolution: { value: { value: false } } }],
  })
})
