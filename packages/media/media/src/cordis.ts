import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { MediaClock, MediaTimer } from '@omne-harness/media-contract'
import {
  MediaService,
  mediaConverterDefinitionsKey,
  mediaEnginesKey,
  mediaImageKey,
  mediaIndexKey,
  mediaStoresKey,
} from '@omne-harness/media-cordis-contract/cordis'
import { detectMediaType } from './detect.ts'
import { createMedia, type MediaConfig } from './index.ts'

export type MediaPluginClass = {
  new (ctx: Context): MediaService
  readonly inject: readonly string[]
}

/** The custody over the ports of the tree. The stores are read at each call; an operation cut short is one a crash leaves. */
export function createMediaPlugin(
  input: Readonly<{
    config: MediaConfig
    writeTo: string
    timer: MediaTimer
    clock: MediaClock
    /** Stands in for the detector over `file-type`; a test hands one that knows its short bytes. */
    detect?: (bytes: Uint8Array) => Promise<string | null>
    /** What the assembly puts before the representations of this process; absent, they are its own. */
    representations?: (
      local: MediaService['representations'],
      ctx: Context,
    ) => MediaService['representations']
  }>,
): MediaPluginClass {
  return class MediaProvider extends MediaService {
    static readonly inject = [mediaStoresKey, mediaIndexKey, mediaImageKey]
    readonly uploads: MediaService['uploads']
    readonly custody: MediaService['custody']
    readonly variants: MediaService['variants']
    readonly reads: MediaService['reads']
    readonly representations: MediaService['representations']
    readonly inPlace: MediaService['inPlace']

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
        detect: input.detect ?? detectMediaType,
        clock: input.clock,
        timer: input.timer,
        maintenance: tenant =>
          void ctx.parallel('media-cordis-contract/maintenance', tenant).catch(() => undefined),
        definitions: () => ctx.get(mediaConverterDefinitionsKey) ?? null,
        engines: () => ctx.get(mediaEnginesKey) ?? null,
        newKey: () => randomBytes(16).toString('hex'),
        config: input.config,
      })
      this.uploads = media.uploads
      this.custody = media.custody
      this.variants = media.variants
      this.reads = media.reads
      this.inPlace = media.inPlace
      this.representations =
        input.representations?.(media.representations, ctx) ?? media.representations
    }
  }
}
