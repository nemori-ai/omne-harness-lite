import { createHash } from 'node:crypto'
import type { LoopData, LoopNamedCall, LoopNamedCalls } from '@omne-harness/agent-contract'
import {
  decisionAnswersOf,
  formNamedChat,
  formNamedDecision,
  formNamedGeneration,
  formNamedLive,
  namedCallEnd,
  namedCallProducts,
  namedCallReply,
  outputValueOf,
  readOutputSchema,
  type FixedModelRequest,
  type NamedCallOrigin,
  type NamedCallPorts,
  type NamedCallRefusal,
  type NamedChat,
  type ResultPart,
} from '@omne-harness/model-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'

type Fields = LoopNamedCall['fields']
type Params = Readonly<Record<string, LoopData>>

export type LoopNamedCallsInput = Readonly<{
  ports: NamedCallPorts<unknown>
  /** The tool action a call is judged as: the assembly names the tool whose gate governs calling a model by its name. */
  gate(
    command: LoopNamedCall['command'],
    params: Params,
  ): ReturnType<LoopNamedCalls<unknown>['gate']>
}>

const OWNER = '@omne-harness/agent-host-local/named-call'
const QUESTION = 'choice'
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')
const SOURCE = {
  owner: OWNER,
  name: 'request',
  revision: '1',
  digest: sha256(`${OWNER}:request/1`),
}

const given = (fields: Fields, names: Readonly<Record<string, string>>): Params =>
  Object.fromEntries(
    Object.entries(names).flatMap(([field, name]) =>
      fields[field] === undefined ? [] : [[name, fields[field]]],
    ),
  )

/** The parameters of the call as Model's named call takes them: the fields of the node under its names. */
function paramsOf({ command, fields }: LoopNamedCall): Params {
  const { model = null, state = null, instructions = null, options = null } = fields
  if (command === 'generate') return given(fields, { model: 'model', parameters: 'parameters' })
  if (command === 'live') {
    const names = { model: 'model', instructions: 'instructions', history: 'history' }
    return given(fields, { ...names, voice: 'voice' })
  }
  if (command === 'chat') {
    const names = { model: 'model', prompt: 'prompt', system: 'system', media: 'media' }
    return given(fields, { ...names, max_output_tokens: 'maxOutputTokens', output: 'output' })
  }
  const asking = { type: 'choice', instructions, criteria: options }
  return { model, ask: { state, questions: { [QUESTION]: asking } } }
}

/** Why the fields of a chat are no parameters of one; undefined when they are. */
function unfit({ system, media, maxOutputTokens: limit }: Params): string | undefined {
  if (system !== undefined && typeof system !== 'string') return 'system is not text.'
  if (media !== undefined && !Array.isArray(media))
    return 'media is not a list of content references.'
  const whole = typeof limit === 'number' && limit % 1 === 0 && limit > 0
  return limit === undefined || whole
    ? undefined
    : 'max_output_tokens is not a positive whole number.'
}

const failed = (text: string): LoopData => ({ ok: false, failed: true, text })

function decided(model: string, fields: Fields, parts: readonly ResultPart[]): LoopData {
  const answer = decisionAnswersOf(parts)?.[QUESTION]
  if (answer === undefined)
    return failed(`what ${model} gave cannot be read as the answer of a decision.`)
  if (answer.type === 'refusal')
    return { ok: false, refused: true, text: `${model} refused to choose.` }
  if (answer.type !== 'choice') return failed(`what ${model} gave is no choice of an option.`)
  const { choice, confidence, probabilities } = answer
  if (!Object.hasOwn(Object(fields['options'] ?? {}), choice))
    return failed(`${model} chose ${choice}, which is none of the options.`)
  return {
    ok: true,
    choice,
    ...(confidence === undefined ? {} : { confidence }),
    ...(probabilities === undefined ? {} : { probabilities }),
  }
}

type Said = Readonly<{ ok: true; text: string; limit: boolean }>

/** The reply of a chat under the schema its node wrote: its value beside its text, or a failure marked unfit. */
function valued(model: string, output: LoopData, said: Said): LoopData {
  const schema = readOutputSchema(output)
  const value = 'ok' in schema ? outputValueOf(schema.ok, said.text) : schema
  if ('ok' in value) return { ...said, value: JSON.parse(JSON.stringify(value.ok)) as LoopData }
  const cut = said.limit ? `; ${model} stopped at its output limit` : ''
  return { ok: false, failed: true, unfit: true, text: `${value.failure}${cut}.` }
}

function made(model: string, parts: readonly ResultPart[]): LoopData {
  const products = namedCallProducts(parts).map(({ kind, ref, facts }) => ({
    kind,
    ref: { ...ref },
    ...(facts === undefined ? {} : { facts: JSON.parse(JSON.stringify(facts)) as LoopData }),
  }))
  return products.length === 0
    ? failed(`${model} finished and made nothing.`)
    : { ok: true, products }
}

type Chatting = Readonly<{
  access: Parameters<typeof formNamedChat>[1]
  origin: NamedCallOrigin
  params: Params
}>
type Refusal = Pick<NamedCallRefusal, 'kind' | 'text'>

/** The request of a chat, once its fields are the parameters of one. */
async function chatting(
  ports: LoopNamedCallsInput['ports'],
  { access, origin, params }: Chatting,
): Promise<Outcome<FixedModelRequest, Refusal>> {
  const wrong = unfit(params)
  if (wrong !== undefined) return fail({ kind: 'refused', text: wrong })
  return formNamedChat(ports, access, origin, params as unknown as NamedChat)
}

/** The other end of the nodes that call a model by its name: Model's named call, for one execution and one action. */
export function createLoopNamedCalls({
  ports,
  gate,
}: LoopNamedCallsInput): LoopNamedCalls<unknown> {
  return {
    gate: call => gate(call.command, paramsOf(call)),
    async form({ principal, tenant, execution, action, call }) {
      const record = `${execution}/${action}`
      const origin: NamedCallOrigin = {
        evidence: { owner: OWNER, record, revision: '1', digest: sha256(`${OWNER}:${record}`) },
        message: `msg_loop_${sha256(`${record}/message`).slice(0, 40)}`,
        source: SOURCE,
      }
      const access = { principal, tenant }
      const params = paramsOf(call)
      const model = String(params['model'])
      const formed =
        call.command === 'chat'
          ? await chatting(ports, { access, origin, params })
          : call.command === 'decide'
            ? await formNamedDecision(ports, access, origin, { model, ask: params['ask'] })
            : call.command === 'live'
              ? await formNamedLive(ports, access, origin, {
                  model,
                  instructions: String(params['instructions']),
                  ...(Array.isArray(params['history']) ? { history: params['history'] } : {}),
                  ...(typeof params['voice'] === 'string' ? { voice: params['voice'] } : {}),
                })
              : await formNamedGeneration(ports, access, origin, {
                  model,
                  parameters: Object(params['parameters']) as Readonly<Record<string, unknown>>,
                })
      if ('ok' in formed)
        return succeed({ kind: 'formed', request: formed.ok, fixed: origin.evidence })
      const { kind, text } = formed.failure
      return kind === 'unavailable'
        ? fail({ kind: 'unavailable', owner: '@omne-harness/model', diagnostic: text })
        : succeed({ kind: 'refused', text })
    },
    read({ call, termination, parts }) {
      const model = String(call.fields['model'])
      const end = namedCallEnd(termination)
      if (end.kind === 'failed')
        return failed(`the call to ${model} failed: ${end.cause}: ${end.diagnostic}`)
      if (end.kind === 'interrupted')
        return failed(`the call to ${model} was stopped before it finished.`)
      if (call.command === 'decide') return decided(model, call.fields, parts)
      if (call.command === 'generate') return made(model, parts)
      const text = namedCallReply(parts)
      if (text === '') return failed(`${model} finished and gave no text.`)
      const said = { ok: true, text, limit: end.limit } as const
      const output = call.fields['output']
      return output === undefined ? said : valued(model, output, said)
    },
  }
}
