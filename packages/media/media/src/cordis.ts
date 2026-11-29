import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { MediaTimer } from '@omne-harness/media-contract'
import {
  MediaService,
  mediaConverterDefinitionsKey,
  mediaEnginesKey,
  mediaImageKey,
  mediaIndexKey,
  mediaStoresKey,
} from '@omne-harness/media-cordis-contract/cordis'
import { createMedia, type MediaConfig } from './index.ts'

export type MediaPluginClass = {
  new (ctx: Context): MediaService
  readonly inject: readonly string[]
}

/** The custody over the ports of the tree. The stores are read at each call; an operation cut short is one a crash leaves. */
export function createMediaPlugin(
  input: Readonly<{ config: MediaConfig; writeTo: string; timer: MediaTimer }>,
): MediaPluginClass {
  return class MediaProvider extends MediaService {
    static readonly inject = [mediaStoresKey, mediaIndexKey, mediaImageKey]
    readonly uploads: MediaService['uploads']
    readonly custody: MediaService['custody']
    readonly variants: MediaService['variants']
    readonly reads: MediaService['reads']
    readonly representations: MediaService['representations']

    constructor(ctx: Context) {
      super(ctx)
      const registry = ctx.mediaStores
      const media = createMedia({
        get stores() {
          return registry.current()
        },
        writeTo: input.writeTo,
        index: ctx.mediaIndex,
        image: ctx.mediaImage,
        clock: {
          now: () =>
            /* wall-clock: clock-source -- the clock of the custody in this tree: expiry of uploads and staged media */ new Date().toISOString(),
        },
        timer: input.timer,
        definitions: () => ctx.get(mediaConverterDefinitionsKey) ?? null,
        engines: () => ctx.get(mediaEnginesKey) ?? null,
        newKey: () => randomBytes(16).toString('hex'),
        config: input.config,
      })
      this.uploads = media.uploads
      this.custody = media.custody
      this.variants = media.variants
      this.reads = media.reads
      this.representations = media.representations
    }
  }
}
