import { sentFile, sentImage, sentWords, type MediaView } from '../media.ts'
import { sealJson, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { ContentBlock } from '@omne-harness/content-block'
import type {
  Adoption,
  LlmModelRequest,
  ReplayDeclaration,
  ToolDeclaration,
  TransportFailure,
} from '@omne-harness/model-contract'
import {
  isJudgedModelMessage,
  projectReplay,
  type ReplayDiagnostic,
  type ReplayTreatment,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import { list, object, sorted, text } from '../chat-completions/json.ts'
import { normalizeToolCallId } from '../chat-completions/projection.ts'
import { toolNamesOf, type ToolNames } from '../chat-completions/tool-names.ts'
import type {
  ChatMessage,
  ChatMessageId,
  ProjectedPart,
  ProjectedTurn,
} from '../chat-completions/vocabulary.ts'
import { freezeThrough } from '../frozen.ts'
import { readItems } from './reasoning.ts'
import type { ItemEntry, ResponsesRecord } from './vocabulary.ts'

type Members = Readonly<Record<string, JsonValue>>

/** One input item: a message keeps its parts apart so the cache mark can go on one of them. */
export type ResponsesItem =
  | Readonly<{ kind: 'message'; members: Members; content: readonly JsonValue[] }>
  | Readonly<{ kind: 'item'; json: JsonValue }>

export type ResponsesProjection = Readonly<{
  instructions: string | null
  items: readonly ResponsesItem[]
  view: readonly ProjectedTurn[]
  instruction: readonly ContentBlock[]
  tools: readonly JsonValue[]
  declared: readonly ToolDeclaration[]
  toolChoice: JsonValue | undefined
  choice: LlmModelRequest['toolChoice']
  treatments: readonly ReplayTreatment[]
  diagnostics: readonly ReplayDiagnostic[]
  replayPrefix: string
}>

export type ResponsesProjectionInput = Readonly<{
  record: ResponsesRecord
  adapter: Adoption
  declaration: ReplayDeclaration
  system: readonly ContentBlock[]
  messages: readonly ChatMessage[]
  tools: readonly ToolDeclaration[]
  toolChoice: LlmModelRequest['toolChoice']
  replayOff: boolean
  resent: ReadonlySet<ChatMessageId>
  media: MediaView
}>

type Images = { message: ChatMessageId; content: JsonValue[]; blocks: ProjectedPart[] }

type Built = {
  items: ResponsesItem[]
  view: ProjectedTurn[]
  pending: Map<string, string>
  images: Images | null
  last: ProjectedTurn['role'] | null
}

function unsupported(field: string, adapter: Adoption): Outcome<never, TransportFailure> {
  return { failure: { kind: 'unsupported', field, adapter } }
}

function invalid(field: string, reason: string): Outcome<never, TransportFailure> {
  return { failure: { kind: 'invalid', field, reason } }
}

const NOT_REPLAYABLE = invalid('reasoning_state', 'payload-not-replayable')

function messageItem(
  role: string,
  content: readonly JsonValue[],
  members: Members = {},
): ResponsesItem {
  return { kind: 'message', members: { ...members, role: text(role) }, content }
}

function outputText(value: string): JsonValue {
  return object({ type: text('output_text'), text: text(value), annotations: list([]) })
}

function contentJson(
  block: ContentBlock,
  path: string,
  input: ResponsesProjectionInput,
): Outcome<JsonValue | null, TransportFailure> {
  if (!block.visibility.toModel) return { ok: null }
  if (block.kind === 'text')
    return { ok: object({ type: text('input_text'), text: text(block.text) }) }
  if (block.kind === 'file') return fileJson(block, path, input)
  const sent = sentImage(block, input.record.wire.image?.mediaTypes, input.media)
  if (sent === null) return unsupported(path, input.adapter)
  const url = `data:${sent.mime};base64,${sent.data}`
  return { ok: object({ type: text('input_image'), image_url: text(url) }) }
}

function fileJson(
  block: ContentBlock,
  path: string,
  input: ResponsesProjectionInput,
): Outcome<JsonValue, TransportFailure> {
  const words = sentWords(block, input.media)
  if (words !== null) return { ok: object({ type: text('input_text'), text: text(words) }) }
  const sent = sentFile(block, input.record.wire.file, input.media)
  if (sent === null) return unsupported(path, input.adapter)
  const url = `data:${sent.mime};base64,${sent.data}`
  return {
    ok: object({ type: text('input_file'), filename: text(sent.filename), file_data: text(url) }),
  }
}

// The system prompt is one text: its shown text blocks joined as they are.
function systemText(input: ResponsesProjectionInput): Outcome<string | null, TransportFailure> {
  const texts: string[] = []
  for (const [index, block] of input.system.entries()) {
    if (!block.visibility.toModel) continue
    if ('ref' in block || block.kind !== 'text')
      return unsupported(`/system/${index}`, input.adapter)
    texts.push(block.text)
  }
  return { ok: texts.length === 0 ? null : texts.join('') }
}

export function projectResponses(
  input: ResponsesProjectionInput,
): Outcome<ResponsesProjection, TransportFailure> {
  const named = toolNamesOf({
    profile: input.record.wire.toolNames,
    tools: input.tools,
    messages: input.messages,
    adapter: input.adapter,
  })
  if (!('ok' in named)) return named
  const replay = projectReplay({
    messages: input.messages,
    declaration: input.declaration,
    formats: new Set(input.record.replay.formats.accepts),
    off: input.replayOff,
    resent: input.resent,
    system: input.system,
    tools: input.tools,
    binding: input.record.replay.binding,
  })
  const system = systemText(input)
  if (!('ok' in system)) return system
  const built = conversation(input, named.ok, replay.treatments, system.ok)
  if (!('ok' in built)) return built
  const tools = toolsJson(input, named.ok)
  if (!('ok' in tools)) return tools
  const choice = toolChoiceOf(input, named.ok)
  if (!('ok' in choice)) return choice
  return {
    ok: {
      instructions: input.record.wire.system === 'instructions' ? system.ok : null,
      items: built.ok.items,
      view: built.ok.view,
      instruction: input.system.filter(block => block.visibility.toModel),
      tools: tools.ok.json,
      declared: tools.ok.declared,
      toolChoice: choice.ok.json,
      choice: choice.ok.choice,
      treatments: replay.treatments,
      diagnostics: replay.diagnostics,
      replayPrefix: replay.prefix,
    },
  }
}

function conversation(
  input: ResponsesProjectionInput,
  names: ToolNames,
  treatments: readonly ReplayTreatment[],
  system: string | null,
): Outcome<Built, TransportFailure> {
  const treated = new Map(treatments.map(treatment => [treatment.index, treatment]))
  const built: Built = { items: [], view: [], pending: new Map(), images: null, last: null }
  if (system !== null && input.record.wire.system === 'developer')
    built.items.push(
      messageItem('developer', [object({ type: text('input_text'), text: text(system) })]),
    )
  for (const [index, message] of input.messages.entries()) {
    const path = `/messages/${index}`
    if (message.role === 'tool' && !built.pending.has(normalizeToolCallId(message.blocks[0].callId)))
      return invalid(`${path}/blocks/0`, 'orphan-tool-result')
    const context = { input, names, treatment: treated.get(index) }
    const contribution = contributionOf(message, path, context)
    if (!('ok' in contribution)) return contribution
    apply(built, message, contribution.ok, path)
  }
  flushImages(built)
  const orphan = built.pending.values().next()
  if (orphan.done !== true) return invalid(orphan.value, 'orphan-tool-call')
  if (built.last === 'assistant' && !input.record.accepts.endsWithAssistant)
    return unsupported(`/messages/${input.messages.length - 1}`, input.adapter)
  return { ok: built }
}

type MessageContext = Readonly<{
  input: ResponsesProjectionInput
  names: ToolNames
  treatment: ReplayTreatment | undefined
}>

/** What one message adds to the conversation; it depends on the message and the context only. */
type Contribution = Readonly<{
  items: readonly ResponsesItem[]
  turn: ProjectedTurn | null
  calls: readonly Readonly<{ id: string; block: number }>[]
  result: string | null
  images: readonly Readonly<{ content: JsonValue; block: ProjectedPart }>[]
}>

const NOTHING: Contribution = Object.freeze({
  items: [],
  turn: null,
  calls: [],
  result: null,
  images: [],
})

function apply(built: Built, message: ChatMessage, added: Contribution, path: string): void {
  if (message.role !== 'tool') flushImages(built)
  if (added.result !== null) built.pending.delete(added.result)
  for (const call of added.calls) built.pending.set(call.id, `${path}/blocks/${call.block}`)
  if (added.images.length > 0) {
    built.images ??= { message: message.id, content: [], blocks: [] }
    for (const image of added.images) {
      built.images.content.push(image.content)
      built.images.blocks.push(image.block)
    }
  }
  built.items.push(...added.items)
  if (added.turn === null) return
  built.view.push(added.turn)
  built.last = added.turn.role
}

type Remembered = Readonly<{
  contribution: Contribution
  treatment: string | null
  wired: readonly (readonly [name: string, wire: string])[]
}>

// A judged message cannot change, so what it adds is kept while the same record projects it with the
// same treatment and tool names. A message that refers to media is projected anew: its parts are
// what this projection's media view reads.
const remembered = new WeakMap<ResponsesRecord, WeakMap<ChatMessage, Remembered>>()

function treatmentKey(treatment: ReplayTreatment | undefined): string | null {
  if (treatment === undefined) return null
  const carry = treatment.continuable ? treatment.carry.join(',') : ''
  return `${String(treatment.continuable)}|${treatment.thinking}|${carry}`
}

function refersToMedia(message: ChatMessage): boolean {
  return message.blocks.some(block => 'ref' in block && block.visibility.toModel)
}

function contributionOf(
  message: ChatMessage,
  path: string,
  context: MessageContext,
): Outcome<Contribution, TransportFailure> {
  const { record } = context.input
  let kept = remembered.get(record)
  if (kept === undefined) {
    kept = new WeakMap()
    remembered.set(record, kept)
  }
  const treatment = treatmentKey(context.treatment)
  const known = kept.get(message)
  if (
    known?.treatment === treatment &&
    known.wired.every(([name, wire]) => context.names.wire(name) === wire)
  )
    return { ok: known.contribution }
  const wired: (readonly [string, string])[] = []
  const names: ToolNames = {
    wire: name => {
      const wire = context.names.wire(name)
      wired.push([name, wire])
      return wire
    },
    canonical: wire => context.names.canonical(wire),
  }
  const made = contributionAnew(message, path, { ...context, names })
  if (!('ok' in made) || !isJudgedModelMessage(message) || refersToMedia(message)) return made
  if (made.ok.turn !== null) freezeThrough(made.ok.turn)
  kept.set(message, { contribution: freezeThrough(made.ok), treatment, wired })
  return made
}

function contributionAnew(
  message: ChatMessage,
  path: string,
  context: MessageContext,
): Outcome<Contribution, TransportFailure> {
  switch (message.role) {
    case 'tool_internal':
      return { ok: NOTHING }
    case 'user':
    case 'compaction':
      return contentOf(message, path, context.input, 'user')
    case 'system_reminder':
      return contentOf(message, path, context.input, 'developer')
    case 'assistant': {
      if (context.treatment === undefined)
        throw new Error(`the replay projection lacks message ${path}`)
      return assistantOf(message, path, { ...context, treatment: context.treatment })
    }
    case 'tool':
      return resultOf(message, path, context.input)
    default: {
      const _exhaustive: never = message
      return _exhaustive
    }
  }
}

function contentOf(
  message: Extract<ChatMessage, { role: 'user' | 'compaction' | 'system_reminder' }>,
  path: string,
  input: ResponsesProjectionInput,
  role: 'user' | 'developer',
): Outcome<Contribution, TransportFailure> {
  const content: JsonValue[] = []
  const blocks: ProjectedPart[] = []
  for (const [index, block] of message.blocks.entries()) {
    const json = contentJson(block, `${path}/blocks/${index}`, input)
    if (!('ok' in json)) return json
    if (json.ok === null) continue
    content.push(json.ok)
    blocks.push(block)
  }
  if (content.length === 0) return { ok: NOTHING }
  const turn: ProjectedTurn = { message: message.id, role, blocks, replay: { kind: 'none' } }
  return { ok: { ...NOTHING, items: [messageItem(role, content)], turn } }
}

type AssistantBlock = Extract<ChatMessage, { role: 'assistant' }>['blocks'][number]

type Call = Readonly<{ callId: string; id: string; name: string; arguments: string }>

type AssistantParts = {
  payloads: string[]
  thoughts: string[]
  content: JsonValue[]
  calls: Call[]
  pending: { id: string; block: number }[]
  blocks: ProjectedPart[]
}

type AssistantContext = MessageContext &
  Readonly<{ treatment: ReplayTreatment; carry: ReadonlySet<number> }>

function thinkingPart(
  parts: AssistantParts,
  block: Extract<AssistantBlock, { kind: 'thinking' }>,
  rule: ReplayTreatment['thinking'],
): void {
  if (rule === 'omit') return
  if (rule !== 'text') {
    parts.thoughts.push(block.text)
    return
  }
  parts.content.push(outputText(block.text))
  parts.blocks.push({ kind: 'text', id: block.id, visibility: block.visibility, text: block.text })
}

function assistantPart(
  parts: AssistantParts,
  block: AssistantBlock,
  at: Readonly<{ index: number; path: string }>,
  context: AssistantContext,
): Outcome<void, TransportFailure> {
  switch (block.kind) {
    case 'reasoning_state':
      if (context.carry.has(at.index)) parts.payloads.push(block.payload)
      return { ok: undefined }
    case 'thinking':
      thinkingPart(parts, block, context.treatment.thinking)
      return { ok: undefined }
    case 'tool_call':
    case 'tool_call_unparsed': {
      const id = normalizeToolCallId(block.callId)
      const name = context.names.wire(block.name)
      const args = block.kind === 'tool_call' ? writeJsonText(block.arguments) : block.raw
      parts.calls.push({ callId: block.callId, id, name, arguments: args })
      parts.pending.push({ id, block: at.index })
      parts.blocks.push({ ...block, name })
      return { ok: undefined }
    }
    case 'tool_call_incomplete':
      return invalid(at.path, 'incomplete-tool-call')
    case 'text':
      parts.content.push(outputText(block.text))
      parts.blocks.push(block)
      return { ok: undefined }
    default: {
      const json = contentJson(block, at.path, context.input)
      return 'ok' in json ? { ok: undefined } : json
    }
  }
}

type Replied = Readonly<{ items: readonly ResponsesItem[]; reasoning: readonly JsonValue[] }>

function assistantOf(
  message: Extract<ChatMessage, { role: 'assistant' }>,
  path: string,
  context: MessageContext & Readonly<{ treatment: ReplayTreatment }>,
): Outcome<Contribution, TransportFailure> {
  const parts = assistantParts(message, path, context)
  if (!('ok' in parts)) return parts
  const replied =
    parts.ok.payloads.length === 0
      ? plainReply(parts.ok, context.treatment, path, context.input)
      : carriedReply(parts.ok)
  if (!('ok' in replied)) return replied
  const { items, reasoning } = replied.ok
  const calls = parts.ok.pending
  if (items.length === 0) return { ok: { ...NOTHING, calls } }
  const turn: ProjectedTurn = {
    message: message.id,
    role: 'assistant',
    blocks: parts.ok.blocks,
    replay:
      reasoning.length === 0
        ? { kind: 'none' }
        : { kind: 'details', details: reasoning.map(detailOf) },
  }
  return { ok: { ...NOTHING, items, turn, calls } }
}

function assistantParts(
  message: Extract<ChatMessage, { role: 'assistant' }>,
  path: string,
  context: MessageContext & Readonly<{ treatment: ReplayTreatment }>,
): Outcome<AssistantParts, TransportFailure> {
  const { treatment } = context
  const carry = new Set(treatment.continuable ? treatment.carry : [])
  const parts: AssistantParts = {
    payloads: [],
    thoughts: [],
    content: [],
    calls: [],
    pending: [],
    blocks: [],
  }
  const full: AssistantContext = { ...context, carry }
  for (const [index, block] of message.blocks.entries()) {
    if (!block.visibility.toModel) continue
    const added = assistantPart(parts, block, { index, path: `${path}/blocks/${index}` }, full)
    if (!('ok' in added)) return added
  }
  return { ok: parts }
}

// A reply that carries nothing back: its text as one message, then its calls in order.
function plainReply(
  parts: AssistantParts,
  treatment: ReplayTreatment,
  path: string,
  input: ResponsesProjectionInput,
): Outcome<Replied, TransportFailure> {
  if (!treatment.continuable && parts.thoughts.some(thought => thought !== ''))
    return unsupported(path, input.adapter)
  const items: ResponsesItem[] =
    parts.content.length === 0 ? [] : [messageItem('assistant', parts.content)]
  for (const call of parts.calls)
    items.push({
      kind: 'item',
      json: object({
        type: text('function_call'),
        call_id: text(call.id),
        name: text(call.name),
        arguments: text(call.arguments),
      }),
    })
  return { ok: { items, reasoning: [] } }
}

// A reply that carries its items back in their order, its text and calls taken from its blocks.
function carriedReply(parts: AssistantParts): Outcome<Replied, TransportFailure> {
  const entries: ItemEntry[] = []
  for (const payload of parts.payloads) {
    const read = readItems(payload)
    if (read === null) return NOT_REPLAYABLE
    entries.push(...read)
  }
  const taken = { content: 0, calls: 0 }
  const items: ResponsesItem[] = []
  for (const entry of entries) {
    const item = rebuiltItem(entry, parts, taken)
    if (item === null) return NOT_REPLAYABLE
    items.push(item)
  }
  if (taken.content !== parts.content.length || taken.calls !== parts.calls.length)
    return NOT_REPLAYABLE
  const reasoning = entries.flatMap(entry => (entry.type === 'reasoning' ? [entry.item] : []))
  return { ok: { items, reasoning } }
}

function rebuiltItem(
  entry: ItemEntry,
  parts: AssistantParts,
  taken: { content: number; calls: number },
): ResponsesItem | null {
  switch (entry.type) {
    case 'reasoning':
      return { kind: 'item', json: entry.item }
    case 'message': {
      const content = parts.content.slice(taken.content, taken.content + entry.parts)
      taken.content += entry.parts
      const members: Record<string, JsonValue> = { id: text(entry.id), status: text('completed') }
      if (entry.phase !== null) members['phase'] = text(entry.phase)
      return messageItem('assistant', content, members)
    }
    case 'function_call': {
      const call = parts.calls[taken.calls]
      if (call?.callId !== entry.callId) return null
      taken.calls += 1
      const json = object({
        type: text('function_call'),
        id: text(entry.id),
        call_id: text(call.id),
        name: text(call.name),
        arguments: text(call.arguments),
        status: text('completed'),
      })
      return { kind: 'item', json }
    }
    default: {
      const _exhaustive: never = entry
      return _exhaustive
    }
  }
}

function detailOf(item: JsonValue): Readonly<Record<string, JsonValue>> {
  if (item.kind !== 'object') throw new Error('a reasoning item is an object')
  return Object.fromEntries(item.entries.map(entry => [entry.key, entry.value]))
}

function resultOf(
  message: Extract<ChatMessage, { role: 'tool' }>,
  path: string,
  input: ResponsesProjectionInput,
): Outcome<Contribution, TransportFailure> {
  const [result, ...body] = message.blocks
  const id = normalizeToolCallId(result.callId)
  const texts: string[] = []
  const blocks: ProjectedPart[] = [result]
  const images: { content: JsonValue; block: ProjectedPart }[] = []
  for (const [offset, block] of body.entries()) {
    const json = contentJson(block, `${path}/blocks/${offset + 1}`, input)
    if (!('ok' in json)) return json
    if (json.ok === null) continue
    if (block.kind === 'text') {
      texts.push(block.text)
      blocks.push(block)
      continue
    }
    images.push({ content: sealJson(json.ok), block })
  }
  const item: ResponsesItem = {
    kind: 'item',
    json: object({
      type: text('function_call_output'),
      call_id: text(id),
      output: text(texts.join('')),
    }),
  }
  const turn: ProjectedTurn = { message: message.id, role: 'tool', blocks, replay: { kind: 'none' } }
  return { ok: { ...NOTHING, items: [item], turn, result: id, images } }
}

type Flushed = Readonly<{ images: Images; item: ResponsesItem; turn: ProjectedTurn }>

const flushed = new WeakMap<JsonValue, Flushed>()

const sameList = (left: readonly unknown[], right: readonly unknown[]): boolean =>
  left.length === right.length && left.every((each, at) => each === right[at])

function imagesMessage(images: Images): Flushed {
  const [first] = images.content
  const known = first === undefined ? undefined : flushed.get(first)
  if (
    known !== undefined &&
    known.images.message === images.message &&
    sameList(known.images.content, images.content) &&
    sameList(known.images.blocks, images.blocks)
  )
    return known
  const made: Flushed = {
    images,
    item: messageItem('user', images.content),
    turn: { message: images.message, role: 'user', blocks: images.blocks, replay: { kind: 'none' } },
  }
  if (first !== undefined) flushed.set(first, made)
  return made
}

// Images of tool results go in one user message after the results.
function flushImages(built: Built): void {
  const images = built.images
  built.images = null
  if (images === null || images.content.length === 0) return
  const { item, turn } = imagesMessage(images)
  built.items.push(item)
  built.view.push(turn)
  built.last = 'user'
}

export function toolJson(name: string, tool: ToolDeclaration): JsonValue {
  return object({
    type: text('function'),
    name: text(name),
    description: text(tool.description),
    parameters: sorted(tool.argumentsSchema),
  })
}

function toolsJson(
  input: ResponsesProjectionInput,
  names: ToolNames,
): Outcome<
  Readonly<{ json: readonly JsonValue[]; declared: readonly ToolDeclaration[] }>,
  TransportFailure
> {
  const json: JsonValue[] = []
  const declared: ToolDeclaration[] = []
  for (const [index, tool] of input.tools.entries()) {
    if (tool.argumentsSchema.kind !== 'object')
      return unsupported(`/tools/${index}/argumentsSchema`, input.adapter)
    const name = names.wire(tool.name)
    json.push(toolJson(name, tool))
    declared.push({ ...tool, name })
  }
  return { ok: { json, declared } }
}

function toolChoiceOf(
  input: ResponsesProjectionInput,
  names: ToolNames,
): Outcome<
  Readonly<{ json: JsonValue | undefined; choice: LlmModelRequest['toolChoice'] }>,
  TransportFailure
> {
  const { toolChoice: choice, tools } = input
  if (tools.length === 0)
    return choice === 'none' || choice === 'auto'
      ? { ok: { json: undefined, choice } }
      : invalid('toolChoice', 'no-tools')
  if (choice === 'auto' || choice === 'none') return { ok: { json: text(choice), choice } }
  if (!input.record.accepts.forcedToolChoice) return unsupported('toolChoice', input.adapter)
  if (choice === 'required') return { ok: { json: text('required'), choice } }
  if (!tools.some(tool => tool.name === choice.name)) return invalid('toolChoice', 'unknown-tool')
  const name = names.wire(choice.name)
  return {
    ok: { json: object({ type: text('function'), name: text(name) }), choice: { name } },
  }
}
