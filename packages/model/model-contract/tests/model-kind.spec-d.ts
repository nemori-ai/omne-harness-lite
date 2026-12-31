import type { ContentReference } from '@omne-harness/content-block'
import { describe, expectTypeOf, it } from 'vitest'
import {
  KIND_TRAITS,
  type LlmModelRequest,
  type KindTraits,
  type LlmProfile,
  type ModelKind,
  type ModelProfileDefinition,
  type ProfileCommon,
  type ProfileIdentity,
  type DecisionsModelRequest,
  type EmbeddingModelRequest,
  type EmbeddingProfile,
  type EmbeddingRequest,
  type RerankModelRequest,
  type RerankProfile,
  type RerankRequest,
  type LiveCounting,
  type LiveLimits,
  type LiveModelRequest,
  type LiveProfile,
  type LiveRequest,
  type DecisionsProfile,
  type DecisionsRequest,
  type GenerationExample,
  type GenerationGuide,
  type GenerationModelRequest,
  type GenerationNote,
  type GenerationProblem,
  type GenerationProfile,
  type GenerationProfileTerms,
  type GenerationRequest,
  type GenerationMediaOutput,
  type GenerationOutput,
  type GenerationMedia,
  type GenerationMediaModality,
  type GenerationParameter,
  type GenerationParameterDeclaration,
  type GenerationParameterName,
  type GenerationParameterNames,
  type GenerationParameterNotes,
  type GenerationRequestHead,
  type GenerationRule,
  type GenerationTask,
  type GenerationTaskName,
  type GenerationValueRule,
  type FixedModelRequest,
  type LlmRequest,
  type ModelNeed,
  type ProfileKind,
  type ProfileListInput,
  type ProfileResolveInput,
  type RequestCommon,
} from '../src/index.ts'

describe('a generation call', () => {
  it('names its parameters from the vocabulary, gives one output, and its head leaves the parameters out', () => {
    expectTypeOf<GenerationParameter['name']>().toEqualTypeOf<GenerationParameterName>()
    expectTypeOf<GenerationParameterDeclaration['value']>().toEqualTypeOf<GenerationValueRule>()
    expectTypeOf<GenerationProfile['output']>().toEqualTypeOf<readonly [GenerationOutput]>()
    expectTypeOf<GenerationMediaOutput>().toEqualTypeOf<'image' | 'video' | 'voice'>()
    expectTypeOf<GenerationOutput>().toEqualTypeOf<'text' | GenerationMediaOutput>()
    expectTypeOf<GenerationMediaModality>().toEqualTypeOf<'image' | 'voice' | 'video'>()
    expectTypeOf<
      Extract<GenerationValueRule, { kind: 'media' }>['modality']
    >().toEqualTypeOf<GenerationMediaModality>()
    expectTypeOf<GenerationProfile['input'][number]>().toEqualTypeOf<
      'text' | 'image' | 'voice' | 'video'
    >()
    expectTypeOf<GenerationRequestHead>().not.toHaveProperty('parameters')
  })

  it('binds its parameters by rules, and judges a call by what the profile declares of them', () => {
    expectTypeOf<GenerationRule['kind']>().toEqualTypeOf<'apart' | 'needs' | 'some' | 'when'>()
    expectTypeOf<GenerationProfile>().toExtend<GenerationProfileTerms>()
    type Some = Extract<GenerationRule, { kind: 'some' }>
    expectTypeOf<Some['of']>().toEqualTypeOf<GenerationParameterNames>()
    expectTypeOf<GenerationParameterNames[0]>().toEqualTypeOf<GenerationParameterName>()
    expectTypeOf<GenerationProblem['parameter']>().toEqualTypeOf<string>()
  })

  it('says how a model is used beside its profile: at least one task, each with parameters to copy, and a basis for every note', () => {
    expectTypeOf<GenerationGuide['tasks'][0]>().toEqualTypeOf<GenerationTask>()
    expectTypeOf<GenerationTask['task']>().toEqualTypeOf<GenerationTaskName>()
    expectTypeOf<GenerationTask['parameters']>().toEqualTypeOf<GenerationExample>()
    expectTypeOf<keyof GenerationExample>().toEqualTypeOf<GenerationParameterName>()
    expectTypeOf<GenerationNote['basis']['kind']>().toEqualTypeOf<'measured' | 'documented'>()
    expectTypeOf<GenerationProfile>().not.toHaveProperty('guide')
    expectTypeOf<GenerationGuide['media']>().toEqualTypeOf<GenerationParameterNotes>()
  })

  it('gives a media parameter at least one content reference, never bytes', () => {
    expectTypeOf<GenerationMedia>().toEqualTypeOf<
      readonly [ContentReference, ...ContentReference[]]
    >()
    expectTypeOf<GenerationParameter['value']>().toEqualTypeOf<string | boolean | GenerationMedia>()
  })
})

describe('the kinds of model', () => {
  it('has the traits of every kind, and no kind is left out', () => {
    expectTypeOf(KIND_TRAITS).toExtend<Readonly<Record<ModelKind, KindTraits>>>()
    expectTypeOf<keyof typeof KIND_TRAITS>().toEqualTypeOf<ModelKind>()
  })

  it('the kind runs through the identity, the definition and the request', () => {
    expectTypeOf<ProfileIdentity['kind']>().toEqualTypeOf<ModelKind>()
    expectTypeOf<ModelProfileDefinition<'llm'>>().toEqualTypeOf<ProfileCommon & LlmProfile>()
    expectTypeOf<LlmProfile['kind']>().toEqualTypeOf<'llm'>()
    expectTypeOf<ModelProfileDefinition<'decisions'>>().toEqualTypeOf<
      ProfileCommon & DecisionsProfile
    >()
    expectTypeOf<ModelProfileDefinition<'live'>>().toEqualTypeOf<ProfileCommon & LiveProfile>()
    expectTypeOf<LiveProfile['limits']>().toEqualTypeOf<LiveLimits>()
    expectTypeOf<LiveProfile['counting']>().toEqualTypeOf<LiveCounting>()
    expectTypeOf<keyof LiveLimits>().toEqualTypeOf<
      'instructionsTokens' | 'historyMessages' | 'historyTokens' | 'commandTokens'
    >()
    expectTypeOf<ModelProfileDefinition<'generation'>>().toEqualTypeOf<
      Omit<ProfileCommon, 'output' | 'input'> & GenerationProfile
    >()
    expectTypeOf<ModelProfileDefinition<'llm'>['input'][number]>().toEqualTypeOf<
      'text' | 'image' | 'voice'
    >()
    expectTypeOf<FixedModelRequest>().toEqualTypeOf<
      | LlmModelRequest
      | DecisionsModelRequest
      | LiveModelRequest
      | GenerationModelRequest
      | EmbeddingModelRequest
      | RerankModelRequest
    >()
    expectTypeOf<EmbeddingModelRequest>().toEqualTypeOf<RequestCommon & EmbeddingRequest>()
    expectTypeOf<RerankModelRequest>().toEqualTypeOf<RequestCommon & RerankRequest>()
    expectTypeOf<ModelProfileDefinition<'embedding'>>().toEqualTypeOf<
      Omit<ProfileCommon, 'output' | 'input'> & EmbeddingProfile
    >()
    expectTypeOf<ModelProfileDefinition<'rerank'>>().toEqualTypeOf<
      Omit<ProfileCommon, 'output' | 'input'> & RerankProfile
    >()
    expectTypeOf<ModelProfileDefinition<'embedding' | 'rerank'>>().not.toHaveProperty('output')
    expectTypeOf<GenerationModelRequest>().toEqualTypeOf<RequestCommon & GenerationRequest>()
    expectTypeOf<LiveModelRequest>().toEqualTypeOf<RequestCommon & LiveRequest>()
    expectTypeOf<FixedModelRequest['kind']>().toExtend<ModelKind>()
    expectTypeOf<LlmModelRequest>().toEqualTypeOf<RequestCommon & LlmRequest>()
    expectTypeOf<DecisionsModelRequest>().toEqualTypeOf<RequestCommon & DecisionsRequest>()
    expectTypeOf<ProfileKind>().toEqualTypeOf<FixedModelRequest['kind']>()
  })

  it('a need names the kind of model it asks for, and the inputs to the profiles carry it', () => {
    expectTypeOf<ModelNeed<'decisions'>['kind']>().toEqualTypeOf<'decisions'>()
    expectTypeOf<ProfileListInput<string, 'llm'>['required']>().toEqualTypeOf<ModelNeed<'llm'>>()
    expectTypeOf<ProfileResolveInput<string, 'decisions'>['required']>().toEqualTypeOf<
      ModelNeed<'decisions'>
    >()
    // @ts-expect-error -- a need of no kind
    const unnamed: ModelNeed = { source: { owner: 'o', record: 'r', revision: '1', digest: 'd' } }
    expectTypeOf(unnamed).toExtend<object>()
  })

  it('a table that leaves a kind out does not compile', () => {
    const partial = { llm: KIND_TRAITS.llm, decisions: KIND_TRAITS.decisions }
    // @ts-expect-error -- `live` is missing
    const table: Readonly<Record<ModelKind, KindTraits>> = partial
    expectTypeOf(table).toExtend<object>()
  })
})
