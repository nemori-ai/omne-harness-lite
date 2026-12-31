import type { Context } from '@deepseek-ai/cordis'
import {
  modelDecisionPreparationKey,
  modelEmbeddingPreparationKey,
  modelGenerationPreparationKey,
  modelProfilesKey,
  modelRerankPreparationKey,
  modelRequestPreparationKey,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import { attachModels } from '@omne-harness/model-tools'
import { supportedReasoningEfforts, type ReasoningEffort } from '@omne-harness/model-contract'
import type { ModelRequestPreparation } from '@omne-harness/model-contract/provider'
import { fail } from '@omne-harness/operation-result'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { toolMediaStoreKey } from '@omne-harness/tool-cordis-contract/cordis'
import { toolProductHolder } from '@omne-harness/tool-host-local'
import { LISTING_REQUIREMENT_SOURCE } from '../model-access/index.ts'
import { modelToolsHolder } from '../model-tools/holder.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { domainCallerOf } from './domain-caller.ts'
import { holdLiveCall } from './live-calls.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>

/** Asks for the effort where the request names none and the model takes it; without an effort the preparation is as given. */
export function withEffort<P>(
  requests: ModelRequestPreparation<P> | undefined,
  effort: ReasoningEffort | null,
): ModelRequestPreparation<P> | undefined {
  if (requests === undefined || effort === null) return requests
  return {
    prepare(input) {
      const { assembled, profile } = input
      const named = assembled.parameters.some(({ kind }) => kind === 'reasoning-effort')
      if (named || !supportedReasoningEfforts(profile.definition).includes(effort))
        return requests.prepare(input)
      const asked = { kind: 'reasoning-effort', scale: 'unified', value: effort } as const
      return requests.prepare({
        ...input,
        assembled: { ...assembled, parameters: [...assembled.parameters, asked] },
      })
    },
  }
}

// As the call's principal and tenant, judged as a person's model list is; each service taken at each use, the
// session the verified one of the call, never a value the model gave; a product held as the host holds products.
export function bindReleaseModels(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  return holdLiveCall(
    ctx,
    parent,
    attachModels(scope, {
      principal: parent.principal,
      tenant: parent.tenant,
      call: parent.call,
      byProgram: parent.request.invocation.kind === 'programmatic',
      course: parent.request.course,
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
        async hold({ ref }) {
          const store = ctx.get(toolMediaStoreKey, false)
          if (store === undefined)
            return fail({
              kind: 'unavailable',
              operation: 'media.hold',
              reason: 'no provider stores products on this host',
            })
          const { principal, tenant, call } = parent
          return store.hold({ principal, tenant, holder: toolProductHolder(call), ref })
        },
      },
      async session() {
        const verifier = toolRuntimeHolder(ctx).verifier()
        return (await domainCallerOf(verifier, parent.principal, parent.tenant))?.session
      },
    }),
  )
}
