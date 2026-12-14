import { expectTypeOf, it } from 'vitest'
import { byQuestionKind, byReplyKind } from '../src/index.ts'
import type {
  CardRef,
  FormAnswer,
  FormReply,
  Question,
  Reply,
  CommandResult,
  HumanInterventionCommands,
  HumanInterventionQueries,
  OperationRef,
  RequestRef,
  SubmitReply,
  ReceiverGeneration,
  Revision,
  RecoveryQueries,
  RecoveryCommands,
} from '../src/index.ts'

it('keeps unrelated references and query/write interfaces distinct', () => {
  expectTypeOf<OperationRef>().not.toEqualTypeOf<RequestRef>()
  expectTypeOf<CardRef>().not.toEqualTypeOf<RequestRef>()
  expectTypeOf<ReceiverGeneration>().not.toEqualTypeOf<Revision>()
  expectTypeOf<RecoveryQueries<unknown>>().not.toHaveProperty('bindReceiver')
  expectTypeOf<RecoveryCommands<unknown>>().not.toHaveProperty('readInbox')
  expectTypeOf<HumanInterventionCommands<unknown>>().not.toHaveProperty('getCard')
  expectTypeOf<HumanInterventionQueries<unknown>>().not.toHaveProperty('submitReply')
  expectTypeOf<
    Parameters<HumanInterventionCommands<unknown>['submitReply']>[1]
  >().toEqualTypeOf<SubmitReply>()
  expectTypeOf<
    Awaited<ReturnType<HumanInterventionCommands<unknown>['submitReply']>>
  >().toEqualTypeOf<CommandResult<'submitReply'>>()
})

it('gives a secret field of a form reply no place for a value', () => {
  type SecretAnswer = Extract<FormAnswer, Readonly<{ kind: 'secret' }>>
  expectTypeOf<SecretAnswer>().toEqualTypeOf<Readonly<{ kind: 'secret' }>>()
  expectTypeOf<FormReply['fields'][number]['value']>().toEqualTypeOf<FormAnswer>()
  // @ts-expect-error A secret answer keeps only the mark.
  const smuggled: SecretAnswer = { kind: 'secret', value: 'plain' }
  void smuggled
})

it('does not compile a branch that leaves out a kind of card or reply', () => {
  const question = {} as Question
  const reply = {} as Reply
  const zero = () => 0
  expectTypeOf(
    byQuestionKind(question, { question: zero, extension: zero, release: zero, form: zero }),
  ).toEqualTypeOf<number>()
  // @ts-expect-error The form kind has no case.
  byQuestionKind(question, { question: zero, extension: zero, release: zero })
  // @ts-expect-error The form kind has no case.
  byReplyKind(reply, { selection: zero, text: zero, decline: zero })
})
