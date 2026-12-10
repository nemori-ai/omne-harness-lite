import type { ContentBlock } from '@omne-harness/content-block'
import type {
  ControlState,
  DecisionAnswers,
  DecisionAsk,
  LiveAsk,
  LiveCommand,
  LiveCommandOutcome,
  LiveCommandReceipt,
  LiveEvent,
  LiveFrame,
  LiveMedia,
  LiveModelRequest,
  LivePhaseRefusal,
  MediaFrame,
  MediaWrite,
  ModelLiveCalls,
  ModelModality,
  ModelOperationId,
} from '@omne-harness/model-contract'
import type { ModelLivePreparation } from '@omne-harness/model-contract/provider'
import { expectTypeOf, it } from 'vitest'

type Calls = ModelLiveCalls<string>
type Answer<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>

it('a command is either words said into the call or a decision asked on it', () => {
  expectTypeOf<LiveCommand['type']>().toEqualTypeOf<'say' | 'decide'>()
  type Say = Extract<LiveCommand, { type: 'say' }>
  type Decide = Extract<LiveCommand, { type: 'decide' }>
  expectTypeOf<Say['use']>().toEqualTypeOf<'directive' | 'context' | 'speak'>()
  expectTypeOf<Say['content']>().toEqualTypeOf<readonly ContentBlock[]>()
  expectTypeOf<Decide>().toEqualTypeOf<
    Readonly<{
      type: 'decide'
      ask: DecisionAsk
      tag: string | null
      at: Readonly<{ startMs: number; endMs: number }> | null
    }>
  >()
  expectTypeOf<Parameters<Calls['command']>[0]['command']>().toEqualTypeOf<LiveCommand>()
})

it('a command is taken once; sent again it is seen with its outcome so far', () => {
  expectTypeOf<Answer<Calls['command']>>().toExtend<
    { ok: LiveCommandReceipt } | { failure: unknown }
  >()
  expectTypeOf<Extract<LiveCommandReceipt, { state: 'seen' }>['outcome']>().toEqualTypeOf<
    LiveCommandOutcome | 'pending'
  >()
  expectTypeOf<'accepted'>().toExtend<LiveCommandOutcome>()
  expectTypeOf<'pending'>().not.toExtend<LiveCommandOutcome>()
  expectTypeOf<LivePhaseRefusal>().toEqualTypeOf<'not-open' | 'closing' | 'settled'>()
})

it('an end answers the control state, as a cancel does', () => {
  expectTypeOf<Answer<Calls['end']>>().toExtend<{ ok: ControlState } | { failure: unknown }>()
  expectTypeOf<'end'>().toExtend<Extract<ControlState, { kind: 'requested' }>['intent']>()
})

it('events are numbered frames, and a run of dropped numbers is a gap', () => {
  expectTypeOf<LiveEvent['t']>().toEqualTypeOf<
    'started' | 'transcript' | 'answer' | 'decided' | 'delegation' | 'asleep' | 'command'
  >()
  expectTypeOf<Extract<LiveEvent, { t: 'decided' }>>().toEqualTypeOf<
    Readonly<{
      t: 'decided'
      id: ModelOperationId
      tag: string | null
      answers: DecisionAnswers
      startMs: number | null
      endMs: number | null
    }>
  >()
  expectTypeOf<Extract<LiveEvent, { t: 'command' }>['id']>().toEqualTypeOf<ModelOperationId>()
  expectTypeOf<Extract<LiveFrame, { seq: number }>['event']>().toEqualTypeOf<LiveEvent>()
  expectTypeOf<{ gap: { from: number; to: number } }>().toExtend<LiveFrame>()
})

it('media frames are neither numbered nor kept, and a write says what became of the frame', () => {
  expectTypeOf<MediaFrame['modality']>().toEqualTypeOf<ModelModality>()
  expectTypeOf<ReturnType<LiveMedia['write']>>().toEqualTypeOf<MediaWrite>()
  expectTypeOf<MediaWrite>().toEqualTypeOf<'sent' | 'dropped' | { readonly refused: 'modality' }>()
  expectTypeOf<Answer<Calls['media']>>().toExtend<{ ok: LiveMedia } | { failure: unknown }>()
})

it('the preparation forms a live request from a model and the instructions', () => {
  type Prepare = ModelLivePreparation<string>['prepare']
  expectTypeOf<Parameters<Prepare>[0]['instructions']>().toEqualTypeOf<string>()
  expectTypeOf<Answer<Prepare>>().toExtend<{ ok: LiveModelRequest } | { failure: unknown }>()
})

it('a live request may ask questions, each of one side, with a line; the answer names the question and the side (C503)', () => {
  expectTypeOf<LiveAsk>().toEqualTypeOf<
    Readonly<{ name: string; about: 'caller' | 'model'; instructions: string; from: number }>
  >()
  expectTypeOf<LiveModelRequest['asks']>().toEqualTypeOf<readonly LiveAsk[] | undefined>()
  expectTypeOf<Extract<LiveEvent, { t: 'answer' }>>().toEqualTypeOf<
    Readonly<{
      t: 'answer'
      name: string
      who: 'caller' | 'model'
      probability: number
      startMs: number
      endMs: number
    }>
  >()
})
