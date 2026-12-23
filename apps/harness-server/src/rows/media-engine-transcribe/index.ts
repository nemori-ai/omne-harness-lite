import type { Context } from '@deepseek-ai/cordis'
import type { PrincipalIssuer } from '@omne-harness/identity'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { createSoundExtractor } from '@omne-harness/media-adapters'
import type { ConverterEngine } from '@omne-harness/media-contract'
import { mediaEnginesKey, mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import {
  createTranscribeEngine,
  createVideoTranscribeEngine,
  type TranscriptionPorts,
} from '@omne-harness/media-engine-transcribe'
import {
  modelGenerationPreparationKey,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import { z } from 'zod'
import { TRANSCRIPTION_COMPONENT, TRANSCRIPTION_WORK_OWNER } from '../../model/principals.ts'
import { defineRow } from '../../row.ts'
import { monotonicClock } from '../../shutdown.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { releaseVideoReader, videoDecoderConfig } from '../video-decoder.ts'

export const mediaEngineTranscribeConfig = z.strictObject({
  /** The video decoder; with it the engine video.transcribe is registered beside voice.transcribe. */
  video: videoDecoderConfig.optional(),
})

const POLL_MS = 100
const LET_GO_MS = 60_000

/** The session that asks makes the call, else this component for the tenant: a login may not. Model verifies either. */
function transcriptionWork(issuer: PrincipalIssuer): TranscriptionPorts<unknown>['workOf'] {
  const actor = issuer.issueSystem({ component: TRANSCRIPTION_COMPONENT })
  if ('failure' in actor) throw new Error('media-engine-transcribe: cannot issue its principal')
  return ({ principal, tenant }) => {
    const session = sessionWorkOf(principal, tenant)
    if (session !== undefined) return session
    const work = { owner: TRANSCRIPTION_WORK_OWNER, work: 'recording' }
    const issued = issuer.issueActingForTenant({ actor: actor.ok, tenant, work })
    return 'ok' in issued ? { principal: issued.ok, session: null } : undefined
  }
}

export const transcriptionPortsOf = (
  ctx: Context,
  workOf: TranscriptionPorts<unknown>['workOf'],
): TranscriptionPorts<unknown> => ({
  model: () => ctx.get(modelRuntimeKey, false) ?? undefined,
  preparation: () => ctx.get(modelGenerationPreparationKey, false) ?? undefined,
  uploads: () => ctx.get(mediaKey, false)?.uploads,
  workOf,
  pollMs: POLL_MS,
  letGoMs: LET_GO_MS,
  now: () => monotonicClock.now(),
  wait: ms => monotonicClock.after(ms).promise,
})

/** voice.transcribe, and video.transcribe where the release has a video decoder. */
export function transcribeEngines(
  { video }: z.output<typeof mediaEngineTranscribeConfig>,
  ports: TranscriptionPorts<unknown>,
): readonly ConverterEngine[] {
  const voice = createTranscribeEngine(ports)
  const reader = releaseVideoReader(video)
  if (reader === null) return [voice]
  return [voice, createVideoTranscribeEngine(ports, createSoundExtractor(reader))]
}

/** The transcription engines: each conversion is a call of Model, the work of the session that asks. */
export const mediaEngineTranscribeRow = defineRow({
  row: 'media-engine-transcribe',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [mediaEnginesKey, modelRuntimeKey, modelGenerationPreparationKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'media-engine-transcribe',
    inject: [mediaEnginesKey, modelRuntimeKey, modelGenerationPreparationKey, principalIssuerKey],
    Config: mediaEngineTranscribeConfig,
    apply(ctx: Context, raw: unknown) {
      const config = mediaEngineTranscribeConfig.parse(raw ?? {})
      const workOf = transcriptionWork(ctx.get(principalIssuerKey) as PrincipalIssuer)
      for (const engine of transcribeEngines(config, transcriptionPortsOf(ctx, workOf)))
        ctx.mediaEngines.register(engine)
    },
  },
})
