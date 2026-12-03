import { createHash } from 'node:crypto'
import { judgeContentBlock, type ContentBlock } from '@omne-harness/content-block'
import { judgeMessage } from '@omne-harness/message'
import { judgeMediaType } from '@omne-harness/modality'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  chatNeedOf,
  judgeDecisionAsk,
  type DurableEvidence,
  type FixedModelRequest,
} from '@omne-harness/model-contract'
import type {
  AuthorSegment,
  CheckpointedToolExecutor,
  ToolPrimitiveFailure,
  ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { describedAdoption } from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import { callWait, callWaitRequest } from './contract.ts'
import { generated, generationRequest, type Generated } from './generating.ts'
import { identitiesOf, MODELS_SOURCE } from './identities.ts'
import { modelsOf, type ModelsCallSource } from './port.ts'
import { said, type Said } from './program.ts'
import { OWNER, type ArgumentsOf, type CallCommand } from './protocol.ts'
import { NOW, prepareRefusal, refused, unavailable, type Refusal } from './refusals.ts'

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

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')
const encoder = new TextEncoder()
/** The evidence of what a chat request is formed from: this call and nothing else. */
const formedFrom = (source: ModelsCallSource): DurableEvidence => ({
  owner: OWNER,
  record: source.call,
  revision: '1',
  digest: sha256(`${OWNER}:${source.call}`),
})

function block(id: string, value: unknown): ContentBlock | undefined {
  const judged = judgeContentBlock({
    id,
    visibility: { toHuman: true, toModel: true },
    ...(value as object),
  })
  return 'ok' in judged ? judged.ok : undefined
}

/** The one message of a chat: the prompt, then each named medium as a block of its modality. */
function chatMessage(source: ModelsCallSource, params: ArgumentsOf<'chat'>['params']) {
  const blocks: ContentBlock[] = []
  const prompt = block('models-prompt', { kind: 'text', text: params.prompt })
  if (prompt === undefined) return undefined
  blocks.push(prompt)
  for (const [index, ref] of (params.media ?? []).entries()) {
    const judged = judgeMediaType(ref.mediaType)
    const modality = 'ok' in judged ? judged.ok.modality : null
    const kind = modality === 'image' || modality === 'voice' ? modality : 'file'
    const medium = block(`models-medium-${String(index)}`, { kind, ref, transcript: null })
    if (medium === undefined) return undefined
    blocks.push(medium)
  }
  const id = `msg_models_${sha256(`${source.call}/message`).slice(0, 40)}`
  const message = judgeMessage({ id, role: 'user', blocks })
  return 'ok' in message ? message.ok : undefined
}

async function chatRequest(
  source: ModelsCallSource,
  params: ArgumentsOf<'chat'>['params'],
): Promise<Outcome<FixedModelRequest, Refusal>> {
  const profiles = source.profiles()
  const requests = source.requests()
  if (profiles === undefined || requests === undefined)
    return fail(unavailable(`the models cannot be reached now. ${NOW}`))
  const access = { principal: source.principal, tenant: source.tenant }
  const required = { modalities: ['text'] as const, source: formedFrom(source) }
  const resolved = await profiles.resolve({
    ...access,
    route: params.model,
    required: chatNeedOf(required),
  })
  if ('failure' in resolved)
    return fail(unavailable(`the model ${params.model} cannot be read now. ${NOW}`))
  if (resolved.ok.kind !== 'resolved' || resolved.ok.profile.definition.kind !== 'llm')
    return fail(refused(`no chat model is named ${params.model}. Use search to list the models.`))
  if (!resolved.ok.selectable)
    return fail(refused(`${params.model} cannot be used now: ${resolved.ok.reasons.join(', ')}.`))
  const profile = resolved.ok.profile as Parameters<typeof requests.prepare>[0]['profile']
  const message = chatMessage(source, params)
  if (message === undefined) return fail(refused('the prompt or a named medium is not valid.'))
  const system =
    params.system === undefined
      ? []
      : [block('models-system', { kind: 'text', text: params.system })]
  if (system.some(item => item === undefined)) return fail(refused('the system text is not valid.'))
  const prepared = await requests.prepare({
    ...access,
    profile,
    required: { modalities: profile.definition.input, source: formedFrom(source) },
    assembled: {
      system: system as ContentBlock[],
      messages: [message],
      tools: [],
      toolChoice: 'none',
      parameters:
        params.maxOutputTokens === undefined
          ? []
          : [{ kind: 'max-output-tokens', value: String(params.maxOutputTokens) }],
      representation: profile.definition.representation,
      source: MODELS_SOURCE,
    },
  })
  return 'failure' in prepared
    ? fail(prepareRefusal(prepared.failure, params.model))
    : succeed(prepared.ok)
}

async function decideRequest(
  source: ModelsCallSource,
  params: ArgumentsOf<'decide'>['params'],
): Promise<Outcome<FixedModelRequest, Refusal>> {
  const decisions = source.decisions()
  if (decisions === undefined)
    return fail(unavailable(`the decision models cannot be reached now. ${NOW}`))
  const ask = judgeDecisionAsk(params.ask)
  if (ask === null)
    return fail(refused('ask is not a decision: it takes state and questions; see help decide.'))
  const prepared = await decisions.prepare({
    principal: source.principal,
    tenant: source.tenant,
    model: params.model,
    ask,
    source: MODELS_SOURCE,
  })
  return 'failure' in prepared
    ? fail(prepareRefusal(prepared.failure, params.model))
    : succeed(prepared.ok)
}

function stateOf(checkpoint: Uint8Array) {
  try {
    return stateSchema.parse(JSON.parse(new TextDecoder().decode(checkpoint)))
  } catch {
    return undefined
  }
}

export type WaitAnswer = z.output<typeof answerSchema>

export function unfinished(model: string, answer: WaitAnswer): Refusal | null {
  if (answer.outcome === 'failed')
    return refused(
      `the call to ${model} failed: ${answer.fault?.cause ?? 'unknown'}: ${answer.fault?.diagnostic ?? ''}`.trim(),
    )
  if (answer.outcome === 'interrupted')
    return refused(`the call to ${model} was stopped before it finished.`)
  return null
}

/** The answer of the wait as the result of the call: what the Model call gave, or why it gave nothing. */
function ended(
  purpose: 'chat' | 'decide',
  model: string,
  answer: WaitAnswer,
  byProgram: boolean,
): Segment {
  const stopped = unfinished(model, answer)
  if (stopped !== null) return stopped
  const content = answer.content ?? ''
  const cut = {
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

function requestOf(source: ModelsCallSource, args: ArgumentsOf<CallCommand>) {
  switch (args.command) {
    case 'generate':
      return generationRequest(source, args.params)
    case 'chat':
      return chatRequest(source, args.params)
    case 'decide':
      return decideRequest(source, args.params)
  }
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
    return ended(state.purpose, state.model, answer, modelsOf(context)?.byProgram === true)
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
