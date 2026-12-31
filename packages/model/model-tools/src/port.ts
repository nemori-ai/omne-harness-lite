import type { TenantId } from '@omne-harness/legal-identity'
import type { ModalityRequirement, ModelRuntime } from '@omne-harness/model-contract'
import type {
  ModelDecisionPreparation,
  ModelEmbeddingPreparation,
  ModelGenerationPreparation,
  ModelProfiles,
  ModelRerankPreparation,
  ModelRequestPreparation,
} from '@omne-harness/model-contract/provider'
import type {
  ToolExecutionContext,
  ToolExecutionScope,
  ToolMediaSink,
} from '@omne-harness/tool-contract/provider'

/** What the Models tool reaches for one call. Nothing of it comes from the model. */
export type ModelsCallSource = Readonly<{
  principal: unknown
  tenant: TenantId
  /** The reference of this call as Tool names it. */
  call: string
  byProgram: boolean
  course: string | undefined
  profiles(): ModelProfiles<unknown> | undefined
  /** The requirement a model list is judged by: the same one the model list of a person uses. */
  requirement: ModalityRequirement
  runtime(): Pick<ModelRuntime<unknown>, 'calls' | 'consumption'> | undefined
  requests(): ModelRequestPreparation<unknown> | undefined
  decisions(): ModelDecisionPreparation<unknown> | undefined
  generations(): ModelGenerationPreparation<unknown> | undefined
  embeddings(): ModelEmbeddingPreparation<unknown> | undefined
  reranks(): ModelRerankPreparation<unknown> | undefined
  /** Makes this tool call hold a product its Model call stored: the holder is Tool's, for this call. */
  media: Pick<ToolMediaSink, 'hold'>
  /** The session this call runs for; undefined when it cannot be read now. */
  session(): Promise<string | undefined>
}>

/** Keyed by the call's abort signal: a checkpoint segment gets a narrowed context that keeps it. */
const attachments = new WeakMap<AbortSignal, ModelsCallSource>()

export function modelsOf(
  context: Pick<ToolExecutionContext, 'signal'>,
): ModelsCallSource | undefined {
  return attachments.get(context.signal)
}

export function attachModels(
  scope: ToolExecutionScope,
  source: ModelsCallSource,
): ToolExecutionScope {
  const context = scope.context
  attachments.set(context.signal, source)
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context,
    limits: scope.limits,
    finish(exit) {
      if (finished !== undefined) return finished
      if (attachments.get(context.signal) === source) attachments.delete(context.signal)
      finished = Promise.resolve().then(() => scope.finish(exit))
      return finished
    },
  }
}
