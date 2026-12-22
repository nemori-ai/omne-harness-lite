import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import type { HeldHolding } from '@omne-harness/assets'
import type { AssetsReleaseItem } from '../src/types.ts'
import { grants, openWorld, pinned, type World } from './world.ts'
import { ownerSources } from './sources.ts'

const worlds: World[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map(world => world.close()))
})

type SyncLog = { calls: HeldHolding[][] }
async function open(options: { root?: string } = {}) {
  const log: SyncLog = { calls: [] }
  const world = await openWorld({
    ...(options.root === undefined ? {} : { root: options.root }),
    held: {
      sync: holdings => void log.calls.push([...holdings]),
      missed: () => undefined,
    },
  })
  worlds.push(world)
  return { world, log }
}

const item = (
  asset: string,
  name: string,
  version: string,
  holdingRef = `holding-${asset}`,
): AssetsReleaseItem => ({
  assetRef: asset,
  pinned: pinned(version, version === '2', name),
  holding: {
    holdingRef,
    scopeRef: 'tenant-a',
    sources: ownerSources('tenant'),
    grants,
  },
})

function snapshot(world: World): unknown {
  const file = join(
    world.root,
    'domains',
    `${Buffer.from(world.domain.transactionDomain).toString('hex')}.sqlite`,
  )
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
  try {
    const rows = (table: string) =>
      db.prepare(`select * from ${table} order by 1, 2`).all() as Record<string, unknown>[]
    return {
      domain: rows('al_domain'),
      assets: rows('al_assets'),
      versions: rows('al_versions'),
      holdings: rows('al_holdings'),
    }
  } finally {
    db.close()
  }
}

async function referenceInstall(
  world: World,
  items: readonly AssetsReleaseItem[],
  prefix: string,
): Promise<{ statuses: string[]; changed: boolean }> {
  let changed = false
  const statuses: string[] = []
  for (const [index, entry] of items.entries()) {
    const asset = await world.owner.readAsset({ assetRef: entry.assetRef })
    const expectedRevision = asset.kind === 'asset' ? asset.asset.revision : 0
    const published = await world.owner.publish({
      operationId: `${prefix}-publish-${String(index)}`,
      assetRef: entry.assetRef,
      pinned: entry.pinned,
      expectedRevision,
    })
    if (published.kind !== 'committed') throw new Error(JSON.stringify(published))
    changed = changed || published.changed
    const lookup = { holdingRef: entry.holding.holdingRef, scopeRef: entry.holding.scopeRef }
    const current = await world.owner.readHolding(lookup)
    if (current.kind === 'absent') {
      const held = await world.owner.hold({
        operationId: `${prefix}-hold-${String(index)}`,
        ...lookup,
        assetRef: entry.assetRef,
        selection: { kind: 'pinned', version: entry.pinned.version },
        sources: entry.holding.sources,
        grants: entry.holding.grants,
      })
      if (held.kind !== 'committed') throw new Error(JSON.stringify(held))
      changed = changed || held.changed
      statuses.push('ready')
      continue
    }
    if (current.kind !== 'holding') throw new Error(JSON.stringify(current))
    const holding = current.holding
    if (holding.state === 'removed') {
      statuses.push('inactive')
      continue
    }
    let revision = holding.revision
    if (holding.state === 'withdrawn') {
      const restored = await world.owner.changeHolding({
        operationId: `${prefix}-restore-${String(index)}`,
        ...lookup,
        expectedRevision: revision,
        change: { kind: 'restore' },
      })
      if (restored.kind !== 'committed') throw new Error(JSON.stringify(restored))
      changed = changed || restored.changed
      revision = restored.revision
    }
    const after = await world.owner.readHolding(lookup)
    if (after.kind !== 'holding') throw new Error(JSON.stringify(after))
    if (after.selected?.version !== entry.pinned.version) {
      const selected = await world.owner.changeHolding({
        operationId: `${prefix}-select-${String(index)}`,
        ...lookup,
        expectedRevision: revision,
        change: {
          kind: 'selectVersion',
          selection: { kind: 'pinned', version: entry.pinned.version },
        },
      })
      if (selected.kind !== 'committed') throw new Error(JSON.stringify(selected))
      changed = changed || selected.changed
    }
    statuses.push(after.holding.enabled ? 'ready' : 'inactive')
  }
  return { statuses, changed }
}

describe('installReleaseAssets', () => {
  it('installs a batch in one commit with one held sync and recalls the same operation', async () => {
    const { world, log } = await open()
    const items = [item('asset-a', 'alpha', '1'), item('asset-b', 'beta', '1')]
    const first = await world.owner.installReleaseAssets({ operationId: 'release-1', items })
    expect(first).toEqual({
      kind: 'committed',
      operationId: 'release-1',
      changed: true,
      items: [
        { assetRef: 'asset-a', holdingRef: 'holding-asset-a', status: 'ready' },
        { assetRef: 'asset-b', holdingRef: 'holding-asset-b', status: 'ready' },
      ],
    })
    expect(log.calls).toHaveLength(1)
    expect(log.calls[0]?.map(entry => [entry.name, entry.item.version])).toEqual([
      ['alpha', '1'],
      ['beta', '1'],
    ])
    const again = await world.owner.installReleaseAssets({ operationId: 'release-1', items })
    expect(again).toEqual(first)
    const unchanged = await world.owner.installReleaseAssets({ operationId: 'release-2', items })
    expect(unchanged).toMatchObject({ kind: 'committed', changed: false })
    expect(log.calls).toHaveLength(2)
    const conflict = await world.owner.installReleaseAssets({
      operationId: 'release-1',
      items: [items[0]!],
    })
    expect(conflict).toMatchObject({ kind: 'rejected', reason: 'operation_conflict' })
  })

  it('keeps removed holdings inactive, restores withdrawn ones and reports disabled ones inactive', async () => {
    const { world } = await open()
    const first = item('asset-a', 'alpha', '1')
    expect(
      (await world.owner.installReleaseAssets({ operationId: 'r1', items: [first] })).kind,
    ).toBe('committed')
    await world.owner.changeHolding({
      operationId: 'remove',
      holdingRef: 'holding-asset-a',
      scopeRef: 'tenant-a',
      expectedRevision: 1,
      change: { kind: 'remove' },
    })
    const removed = await world.owner.installReleaseAssets({
      operationId: 'r2',
      items: [item('asset-a', 'alpha', '2')],
    })
    expect(removed).toMatchObject({
      kind: 'committed',
      changed: true,
      items: [{ assetRef: 'asset-a', holdingRef: 'holding-asset-a', status: 'inactive' }],
    })
    const removedHolding = await world.owner.readHolding({
      holdingRef: 'holding-asset-a',
      scopeRef: 'tenant-a',
    })
    expect(removedHolding).toMatchObject({ kind: 'holding', holding: { state: 'removed' } })

    const second = await open()
    await second.world.owner.installReleaseAssets({
      operationId: 's1',
      items: [item('asset-a', 'alpha', '1')],
    })
    await second.world.owner.changeHolding({
      operationId: 'withdraw',
      holdingRef: 'holding-asset-a',
      scopeRef: 'tenant-a',
      expectedRevision: 1,
      change: { kind: 'withdraw' },
    })
    const restored = await second.world.owner.installReleaseAssets({
      operationId: 's2',
      items: [item('asset-a', 'alpha', '2')],
    })
    expect(restored).toMatchObject({
      kind: 'committed',
      items: [{ status: 'ready' }],
    })
    const restoredHolding = await second.world.owner.readHolding({
      holdingRef: 'holding-asset-a',
      scopeRef: 'tenant-a',
    })
    expect(restoredHolding).toMatchObject({
      kind: 'holding',
      holding: { state: 'held', selection: { kind: 'pinned', version: '2' } },
      selected: { version: '2' },
    })
    await second.world.owner.changeHolding({
      operationId: 'disable',
      holdingRef: 'holding-asset-a',
      scopeRef: 'tenant-a',
      expectedRevision: restoredHolding.kind === 'holding' ? restoredHolding.holding.revision : 0,
      change: { kind: 'setEnabled', enabled: false },
    })
    const disabled = await second.world.owner.installReleaseAssets({
      operationId: 's3',
      items: [item('asset-a', 'alpha', '2')],
    })
    expect(disabled).toMatchObject({
      kind: 'committed',
      changed: false,
      items: [{ status: 'inactive' }],
    })
  })

  it('leaves a withdrawn holding out when the tenant holds its own of that name, and installs the rest', async () => {
    const { world } = await open()
    const lookup = { holdingRef: 'holding-asset-a', scopeRef: 'tenant-a' }
    await world.owner.installReleaseAssets({
      operationId: 'r1',
      items: [item('asset-a', 'alpha', '1')],
    })
    await world.owner.changeHolding({
      operationId: 'withdraw',
      ...lookup,
      expectedRevision: 1,
      change: { kind: 'withdraw' },
    })
    const own = item('own-a', 'alpha', '1')
    expect(
      await world.owner.installReleaseAssets({ operationId: 'own', items: [own] }),
    ).toMatchObject({ kind: 'committed', items: [{ status: 'ready' }] })
    const kept = await world.owner.readHolding({
      holdingRef: 'holding-own-a',
      scopeRef: 'tenant-a',
    })
    expect(
      await world.owner.installReleaseAssets({
        operationId: 'r2',
        items: [item('asset-a', 'alpha', '2'), item('asset-b', 'beta', '1')],
      }),
    ).toMatchObject({
      kind: 'committed',
      changed: true,
      items: [
        { assetRef: 'asset-a', status: 'inactive' },
        { assetRef: 'asset-b', status: 'ready' },
      ],
    })
    expect(await world.owner.readHolding(lookup)).toMatchObject({ holding: { state: 'withdrawn' } })
    expect(
      await world.owner.readHolding({ holdingRef: 'holding-own-a', scopeRef: 'tenant-a' }),
    ).toEqual(kept)
  })

  it('rolls the whole batch back on a conflict and writes nothing', async () => {
    const { world, log } = await open()
    await world.owner.installReleaseAssets({
      operationId: 'base',
      items: [item('asset-a', 'alpha', '1')],
    })
    const before = snapshot(world)
    const calls = log.calls.length
    const bad: AssetsReleaseItem = {
      ...item('asset-a', 'alpha', '1'),
      pinned: pinned('1', true, 'alpha'),
    }
    const result = await world.owner.installReleaseAssets({
      operationId: 'conflict',
      items: [item('asset-b', 'beta', '1'), bad],
    })
    expect(result).toMatchObject({ kind: 'rejected', reason: 'version_conflict' })
    expect(snapshot(world)).toEqual(before)
    expect(log.calls).toHaveLength(calls)
  })

  it('matches the per-item reference flow on random batches', async () => {
    const left = await open()
    const right = await open()
    const names = ['alpha', 'beta', 'gamma', 'delta']
    const seen = new Set<string>()
    let state = 0x51f15e
    const next = (bound: number): number => {
      state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d)
      state = Math.imul(state ^ (state >>> 12), 0x297a2d39)
      state ^= state >>> 15
      return (state >>> 0) % bound
    }
    for (let seed = 0; seed < 64; seed += 1) {
      if (seed % 3 === 1) {
        const pick = next(4)
        const holdingRef = `holding-asset-${String.fromCharCode(97 + pick)}`
        const current = await left.world.owner.readHolding({
          holdingRef,
          scopeRef: 'tenant-a',
        })
        if (current.kind === 'holding' && current.holding.state === 'held') {
          const change =
            seed % 6 === 1
              ? ({ kind: 'remove' } as const)
              : seed % 6 === 4
                ? ({ kind: 'withdraw' } as const)
                : ({ kind: 'setEnabled', enabled: seed % 2 === 0 } as const)
          for (const side of [left.world, right.world]) {
            const result = await side.owner.changeHolding({
              operationId: `setup-${String(seed)}`,
              holdingRef,
              scopeRef: 'tenant-a',
              expectedRevision: current.holding.revision,
              change,
            })
            if (result.kind !== 'committed') throw new Error(JSON.stringify(result))
          }
        }
      }
      const count = 1 + next(4)
      const indices = new Set<number>()
      while (indices.size < count) indices.add(next(4))
      const items = [...indices].map(index =>
        item(`asset-${String.fromCharCode(97 + index)}`, names[index]!, next(2) === 0 ? '1' : '2'),
      )
      const signature = JSON.stringify(items.map(entry => [entry.assetRef, entry.pinned.version]))
      seen.add(signature)
      const batch = await left.world.owner.installReleaseAssets({
        operationId: `batch-${String(seed)}`,
        items,
      })
      if (batch.kind !== 'committed') throw new Error(JSON.stringify(batch))
      const reference = await referenceInstall(right.world, items, `ref-${String(seed)}`)
      expect(batch.changed).toBe(reference.changed)
      expect(batch.items.map(entry => entry.status)).toEqual(reference.statuses)
      expect(snapshot(left.world)).toEqual(snapshot(right.world))
      expect(left.log.calls.at(-1)).toEqual(right.log.calls.at(-1))
    }
    console.log(`installReleaseAssets random differential distinct=${String(seen.size)}`)
    expect(seen.size).toBeGreaterThanOrEqual(40)
  })
})
