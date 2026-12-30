import { isReasoningEffort } from './root.ts'
import { judgeContentBlock } from '@omne-harness/content-block'
import { judgeMessage } from '@omne-harness/message'
import { judgeJsonValue } from '@omne-harness/json-text'
import { outputSchemaDefect } from './output-schema.ts'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { decodeProviderName } from './provider-name.ts'
import type {
  Adoption,
  ConsumerRef,
  GenerationModelRequest,
  LiveAsk,
  LiveModelRequest,
  FixedModelRequest,
  LlmModelRequest,
  Parameter,
  RequestCommon,
  Supplier,
  ToolDeclaration,
} from './root.ts'
import {
  isGenerationParameterName,
  type ModelModality,
  type ParameterAdoption,
  type ReplayDeclaration,
} from './profile.ts'
import { generationMediaOf, type GenerationParameter } from './generation-call.ts'
import type { ModelInputRejection } from './judge-request.ts'
import { rejected } from './input-tree.ts'
import { isJudgedMessage } from './judged-messages.ts'
import { judgeReplayDeclaration } from './replay-values.ts'
import { judgeDecisionAsk } from './decision-call.ts'
import { judgeEmbeddingAsk } from './embedding-call.ts'
import { judgeRerankAsk } from './rerank-call.ts'
import { DECLARED_CHANGES } from './cache-account.ts'
import { chainBasis } from './cache-shape.ts'
import { decodeModelCallId } from './identity-values.ts'

type Checked<T> = Outcome<T, ModelInputRejection>
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export function closed(
  value: unknown,
  keys: readonly string[],
  field: string,
  optional: readonly string[] = [],
): Checked<Record<string, unknown>> {
  if (!isRecord(value)) return rejected(field, 'type')
  if (Object.keys(value).some(key => !keys.includes(key) && !optional.includes(key)))
    return rejected(field, 'unknown-field')
  for (const key of keys)
    if (!Object.hasOwn(value, key)) return rejected(`${field}/${key}`, 'missing')
  return succeed(value)
}
function text(value: unknown, field: string): Checked<string> {
  return typeof value === 'string' && value.length > 0 ? succeed(value) : rejected(field, 'value')
}
function integer(value: unknown, field: string, positive = false): Checked<string> {
  return typeof value === 'string' &&
    /^(0|[1-9][0-9]*)$/u.test(value) &&
    (!positive || value !== '0')
    ? succeed(value)
    : rejected(field, 'integer')
}
function sequence<T>(
  value: unknown,
  field: string,
  parse: (value: unknown, field: string) => Checked<T>,
): Checked<T[]> {
  if (!Array.isArray(value)) return rejected(field, 'type')
  const result: T[] = []
  for (const [index, entry] of value.entries()) {
    const parsed = parse(entry, `${field}/${index}`)
    if ('failure' in parsed) return parsed
    result.push(parsed.ok)
  }
  return succeed(result)
}
export function adoption(value: unknown, field: string): Checked<Adoption> {
  const record = closed(value, ['owner', 'name', 'revision', 'digest'], field)
  if ('failure' in record) return record
  const owner = text(record.ok.owner, `${field}/owner`)
  if ('failure' in owner) return owner
  const name = text(record.ok.name, `${field}/name`)
  if ('failure' in name) return name
  const revision = text(record.ok.revision, `${field}/revision`)
  if ('failure' in revision) return revision
  const digest = record.ok.digest
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/u.test(digest))
    return rejected(`${field}/digest`, 'adoption')
  return succeed({ owner: owner.ok, name: name.ok, revision: revision.ok, digest })
}
function credential(value: unknown, field: string): Checked<Supplier['credential']> {
  const record = closed(value, ['layer'], field)
  if ('failure' in record) return record
  const { layer } = record.ok
  return layer === 'tenant' || layer === 'official' || layer === 'none'
    ? succeed({ layer })
    : rejected(`${field}/layer`, 'value')
}
function supplier(value: unknown, field: string): Checked<Supplier> {
  const record = closed(value, ['adoption', 'provider', 'model', 'credential'], field)
  if ('failure' in record) return record
  const adopted = adoption(record.ok.adoption, `${field}/adoption`)
  if ('failure' in adopted) return adopted
  const provider = decodeProviderName(record.ok.provider)
  if ('failure' in provider) return rejected(`${field}/provider`, 'identity')
  const model = text(record.ok.model, `${field}/model`)
  if ('failure' in model) return model
  const selected = credential(record.ok.credential, `${field}/credential`)
  if ('failure' in selected) return selected
  return succeed({
    adoption: adopted.ok,
    provider: provider.ok,
    model: model.ok,
    credential: selected.ok,
  })
}
type NumericParameterKind = Extract<Parameter, { value: number }>['kind']
function numericParameter(
  kind: NumericParameterKind,
  item: unknown,
  at: string,
): Checked<Parameter> {
  const min = kind === 'temperature' || kind === 'top-p' ? 0 : -2
  const max = kind === 'top-p' ? 1 : 2
  if (
    typeof item !== 'number' ||
    !Number.isFinite(item) ||
    item < min ||
    item > max ||
    (kind === 'top-p' && item === 0)
  )
    return rejected(at, 'range')
  return succeed({ kind, value: item })
}
function integerParameter(
  kind: 'max-output-tokens' | 'seed',
  item: unknown,
  at: string,
): Checked<Parameter> {
  const parsed = integer(item, at, kind === 'max-output-tokens')
  return 'failure' in parsed ? parsed : succeed({ kind, value: parsed.ok })
}
function stopParameter(item: unknown, at: string): Checked<Parameter> {
  const parsed = sequence(item, at, text)
  if ('failure' in parsed) return parsed
  if (parsed.ok.length === 0) return rejected(at, 'value')
  if (new Set(parsed.ok).size !== parsed.ok.length) return rejected(at, 'duplicate')
  return succeed({ kind: 'stop', value: parsed.ok })
}
function unifiedEffort(record: Record<string, unknown>, field: string): Checked<Parameter> {
  if (record.scale !== 'unified') return rejected(`${field}/scale`, 'value')
  if (!isReasoningEffort(record.value)) return rejected(`${field}/value`, 'value')
  const basis = Object.hasOwn(record, 'basis') ? { basis: 'preference' as const } : {}
  return succeed({ kind: 'reasoning-effort', scale: 'unified', value: record.value, ...basis })
}
function reasoningParameter(record: Record<string, unknown>, field: string): Checked<Parameter> {
  if (
    Object.hasOwn(record, 'basis') &&
    (record.basis !== 'preference' || record.scale !== 'unified')
  )
    return rejected(`${field}/basis`, 'value')
  if (Object.hasOwn(record, 'scale')) return unifiedEffort(record, field)
  const item = record.value
  return isReasoningEffort(item) || item === 'none'
    ? succeed({ kind: 'reasoning-effort', value: item })
    : rejected(`${field}/value`, 'value')
}
function schemaParameter(item: unknown, at: string): Checked<Parameter> {
  const parsed = judgeJsonValue(item)
  if ('rejected' in parsed) return rejected(at, 'json')
  return outputSchemaDefect(parsed.ok) === null
    ? succeed({ kind: 'output-schema', value: parsed.ok })
    : rejected(at, 'value')
}
function extensionParameter(record: Record<string, unknown>, field: string): Checked<Parameter> {
  const definition = adoption(record.definition, `${field}/definition`)
  if ('failure' in definition) return definition
  const parsed = judgeJsonValue(record.value)
  return 'rejected' in parsed
    ? rejected(`${field}/value`, 'json')
    : succeed({ kind: 'extension', definition: definition.ok, value: parsed.ok })
}
function parameterValue(record: Record<string, unknown>, field: string): Checked<Parameter> {
  const kind = record.kind
  const item = record.value
  const at = `${field}/value`
  switch (kind) {
    case 'temperature':
    case 'top-p':
    case 'frequency-penalty':
    case 'presence-penalty':
      return numericParameter(kind, item, at)
    case 'max-output-tokens':
    case 'seed':
      return integerParameter(kind, item, at)
    case 'stop':
      return stopParameter(item, at)
    case 'reasoning-effort':
      return reasoningParameter(record, field)
    case 'output-schema':
      return schemaParameter(item, at)
    case 'extension':
      return extensionParameter(record, field)
    default:
      return rejected(`${field}/kind`, 'value')
  }
}
export function parameter(value: unknown, field: string): Checked<Parameter> {
  if (!isRecord(value)) return rejected(field, 'type')
  const record = closed(
    value,
    value.kind === 'extension' ? ['kind', 'definition', 'value'] : ['kind', 'value'],
    field,
    value.kind === 'reasoning-effort' ? ['scale', 'basis'] : [],
  )
  return 'failure' in record ? record : parameterValue(record.ok, field)
}
function parameterAdoption(value: unknown, field: string): Checked<ParameterAdoption> {
  const record = closed(value, ['supplier', 'applied', 'origin'], field)
  if ('failure' in record) return record
  const selected = adoption(record.ok.supplier, `${field}/supplier`)
  if ('failure' in selected) return selected
  const applied = parameter(record.ok.applied, `${field}/applied`)
  if ('failure' in applied) return applied
  const rawOrigin = record.ok.origin
  if (!isRecord(rawOrigin)) return rejected(`${field}/origin`, 'type')
  const origin = closed(
    rawOrigin,
    rawOrigin.kind === 'explicit' ? ['kind', 'requested', 'source'] : ['kind', 'source'],
    `${field}/origin`,
  )
  if ('failure' in origin) return origin
  const source = adoption(origin.ok.source, `${field}/origin/source`)
  if ('failure' in source) return source
  if (origin.ok.kind === 'default')
    return succeed({
      supplier: selected.ok,
      applied: applied.ok,
      origin: { kind: 'default', source: source.ok },
    })
  if (origin.ok.kind !== 'explicit') return rejected(`${field}/origin/kind`, 'value')
  const requested = parameter(origin.ok.requested, `${field}/origin/requested`)
  return 'failure' in requested
    ? requested
    : succeed({
        supplier: selected.ok,
        applied: applied.ok,
        origin: { kind: 'explicit', source: source.ok, requested: requested.ok },
      })
}
export function tool(value: unknown, field: string): Checked<ToolDeclaration> {
  const record = closed(value, ['name', 'description', 'argumentsSchema'], field)
  if ('failure' in record) return record
  const name = text(record.ok.name, `${field}/name`)
  if ('failure' in name) return name
  if (typeof record.ok.description !== 'string') return rejected(`${field}/description`, 'type')
  const schema = judgeJsonValue(record.ok.argumentsSchema)
  return 'rejected' in schema
    ? rejected(`${field}/argumentsSchema`, 'json')
    : succeed({ name: name.ok, description: record.ok.description, argumentsSchema: schema.ok })
}
function toolChoice(
  value: unknown,
  field: string,
  tools: readonly ToolDeclaration[],
): Checked<LlmModelRequest['toolChoice']> {
  if (value === 'none' || value === 'auto' || value === 'required') return succeed(value)
  const record = closed(value, ['name'], field)
  if ('failure' in record) return record
  return typeof record.ok.name === 'string' && tools.some(tool => tool.name === record.ok.name)
    ? succeed({ name: record.ok.name })
    : rejected(`${field}/name`, 'selection')
}

type RequestRouting = Pick<FixedModelRequest, 'profile' | 'suppliers' | 'fallback' | 'retryPolicy'>
type RequestContent = Pick<
  LlmModelRequest,
  'parameters' | 'system' | 'messages' | 'tools' | 'toolChoice'
>
type RequestProvenance = Pick<LlmModelRequest, 'representation' | 'parameterAdoptions' | 'source'>
function requestSuppliers(value: unknown, field: string): Checked<FixedModelRequest['suppliers']> {
  const suppliers = sequence(value, field, supplier)
  if ('failure' in suppliers) return suppliers
  const [first, ...rest] = suppliers.ok
  if (first === undefined) return rejected(field, 'value')
  if (new Set(suppliers.ok.map(item => JSON.stringify(item))).size !== suppliers.ok.length)
    return rejected(field, 'duplicate')
  return succeed([first, ...rest])
}
function requestRouting(input: Record<string, unknown>, field: string): Checked<RequestRouting> {
  const profile = adoption(input.profile, `${field}/profile`)
  if ('failure' in profile) return profile
  const suppliers = requestSuppliers(input.suppliers, `${field}/suppliers`)
  if ('failure' in suppliers) return suppliers
  if (typeof input.fallback !== 'boolean') return rejected(`${field}/fallback`, 'type')
  const retryPolicy = adoption(input.retryPolicy, `${field}/retryPolicy`)
  if ('failure' in retryPolicy) return retryPolicy
  return succeed({
    profile: profile.ok,
    suppliers: suppliers.ok,
    fallback: input.fallback,
    retryPolicy: retryPolicy.ok,
  })
}
function requestParameters(value: unknown, field: string): Checked<LlmModelRequest['parameters']> {
  const parameters = sequence(value, field, parameter)
  if ('failure' in parameters) return parameters
  const parameterKeys = parameters.ok.map(item =>
    item.kind === 'extension' ? JSON.stringify(item.definition) : item.kind,
  )
  if (new Set(parameterKeys).size !== parameterKeys.length) return rejected(field, 'duplicate')
  return parameters
}
function requestTools(
  input: Record<string, unknown>,
  field: string,
): Checked<Pick<LlmModelRequest, 'tools' | 'toolChoice'>> {
  const tools = sequence(input.tools, `${field}/tools`, tool)
  if ('failure' in tools) return tools
  if (new Set(tools.ok.map(item => item.name)).size !== tools.ok.length)
    return rejected(`${field}/tools`, 'duplicate')
  const choice = toolChoice(input.toolChoice, `${field}/toolChoice`, tools.ok)
  if ('failure' in choice) return choice
  return succeed({ tools: tools.ok, toolChoice: choice.ok })
}
function requestContent(input: Record<string, unknown>, field: string): Checked<RequestContent> {
  const parameters = requestParameters(input.parameters, `${field}/parameters`)
  if ('failure' in parameters) return parameters
  const system = sequence(input.system, `${field}/system`, (item, at) => {
    const parsed = judgeContentBlock(item)
    return 'rejected' in parsed ? rejected(at, 'content') : succeed(parsed.ok)
  })
  if ('failure' in system) return system
  const messages = sequence(input.messages, `${field}/messages`, (item, at) => {
    if (isJudgedMessage(item)) return succeed(item)
    const parsed = judgeMessage(item)
    return 'rejected' in parsed ? rejected(at, 'message') : succeed(parsed.ok)
  })
  if ('failure' in messages) return messages
  const tools = requestTools(input, field)
  if ('failure' in tools) return tools
  return succeed({
    parameters: parameters.ok,
    system: system.ok,
    messages: messages.ok,
    ...tools.ok,
  })
}
function requestProvenance(
  input: Record<string, unknown>,
  field: string,
): Checked<RequestProvenance> {
  const representation = adoption(input.representation, `${field}/representation`)
  if ('failure' in representation) return representation
  const parameterAdoptions = sequence(
    input.parameterAdoptions,
    `${field}/parameterAdoptions`,
    parameterAdoption,
  )
  if ('failure' in parameterAdoptions) return parameterAdoptions
  const source = adoption(input.source, `${field}/source`)
  if ('failure' in source) return source
  return succeed({
    representation: representation.ok,
    parameterAdoptions: parameterAdoptions.ok,
    source: source.ok,
  })
}
type RequestReplay = Pick<LlmModelRequest, 'replay' | 'declarations'>
const DECLARATION_REJECTIONS: Readonly<
  Record<string, Readonly<{ key: string; reason: ModelInputRejection['reason'] }>>
> = {
  produces: { key: 'produces', reason: 'value' },
  accepts: { key: 'accepts', reason: 'value' },
  'accepts-duplicate': { key: 'accepts', reason: 'duplicate' },
  'accepts-lacks-produces': { key: 'accepts', reason: 'value' },
  'foreign-thinking': { key: 'foreignThinking', reason: 'value' },
}
function expandedDeclaration(
  value: unknown,
  supplier: Supplier,
  index: number,
  field: string,
): Checked<ReplayDeclaration> {
  const record = closed(value, ['produces', 'accepts', 'foreignThinking'], field)
  if ('failure' in record) return record
  const judged = judgeReplayDeclaration({ ...supplier, replay: record.ok }, index)
  if ('ok' in judged) return judged
  const at = DECLARATION_REJECTIONS[judged.failure.reason] ?? { key: '', reason: 'value' }
  return rejected(at.key === '' ? field : `${field}/${at.key}`, at.reason)
}
function requestReplay(
  input: Record<string, unknown>,
  field: string,
  suppliers: FixedModelRequest['suppliers'],
): Checked<RequestReplay> {
  if (Object.hasOwn(input, 'replay') && input.replay !== 'off')
    return rejected(`${field}/replay`, 'value')
  if (!Array.isArray(input.declarations)) return rejected(`${field}/declarations`, 'type')
  if (input.declarations.length !== suppliers.length)
    return rejected(`${field}/declarations`, 'value')
  const declarations: ReplayDeclaration[] = []
  for (const [index, supplier] of suppliers.entries()) {
    const at = `${field}/declarations/${index}`
    const judged = expandedDeclaration(input.declarations[index], supplier, index, at)
    if ('failure' in judged) return judged
    declarations.push(judged.ok)
  }
  const [first, ...rest] = declarations
  if (first === undefined) return rejected(`${field}/declarations`, 'value')
  const fixed = { declarations: [first, ...rest] } satisfies RequestReplay
  return succeed(input.replay === 'off' ? { replay: 'off', ...fixed } : fixed)
}

const COMMON_KEYS = ['kind', 'profile', 'suppliers', 'fallback', 'retryPolicy', 'source']
const LLM_KEYS = [
  ...COMMON_KEYS,
  'parameters',
  'system',
  'messages',
  'tools',
  'toolChoice',
  'declarations',
  'representation',
  'parameterAdoptions',
]

function llmRequest(value: unknown, field: string): Checked<LlmModelRequest> {
  const record = closed(value, LLM_KEYS, field, ['replay', 'contextWindow', 'chain', 'batchFirst'])
  if ('failure' in record) return record
  const window = contextWindowOf(record.ok, field)
  if ('failure' in window) return window
  const chain = chainOf(record.ok, field)
  if ('failure' in chain) return chain
  const batchFirst = batchFirstOf(record.ok, field)
  if ('failure' in batchFirst) return batchFirst
  const routing = requestRouting(record.ok, field)
  if ('failure' in routing) return routing
  const content = requestContent(record.ok, field)
  if ('failure' in content) return content
  const provenance = requestProvenance(record.ok, field)
  if ('failure' in provenance) return provenance
  const replay = requestReplay(record.ok, field, routing.ok.suppliers)
  if ('failure' in replay) return replay
  return succeed({
    kind: 'llm',
    ...routing.ok,
    ...window.ok,
    ...content.ok,
    ...replay.ok,
    ...provenance.ok,
    ...chain.ok,
    ...batchFirst.ok,
  })
}

function batchFirstOf(
  input: Record<string, unknown>,
  field: string,
): Checked<Pick<LlmModelRequest, 'batchFirst'>> {
  if (!Object.hasOwn(input, 'batchFirst')) return succeed({})
  const at = `${field}/batchFirst`
  const record = closed(input.batchFirst, ['waitMs'], at)
  if ('failure' in record) return record
  const waitMs = integer(record.ok.waitMs, `${at}/waitMs`, true)
  return 'failure' in waitMs ? waitMs : succeed({ batchFirst: { waitMs: waitMs.ok } })
}

/** A request that puts one ask, read by the rules of its kind. */
function askRequest<K extends 'decisions' | 'embedding' | 'rerank', A>(
  value: unknown,
  field: string,
  kind: K,
  judge: (ask: unknown) => A | null,
): Checked<RequestCommon & Readonly<{ kind: K; ask: A }>> {
  const record = closed(value, [...COMMON_KEYS, 'ask'], field)
  if ('failure' in record) return record
  const routing = requestRouting(record.ok, field)
  if ('failure' in routing) return routing
  const source = adoption(record.ok.source, `${field}/source`)
  if ('failure' in source) return source
  const ask = judge(record.ok.ask)
  if (ask === null) return rejected(`${field}/ask`, 'value')
  return succeed({ kind, ...routing.ok, ask, source: source.ok })
}

const LIVE_KEYS = [...COMMON_KEYS, 'input', 'instructions', 'history', 'voice', 'media']
const LIVE_MODALITIES: ReadonlySet<string> = new Set<ModelModality>(['text', 'image', 'voice'])
const isModality = (item: unknown): item is ModelModality =>
  typeof item === 'string' && LIVE_MODALITIES.has(item)

function liveInput(value: unknown, field: string): Checked<LiveModelRequest['input']> {
  const listed = sequence(value, field, (item, at) =>
    isModality(item) ? succeed(item) : rejected(at, 'value'),
  )
  if ('failure' in listed) return listed
  return listed.ok.length > 0 && new Set(listed.ok).size === listed.ok.length
    ? listed
    : rejected(field, 'value')
}

function liveMedia(value: unknown, field: string): Checked<LiveModelRequest['media']> {
  const direct = typeof value === 'object' && value !== null && 'handshake' in value
  const record = closed(value, ['via', direct ? 'handshake' : 'audio'], field)
  if ('failure' in record) return record
  if (record.ok.via !== (direct ? 'direct' : 'link')) return rejected(`${field}/via`, 'value')
  if (direct) {
    const handshake = text(record.ok.handshake, `${field}/handshake`)
    return 'failure' in handshake ? handshake : succeed({ via: 'direct', handshake: handshake.ok })
  }
  const audio = text(record.ok.audio, `${field}/audio`)
  return 'failure' in audio ? audio : succeed({ via: 'link', audio: audio.ok })
}

function liveStandby(
  input: Record<string, unknown>,
  field: string,
): Checked<Pick<LiveModelRequest, 'standby'>> {
  if (!Object.hasOwn(input, 'standby')) return succeed({})
  const record = closed(input.standby, ['idleSeconds'], `${field}/standby`)
  if ('failure' in record) return record
  const idle = integer(record.ok.idleSeconds, `${field}/standby/idleSeconds`, true)
  return 'failure' in idle ? idle : succeed({ standby: { idleSeconds: idle.ok } })
}

function liveContent(
  input: Record<string, unknown>,
  field: string,
): Checked<Pick<LiveModelRequest, 'instructions' | 'history' | 'voice'>> {
  if (typeof input.instructions !== 'string') return rejected(`${field}/instructions`, 'type')
  const history = sequence(input.history, `${field}/history`, (item, at) => {
    const parsed = judgeMessage(item)
    return 'rejected' in parsed ? rejected(at, 'message') : succeed(parsed.ok)
  })
  if ('failure' in history) return history
  const voice = input.voice === null ? succeed(null) : text(input.voice, `${field}/voice`)
  if ('failure' in voice) return voice
  return succeed({ instructions: input.instructions, history: history.ok, voice: voice.ok })
}

const ABOUT: ReadonlySet<unknown> = new Set(['caller', 'model'])

function liveAsk(value: unknown, field: string): Checked<LiveAsk> {
  const record = closed(value, ['name', 'about', 'instructions', 'from'], field)
  if ('failure' in record) return record
  const { about, from } = record.ok
  const name = text(record.ok.name, `${field}/name`)
  if ('failure' in name) return name
  if (!ABOUT.has(about)) return rejected(`${field}/about`, 'value')
  const instructions = text(record.ok.instructions, `${field}/instructions`)
  if ('failure' in instructions) return instructions
  if (typeof from !== 'number') return rejected(`${field}/from`, 'type')
  if (!(from >= 0 && from <= 1)) return rejected(`${field}/from`, 'range')
  const asked = about === 'caller' ? 'caller' : 'model'
  return succeed({ name: name.ok, about: asked, instructions: instructions.ok, from })
}

/** The questions of a live request, each named once; the field names where a bad one is. */
export function judgeLiveAsks(value: unknown, field: string): Checked<readonly LiveAsk[]> {
  const asks = sequence(value, field, liveAsk)
  if ('failure' in asks) return asks
  const index = asks.ok.findIndex((ask, at) => asks.ok.findIndex(o => o.name === ask.name) !== at)
  return index >= 0 ? rejected(`${field}/${index}/name`, 'duplicate') : asks
}

// No question is the same as none asked: the request then has no member asks at all.
function liveAsks(
  input: Record<string, unknown>,
  field: string,
): Checked<Pick<LiveModelRequest, 'asks'>> {
  if (!Object.hasOwn(input, 'asks')) return succeed({})
  const asks = judgeLiveAsks(input.asks, `${field}/asks`)
  if ('failure' in asks) return asks
  return succeed(asks.ok.length === 0 ? {} : { asks: asks.ok })
}

// Each keeps fewer messages than the one before it, and the first fewer than the history itself.
function liveShorterHistories(
  input: Record<string, unknown>,
  messages: number,
  field: string,
): Checked<Pick<LiveModelRequest, 'shorterHistories'>> {
  if (!Object.hasOwn(input, 'shorterHistories')) return succeed({})
  let longest = messages
  const listed = sequence(input.shorterHistories, `${field}/shorterHistories`, (item, at) => {
    if (typeof item !== 'number' || !Number.isSafeInteger(item)) return rejected(at, 'type')
    if (item < 0 || item >= longest) return rejected(at, 'range')
    longest = item
    return succeed(item)
  })
  if ('failure' in listed) return listed
  return succeed(listed.ok.length === 0 ? {} : { shorterHistories: listed.ok })
}

function liveRequest(value: unknown, field: string): Checked<LiveModelRequest> {
  const record = closed(value, LIVE_KEYS, field, ['standby', 'asks', 'shorterHistories'])
  if ('failure' in record) return record
  const routing = requestRouting(record.ok, field)
  if ('failure' in routing) return routing
  const source = adoption(record.ok.source, `${field}/source`)
  if ('failure' in source) return source
  const content = liveContent(record.ok, field)
  if ('failure' in content) return content
  const input = liveInput(record.ok.input, `${field}/input`)
  if ('failure' in input) return input
  const media = liveMedia(record.ok.media, `${field}/media`)
  if ('failure' in media) return media
  const standby = liveStandby(record.ok, field)
  if ('failure' in standby) return standby
  const asks = liveAsks(record.ok, field)
  if ('failure' in asks) return asks
  const shorter = liveShorterHistories(record.ok, content.ok.history.length, field)
  if ('failure' in shorter) return shorter
  return succeed({
    kind: 'live',
    ...routing.ok,
    input: input.ok,
    ...content.ok,
    ...standby.ok,
    media: media.ok,
    ...asks.ok,
    ...shorter.ok,
    source: source.ok,
  })
}

function generationParameter(value: unknown, field: string): Checked<GenerationParameter> {
  const record = closed(value, ['name', 'value'], field)
  if ('failure' in record) return record
  const { name, value: given } = record.ok
  if (!isGenerationParameterName(name)) return rejected(`${field}/name`, 'value')
  if (typeof given === 'boolean' || typeof given === 'string')
    return succeed({ name, value: given })
  if (!Array.isArray(given)) return rejected(`${field}/value`, 'type')
  const media = generationMediaOf(given)
  return media === null ? rejected(`${field}/value`, 'value') : succeed({ name, value: media })
}

/** A generation request: its parameters sorted by name, each once; the instant it must be sent by and the upstream's span. */
function generationRequest(value: unknown, field: string): Checked<GenerationModelRequest> {
  const record = closed(value, [...COMMON_KEYS, 'parameters', 'sendBy', 'deadlineMs'], field)
  if ('failure' in record) return record
  const routing = requestRouting(record.ok, field)
  if ('failure' in routing) return routing
  const source = adoption(record.ok.source, `${field}/source`)
  if ('failure' in source) return source
  const parameters = sequence(record.ok.parameters, `${field}/parameters`, generationParameter)
  if ('failure' in parameters) return parameters
  const names = parameters.ok.map(parameter => parameter.name)
  if (names.some((name, index) => index > 0 && (names[index - 1] ?? '') >= name))
    return rejected(`${field}/parameters`, 'value')
  const sendBy = text(record.ok.sendBy, `${field}/sendBy`)
  if ('failure' in sendBy) return sendBy
  if (Number.isNaN(Date.parse(sendBy.ok))) return rejected(`${field}/sendBy`, 'value')
  const deadlineMs = integer(record.ok.deadlineMs, `${field}/deadlineMs`, true)
  if ('failure' in deadlineMs) return deadlineMs
  return succeed({
    kind: 'generation',
    ...routing.ok,
    parameters: parameters.ok,
    sendBy: sendBy.ok,
    deadlineMs: deadlineMs.ok,
    source: source.ok,
  })
}

export function requestShape(value: unknown, field: string): Checked<FixedModelRequest> {
  if (!isRecord(value)) return rejected(field, 'type')
  switch (value.kind) {
    case 'llm':
      return llmRequest(value, field)
    case 'decisions':
      return askRequest(value, field, 'decisions', judgeDecisionAsk)
    case 'embedding':
      return askRequest(value, field, 'embedding', judgeEmbeddingAsk)
    case 'rerank':
      return askRequest(value, field, 'rerank', judgeRerankAsk)
    case 'live':
      return liveRequest(value, field)
    case 'generation':
      return generationRequest(value, field)
    default:
      return rejected(`${field}/kind`, Object.hasOwn(value, 'kind') ? 'value' : 'missing')
  }
}
function chainOf(
  input: Record<string, unknown>,
  field: string,
): Checked<Pick<LlmModelRequest, 'chain'>> {
  if (!Object.hasOwn(input, 'chain')) return succeed({})
  const at = `${field}/chain`
  const record = closed(input.chain, ['followUp', 'change'], at, ['continues', 'basis'])
  if ('failure' in record) return record
  const { followUp, change } = record.ok
  if (followUp !== 'expected' && followUp !== 'opening' && followUp !== 'none')
    return rejected(`${at}/followUp`, 'value')
  const declared = DECLARED_CHANGES.find(known => known === change)
  if (declared === undefined) return rejected(`${at}/change`, 'value')
  const stated = Object.hasOwn(record.ok, 'continues')
  if (stated !== Object.hasOwn(record.ok, 'basis')) return rejected(`${at}/basis`, 'missing')
  if (!stated) return succeed({ chain: { followUp, change: declared } })
  const continues = decodeModelCallId(record.ok.continues)
  if (!('ok' in continues)) return rejected(`${at}/continues`, 'value')
  const basis = chainBasis({ closed, adoption }, record.ok.basis, `${at}/basis`)
  if ('failure' in basis) return basis
  return succeed({
    chain: { followUp, change: declared, continues: continues.ok, basis: basis.ok },
  })
}
function contextWindowOf(
  input: Record<string, unknown>,
  field: string,
): Checked<Pick<LlmModelRequest, 'contextWindow'>> {
  if (!Object.hasOwn(input, 'contextWindow')) return succeed({})
  const at = `${field}/contextWindow`
  const record = closed(input.contextWindow, ['tokens', 'output', 'compactionTriggerPercent'], at)
  if ('failure' in record) return record
  const tokens = integer(record.ok.tokens, `${at}/tokens`, true)
  if ('failure' in tokens) return tokens
  const output = integer(record.ok.output, `${at}/output`, true)
  if ('failure' in output) return output
  const percent = record.ok.compactionTriggerPercent
  if (typeof percent !== 'string' || !/^(?:[1-9][0-9]?|100)$/u.test(percent))
    return rejected(`${at}/compactionTriggerPercent`, 'value')
  return succeed({
    contextWindow: { tokens: tokens.ok, output: output.ok, compactionTriggerPercent: percent },
  })
}
export function consumerShape(value: unknown): Checked<ConsumerRef> {
  const record = closed(value, ['owner', 'work', 'position', 'purpose'], '/consumer')
  if ('failure' in record) return record
  const owner = text(record.ok.owner, '/consumer/owner')
  if ('failure' in owner) return owner
  const work = text(record.ok.work, '/consumer/work')
  if ('failure' in work) return work
  const position = text(record.ok.position, '/consumer/position')
  if ('failure' in position) return position
  const purpose = text(record.ok.purpose, '/consumer/purpose')
  return 'failure' in purpose
    ? purpose
    : succeed({ owner: owner.ok, work: work.ok, position: position.ok, purpose: purpose.ok })
}
