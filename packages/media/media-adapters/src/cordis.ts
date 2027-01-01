import type { Context } from '@deepseek-ai/cordis'
import { mediaConvertersPoint } from '@omne-harness/media-cordis-contract/cordis'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import { sessionBeforeIntakeKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  ModelMediaSourceService,
  ModelProductStoreService,
} from '@omne-harness/model-cordis-contract/cordis'
import { ToolMediaStoreService } from '@omne-harness/tool-cordis-contract/cordis'
import { categoryContributionPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import {
  converterBodyContract,
  converterCategoryDisplay,
  createModelMediaSource,
  createModelProductStore,
  createReferencesProcessor,
  createToolMediaStore,
  type ComesUnprepared,
} from './index.ts'

/** Registers `media.references` while media and Session's registration point are both there. */
export const mediaIntakePlugin = {
  name: 'media-intake',
  inject: [mediaKey, sessionBeforeIntakeKey],
  apply(ctx: Context, comesUnprepared?: ComesUnprepared) {
    ctx.sessionBeforeIntake.register(
      createReferencesProcessor(() => ctx.get(mediaKey), comesUnprepared),
    )
  },
}

/** Provides `modelMediaSource` while media is there; media is taken again at every read. */
export class MediaModelSourcePlugin extends ModelMediaSourceService {
  static readonly inject = [mediaKey]
  readonly open: ModelMediaSourceService['open']

  constructor(ctx: Context) {
    super(ctx)
    this.open = createModelMediaSource(() => ctx.get(mediaKey)).open
  }
}

/** Provides `modelProductStore` while media is there; the custody is taken again at every product. */
export class MediaModelStorePlugin extends ModelProductStoreService {
  static readonly inject = [mediaKey]
  readonly store: ModelProductStoreService['store']

  constructor(ctx: Context) {
    super(ctx)
    this.store = createModelProductStore(() => ctx.get(mediaKey)?.custody).store
  }
}

/** Provides `toolMediaStore` while media is there; media is taken again at every put, hold and read. */
export class MediaToolStorePlugin extends ToolMediaStoreService<unknown> {
  static readonly inject = [mediaKey]
  readonly put: ToolMediaStoreService<unknown>['put']
  readonly hold: ToolMediaStoreService<unknown>['hold']
  readonly read: ToolMediaStoreService<unknown>['read']

  constructor(ctx: Context) {
    super(ctx)
    const store = createToolMediaStore(
      () => ctx.get(mediaKey)?.custody,
      () => ctx.get(mediaKey)?.variants,
    )
    this.put = store.put
    this.hold = store.hold
    this.read = store.read
  }
}

/** Contributes the category `converter` to the assets while it is in the tree. */
export const converterCategoryPlugin = categoryContributionPlugin(
  'converter-category',
  {
    contract: converterBodyContract(),
    display: converterCategoryDisplay,
  },
  mediaConvertersPoint,
)
