import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  modelDecisionPreparationKey,
  modelEmbeddingPreparationKey,
  modelGenerationPreparationKey,
  modelProfilesKey,
  modelRerankPreparationKey,
  modelRequestPreparationKey,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import type { createModelsAsking } from '@omne-harness/model-tools'
import { fail } from '@omne-harness/operation-result'
import { LISTING_REQUIREMENT_SOURCE } from '../model-access/index.ts'
import { withEffort } from '../tool-bindings/models.ts'
import { modelToolsHolder } from './holder.ts'

type Asking = ReturnType<typeof createModelsAsking>

/** The models of a tenant for a caller that is no tool call: judged as the list of models of that principal is. */
export const askerOf = (
  ctx: Context,
  asking: Asking,
  access: Readonly<{ principal: unknown; tenant: TenantId }>,
  identity: Parameters<Asking['asker']>[1],
) =>
  asking.asker(
    {
      ...access,
      profiles: () => ctx.get(modelProfilesKey, false),
      requirement: { modalities: ['text'], source: LISTING_REQUIREMENT_SOURCE },
      runtime: () => ctx.get(modelRuntimeKey, false),
      requests: () =>
        withEffort(ctx.get(modelRequestPreparationKey, false), modelToolsHolder(ctx).chatEffort),
      decisions: () => ctx.get(modelDecisionPreparationKey, false),
      generations: () => ctx.get(modelGenerationPreparationKey, false),
      embeddings: () => ctx.get(modelEmbeddingPreparationKey, false),
      reranks: () => ctx.get(modelRerankPreparationKey, false),
      media: {
        hold: async () =>
          fail({ kind: 'unavailable', operation: 'media.hold', reason: 'the port holds none' }),
      },
    },
    identity,
  )
