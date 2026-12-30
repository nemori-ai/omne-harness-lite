import { askedDispatches, type ModelFailure, type ModelRuntime } from '@omne-harness/model-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  AuthorSegment,
  CheckpointedToolExecutor,
  CallFailure,
  ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { describedAdoption } from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import { callWait, callWaitRequest, fitted } from './contract.ts'
import { comesLater, failureOf, FREE, stoppedText, type Asked, type Tries } from './failing.ts'
import { requestOf } from './forming.ts'
import { generated, lostHere, type Generated } from './generating.ts'
import { identitiesOf, modelCallOf } from './identities.ts'
import { NOT_CONNECTED } from './listing.ts'
import { modelsOf, type ModelsCallSource } from './port.ts'
import { said, type Said } from './program.ts'
import { CALL_COMMANDS, OWNER, type ArgumentsOf, type CallCommand } from './protocol.ts'
import { isReading, readingOf, type ReadingCommand } from './reading.ts'
import { wentOf } from './went.ts'

type Segment<R = Said> = Outcome<AuthorSegment<Uint8Array, R>, CallFailure>
type CallArgs = ArgumentsOf<Exclude<CallCommand, 'generate'>>

const LIMIT =
  'the model stopped at its output limit before it finished; maxOutputTokens counts its reasoning too, so ask again with a higher one'
const EMPTY = 'the model finished and gave no text'
const CUT = 'what it gave is longer than a result carries and was cut'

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
  purpose: z.enum(CALL_COMMANDS),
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

export function unfinished(asked: Asked, answer: WaitAnswer, tries: Tries): CallFailure | null {
  if (answer.outcome === 'completed') return null
  return answer.outcome === 'failed'
    ? failureOf(asked, answer.fault, tries)
    : { kind: 'reported', text: stoppedText(asked, tries) }
}

const bytesOf = (text: string): number => Buffer.byteLength(text)

function chatted(
  model: string,
  reply: string,
  notes: Readonly<Record<string, string>>,
  byProgram: boolean,
  maximum: number,
): Said {
  const head = `done Models chat ${model}`
  const whole = said(head, { model, reply, ...notes }, byProgram)
  if (bytesOf(whole.text) <= maximum) return whole
  const cut = { ...notes, truncated: CUT }
  const room = maximum - bytesOf(said(head, { model, reply: '', ...cut }, byProgram).text)
  return said(head, { model, reply: fitted(reply, room), ...cut }, byProgram)
}

function notSeen(tries: Tries): Readonly<Record<string, string>> {
  const left = askedDispatches(tries ?? []).at(-1)?.materialization?.receipt.omitted?.length ?? 0
  return left === 0
    ? {}
    : {
        notSeen: `${String(left)} of the media did not fit and were left out, the first ones: the model answered without them. Ask about them in another call.`,
      }
}

function ended(
  { purpose, model }: Readonly<{ purpose: CallArgs['command']; model: string }>,
  answer: WaitAnswer,
  tries: Tries,
  byProgram: boolean,
  maximum: number,
): Segment {
  const stopped = unfinished({ command: purpose, model }, answer, tries)
  if (stopped !== null) return fail(stopped)
  const content = answer.content ?? ''
  const went = tries === null ? null : wentOf(tries, purpose)
  const notes = {
    ...(went === null ? {} : { went }),
    ...notSeen(tries),
    ...(answer.truncated ? { truncated: CUT } : {}),
    ...(answer.limit
      ? { limit: LIMIT }
      : content === '' && purpose === 'chat'
        ? { empty: EMPTY }
        : {}),
  }
  if (purpose === 'chat')
    return succeed({
      kind: 'completed',
      value: chatted(model, content, notes, byProgram, maximum),
    })
  if (isReading(purpose))
    return answer.truncated
      ? lostHere('what it gave is longer than omne can hand over')
      : numbered(purpose, model, content, notes, byProgram, maximum)
  const answers = readAnswers(content)
  if (answers === undefined) return lostHere('omne cannot read the answers the model gave')
  const value = said(`done Models decide ${model}`, { model, answers, ...notes }, byProgram)
  return bytesOf(value.text) <= maximum
    ? succeed({ kind: 'completed', value })
    : lostHere(
        `its answers take ${String(bytesOf(value.text))} bytes and one result holds ${String(maximum)}`,
      )
}

/** A reader is told what the numbers say; a program gets the numbers. */
function numbered(
  purpose: ReadingCommand,
  model: string,
  content: string,
  notes: Readonly<Record<string, string>>,
  byProgram: boolean,
  maximum: number,
): Segment {
  const read = readingOf(purpose, content)
  if (read === undefined) return lostHere('omne cannot read what the model gave')
  const { text } = said(
    `done Models ${purpose} ${model}`,
    { model, ...read.shown, ...notes },
    false,
  )
  if (bytesOf(text) > maximum)
    return lostHere(
      `what it gave takes ${String(bytesOf(text))} bytes and one result holds ${String(maximum)}`,
    )
  const data = { model, ...read.numbers, ...notes }
  return succeed({ kind: 'completed', value: byProgram ? { text, data } : { text } })
}

function readAnswers(content: string): unknown {
  try {
    return JSON.parse(content)
  } catch {
    return undefined
  }
}

type Ids = ReturnType<typeof identitiesOf>
type Admitted = Awaited<ReturnType<ModelRuntime<unknown>['calls']['admit']>> | undefined

/** Why Model did not take a call; null once it did, though its answer was lost on the way. */
async function untaken(
  source: ModelsCallSource,
  calls: Pick<ModelRuntime<unknown>['calls'], 'inspect'>,
  { reference }: Ids,
  { command }: ArgumentsOf<CallCommand>,
  admitted: Admitted,
): Promise<CallFailure | null> {
  if (admitted !== undefined && 'ok' in admitted) return null
  const failure = admitted?.failure
  if (failure !== undefined && !UNSETTLED.has(failure.kind)) return notTaken(failure)
  if (failure?.kind === 'unavailable' && failure.dependency === 'model-capacity')
    return { kind: 'busy', why: `${FULL}; ${FREE}`, again: 'later' }
  const { principal, tenant } = source
  const known = await calls.inspect({ principal, tenant, reference }).catch(() => undefined)
  if (known === undefined || 'failure' in known)
    return comesLater(command, 'whether omne took this call is not known.')
  return known.ok.kind === 'found'
    ? null
    : { kind: 'busy', why: `Model could not take the call; ${FREE}`, again: 'later' }
}

/** Answers that do not say whether the call was taken: Model is asked for it by its reference. */
const UNSETTLED: ReadonlySet<ModelFailure['kind']> = new Set(['commit-unknown', 'unavailable'])
const FULL = 'this tenant has as many model calls open as it may have'

function notTaken(failure: ModelFailure): CallFailure {
  if (failure.kind === 'denied')
    return { kind: 'denied', why: `you may not make this call; ${FREE}`, change: null }
  const at = failure.kind === 'invalid' ? `${failure.field}: ${failure.reason}` : failure.kind
  return { kind: 'fault', what: `Model did not take what omne wrote (${at})`, effect: 'none' }
}

async function begin(
  args: ArgumentsOf<CallCommand>,
  context: ToolSegmentContext,
): Promise<Segment<never>> {
  const source = modelsOf(context)
  if (source === undefined) return fail(NOT_CONNECTED)
  const runtime = source.runtime()
  const session = await source.session().catch(() => undefined)
  if (runtime === undefined || session === undefined)
    return fail({
      kind: 'busy',
      why: `${runtime === undefined ? 'Model' : 'the session of this call'} cannot be reached at this moment; ${FREE}`,
      again: 'later',
    })
  const request = await requestOf(source, args)
  if ('failure' in request) return request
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
  const refused = await untaken(source, runtime.calls, ids, args, admitted)
  if (refused !== null) return fail(refused)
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

type State<C> = Readonly<{ call: string; model: string; purpose: C }>
type Resumed<C> = Readonly<{ state: State<C>; answer: WaitAnswer }>
type Resuming = Parameters<CheckpointedToolExecutor<unknown, unknown, null>['resume']>[0]

function resumed<C extends CallCommand>(
  { checkpoint: kept, response }: Resuming,
  commands: readonly C[],
): Outcome<Resumed<C>, CallFailure> {
  const state = stateOf(kept)
  const purpose = commands.find(command => command === state?.purpose)
  const answer = response.kind === 'answer' ? answerSchema.safeParse(response.value) : undefined
  if (state === undefined || purpose === undefined)
    return lostHere('omne cannot read what it kept of this call')
  return answer?.success !== true || answer.data.call !== state.call
    ? lostHere('what came back is not the end of the call this one made')
    : succeed({ state: { ...state, purpose }, answer: answer.data })
}

const checkpoint = {
  schema: { id: `${OWNER}/call-state`, revision: '1', digest: stateAdoption.digest },
  codec: stateAdoption,
  maxBytes: STATE_MAX_BYTES,
}

/** The dispatches of the Model call of this call; null when they cannot be read now: no answer waits for them. */
async function triesOf(source: ModelsCallSource | undefined): Promise<Tries> {
  if (source === undefined) return null
  const { principal, tenant } = source
  const { call } = modelCallOf(tenant, source.call)
  const read = await source
    .runtime()
    ?.calls.dispatches({ principal, tenant, call })
    .catch(() => undefined)
  return read === undefined || 'failure' in read ? null : read.ok
}

/** Every call command but generate runs in two segments: they make the Model call and suspend, then take what it gave. */
export const callExecutor = (maximum: number): CheckpointedToolExecutor<CallArgs, Said, null> => ({
  checkpoint,
  initial: (args, _environment, context) => begin(args, context),
  async resume(input, _environment, context) {
    const read = resumed(input, ['chat', 'decide', 'embed', 'rerank'])
    if ('failure' in read) return read
    const { state, answer } = read.ok
    const source = modelsOf(context)
    return ended(state, answer, await triesOf(source), source?.byProgram === true, maximum)
  },
})

/** generate runs the same two segments; what it gave is held for this call and shown to the person. */
export const generateExecutor: CheckpointedToolExecutor<
  ArgumentsOf<'generate'>,
  Generated,
  null
> = {
  checkpoint,
  initial: (args, _environment, context) => begin(args, context),
  async resume(input, _environment, context) {
    const read = resumed(input, ['generate'])
    if ('failure' in read) return read
    const { state, answer } = read.ok
    const source = modelsOf(context)
    const asked = { command: state.purpose, model: state.model }
    const stopped =
      answer.outcome === 'completed' ? null : unfinished(asked, answer, await triesOf(source))
    if (stopped !== null) return fail(stopped)
    return source === undefined
      ? lostHere('the models of this tenant are no longer connected to this call')
      : generated(source, state.model, answer.content)
  },
}
