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
import { z } from 'zod'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { instantTextOf, runTimeOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import { ENGINES_EXAMPLE, ENGINES_GIVES, engineGuestForm } from './guest-engine.ts'
import { representationsOnSlots } from './running.ts'

const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
const MIB = 1024 * 1024
const GIB = 1024 * MIB
const HOUR_MS = 60 * 60 * 1000

/** A part is sent as base64 inside a message of the `input` limit: 256 KiB of bytes fit with room. */
export const mediaConfig = z.strictObject({
  writeTo: z.string().min(1).default('local'),
  maxBytes: z
    .strictObject({
      image: positive.default(20 * MIB),
      voice: positive.default(25 * MIB),
      video: positive.default(256 * MIB),
      file: positive.default(32 * MIB),
    })
    .prefault({}),
  /** Products a referrer inside the server stores: pictures and recordings are read whole to be measured. */
  productMaxBytes: z
    .strictObject({
      image: positive.default(20 * MIB),
      voice: positive.default(25 * MIB),
      video: positive.default(16 * GIB),
      file: positive.default(16 * GIB),
    })
    .prefault({}),
  partBytes: positive.max(512 * 1024).default(256 * 1024),
  uploadTtlMs: positive.default(24 * HOUR_MS),
  stagingTtlMs: positive.default(24 * HOUR_MS),
  variantCacheBytes: positive.default(64 * MIB),
  conversion: z
    .strictObject({
      timeoutMs: positive.default(120_000),
      queueLimit: positive.default(16),
      inlineTextBytes: positive.default(16 * 1024),
    })
    .prefault({}),
})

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
          item: { form: engineGuestForm, gives: ENGINES_GIVES, example: ENGINES_EXAMPLE },
        },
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
