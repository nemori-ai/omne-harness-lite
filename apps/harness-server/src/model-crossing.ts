import { fail } from '@omne-harness/operation-result'
import { type ModelResultReceiver, type ModelRuntime } from '@omne-harness/model-contract'
import {
  answerCalls,
  crossingCalls,
  type CalleePorts,
  type CallerPorts,
  type CallReply,
  type CrossedPort,
} from './port-crossing.ts'
import { resultCrossing } from './result-crossing.ts'

export const MODEL_CALL_TOPIC = 'model.call'
export const MALFORMED_MODEL_CROSSING =
  'a model call that crosses names who asks, a tenant, a session, an operation and its input'
export const MODEL_RESULT_TOPIC = 'model.result'
export const MALFORMED_MODEL_RESULT =
  'a model result that crosses names who sends it, a tenant, a session, and a delivery with its consumer'

/** The operations of the model runtime a session's process sends to the slot of a call. */
export type CrossedModelCalls = ModelRuntime<unknown>['calls']
type Op = keyof CrossedModelCalls

const MODEL: CrossedPort<Op> = {
  topic: MODEL_CALL_TOPIC,
  malformed: MALFORMED_MODEL_CROSSING,
  lost: (_op, diagnostic) =>
    fail({ kind: 'unavailable', dependency: 'model-call-crossing', diagnostic }),
  denied: () => fail({ kind: 'denied', action: 'model-call-crossing' }),
}

const opsOf = (local: CrossedModelCalls) => ({
  admit: (input: never) => local.admit(input),
  inspect: (input: never) => local.inspect(input),
  contact: (input: never) => local.contact(input),
  dispatches: (input: never) => local.dispatches(input),
  cancel: (input: never) => local.cancel(input),
})

export function answerModelCalls(
  ports: CalleePorts,
  local: CrossedModelCalls,
): (asking: unknown) => Promise<CallReply> {
  return answerCalls(MODEL, ports, opsOf(local))
}

export function crossingModelCalls(
  ports: CallerPorts,
  local: CrossedModelCalls,
): CrossedModelCalls {
  const cross = crossingCalls(MODEL, ports, opsOf(local))
  return {
    admit: input => cross('admit', input) as never,
    inspect: input => cross('inspect', input) as never,
    contact: input => cross('contact', input) as never,
    dispatches: input => cross('dispatches', input) as never,
    cancel: input => cross('cancel', input) as never,
  }
}

type Receiver = ModelResultReceiver<unknown>
type Pushing = Parameters<Receiver['push']>[0]

const model = resultCrossing<Pushing['delivery'], Awaited<ReturnType<Receiver['push']>>>({
  topic: MODEL_RESULT_TOPIC,
  dependency: 'model-result-crossing',
  malformed: MALFORMED_MODEL_RESULT,
})

export const crossingModelReceiver = model.receiver
export const answerModelResults = model.answer
