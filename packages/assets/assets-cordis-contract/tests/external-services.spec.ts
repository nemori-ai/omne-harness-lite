import { Context } from '@deepseek-ai/cordis'
import {
  heldPoint,
  type BodyContract,
  type CategoryContribution,
  type HeldAssetReads,
} from '@omne-harness/assets'
import {
  AssetCategoriesService,
  HeldAssetReadsService,
  assetCategoriesPlugin,
  assetCategoryContributionsPlugin,
} from '@omne-harness/assets-cordis-contract/cordis'
import {
  ASSET_CATEGORIES_POINT,
  assetCategoryContributionsKey,
  heldAssetReadsKey,
} from '@omne-harness/assets-cordis-contract'
import { candidates, standingOf } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { describe, expect, it } from 'vitest'

const contract: BodyContract = {
  category: 'probe-reuse',
  schema: { kind: 'null' },
  judge: () => ({ ok: true }),
  deriveDeclarations: () => ({ entries: [] }),
  references: () => [],
}
const category: Omit<CategoryContribution, 'point'> = {
  contract,
  display: { title: '复用库', summary: 'Reusable pieces.' },
}
const point = heldPoint({ name: 'probe.reuse', key: 'the item', summary: 'The held items.' })

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(assetCategoriesPlugin)
  await root.plugin(assetCategoryContributionsPlugin)
  return { root, categories: root.assetCategories as AssetCategoriesService }
}

/** A plugin of another row that only knows the narrow contract. */
const contributing = (root: Context) =>
  root.plugin({
    name: 'ext-probe',
    inject: [assetCategoryContributionsKey],
    apply(ctx: Context) {
      ctx.assetCategoryContributions.contribute(category, point)
    },
  })

describe('a category contributed through assetCategoryContributions (I-8)', () => {
  it("is the deployment's and locked, with its point declared", async () => {
    const { root, categories } = await tree()
    const fiber = contributing(root)
    await fiber.await()
    expect(categories.view.describe('probe-reuse', 't1')).toMatchObject({
      display: { title: '复用库' },
      point: 'probe.reuse',
    })
    const read = candidates(root.dynamis.registry(), ASSET_CATEGORIES_POINT, 'probe-reuse', [])
    if (read.kind !== 'read') throw new Error(read.kind)
    expect(read.entries.map(entry => [entry.scope, entry.lock])).toEqual([[[], true]])
    expect(standingOf(root.dynamis.registry(), 'probe.reuse', []).kind).toBe('declared')
  })

  it("keeps a tenant's category of the same name out: it is locked", async () => {
    const { root, categories } = await tree()
    await contributing(root).await()
    await root
      .plugin({
        name: 'tenant plugin',
        inject: ['dynamis'],
        apply(ctx: Context) {
          ctx.dynamis.put(by => [
            {
              point: ASSET_CATEGORIES_POINT,
              key: 'probe-reuse',
              id: '',
              scope: ['tenant', 't1'],
              rank: 0,
              digest: `probe-reuse@${by.fiber}`,
              item: { ...category, point: 'mine.items', category: 'probe-reuse' },
            },
          ])
        },
      })
      .await()
    expect(categories.view.describe('probe-reuse', 't1')).toMatchObject({
      display: { title: '复用库' },
      point: 'probe.reuse',
    })
    const read = candidates(root.dynamis.registry(), ASSET_CATEGORIES_POINT, 'probe-reuse', [
      'tenant',
      't1',
    ])
    if (read.kind !== 'read') throw new Error(read.kind)
    expect(read.filtered.map(out => [out.entry.scope, out.reason])).toEqual([
      [['tenant', 't1'], 'locked'],
    ])
  })

  it('goes with the plugin that contributed it: unloaded, the category and its point are gone', async () => {
    const { root, categories } = await tree()
    const fiber = contributing(root)
    await fiber.await()
    await fiber.dispose()
    expect(categories.view.describe('probe-reuse', null)).toBeUndefined()
    expect(standingOf(root.dynamis.registry(), 'probe.reuse', []).kind).toBe('undeclared')
  })

  it('throws for a contribution the category rules refuse, and puts nothing', async () => {
    const { root, categories } = await tree()
    const fiber = root.plugin({
      name: 'ext-bad',
      inject: [assetCategoryContributionsKey],
      apply(ctx: Context) {
        ctx.assetCategoryContributions.contribute(
          { ...category, contract: { ...contract, category: '' } },
          point,
        )
      },
    })
    await fiber.await().catch(() => undefined)
    expect(categories.view.list(null)).toEqual([])
  })
})

describe('the held reads service (I-1)', () => {
  it('lends list and open and nothing else', async () => {
    const root = new Context()
    const asked: string[] = []
    const reads: HeldAssetReads<unknown> = {
      list: async input => {
        asked.push(`list ${input.category}`)
        return { kind: 'denied' }
      },
      open: async input => {
        asked.push(`open ${input.capability.name}`)
        return { kind: 'absent' }
      },
    }
    await root.plugin({
      name: 'provider',
      apply(ctx: Context) {
        new HeldAssetReadsService(ctx, reads)
      },
    })
    const lent = root.get(heldAssetReadsKey) as HeldAssetReadsService
    const capability = { category: 'probe-reuse', name: 'a' } as never
    expect(
      await lent.list({ principal: 'p', tenant: 't', category: 'c', after: null, limit: 1 }),
    ).toEqual({
      kind: 'denied',
    })
    expect(await lent.open({ principal: 'p', tenant: 't', capability })).toEqual({ kind: 'absent' })
    expect(asked).toEqual(['list c', 'open a'])
    const own = Object.getOwnPropertyNames(HeldAssetReadsService.prototype).sort()
    expect(own).toEqual(['constructor', 'list', 'open'])
  })
})
