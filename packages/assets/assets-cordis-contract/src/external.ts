import { Service, type Context, type Plugin } from '@deepseek-ai/cordis'
import type {
  CategoryContribution,
  HeldAssetReads,
  HeldOpen,
  HeldPoint,
  ManagedList,
} from '@omne-harness/assets'
import type { AssetCategoriesService } from './cordis.ts'
import { assetCategoriesKey, assetCategoryContributionsKey, heldAssetReadsKey } from './index.ts'

/**
 * The read port of held assets lent to external rows (`heldAssetReads/1`): it lists and opens what a tenant holds as
 * the principal of each call, and has no way to write. The management service itself is not lent.
 * @owner packages/assets/assets-cordis-contract
 */
export class HeldAssetReadsService extends Service implements HeldAssetReads<unknown> {
  static readonly provide = heldAssetReadsKey
  private readonly reads: HeldAssetReads<unknown>
  constructor(ctx: Context, reads: HeldAssetReads<unknown>) {
    super(ctx, HeldAssetReadsService.provide)
    this.reads = reads
  }

  list(input: Parameters<HeldAssetReads<unknown>['list']>[0]): Promise<ManagedList> {
    return this.reads.list(input)
  }

  open(input: Parameters<HeldAssetReads<unknown>['open']>[0]): Promise<HeldOpen> {
    return this.reads.open(input)
  }
}

/**
 * How an external row contributes a category (`assetCategoryContributions/1`): the `contribute` of the category
 * service and nothing else, so its category and point are the deployment's, locked, and go with the row.
 * @owner packages/assets/assets-cordis-contract
 */
export class AssetCategoryContributionsService extends Service {
  static readonly provide = assetCategoryContributionsKey
  protected readonly categories: AssetCategoriesService
  constructor(ctx: Context) {
    super(ctx, AssetCategoryContributionsService.provide)
    this.categories = ctx.assetCategories
  }

  contribute(category: Omit<CategoryContribution, 'point'>, point: HeldPoint): void {
    // Read from `this`, not captured: Cordis gives the caller its own view, so the category is put as the caller.
    this.categories.contribute(category, point)
  }
}

/** Lends the category service's `contribute` once the category service is there. */
export const assetCategoryContributionsPlugin: Plugin.Object = {
  name: 'asset-category-contributions',
  inject: [assetCategoriesKey],
  apply(ctx: Context) {
    new AssetCategoryContributionsService(ctx)
  },
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    heldAssetReads: HeldAssetReadsService
    assetCategoryContributions: AssetCategoryContributionsService
  }
}
