import { createHash } from 'node:crypto'
import type {
  LoopData,
  LoopDecisionsModel,
  LoopLiveModel,
  LoopNamedCall,
  LoopNamedCalls,
} from '@omne-harness/agent-contract'
import {
  decisionAnswersOf,
  embeddingsOf,
  embeddingsShown,
  NAMED_CALL_PARAMETERS,
  formNamedChat,
  formNamedDecision,
  formNamedEmbedding,
  formNamedGeneration,
  formNamedLive,
  formNamedRerank,
  namedCallEnd,
  namedCallProducts,
  namedCallReply,
  outputValueOf,
  rankingOf,
  readOutputSchema,
  type FixedModelRequest,
  type ModelNeed,
  type ModelProfile,
  type ProfileResolution,
  type NamedCallOrigin,
  type NamedCallPorts,
  type NamedCallRefusal,
  type NamedChat,
  type NamedEmbedding,
  type NamedRerank,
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

const isDict = (value: LoopData | undefined): value is Readonly<Record<string, LoopData>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const questionNameOf = (fields: Fields): string =>
  typeof fields['name'] === 'string' && fields['name'] !== '' ? fields['name'] : QUESTION

/** The parameters of the call as Model's named call takes them: the fields of the node under its names. */
function paramsOf({ command, fields }: LoopNamedCall): Params {
  const { model = null, state = null, instructions = null, options = null } = fields
  if (command === 'live') {
    const names = { model: 'model', instructions: 'instructions', history: 'history' }
    const more = { voice: 'voice', media: 'media', asks: 'asks', shorter: 'shorter' }
    return given(fields, { ...names, ...more })
  }
  if (command !== 'decide') return fields
  const question = questionNameOf(fields)
  const asking = { type: 'choice', instructions, criteria: options }
  const others = isDict(fields['questions']) ? fields['questions'] : {}
  return { model, ask: { state, questions: { [question]: asking, ...others } } }
}

/** The calls whose fields come from data whole: they are held to the parameters of the call before it is formed. */
type HeldCommand = 'chat' | 'embed' | 'rerank'

function unfit(command: HeldCommand, params: Params): string | undefined {
  const read = NAMED_CALL_PARAMETERS[command].safeParse(params)
  const issue = read.success ? undefined : read.error.issues[0]
  return issue === undefined ? undefined : `${issue.path.join('.')}: ${issue.message}.`
}

const failed = (text: string): LoopData => ({ ok: false, failed: true, text })

const modelLabelOf = (call: LoopNamedCall): string => {
  const named = call.fields['model']
  if (typeof named === 'string' && named !== '') return named
  return call.command === 'decide' ? 'the decisions model' : String(named)
}

type DecisionAnswers = NonNullable<ReturnType<typeof decisionAnswersOf>>

function readOthers(
  model: string,
  fields: Fields,
  answers: DecisionAnswers,
):
  | Readonly<{ ok: true; others?: Readonly<Record<string, LoopData>> }>
  | Readonly<{ ok: false; reply: LoopData }> {
  const asked = fields['questions']
  if (!isDict(asked)) return { ok: true }
  const others: Record<string, LoopData> = {}
  for (const [key, question] of Object.entries(asked)) {
    const each = answers[key]
    if (each?.type === 'refusal')
      return {
        ok: false,
        reply: { ok: false, refused: true, text: `${model} refused to answer ${key}.` },
      }
    if (each === undefined || !isDict(question) || each.type !== question['type'])
      return { ok: false, reply: failed(`what ${model} gave for ${key} is no answer to it.`) }
    others[key] = JSON.parse(JSON.stringify(each)) as LoopData
  }
  return { ok: true, others }
}

type ChoiceAnswer = Extract<DecisionAnswers[string], { type: 'choice' }>

const decidedAnswer = (
  { choice, confidence, probabilities }: ChoiceAnswer,
  answers: Readonly<Record<string, LoopData>> | undefined,
): LoopData => ({
  ok: true,
  choice,
  ...(confidence === undefined ? {} : { confidence }),
  ...(probabilities === undefined ? {} : { probabilities }),
  ...(answers === undefined ? {} : { answers }),
})

function decided(model: string, fields: Fields, parts: readonly ResultPart[]): LoopData {
  const answers = decisionAnswersOf(parts)
  const answer = answers?.[questionNameOf(fields)]
  if (answers === null || answer === undefined)
    return failed(`what ${model} gave cannot be read as the answer of a decision.`)
  if (answer.type === 'refusal')
    return { ok: false, refused: true, text: `${model} refused to choose.` }
  if (answer.type !== 'choice') return failed(`what ${model} gave is no choice of an option.`)
  if (!Object.hasOwn(Object(fields['options'] ?? {}), answer.choice))
    return failed(`${model} chose ${answer.choice}, which is none of the options.`)
  const read = readOthers(model, fields, answers)
  return read.ok ? decidedAnswer(answer, read.others) : read.reply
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
  const products = namedCallProducts(parts).map(
    made => JSON.parse(JSON.stringify(made)) as LoopData,
  )
  return products.length === 0
    ? failed(`${model} finished and made nothing.`)
    : { ok: true, products }
}

type Forming = Readonly<{
  access: Parameters<typeof formNamedChat>[1]
  origin: NamedCallOrigin
  params: Params
}>
type Refusal = Pick<NamedCallRefusal, 'kind' | 'text'>

async function forming(
  ports: LoopNamedCallsInput['ports'],
  command: HeldCommand,
  { access, origin, params }: Forming,
): Promise<Outcome<FixedModelRequest, Refusal>> {
  const wrong = unfit(command, params)
  if (wrong !== undefined) return fail({ kind: 'refused', text: wrong })
  switch (command) {
    case 'chat':
      return formNamedChat(ports, access, origin, params as unknown as NamedChat)
    case 'embed':
      return formNamedEmbedding(ports, access, origin, params as unknown as NamedEmbedding)
    case 'rerank':
      return formNamedRerank(ports, access, origin, params as unknown as NamedRerank)
  }
}

const isHeld = (command: LoopNamedCall['command']): command is HeldCommand =>
  command === 'chat' || command === 'embed' || command === 'rerank'

/** What an embedding or a rerank gave, as a reader is told it: the record keeps no vectors. */
function measured(
  model: string,
  command: 'embed' | 'rerank',
  parts: readonly ResultPart[],
): LoopData {
  const read = command === 'embed' ? embeddingsOf(parts) : rankingOf(parts)
  if (read === null) return failed(`what ${model} gave cannot be read.`)
  const told = 'space' in read ? embeddingsShown(read) : { ranking: read }
  return JSON.parse(JSON.stringify({ ok: true, ...told })) as LoopData
}

const SPOKEN: ModelNeed<'live'> = Object.freeze({
  kind: 'live',
  modalities: Object.freeze({ input: Object.freeze(['voice'] as const) }),
  source: { owner: OWNER, record: 'live-model', revision: '1', digest: sha256(`${OWNER}:live`) },
})

const DECIDING: ModelNeed<'decisions'> = Object.freeze({
  kind: 'decisions',
  modalities: Object.freeze({ input: Object.freeze(['text'] as const) }),
  source: {
    owner: OWNER,
    record: 'decisions-model',
    revision: '1',
    digest: sha256(`${OWNER}:decisions`),
  },
})

type Resolved<K extends 'live' | 'decisions'> = Extract<ProfileResolution<K>, { kind: 'resolved' }>
const selectable = <K extends 'live' | 'decisions'>(
  resolution: ProfileResolution<K>,
): resolution is Resolved<K> =>
  resolution.kind === 'resolved' && resolution.selectable && resolution.reasons.length === 0

function firstSelectable<K extends 'live' | 'decisions'>(
  choices: readonly ProfileResolution<K>[],
): ModelProfile<K> | undefined {
  let best: ModelProfile<K> | undefined
  for (const choice of choices) {
    if (!selectable(choice)) continue
    if (best === undefined || choice.profile.identity.route < best.identity.route) {
      best = choice.profile
    }
  }
  return best
}

function liveModelOf(route: string, profile: ModelProfile<'live'>): LoopLiveModel {
  return { kind: 'live', route, profile: profile.adoption, limits: profile.definition.limits }
}

async function decisionsModel(
  ports: LoopNamedCallsInput['ports'],
  access: Parameters<NonNullable<LoopNamedCalls<unknown>['decisions']>>[0],
): ReturnType<NonNullable<LoopNamedCalls<unknown>['decisions']>> {
  const profiles = ports.profiles()
  if (profiles === undefined)
    return fail({
      kind: 'unavailable',
      owner: '@omne-harness/model',
      diagnostic: 'the model profiles cannot be reached now',
    })
  const { principal, tenant } = access
  const listed = await profiles.list({ principal, tenant, selected: null, required: DECIDING })
  if ('failure' in listed) return unreachable(listed.failure.kind)
  const first = firstSelectable(listed.ok.choices)
  const answer: LoopDecisionsModel =
    first === undefined
      ? { kind: 'refused', text: 'no decisions model can be chosen now: the call names none.' }
      : { kind: 'decisions', route: first.identity.route }
  return succeed(answer)
}

async function liveModel(
  ports: LoopNamedCallsInput['ports'],
  access: Parameters<LoopNamedCalls<unknown>['live']>[0],
): ReturnType<LoopNamedCalls<unknown>['live']> {
  const profiles = ports.profiles()
  if (profiles === undefined)
    return fail({
      kind: 'unavailable',
      owner: '@omne-harness/model',
      diagnostic: 'the model profiles cannot be reached now',
    })
  const { principal, tenant, model } = access
  if (model !== null) {
    const resolved = await profiles.resolve({ principal, tenant, route: model, required: SPOKEN })
    if ('failure' in resolved) return unreachable(resolved.failure.kind)
    return selectable(resolved.ok)
      ? succeed(liveModelOf(model, resolved.ok.profile))
      : succeed({ kind: 'refused', text: `${model} is no live model you can choose now.` })
  }
  const listed = await profiles.list({ principal, tenant, selected: null, required: SPOKEN })
  if ('failure' in listed) return unreachable(listed.failure.kind)
  const first = firstSelectable(listed.ok.choices)
  return first === undefined
    ? succeed({ kind: 'refused', text: 'no live model can be chosen now: the call names none.' })
    : succeed(liveModelOf(first.identity.route, first))
}

const unreachable = (kind: string) =>
  fail({ kind: 'unavailable' as const, owner: '@omne-harness/model', diagnostic: kind })

/** The other end of the nodes that call a model by its name: Model's named call, for one execution and one action. */
export function createLoopNamedCalls({
  ports,
  gate,
}: LoopNamedCallsInput): LoopNamedCalls<unknown> {
  return {
    gate: call => gate(call.command, paramsOf(call)),
    live: access => liveModel(ports, access),
    decisions: access => decisionsModel(ports, access),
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
      const formed = isHeld(call.command)
        ? await forming(ports, call.command, { access, origin, params })
        : call.command === 'decide'
          ? await formNamedDecision(ports, access, origin, { model, ask: params['ask'] })
          : call.command === 'live'
            ? await formNamedLive(ports, access, origin, {
                model,
                instructions: String(params['instructions']),
                ...(Array.isArray(params['history']) ? { history: params['history'] } : {}),
                ...(typeof params['voice'] === 'string' ? { voice: params['voice'] } : {}),
                ...(params['media'] === undefined ? {} : { media: params['media'] }),
                ...(params['asks'] === undefined ? {} : { asks: params['asks'] }),
                ...(Array.isArray(params['shorter'])
                  ? { shorterHistories: params['shorter'] as readonly number[] }
                  : {}),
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
      const model = modelLabelOf(call)
      const end = namedCallEnd(termination)
      if (end.kind === 'failed')
        return failed(`the call to ${model} failed: ${end.cause}: ${end.diagnostic}`)
      if (end.kind === 'interrupted')
        return failed(`the call to ${model} was stopped before it finished.`)
      if (call.command === 'decide') return decided(model, call.fields, parts)
      if (call.command === 'generate') return made(model, parts)
      if (call.command === 'embed' || call.command === 'rerank')
        return measured(model, call.command, parts)
      const text = namedCallReply(parts)
      if (text === '') return failed(`${model} finished and gave no text.`)
      const said = { ok: true, text, limit: end.limit } as const
      const output = call.fields['output']
      return output === undefined ? said : valued(model, output, said)
    },
  }
}
