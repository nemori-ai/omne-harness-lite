import { describe, expectTypeOf, it } from 'vitest'
import type {
  AskProblem,
  AskRefusal,
  Chatting,
  EmbeddingAsk,
  EmbeddingForm,
  EmbeddingModelRequest,
  EmbeddingProfile,
  EmbeddingPurpose,
  EmbeddingRequest,
  Embeddings,
  EmbeddingSpace,
  EmbeddingsShown,
  ModelFailure,
  ModelProfile,
  NamedEmbedding,
  NamedRerank,
  PackedVector,
  Ranking,
  ReadingItem,
  ReadingLimits,
  ReadingPart,
  RerankAsk,
  RerankModelRequest,
  RerankProfile,
  RerankRequest,
} from '@omne-harness/model-contract'

describe('the calls that read items', () => {
  it('ask about at least one item, each of at least one part', () => {
    expectTypeOf<EmbeddingAsk['items'][0]>().toEqualTypeOf<ReadingItem>()
    expectTypeOf<RerankAsk['documents'][0]>().toEqualTypeOf<ReadingItem>()
    expectTypeOf<ReadingItem[0]>().toEqualTypeOf<ReadingPart>()
    expectTypeOf<readonly []>().not.toExtend<ReadingItem>()
    expectTypeOf<readonly []>().not.toExtend<EmbeddingAsk['items']>()
  })

  it('are of one kind each: neither takes the ask or states the facts of the other', () => {
    expectTypeOf<EmbeddingRequest['kind']>().toEqualTypeOf<'embedding'>()
    expectTypeOf<RerankRequest['kind']>().toEqualTypeOf<'rerank'>()
    expectTypeOf<EmbeddingModelRequest['ask']>().toEqualTypeOf<EmbeddingAsk>()
    expectTypeOf<RerankModelRequest['ask']>().toEqualTypeOf<RerankAsk>()
    expectTypeOf<RerankProfile>().not.toHaveProperty('dimensions')
    expectTypeOf<EmbeddingProfile>().not.toHaveProperty('maxDocuments')
    expectTypeOf<EmbeddingProfile>().toExtend<ReadingLimits>()
    expectTypeOf<RerankProfile>().toExtend<ReadingLimits>()
    expectTypeOf<Chatting['profile']>().toEqualTypeOf<ModelProfile<'llm'>>()
  })

  it('give vectors with the space they stand in, one an item or a list an item, and never both', () => {
    expectTypeOf<Embeddings['space']>().toEqualTypeOf<EmbeddingSpace>()
    expectTypeOf<Embeddings['form']>().toEqualTypeOf<EmbeddingForm>()
    expectTypeOf<EmbeddingsShown>().not.toHaveProperty('vectors')
    type Single = Extract<Embeddings, { form: 'single' }>
    type Many = Extract<Embeddings, { form: 'many' }>
    expectTypeOf<Single['vectors'][number]>().toEqualTypeOf<PackedVector>()
    expectTypeOf<Many['vectors'][number]>().toEqualTypeOf<readonly PackedVector[]>()
  })

  it('give an order of documents by their place', () => {
    expectTypeOf<Ranking[number]>().toEqualTypeOf<Readonly<{ document: number; score: number }>>()
  })

  it('take the listed purposes, and one of a model alone only under its mark', () => {
    expectTypeOf<'query'>().toExtend<EmbeddingPurpose>()
    expectTypeOf<'x-qa-query'>().toExtend<EmbeddingPurpose>()
    expectTypeOf<'qa-query'>().not.toExtend<EmbeddingPurpose>()
  })

  it('are refused with every place to correct, as a failure of Model', () => {
    expectTypeOf<AskRefusal>().toExtend<ModelFailure>()
    expectTypeOf<AskRefusal['problems'][0]>().toEqualTypeOf<AskProblem>()
  })

  it('are named by their model, with what is given judged and not trusted', () => {
    expectTypeOf<NamedEmbedding['items']>().toEqualTypeOf<readonly unknown[]>()
    expectTypeOf<NamedRerank['documents']>().toEqualTypeOf<readonly unknown[]>()
  })
})
