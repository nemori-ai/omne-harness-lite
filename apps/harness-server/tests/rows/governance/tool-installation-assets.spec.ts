// @module-tag slow
import { afterEach, expect, it } from 'vitest'
import { toolAssetsWorld } from './tool-assets-world.ts'
import { installToolAsset } from '../../../src/rows/governance/tool-installation-assets.ts'
import { withdrawDroppedTools } from '../../../src/rows/governance/tool-withdrawal.ts'

const worlds: Awaited<ReturnType<typeof toolAssetsWorld>>[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

it('installs the actual released Tool through Assets and preserves its holding on repeat', async () => {
  const w = await toolAssetsWorld()
  worlds.push(w)
  const input = { owner: w.owner, tenantRef: w.domain.scope.tenant, entry: w.entry }
  const installed = await installToolAsset(input)
  expect(installed).toMatchObject({ kind: 'ready' })
  if (installed.kind !== 'ready') throw new Error(JSON.stringify(installed))
  const target = installed.target
  const holding = await w.owner.readHolding({
    holdingRef: target.holdingRef,
    scopeRef: target.scopeRef,
  })
  expect(holding).toMatchObject({
    kind: 'holding',
    holding: { assetRef: 'harness.tool.Shell', state: 'held', enabled: true, revision: 1 },
    selected: {
      version: w.publication.pinned.version,
      definition: w.entry.governance.declaration.settings[0],
    },
  })
  expect(await installToolAsset(input)).toEqual(installed)
  expect(
    await w.owner.readHolding({ holdingRef: target.holdingRef, scopeRef: target.scopeRef }),
  ).toEqual(holding)
  expect(
    await w.owner.changeHolding({
      operationId: 'user-disable',
      holdingRef: target.holdingRef,
      scopeRef: target.scopeRef,
      expectedRevision: 1,
      change: { kind: 'setEnabled', enabled: false },
    }),
  ).toMatchObject({ kind: 'committed' })
  expect(await installToolAsset(input)).toEqual({ kind: 'inactive', target })
  expect(
    await w.owner.readHolding({ holdingRef: target.holdingRef, scopeRef: target.scopeRef }),
  ).toMatchObject({
    kind: 'holding',
    holding: { enabled: false, revision: 2 },
  })
})

it('coalesces concurrent installation through original receipts and retains removed holdings', async () => {
  const w = await toolAssetsWorld()
  worlds.push(w)
  const input = { owner: w.owner, tenantRef: w.domain.scope.tenant, entry: w.entry }
  const [first, second] = await Promise.all([installToolAsset(input), installToolAsset(input)])
  expect(first).toMatchObject({ kind: 'ready' })
  expect(second).toEqual(first)
  if (first.kind !== 'ready') throw new Error(JSON.stringify(first))
  const lookup = { holdingRef: first.target.holdingRef, scopeRef: first.target.scopeRef }
  expect(
    await w.owner.changeHolding({
      ...lookup,
      operationId: 'user-remove',
      expectedRevision: 1,
      change: { kind: 'remove' },
    }),
  ).toMatchObject({ kind: 'committed' })
  expect(await installToolAsset(input)).toEqual({ kind: 'inactive', target: first.target })
  expect(await w.owner.readHolding(lookup)).toMatchObject({
    kind: 'holding',
    holding: { state: 'removed', revision: 2 },
    selected: null,
  })
})

it('recognizes the actual publication and holding after their replies are lost', async () => {
  const w = await toolAssetsWorld()
  worlds.push(w)
  const owner: typeof w.owner = {
    ...w.owner,
    async publish(input) {
      const result = await w.owner.publish(input)
      expect(result.kind).toBe('committed')
      return { kind: 'unknown', operationId: input.operationId }
    },
    async hold(input) {
      const result = await w.owner.hold(input)
      expect(result.kind).toBe('committed')
      return { kind: 'unknown', operationId: input.operationId }
    },
  }
  const input = { owner, tenantRef: w.domain.scope.tenant, entry: w.entry }
  const result = await installToolAsset(input)
  expect(result).toMatchObject({ kind: 'ready' })
  expect(await installToolAsset(input)).toEqual(result)
})

it('a tool the release no longer brings is withdrawn, and comes back as it was when a release brings it again; one the tenant removed is neither (HS-63)', async () => {
  const w = await toolAssetsWorld()
  worlds.push(w)
  const input = { owner: w.owner, tenantRef: w.domain.scope.tenant, entry: w.entry }
  const installed = await installToolAsset(input)
  if (installed.kind !== 'ready') throw new Error(JSON.stringify(installed))
  const lookup = { holdingRef: installed.target.holdingRef, scopeRef: installed.target.scopeRef }
  const untouched = { readTarget: async () => ({ kind: 'not_found' }) }
  const dropping = (current: readonly string[]) =>
    withdrawDroppedTools({
      assets: w.owner,
      organizationTargets: untouched as unknown as Parameters<
        typeof withdrawDroppedTools
      >[0]['organizationTargets'],
      tenantRef: w.domain.scope.tenant,
      organizationId: 'org-of-the-test',
      current: new Set(current),
    })
  expect(await dropping(['Shell'])).toBe(true)
  expect(await w.owner.readHolding(lookup)).toMatchObject({ holding: { state: 'held' } })
  expect(await dropping([])).toBe(true)
  expect(await w.owner.readHolding(lookup)).toMatchObject({
    holding: { state: 'withdrawn', revision: 2 },
  })
  expect(await w.owner.listHeld({ category: 'tool', after: null, limit: 100 })).toMatchObject({
    kind: 'page',
    items: [],
  })
  expect(await dropping([])).toBe(true)
  expect(await installToolAsset(input)).toEqual(installed)
  expect(await w.owner.readHolding(lookup)).toMatchObject({
    holding: { state: 'held', revision: 3 },
    selected: { version: w.publication.pinned.version },
  })
  await w.owner.changeHolding({
    operationId: 'tenant-removes',
    ...lookup,
    expectedRevision: 3,
    change: { kind: 'remove' },
  })
  expect(await dropping([])).toBe(true)
  expect(await w.owner.readHolding(lookup)).toMatchObject({ holding: { state: 'removed' } })
  expect(await installToolAsset(input)).toEqual({ kind: 'inactive', target: installed.target })
})
