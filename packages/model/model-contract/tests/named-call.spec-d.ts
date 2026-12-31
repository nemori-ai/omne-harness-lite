import type { ContentReference } from '@omne-harness/content-block'
import type {
  ConversationRequest,
  DecisionsModelRequest,
  GenerationModelRequest,
  LiveModelRequest,
  LlmModelRequest,
  NamedCallEnd,
  NamedCallProduct,
  NamedCallOrigin,
  NamedCallPorts,
  NamedCallProblem,
  NamedCallRefusal,
  NamedChat,
  NamedDecision,
  NamedGeneration,
  NamedLive,
  NamedOpening,
} from '@omne-harness/model-contract'
import {
  formNamedChat,
  formNamedDecision,
  formNamedGeneration,
  formNamedLive,
  namedCallEnd,
} from '@omne-harness/model-contract'
import { expectTypeOf, it } from 'vitest'

it('each kind of named call forms the fixed request of its kind of model, or says why none is formed', () => {
  type Formed<F extends (...given: never[]) => unknown> = Awaited<ReturnType<F>>
  expectTypeOf<Formed<typeof formNamedChat<string>>>().toEqualTypeOf<
    { ok: LlmModelRequest } | { failure: NamedCallRefusal }
  >()
  expectTypeOf<Formed<typeof formNamedDecision<string>>>().toEqualTypeOf<
    { ok: DecisionsModelRequest } | { failure: NamedCallRefusal }
  >()
  expectTypeOf<Formed<typeof formNamedGeneration<string>>>().toEqualTypeOf<
    { ok: GenerationModelRequest } | { failure: NamedCallRefusal }
  >()
  expectTypeOf<Formed<typeof formNamedLive<string>>>().toEqualTypeOf<
    { ok: LiveModelRequest } | { failure: NamedCallRefusal }
  >()
  expectTypeOf<NamedCallRefusal['kind']>().toEqualTypeOf<'unavailable' | 'refused'>()
  expectTypeOf<
    NonNullable<NamedCallRefusal['problems']>[number]
  >().toEqualTypeOf<NamedCallProblem>()
})

it('a named call is asked with what the caller gave: the ports of Model, whose call it is, and the fields of its kind', () => {
  expectTypeOf<Parameters<typeof formNamedChat<string>>[0]>().toEqualTypeOf<
    Pick<NamedCallPorts<string>, 'profiles' | 'requests'>
  >()
  expectTypeOf<Parameters<typeof formNamedLive<string>>[0]>().toEqualTypeOf<
    Pick<NamedCallPorts<string>, 'lives'>
  >()
  expectTypeOf<Parameters<typeof formNamedChat<string>>[2]>().toEqualTypeOf<NamedCallOrigin>()
  expectTypeOf<NonNullable<NamedChat['media']>[number]>().toEqualTypeOf<ContentReference>()
  expectTypeOf<NonNullable<NamedChat['opening']>>().toEqualTypeOf<NamedOpening>()
  expectTypeOf<NonNullable<NamedOpening['again']>>().toBeBoolean()
  expectTypeOf<NamedDecision['ask']>().toBeUnknown()
  expectTypeOf<NamedGeneration['parameters'][string]>().toBeUnknown()
  expectTypeOf<NonNullable<NamedLive['history']>[number]>().toBeUnknown()
})

it('the end of a named call is one of three, and only a completed one says whether it hit the output limit', () => {
  expectTypeOf<ReturnType<typeof namedCallEnd>>().toEqualTypeOf<NamedCallEnd>()
  expectTypeOf<Extract<NamedCallProduct, { kind: 'text' }>['text']>().toBeString()
  expectTypeOf<NamedCallEnd['kind']>().toEqualTypeOf<'failed' | 'interrupted' | 'completed'>()
  expectTypeOf<Extract<NamedCallEnd, { kind: 'completed' }>['limit']>().toBeBoolean()
})

it('a step of a conversation sets what a named chat may, less what the conversation itself says', () => {
  expectTypeOf<keyof ConversationRequest>().toEqualTypeOf<
    'model' | 'reasoningEffort' | 'maxOutputTokens' | 'output'
  >()
  expectTypeOf<ConversationRequest['reasoningEffort']>().toEqualTypeOf<
    NamedChat['reasoningEffort']
  >()
})
