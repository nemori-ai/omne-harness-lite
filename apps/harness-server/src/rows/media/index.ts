import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  MEDIA_ENGINES_POINT,
  mediaEnginesKey,
  mediaEnginesPlugin,
  mediaImageKey,
  mediaIndexKey,
  mediaKey,
  mediaStoresKey,
  mediaStoresPlugin,
} from '@omne-harness/media-cordis-contract/cordis'
import { createMediaPlugin } from '@omne-harness/media/cordis'
import { GUEST_FORMS_POINT } from '@omne-harness/plugin-host-local'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { instantTextOf, runTimeOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import { mediaConfig } from './config.ts'
import { ENGINES_EXAMPLE, ENGINES_GIVES, engineGuestForm } from './guest-engine.ts'
import { pictureDropboxExemplar } from './exemplar.ts'
import { representationsOnSlots } from './running.ts'

export { mediaConfig } from './config.ts'

/** The custody of media and the points its byte stores and converter engines come to; engines are read as the tenant a conversion is for, and a plugin's engine is made by the form here. */
export const mediaRow = defineRow({
  row: 'media',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [mediaStoresKey, mediaEnginesKey, mediaKey],
    injects: [mediaIndexKey, mediaImageKey, dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'media',
    inject: [mediaIndexKey, mediaImageKey, dynamisKey],
    Config: mediaConfig,
    apply(ctx: Context, raw: unknown) {
      const { writeTo, ...config } = mediaConfig.parse(raw)
      const time = runTimeOf(ctx)
      const timer = { after: (delayMs: number, fire: () => void) => time.after(delayMs, fire) }
      ctx.plugin(mediaStoresPlugin)
      ctx.plugin(mediaEnginesPlugin, { scopeOf: tenantScope })
      ;(ctx.get(dynamisKey) as DynamisService).put([
        {
          point: GUEST_FORMS_POINT,
          key: MEDIA_ENGINES_POINT,
          id: '',
          scope: [],
          rank: 0,
          digest: `${MEDIA_ENGINES_POINT}@media`,
          item: {
            form: engineGuestForm,
            gives: ENGINES_GIVES,
            example: ENGINES_EXAMPLE,
            trial:
              'Publish it, then hand a file of a kind it names to Files: the engine is asked for it.',
          },
        },
        pictureDropboxExemplar,
      ])
      const clock = { now: () => instantTextOf(ctx, 'media') }
      ctx.plugin(
        createMediaPlugin({
          config,
          writeTo,
          timer,
          clock,
          representations: representationsOnSlots,
        }),
      )
    },
  },
})
