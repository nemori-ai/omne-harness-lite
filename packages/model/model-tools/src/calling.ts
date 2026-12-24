import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  AuthorSegment,
  CheckpointedToolExecutor,
  ToolPrimitiveFailure,
  ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { describedAdoption } from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import { callWait, callWaitRequest } from './contract.ts'
import { requestOf } from './forming.ts'
import { generated, type Generated } from './generating.ts'
import { identitiesOf, modelCallOf } from './identities.ts'
import { failureText } from './outcome.ts'
import { modelsOf, type ModelsCallSource } from './port.ts'
import { said, type Said } from './program.ts'
import { OWNER, type ArgumentsOf, type CallCommand } from './protocol.ts'
import { NOW, refused, unavailable, type Refusal } from './refusals.ts'
import { wentOf } from './went.ts'

type Segment<R = Said> = Outcome<AuthorSegment<Uint8Array, R>, ToolPrimitiveFailure>
type CallArgs = ArgumentsOf<'chat' | 'decide'>

const LIMIT =
  'the model stopped at its output limit before it finished; maxOutputTokens counts its reasoning too, so ask again with a higher one'
const EMPTY = 'the model finished and gave no text'

/** What the call ends with when its wait is closed before the Model call ended. */
export const CALL_CLOSED_RESULT =
  'This call stopped waiting, and its Model call was asked to stop. If it still ends, what it gave comes to this session as a reminder.'

const STATE_MAX_BYTES = 2048
const stateAdoption = describedAdoption({
  owner: OWNER,
  name: 'call-state',
  revision: '1',
  changes: 'The Model call a suspended Models call waits for, the model it asked and the command.',
})
const stateSchema = z.strictObject({
  call: z.string().min(1),
  model: z.string().min(1),
  purpose: z.enum(['generate', 'chat', 'decide']),
})
const answerSchema = z.strictObject({
  call: z.string(),
  result: z.string(),
  outcome: z.enum(['completed', 'failed', 'interrupted']),
  content: z.string().nullable(),
  limit: z.boolean(),
  truncated: z.boolean(),
  fault: z.strictObject({ cause: z.string(), diagnostic: z.string() }).nullable(),
})

const encoder = new TextEncoder()

function stateOf(checkpoint: Uint8Array) {
  try {
    return stateSchema.parse(JSON.parse(new TextDecoder().decode(checkpoint)))
  } catch {
    return undefined
  }
}

export type WaitAnswer = z.output<typeof answerSchema>

export function unfinished(
  model: string,
  answer: WaitAnswer,
  went: string | null = null,
): Refusal | null {
  const way = went === null ? '' : ` ${went}`
  if (answer.outcome === 'failed')
    return refused(
      `the call to ${model} failed: ${failureText(answer.fault ?? { cause: 'unknown', diagnostic: '' })}${way}`,
    )
  if (answer.outcome === 'interrupted')
    return refused(`the call to ${model} was stopped before it finished.${way}`)
  return null
}

/** The answer of the wait as the result of the call: what the Model call gave, or why it gave nothing. */
function ended(
  purpose: 'chat' | 'decide',
  model: string,
  answer: WaitAnswer,
  byProgram: boolean,
  went: string | null,
): Segment {
  const stopped = unfinished(model, answer, went)
  if (stopped !== null) return stopped
  const content = answer.content ?? ''
  const cut = {
    ...(went === null ? {} : { went }),
    ...(answer.truncated
      ? { truncated: 'what it gave is longer than a result carries and was cut' }
      : {}),
    ...(answer.limit
      ? { limit: LIMIT }
      : content === '' && purpose === 'chat'
        ? { empty: EMPTY }
        : {}),
  }
  const data =
    purpose === 'decide'
      ? { model, answers: JSON.parse(content) as unknown, ...cut }
      : { model, reply: content, ...cut }
  return succeed({
    kind: 'completed',
    value: said(`done Models ${purpose} ${model}`, data, byProgram),
  })
}

async function begin(
  args: ArgumentsOf<CallCommand>,
  context: ToolSegmentContext,
): Promise<Segment<never>> {
  const source = modelsOf(context)
  const runtime = source?.runtime()
  if (source === undefined || runtime === undefined)
    return unavailable(`the models of this tenant cannot be reached from this call now. ${NOW}`)
  const session = await source.session().catch(() => undefined)
  if (session === undefined)
    return unavailable(`the session of this call cannot be read now. ${NOW}`)
  const request = await requestOf(source, args)
  if ('failure' in request) return request.failure
  const ids = identitiesOf(source.tenant, session, source.call, args.command)
  const admitted = await runtime.calls
    .admit({
      principal: source.principal,
      tenant: source.tenant,
      call: ids.call,
      operation: ids.operation('admit'),
      request: request.ok,
      consumer: ids.consumer,
    })
    .catch(() => undefined)
  if (admitted === undefined || ('failure' in admitted && admitted.failure.kind === 'unavailable'))
    return unavailable(`Model has no room for the call now. ${NOW}`)
  if ('failure' in admitted) {
    const { failure } = admitted
    const at = failure.kind === 'invalid' ? ` at ${failure.field}: ${failure.reason}` : ''
    return refused(`Model refused the call: ${failure.kind}${at}.`)
  }
  return succeed({
    kind: 'suspended',
    state: encoder.encode(
      JSON.stringify({ call: ids.reference, model: args.params.model, purpose: args.command }),
    ),
    closedResult: CALL_CLOSED_RESULT,
    wait: {
      kind: 'ask',
      key: 'call',
      contract: callWait,
      request: callWaitRequest(ids.reference),
    },
  })
}

type Resumed = Readonly<{ state: z.output<typeof stateSchema>; answer: WaitAnswer }>

function resumed(
  checkpoint: Uint8Array,
  response: Parameters<CheckpointedToolExecutor<unknown, unknown, null>['resume']>[0]['response'],
): Outcome<Resumed, ToolPrimitiveFailure> {
  const state = stateOf(checkpoint)
  if (state === undefined)
    return fail({ kind: 'invalid', reason: 'the kept state of the Models call is not readable' })
  const answer = response.kind === 'answer' ? answerSchema.safeParse(response.value) : undefined
  if (answer?.success !== true || answer.data.call !== state.call)
    return fail({
      kind: 'invalid',
      reason: 'the answer of the wait is not the end of the Model call of this call',
    })
  return succeed({ state, answer: answer.data })
}

const checkpoint = {
  schema: { id: `${OWNER}/call-state`, revision: '1', digest: stateAdoption.digest },
  codec: stateAdoption,
  maxBytes: STATE_MAX_BYTES,
}

/** How the Model call of this call went, as Model kept it; null when that cannot be read now: the answer does not wait for it. */
async function wayOf(
  source: ModelsCallSource | undefined,
  purpose: string,
): Promise<string | null> {
  if (source === undefined) return null
  const { principal, tenant } = source
  const { call } = modelCallOf(tenant, source.call)
  const read = await source
    .runtime()
    ?.calls.dispatches({ principal, tenant, call })
    .catch(() => undefined)
  return read === undefined || 'failure' in read ? null : wentOf(read.ok, purpose)
}

/** chat and decide run in two segments: they make the Model call and suspend, then take what it gave. */
export const callExecutor: CheckpointedToolExecutor<CallArgs, Said, null> = {
  checkpoint,
  initial: (args, _environment, context) => begin(args, context),
  async resume({ checkpoint: kept, response }, _environment, context) {
    const read = resumed(kept, response)
    if ('failure' in read) return read
    const { state, answer } = read.ok
    if (state.purpose === 'generate')
      return fail({ kind: 'invalid', reason: 'the kept state is of another command' })
    const source = modelsOf(context)
    const went = await wayOf(source, state.purpose)
    return ended(state.purpose, state.model, answer, source?.byProgram === true, went)
  },
}

/** generate runs the same two segments; what it gave is held for this call and shown to the person. */
export const generateExecutor: CheckpointedToolExecutor<
  ArgumentsOf<'generate'>,
  Generated,
  null
> = {
  checkpoint,
  initial: (args, _environment, context) => begin(args, context),
  async resume({ checkpoint: kept, response }, _environment, context) {
    const read = resumed(kept, response)
    if ('failure' in read) return read
    const { state, answer } = read.ok
    if (state.purpose !== 'generate')
      return fail({ kind: 'invalid', reason: 'the kept state is of another command' })
    const stopped = unfinished(state.model, answer)
    if (stopped !== null) return stopped
    const source = modelsOf(context)
    if (source === undefined)
      return unavailable(`the models of this tenant cannot be reached from this call now. ${NOW}`)
    return generated(source, state.model, answer.content)
  },
}
