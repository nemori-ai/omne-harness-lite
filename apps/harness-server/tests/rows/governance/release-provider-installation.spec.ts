// @module-tag slow
import { afterEach, expect, it } from 'vitest'
import {
  modelProviderBodyContract,
  modelProviderCategoryDisplay,
} from '@omne-harness/model-contract/provider-asset'
import { originOf } from '@omne-harness/assets-local'
import { canonicalDigest } from '@omne-harness/tool'
import { releaseProviders } from '../../../src/assets/model-providers.ts'
import { releaseProviderItems } from '../../../src/rows/governance/release-provider-installation.ts'
import { toolAssetsWorld } from './tool-assets-world.ts'

const worlds: Awaited<ReturnType<typeof toolAssetsWorld>>[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

async function world() {
  const w = await toolAssetsWorld(undefined, {
    categories: [
      {
        contract: modelProviderBodyContract(),
        display: modelProviderCategoryDisplay,
        point: 'model.providers',
      },
    ],
  })
  worlds.push(w)
  return w
}

async function batch(w: Awaited<ReturnType<typeof world>>, providers = releaseProviders()) {
  const items = releaseProviderItems(providers, w.domain.scope.tenant).map(entry => entry.item)
  const revision = await w.owner.domainRevision()
  return w.owner.installReleaseAssets({
    operationId: canonicalDigest({
      kind: 'provider-test',
      tenant: w.domain.scope.tenant,
      items,
      revision: revision.kind === 'domain' ? revision.revision : 0,
    }),
    items,
  })
}

it('installs every release provider as an official holding of the tenant, pinned to the release version', async () => {
  const w = await world()
  const installed = await batch(w)
  const [openrouter] = releaseProviders()
  if (openrouter === undefined) throw new Error('the release brings no provider')
  expect(installed).toMatchObject({
    kind: 'committed',
    items: [
      { assetRef: expect.any(String), status: 'ready' },
      { assetRef: expect.any(String), status: 'ready' },
      { assetRef: expect.any(String), status: 'ready' },
    ],
  })
  const lookup = {
    holdingRef: 'harness.preinstalled.model-provider.openrouter',
    scopeRef: w.domain.scope.tenant,
  }
  const holding = await w.owner.readHolding(lookup)
  if (holding.kind !== 'holding') throw new Error(JSON.stringify(holding))
  expect(holding.holding).toMatchObject({ state: 'held', enabled: true, revision: 1 })
  expect(holding.selected?.version).toBe(openrouter.version)
  expect(originOf(holding.holding)).toBe('official')
  expect(await batch(w)).toMatchObject({
    kind: 'committed',
    changed: false,
    items: [{ status: 'ready' }, { status: 'ready' }, { status: 'ready' }],
  })
  expect(await w.owner.readHolding(lookup)).toEqual(holding)
})

it('a refused holding rolls the whole provider batch back, and a later opening installs all of them', async () => {
  const w = await world()
  const [openrouter] = releaseProviders()
  if (openrouter === undefined) throw new Error('the release brings no provider')
  const items = releaseProviderItems(releaseProviders(), w.domain.scope.tenant).map(
    entry => entry.item,
  )
  const blocking = items[0]!
  const other = items[1]!
  const blocked = await w.owner.installReleaseAssets({
    operationId: 'blocked-holding',
    items: [
      {
        ...other,
        holding: { ...other.holding, holdingRef: blocking.holding.holdingRef },
      },
    ],
  })
  if (blocked.kind !== 'committed') throw new Error(JSON.stringify(blocked))
  const refused = await batch(w)
  expect(refused).toMatchObject({ kind: 'rejected', reason: 'holding_exists' })
  for (const item of items.slice(1))
    expect(
      await w.owner.readHolding({
        holdingRef: item.holding.holdingRef,
        scopeRef: item.holding.scopeRef,
      }),
    ).toEqual({ kind: 'absent' })
  const fresh = await world()
  expect(await batch(fresh)).toMatchObject({
    kind: 'committed',
    items: [{ status: 'ready' }, { status: 'ready' }, { status: 'ready' }],
  })
})

it('a provider the release no longer brings is withdrawn, and comes back as it was when a release brings it again', async () => {
  const w = await world()
  const all = releaseProviders()
  const lookup = {
    holdingRef: 'harness.preinstalled.model-provider.openai',
    scopeRef: w.domain.scope.tenant,
  }
  expect(await batch(w, all)).toMatchObject({ kind: 'committed' })
  expect(
    await batch(
      w,
      all.filter(provider => provider.body.name !== 'openai'),
    ),
  ).toMatchObject({
    kind: 'committed',
  })
  expect(await w.owner.readHolding(lookup)).toMatchObject({ holding: { state: 'held' } })
  const holding = await w.owner.readHolding(lookup)
  if (holding.kind !== 'holding') throw new Error(JSON.stringify(holding))
  await w.owner.changeHolding({
    operationId: 'withdraw-openai',
    ...lookup,
    expectedRevision: holding.holding.revision,
    change: { kind: 'withdraw' },
  })
  expect(await batch(w, all)).toMatchObject({
    kind: 'committed',
    items: [{ status: 'ready' }, { status: 'ready' }, { status: 'ready' }],
  })
  expect(await w.owner.readHolding(lookup)).toMatchObject({
    holding: { state: 'held' },
  })
})
