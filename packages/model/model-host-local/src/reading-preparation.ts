import {
  chosenDimensions,
  EMBEDDING_REPRESENTATION,
  embeddingProblems,
  RERANK_REPRESENTATION,
  rerankProblems,
} from '@omne-harness/model-contract'
import type {
  ModelEmbeddingPreparation,
  ModelRerankPreparation,
} from '@omne-harness/model-contract/provider'
import { preparesOnce, type AskedOnceOptions } from './asked-once.ts'

/** Forms an embedding request that says its length, so that what comes back can be told by the request alone. */
export function createEmbeddingPreparation<P>(
  options: AskedOnceOptions<P> & Readonly<{ maxVectorBytes: number }>,
): ModelEmbeddingPreparation<P> {
  const { maxVectorBytes } = options
  if (!Number.isSafeInteger(maxVectorBytes) || maxVectorBytes < 1)
    throw new RangeError('maxVectorBytes must be a positive integer')
  return {
    prepare: preparesOnce(options, {
      kind: 'embedding',
      representation: EMBEDDING_REPRESENTATION,
      otherKind: 'not-an-embedding-model',
      fit: (profile, given) => ({
        ask: { ...given, dimensions: chosenDimensions(profile, given) },
        problems: embeddingProblems(profile, given, maxVectorBytes),
      }),
    }),
  }
}

export function createRerankPreparation<P>(
  options: AskedOnceOptions<P>,
): ModelRerankPreparation<P> {
  return {
    prepare: preparesOnce(options, {
      kind: 'rerank',
      representation: RERANK_REPRESENTATION,
      otherKind: 'not-a-rerank-model',
      fit: (profile, ask) => ({ ask, problems: rerankProblems(profile, ask) }),
    }),
  }
}
