import type { EmbeddingAsk } from './embedding-call.ts'
import type { AskRefusal } from './reading-item.ts'
import type { ModelFailure } from './result.ts'
import type { Outcome } from '@omne-harness/operation-result'
import type { Access, Adoption, EmbeddingModelRequest } from './root.ts'

/** Forms the fixed request of one embedding call, or says every place of the ask the model does not take. */
export interface ModelEmbeddingPreparation<P> {
  prepare(
    input: Access<P> & Readonly<{ model: string; ask: EmbeddingAsk; source: Adoption }>,
  ): Promise<Outcome<EmbeddingModelRequest, ModelFailure | AskRefusal>>
}
