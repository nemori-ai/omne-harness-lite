import type { AskRefusal } from './reading-item.ts'
import type { RerankAsk } from './rerank-call.ts'
import type { ModelFailure } from './result.ts'
import type { Outcome } from '@omne-harness/operation-result'
import type { Access, Adoption, RerankModelRequest } from './root.ts'

/** Forms the fixed request of one rerank call, or says every place of the ask the model does not take. */
export interface ModelRerankPreparation<P> {
  prepare(
    input: Access<P> & Readonly<{ model: string; ask: RerankAsk; source: Adoption }>,
  ): Promise<Outcome<RerankModelRequest, ModelFailure | AskRefusal>>
}
