import type { Context, Plugin } from '@deepseek-ai/cordis'
import {
  modelClockKey,
  modelCommandsKey,
  modelCredentialKey,
  modelDecisionPreparationKey,
  modelEmbeddingPreparationKey,
  modelGenerationPreparationKey,
  modelLivePreparationKey,
  modelProfilesKey,
  modelRerankPreparationKey,
  modelRequestPreparationKey,
} from '@omne-harness/model-cordis-contract/cordis'
import {
  createDecisionPreparation,
  createEmbeddingPreparation,
  createGenerationPreparation,
  createLivePreparation,
  createRerankPreparation,
  type DecisionPreparationOptions,
} from '@omne-harness/model-host-local'
import { chatBindingsOf } from '@omne-harness/pi-ai-transport'
import {
  createModelRequestPreparationPlugin,
  serveModelDecisionPreparation,
  serveModelEmbeddingPreparation,
  serveModelGenerationPreparation,
  serveModelLivePreparation,
  serveModelRerankPreparation,
} from '@omne-harness/model-host-local/cordis'
import { modelTokenizersKey } from '@omne-harness/tokenizer-tiktoken/cordis'
import { defineRow } from '../../row.ts'
import { modelRequestPreparationConfig, type ModelRequestPreparationConfig } from './config.ts'
import { credentialLayerSupplier } from '../../model/credential-layer.ts'
import { releaseFamilies } from '../../model/families.ts'
import { qualifyingReads } from '../../model/commands-qualifying.ts'
import { modelReadersPortOf, modelSlotReadsOf } from '../../model/ports.ts'
import { dispatchesOnSlots } from '../../model/slot-reads.ts'
import { REPLY_CAPACITY_BYTES } from '../../reply-limits.ts'

const PROFILES_AWAY = Object.freeze({
  failure: Object.freeze({
    kind: 'unavailable',
    dependency: 'model-profiles',
    diagnostic: 'not-provided',
  }),
} as const)

/** The moment of the clock of Model in milliseconds; not a number while the clock is away or cannot be read. */
function millisOf(clock: Readonly<{ now(): string }> | undefined): number {
  try {
    return clock === undefined ? Number.NaN : Date.parse(clock.now())
  } catch {
    return Number.NaN
  }
}

const plugin: Plugin.Object = {
  name: 'model-request-preparation',
  inject: [modelCommandsKey, modelTokenizersKey],
  Config: modelRequestPreparationConfig,
  async apply(ctx: Context, config: ModelRequestPreparationConfig) {
    const executor = ctx.get(modelTokenizersKey)
    if (executor === undefined) throw new Error('modelTokenizers was not injected')
    const bindings = releaseFamilies(config, executor)
    const readers = modelReadersPortOf(ctx)
    if (readers === undefined)
      throw new Error(
        'model-request-preparation: the modelHostAuthority entry object of this release is not installed',
      )
    const reader = readers.bindReader(ctx)
    const supplierOf = credentialLayerSupplier(() => ctx.get(modelCredentialKey))
    // The profiles are read at each call: while they are away a call prepared by its model answers unavailable.
    const profiles: DecisionPreparationOptions<unknown>['profiles'] = {
      resolve: async input =>
        (await ctx.get(modelProfilesKey, false)?.resolve(input)) ?? PROFILES_AWAY,
    }
    serveModelDecisionPreparation(ctx, createDecisionPreparation({ profiles, supplierOf }))
    const { maxVectorBytes } = config
    serveModelEmbeddingPreparation(
      ctx,
      createEmbeddingPreparation({ profiles, supplierOf, maxVectorBytes }),
    )
    serveModelRerankPreparation(ctx, createRerankPreparation({ profiles, supplierOf }))
    serveModelLivePreparation(
      ctx,
      createLivePreparation({ profiles, supplierOf, tokenizers: executor }),
    )
    // The clock is read at each preparation: while it is away a generation is not prepared.
    serveModelGenerationPreparation(
      ctx,
      createGenerationPreparation({
        profiles,
        supplierOf,
        now: () => ctx.get(modelClockKey, false)?.now() ?? null,
        deadlineMs: config.generationDeadlineMs,
        sendWithinMs: config.generationSendWithinMs,
      }),
    )
    const preparation = createModelRequestPreparationPlugin({
      bindings: chatBindingsOf(bindings),
      supplierOf,
      // A call this session made on a slot it has since left is read where that slot keeps it.
      readFacts: commands => {
        const local = qualifyingReads(commands, access => reader.qualifyRead(access))
        return {
          dispatches: input => dispatchesOnSlots(modelSlotReadsOf(ctx), input, local.dispatches),
        }
      },
      now: () => millisOf(ctx.get(modelClockKey, false)),
      replyCapacityBytes: REPLY_CAPACITY_BYTES,
    })
    await ctx.plugin(preparation.plugin, { maxCitedCalls: config.maxCitedCalls })
  },
}

export const modelRequestPreparationRow = defineRow({
  row: 'model-request-preparation',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [
      modelRequestPreparationKey,
      modelDecisionPreparationKey,
      modelLivePreparationKey,
      modelGenerationPreparationKey,
      modelEmbeddingPreparationKey,
      modelRerankPreparationKey,
    ],
    injects: [modelCommandsKey, modelTokenizersKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin,
})
