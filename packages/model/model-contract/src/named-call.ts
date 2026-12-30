import {
  judgeContentBlock,
  type ContentBlock,
  type ContentReference,
  type ReferenceContentBlock,
} from '@omne-harness/content-block'
import { judgeMessage, type Message } from '@omne-harness/message'
import { judgeMediaType } from '@omne-harness/modality'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ResultPart } from './call-surface.ts'
import { judgeDecisionAsk } from './decision-call.ts'
import { generationReference } from './generation-call.ts'
import type { GenerationProblem } from './generation-rules.ts'
import { readOutputSchema } from './output-schema.ts'
import { judgeLiveAsks } from './request-shape.ts'
import type { ModelDecisionPreparation } from './decision-preparation.ts'
import type { GenerationRefusal, ModelGenerationPreparation } from './generation-preparation.ts'
import type { ModelLivePreparation } from './live-preparation.ts'
import {
  chatNeedOf,
  reasoningEffortOf,
  supportedReasoningEfforts,
  type ModelProfile,
  type ModelProfiles,
  type ModelRequestPreparation,
} from './profile.ts'
import type { DurableEvidence, ModelFailure, Termination } from './result.ts'
import type {
  Access,
  Adoption,
  DecisionsModelRequest,
  GenerationModelRequest,
  LiveModelRequest,
  LlmModelRequest,
  Parameter,
  ReasoningEffort,
} from './root.ts'

// A named call: a chat, a decision, a generation or a live call asked of a model by its name, with what the caller gave and
// nothing else. Forming its request and reading its end are here once; taking it and waiting for it are the caller's.

/** What Model offers a named call; one that cannot be reached now answers undefined. */
export type NamedCallPorts<P> = Readonly<{
  profiles(): ModelProfiles<P> | undefined
  requests(): ModelRequestPreparation<P> | undefined
  decisions(): ModelDecisionPreparation<P> | undefined
  generations(): ModelGenerationPreparation<P> | undefined
  lives(): ModelLivePreparation<P> | undefined
}>

/** Whose call it is: what its request is formed from, the id of the one message of a chat, where requests come from. */
export type NamedCallOrigin = Readonly<{
  evidence: DurableEvidence
  message: string
  source: Adoption
}>

export type NamedCallProblem = Readonly<{ at: string; given: string | null; takes: string }>

/** Why no request is formed. The code is closed; the text is one sentence every caller may show as it is. */
export type NamedCallRefusal = Readonly<{
  kind: 'unavailable' | 'refused'
  code:
    | 'unreachable'
    | 'unreadable'
    | 'unformed'
    | 'no-such-model'
    | 'not-selectable'
    | 'invalid-content'
    | 'invalid-system'
    | 'invalid-output'
    | 'no-such-effort'
    | 'not-a-decision'
    | 'cannot-generate'
    | 'cannot-decide'
    | 'cannot-talk'
    | 'denied'
    | 'prepare'
  text: string
  problems?: readonly [NamedCallProblem, ...NamedCallProblem[]]
  example?: Readonly<Record<string, unknown>>
}>

export type NamedOpening = Readonly<{
  text?: string | undefined
  media?: readonly ContentReference[] | undefined
  again?: boolean | undefined
}>
export type NamedChat = Readonly<{
  model: string
  prompt: string
  system?: string | undefined
  media?: readonly ContentReference[] | undefined
  opening?: NamedOpening | undefined
  maxOutputTokens?: number | undefined
  reasoningEffort?: ReasoningEffort | undefined
  output?: unknown
}>
export type NamedDecision = Readonly<{ model: string; ask: unknown }>
export type NamedLive = Readonly<{
  model: string
  instructions: string
  history?: readonly unknown[] | undefined
  voice?: string | undefined
  media?: unknown
  asks?: unknown
  shorterHistories?: readonly number[] | undefined
}>
export type NamedGeneration = Readonly<{
  model: string
  parameters: Readonly<Record<string, unknown>>
}>

const refuse = (kind: NamedCallRefusal['kind'], code: NamedCallRefusal['code'], text: string) =>
  fail<NamedCallRefusal>({ kind, code, text })

const wrong = (
  code: NamedCallRefusal['code'],
  text: string,
  at: string,
  takes: string,
  given: string | null = null,
) => fail<NamedCallRefusal>({ kind: 'refused', code, text, problems: [{ at, given, takes }] })

function unprepared(failure: ModelFailure, model: string) {
  switch (failure.kind) {
    case 'unavailable':
      return refuse('unavailable', 'unformed', `the request to ${model} cannot be formed now.`)
    case 'unsupported': {
      const { field } = failure
      const [what, at] = field === 'output-schema' ? ['an output schema', 'output'] : [field, field]
      const takes = `${model} does not take it: leave it out, or use another model`
      return wrong('prepare', `${model} does not take ${what}.`, at, takes)
    }
    case 'invalid': {
      const { field, reason } = failure
      const text = `the request to ${model} is not valid at ${field}: ${reason}.`
      return wrong('prepare', text, field, `it is not valid: ${reason}`)
    }
    case 'denied':
      return refuse('refused', 'denied', `the request to ${model} was refused: denied.`)
    default:
      return refuse('refused', 'prepare', `the request to ${model} was refused: ${failure.kind}.`)
  }
}

function block(id: string, value: object): ContentBlock | undefined {
  const judged = judgeContentBlock({ id, visibility: { toHuman: true, toModel: true }, ...value })
  return 'ok' in judged ? judged.ok : undefined
}

type Said = Readonly<{ text?: string | undefined; media?: readonly ContentReference[] | undefined }>

function chatMessage(id: string, { text, media = [] }: Said) {
  const blocks = [
    ...(text === undefined ? [] : [block('models-prompt', { kind: 'text', text })]),
    ...media.map((ref, index) => {
      const judged = judgeMediaType(ref.mediaType)
      const modality = 'ok' in judged ? judged.ok.modality : null
      const kind = modality === 'image' || modality === 'voice' ? modality : 'file'
      return block(`models-medium-${String(index)}`, { kind, ref, transcript: null })
    }),
  ]
  const message = judgeMessage({ id, role: 'user', blocks })
  return 'ok' in message ? message.ok : undefined
}

function chatMessages(id: string, chat: NamedChat): readonly Message[] | undefined {
  const { opening = {}, system, prompt: text, media } = chat
  const own = chatMessage(id, { text, media })
  if (own === undefined) return undefined
  if (opening.text === undefined && (opening.media ?? []).length === 0)
    return chat.opening === undefined || system !== undefined ? [own] : undefined
  const shared = chatMessage(`${id.slice(0, 66)}-o`, opening)
  return shared === undefined ? undefined : [shared, own]
}

function unwritten({ prompt, media = [], opening }: NamedChat) {
  const strangers = (at: string, given: readonly ContentReference[] = []) =>
    given.flatMap((ref, index) =>
      generationReference(ref) === null
        ? [{ at: `${at}[${String(index)}]`, given: JSON.stringify(ref) ?? null, takes: REFERENCE }]
        : [],
    )
  const odd = [
    ...strangers('media', media),
    ...strangers('opening.media', opening?.media),
    ...(opening !== undefined && opening.text === undefined && (opening.media ?? []).length === 0
      ? [{ at: 'opening', given: null, takes: 'it takes text or media, or a system beside it' }]
      : []),
  ]
  const [first = { at: 'prompt', given: `${String(prompt.length)} characters`, takes: PROMPT }] =
    odd
  return fail<NamedCallRefusal>({
    kind: 'refused',
    code: 'invalid-content',
    text:
      opening === undefined
        ? 'the prompt or a named medium is not valid.'
        : 'the prompt, the opening or a named medium is not valid; an opening has text or media, or a system beside it.',
    problems: [first, ...odd.slice(1)],
  })
}
const REFERENCE = 'it takes a content reference: every field as the receipt that gave it has it'
const PROMPT = 'it takes text a message can hold'

const chats = (profile: ModelProfile): profile is ModelProfile<'llm'> =>
  profile.definition.kind === 'llm'

type Chatting = Readonly<{
  profile: ModelProfile<'llm'>
  preferred: ReasoningEffort | undefined
}>

async function chatProfile<P>(
  profiles: ModelProfiles<P>,
  access: Access<P>,
  model: string,
  source: DurableEvidence,
): Promise<Outcome<Chatting, NamedCallRefusal>> {
  const required = chatNeedOf({ modalities: ['text'], source })
  const resolved = await profiles.resolve({ ...access, route: model, required })
  if ('failure' in resolved)
    return refuse('unavailable', 'unreadable', `the model ${model} cannot be read now.`)
  if (resolved.ok.kind === 'absent' && resolved.ok.reason === 'withdrawn')
    return refuse('refused', 'no-such-model', `${model} was withdrawn.`)
  if (resolved.ok.kind === 'absent' && resolved.ok.reason === 'excluded')
    return refuse('refused', 'not-selectable', `${model} is turned off for this tenant.`)
  if (resolved.ok.kind !== 'resolved' || !chats(resolved.ok.profile))
    return refuse('refused', 'no-such-model', `no chat model is named ${model}.`)
  if (resolved.ok.selectable)
    return succeed({
      profile: resolved.ok.profile,
      preferred: resolved.ok.defaultReasoningEffort,
    })
  const why = resolved.ok.reasons.join(', ')
  return refuse('refused', 'not-selectable', `${model} cannot be used now: ${why}.`)
}

/** The parameters of a request to a chat model from what its caller set; what the model does not take is refused. */
export function askedParameters(
  chat: Pick<NamedChat, 'model' | 'reasoningEffort' | 'maxOutputTokens' | 'output'>,
  { profile, preferred }: Chatting,
): Outcome<readonly Parameter[], NamedCallRefusal> {
  const has = supportedReasoningEfforts(profile.definition)
  const chosen = chat.reasoningEffort
  if (chosen !== undefined && !has.includes(chosen))
    return has.length === 0
      ? wrong(
          'no-such-effort',
          `${chat.model} takes no reasoning effort: leave it out.`,
          'reasoningEffort',
          `${chat.model} takes none: leave it out`,
          chosen,
        )
      : wrong(
          'no-such-effort',
          `${chat.model} takes the reasoning efforts ${has.join(', ')}, not ${chosen}.`,
          'reasoningEffort',
          `${chat.model} takes one of ${has.join(', ')}`,
          chosen,
        )
  const effort = reasoningEffortOf(chosen, preferred)
  const parameters: Parameter[] = effort === undefined ? [] : [effort]
  if (chat.maxOutputTokens !== undefined)
    parameters.push({ kind: 'max-output-tokens', value: String(chat.maxOutputTokens) })
  if (chat.output === undefined) return succeed(parameters)
  const schema = readOutputSchema(chat.output)
  if ('failure' in schema)
    return wrong('invalid-output', `${schema.failure}.`, 'output', schema.failure)
  return succeed([...parameters, { kind: 'output-schema', value: schema.ok }])
}

export async function formNamedChat<P>(
  ports: Pick<NamedCallPorts<P>, 'profiles' | 'requests'>,
  access: Access<P>,
  origin: NamedCallOrigin,
  chat: NamedChat,
): Promise<Outcome<LlmModelRequest, NamedCallRefusal>> {
  const { model } = chat
  const profiles = ports.profiles()
  const requests = ports.requests()
  if (profiles === undefined || requests === undefined)
    return refuse('unavailable', 'unreachable', 'the models cannot be reached now.')
  const source = origin.evidence
  const resolved = await chatProfile(profiles, access, model, source)
  if ('failure' in resolved) return resolved
  const { profile } = resolved.ok
  const messages = chatMessages(origin.message, chat)
  if (messages === undefined) return unwritten(chat)
  const system: ContentBlock[] = []
  if (chat.system !== undefined) {
    const said = block('models-system', { kind: 'text', text: chat.system })
    if (said === undefined)
      return wrong('invalid-system', 'the system text is not valid.', 'system', 'it takes text')
    system.push(said)
  }
  const parameters = askedParameters(chat, resolved.ok)
  if ('failure' in parameters) return parameters
  const prepared = await requests.prepare({
    ...access,
    profile,
    required: { modalities: profile.definition.input, source },
    assembled: {
      system,
      messages,
      tools: [],
      toolChoice: 'none',
      parameters: parameters.ok,
      representation: profile.definition.representation,
      source: origin.source,
      followUp: chat.opening?.again === true ? 'opening' : 'none',
      change: 'none',
      continues: null,
    },
  })
  return 'failure' in prepared ? unprepared(prepared.failure, model) : succeed(prepared.ok)
}

export async function formNamedDecision<P>(
  ports: Pick<NamedCallPorts<P>, 'decisions'>,
  access: Access<P>,
  origin: NamedCallOrigin,
  { model, ask: given }: NamedDecision,
): Promise<Outcome<DecisionsModelRequest, NamedCallRefusal>> {
  const decisions = ports.decisions()
  if (decisions === undefined)
    return refuse('unavailable', 'unreachable', 'the decision models cannot be reached now.')
  const ask = judgeDecisionAsk(given)
  if (ask === null)
    return wrong(
      'not-a-decision',
      'ask is not a decision: it takes state and questions.',
      'ask',
      'it takes state, and questions by name',
    )
  const prepared = await decisions.prepare({ ...access, model, ask, source: origin.source })
  if ('ok' in prepared) return succeed(prepared.ok)
  const { failure } = prepared
  return failure.kind === 'invalid' && failure.field === 'model'
    ? refuse('refused', 'cannot-decide', `${model} cannot decide for you: ${failure.reason}.`)
    : unprepared(failure, model)
}

const SPEAKERS: ReadonlyMap<unknown, Message['role']> = new Map([
  ['developer', 'system_reminder'],
  ['user', 'user'],
  ['assistant', 'assistant'],
])

function turnsOf(history: readonly unknown[], message: string): readonly Message[] | number {
  const turns: Message[] = []
  for (const [index, turn] of history.entries()) {
    const fields = new Map(typeof turn === 'object' && turn !== null ? Object.entries(turn) : [])
    const role = SPEAKERS.get(fields.get('role'))
    const text: unknown = fields.get('text')
    const said =
      typeof text === 'string' ? block(`models-turn-${index}`, { kind: 'text', text }) : undefined
    const suffix = `-h${index}`
    const judged =
      role !== undefined && said !== undefined
        ? judgeMessage({
            id: `${message.slice(0, 68 - suffix.length)}${suffix}`,
            role,
            blocks: [said],
          })
        : null
    if (judged === null || !('ok' in judged)) return index
    turns.push(judged.ok)
  }
  return turns
}

type LiveParts = Pick<
  Parameters<ModelLivePreparation<unknown>['prepare']>[0],
  'history' | 'voice' | 'handshake' | 'asks' | 'shorterHistories'
>

const handshakeOf = (media: unknown): string | undefined | null =>
  media === undefined || (typeof media === 'string' && media !== '') ? media : null

function liveParts(
  message: string,
  { history = [], voice, media, asks, shorterHistories }: NamedLive,
): Outcome<LiveParts, NamedCallRefusal> {
  const handshake = handshakeOf(media)
  if (handshake === null)
    return refuse('refused', 'invalid-content', 'media is not a handshake reference.')
  const asked = asks === undefined ? succeed(undefined) : judgeLiveAsks(asks, 'asks')
  if ('failure' in asked) {
    const { field, reason } = asked.failure
    return refuse(
      'refused',
      'invalid-content',
      `asks is not a list of questions: ${field} ${reason}.`,
    )
  }
  const turns = turnsOf(history, message)
  if (typeof turns === 'number')
    return refuse(
      'refused',
      'invalid-content',
      `turn ${turns} of the history is not the words of the developer, the user or the assistant.`,
    )
  return succeed({
    ...(history.length === 0 ? {} : { history: turns }),
    ...(voice === undefined ? {} : { voice }),
    ...(handshake === undefined ? {} : { handshake }),
    ...(asked.ok === undefined ? {} : { asks: asked.ok }),
    ...(shorterHistories === undefined ? {} : { shorterHistories }),
  })
}

function cannotTalk(model: string, failure: ModelFailure, handshake: string | undefined) {
  if (failure.kind !== 'invalid') return undefined
  if (failure.field === 'asks')
    return `${model} answers no questions about what is said on a call: no measured evidence stands behind them.`
  if (failure.field === 'media')
    return `${model} cannot take its voice ${handshake === undefined ? 'over this link' : 'straight from a device'}: no measured evidence stands behind that way.`
  return failure.field === 'model'
    ? `${model} cannot hold a live call for you: ${failure.reason}.`
    : undefined
}

export async function formNamedLive<P>(
  ports: Pick<NamedCallPorts<P>, 'lives'>,
  access: Access<P>,
  origin: NamedCallOrigin,
  named: NamedLive,
): Promise<Outcome<LiveModelRequest, NamedCallRefusal>> {
  const lives = ports.lives()
  if (lives === undefined)
    return refuse('unavailable', 'unreachable', 'the live models cannot be reached now.')
  const parts = liveParts(origin.message, named)
  if ('failure' in parts) return parts
  const { model, instructions } = named
  const prepared = await lives.prepare({
    ...access,
    model,
    instructions,
    ...parts.ok,
    source: origin.source,
  })
  if ('ok' in prepared) return succeed(prepared.ok)
  const said = cannotTalk(model, prepared.failure, parts.ok.handshake)
  return said === undefined
    ? unprepared(prepared.failure, model)
    : refuse('refused', 'cannot-talk', said)
}

const placed = ({ parameter, given, takes }: GenerationProblem): NamedCallProblem => ({
  at: `parameters.${parameter}`,
  given,
  takes,
})

function untaken(model: string, { problems, example }: GenerationRefusal) {
  const [first, ...rest] = problems
  const lines = problems.map(({ text }) => `- ${text}.`).join('\n')
  const shown = example === undefined ? '' : `\nan example it takes: ${JSON.stringify(example)}`
  return fail<NamedCallRefusal>({
    kind: 'refused',
    code: 'prepare',
    text: `nothing was sent and nothing was charged: ${model} does not take these parameters.\n${lines}${shown}`,
    problems: [placed(first), ...rest.map(placed)],
    ...(example === undefined ? {} : { example }),
  })
}

export async function formNamedGeneration<P>(
  ports: Pick<NamedCallPorts<P>, 'generations'>,
  access: Access<P>,
  origin: NamedCallOrigin,
  { model, parameters }: NamedGeneration,
): Promise<Outcome<GenerationModelRequest, NamedCallRefusal>> {
  const generations = ports.generations()
  if (generations === undefined)
    return refuse('unavailable', 'unreachable', 'the generation models cannot be reached now.')
  const prepared = await generations.prepare({
    ...access,
    model,
    parameters,
    source: origin.source,
  })
  if ('ok' in prepared) return succeed(prepared.ok)
  const { failure } = prepared
  if ('problems' in failure) return untaken(model, failure)
  return failure.kind === 'invalid' && failure.field === 'model'
    ? refuse('refused', 'cannot-generate', `${model} cannot generate for you: ${failure.reason}.`)
    : unprepared(failure, model)
}

export type NamedCallEnd =
  | Readonly<{ kind: 'failed'; cause: string; diagnostic: string }>
  | Readonly<{ kind: 'interrupted' }>
  | Readonly<{ kind: 'completed'; limit: boolean }>

export function namedCallEnd(termination: Termination): NamedCallEnd {
  if (termination.kind === 'failed') {
    const { cause, diagnostic } = termination.fault
    return { kind: 'failed', cause, diagnostic }
  }
  if (termination.kind === 'interrupted') return { kind: 'interrupted' }
  return { kind: 'completed', limit: termination.reason === 'limit' }
}

/** The reply of a chat as text: each text part a line, sealed or still growing. */
export function namedCallReply(parts: readonly ResultPart[]): string {
  return parts
    .flatMap(part => {
      if (part.kind === 'sealed') return part.block.kind === 'text' ? [part.block.text] : []
      return part.content === 'text' ? [part.value] : []
    })
    .join('\n')
}

export type NamedCallProduct =
  | Readonly<{ kind: 'text'; text: string }>
  | Readonly<{
      kind: ReferenceContentBlock['kind']
      ref: ContentReference
      facts: ReferenceContentBlock['facts']
    }>

export function namedCallProducts(parts: readonly ResultPart[]): NamedCallProduct[] {
  return parts.flatMap((part): NamedCallProduct[] => {
    if (part.kind !== 'sealed') return []
    const { block } = part
    if (block.kind === 'text') return [{ kind: 'text', text: block.text }]
    return 'ref' in block ? [{ kind: block.kind, ref: block.ref, facts: block.facts }] : []
  })
}
