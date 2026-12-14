import type { Context } from '@deepseek-ai/cordis'
import { createSoundExtractor } from '@omne-harness/media-adapters'
import type { ConverterEngine } from '@omne-harness/media-contract'
import { mediaEnginesKey } from '@omne-harness/media-cordis-contract/cordis'
import {
  createTranscribeEngine,
  createVideoTranscribeEngine,
} from '@omne-harness/media-engine-transcribe'
import { z } from 'zod'
import { providerKeyOf } from '../../assets/provider-keys.ts'
import { defineRow } from '../../row.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { releaseVideoReader, videoBindingConfig } from '../tool-bindings/video.ts'

export const mediaEngineTranscribeConfig = z.strictObject({
  endpoint: z.url().default('https://openrouter.ai/api/v1/audio/transcriptions'),
  /** The video decoder; with it the engine video.transcribe is registered beside voice.transcribe. */
  video: videoBindingConfig.optional(),
})

type TranscribeKey = Parameters<typeof createTranscribeEngine>[0]['key']

/** voice.transcribe, and video.transcribe where the release has a video decoder. */
export function transcribeEngines(
  config: z.output<typeof mediaEngineTranscribeConfig>,
  key: TranscribeKey,
): readonly ConverterEngine[] {
  const { endpoint, video } = config
  const voice = createTranscribeEngine({ endpoint, key })
  const reader = releaseVideoReader(video)
  if (reader === null) return [voice]
  const extract = createSoundExtractor(reader)
  return [voice, createVideoTranscribeEngine({ endpoint, key, extract })]
}

/** The transcription engines, with the OpenRouter key of the tenant that asks, else the deployment's. */
export const mediaEngineTranscribeRow = defineRow({
  row: 'media-engine-transcribe',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [mediaEnginesKey, settingsSecretCustodyKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'media-engine-transcribe',
    inject: [mediaEnginesKey, settingsSecretCustodyKey],
    Config: mediaEngineTranscribeConfig,
    apply(ctx: Context, raw: unknown) {
      const keyOf = providerKeyOf('openrouter', ctx.settingsSecretCustody)
      const config = mediaEngineTranscribeConfig.parse(raw ?? {})
      for (const engine of transcribeEngines(config, async access => keyOf(access.tenant)))
        ctx.mediaEngines.register(engine)
    },
  },
})
