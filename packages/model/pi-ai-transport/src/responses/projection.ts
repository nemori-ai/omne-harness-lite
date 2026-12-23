import {
  sentFile,
  sentImage,
  sentVoiceUrl,
  sentWords,
  wordsBlock,
  type MediaView,
} from '../media.ts'
import { sealJson, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  readVideoReadBlocks,
  videoReadingOf,
  type Adoption,
  type LlmModelRequest,
  type MediaReaderBinding,
  type ReplayDeclaration,
  type ToolDeclaration,
  type TransportFailure,
  type VideoReading,
  type VideoReadResult,
} from '@omne-harness/model-contract'
import {
  isJudgedModelMessage,
  projectReplay,
  type ReplayDiagnostic,
  type ReplayTreatment,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import { finite, list, object, sorted, text } from '../chat-completions/json.ts'
import { normalizeToolCallId } from '../chat-completions/projection.ts'
import { toolNamesOf, type ToolNames } from '../chat-completions/tool-names.ts'
import type {
  ChatMessage,
  ChatMessageId,
  ProjectedPart,
  ProjectedTurn,
} from '../chat-completions/vocabulary.ts'
import { freezeThrough } from '../frozen.ts'
import { pairedTexts, type PairedText } from '../reasoning-residue.ts'
import { readItems } from './reasoning.ts'
import {
  commandOf,
  derivedItem,
  ITEM_TYPES,
  metadataJson,
  outputItem,
  readWords,
  videoIdOf,
  type VideoCommand,
} from './video.ts'
import { declaredReader, videoHandle, videoOfBlock } from '../video-handle.ts'
import type { ItemEntry, ResponsesRecord, VideoItemType } from './vocabulary.ts'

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
  unaccepted: ReadonlySet<ChatMessageId>
  media: MediaView
  reader?: MediaReaderBinding | null
  unfinished?: boolean
}>

type Images = {
  message: ChatMessageId
  content: [JsonValue, ...JsonValue[]]
  blocks: ProjectedPart[]
}

type Built = {
  items: ResponsesItem[]
  view: ProjectedTurn[]
  pending: Map<string, string>
  reads: Map<string, VideoCommand>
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

type Written = Readonly<{ json: JsonValue; block: ContentBlock }>

function asWords(block: ContentBlock, words: string): Outcome<Written, TransportFailure> {
  const json = object({ type: text('input_text'), text: text(words) })
  return { ok: { json, block: wordsBlock(block, words) } }
}

function contentJson(
  block: ContentBlock,
  path: string,
  input: ResponsesProjectionInput,
): Outcome<Written | null, TransportFailure> {
  if (!block.visibility.toModel) return { ok: null }
  if (block.kind === 'text')
    return { ok: { json: object({ type: text('input_text'), text: text(block.text) }), block } }
  const left = 'ref' in block ? input.media.omitted(block) : null
  if (left !== null) return asWords(block, left)
  const video = videoOfBlock(block)
  if (video !== null) {
    const reader = declaredReader(input.reader, input.tools)
    if (reader === null) return unsupported(path, input.adapter)
    if (nativeReader(input) === null) return asWords(block, videoHandle(reader))
    const id = text(videoIdOf(video))
    const json = object({
      type: text('input_video_reference'),
      execution: text('client'),
      video_id: id,
    })
    return { ok: { json, block } }
  }
  if (block.kind === 'file') return fileJson(block, path, input)
  if (block.kind === 'voice') {
    const voice = sentVoiceUrl(block, input.record.wire.voice?.mediaTypes, input.media)
    if (voice === null) return unsupported(path, input.adapter)
    const url = `data:${voice.mime};base64,${voice.data}`
    return { ok: { json: object({ type: text('input_audio'), audio_url: text(url) }), block } }
  }
  const sent = sentImage(block, input.record.wire.image?.mediaTypes, input.media)
  if (sent === null) return unsupported(path, input.adapter)
  const url = `data:${sent.mime};base64,${sent.data}`
  return { ok: { json: object({ type: text('input_image'), image_url: text(url) }), block } }
}

function fileJson(
  block: ContentBlock,
  path: string,
  input: ResponsesProjectionInput,
): Outcome<Written, TransportFailure> {
  const words = sentWords(block, input.media)
  if (words !== null) return asWords(block, words)
  const sent = sentFile(block, input.record.wire.file, input.media)
  if (sent === null) return unsupported(path, input.adapter)
  const url = `data:${sent.mime};base64,${sent.data}`
  const json = object({
    type: text('input_file'),
    filename: text(sent.filename),
    file_data: text(url),
  })
  return { ok: { json, block } }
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
    unaccepted: input.unaccepted,
    omitted: input.media.leaves,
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
  const built: Built = {
    items: [],
    view: [],
    pending: new Map(),
    reads: new Map(),
    images: null,
    last: null,
  }
  if (system !== null && input.record.wire.system === 'developer')
    built.items.push(
      messageItem('developer', [object({ type: text('input_text'), text: text(system) })]),
    )
  const reader = nativeReader(input)
  const answers = reader === null ? NO_ANSWERS : answersOf(input.messages)
  for (const [index, message] of input.messages.entries()) {
    const path = `/messages/${index}`
    if (
      message.role === 'tool' &&
      !built.pending.has(normalizeToolCallId(message.blocks[0].callId))
    )
      return invalid(`${path}/blocks/0`, 'orphan-tool-result')
    const context = {
      input,
      names,
      treatment: treated.get(index),
      reader,
      answers,
      reads: built.reads,
    }
    const contribution = contributionOf(message, path, context)
    if (!('ok' in contribution)) return contribution
    apply(built, message, contribution.ok, path)
  }
  flushImages(built)
  const orphan = built.pending.values().next()
  if (orphan.done !== true) return invalid(orphan.value, 'orphan-tool-call')
  const judged = input.unfinished !== true && !input.record.accepts.endsWithAssistant
  if (built.last === 'assistant' && judged)
    return unsupported(`/messages/${input.messages.length - 1}`, input.adapter)
  return { ok: built }
}

type Answers = ReadonlyMap<string, readonly ContentBlock[]>

const NO_ANSWERS: Answers = new Map()

function answersOf(messages: readonly ChatMessage[]): Answers {
  const answers = new Map<string, readonly ContentBlock[]>()
  for (const message of messages)
    if (message.role === 'tool') {
      const [result, ...body] = message.blocks
      answers.set(normalizeToolCallId(result.callId), body)
    }
  return answers
}

type MessageContext = Readonly<{
  input: ResponsesProjectionInput
  names: ToolNames
  treatment: ReplayTreatment | undefined
  reader: MediaReaderBinding | null
  answers: Answers
  reads: ReadonlyMap<string, VideoCommand>
}>

type PendingCall = Readonly<{ id: string; block: number; read: VideoCommand | null }>

type Contribution = Readonly<{
  items: readonly ResponsesItem[]
  turn: ProjectedTurn | null
  calls: readonly PendingCall[]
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
  if (added.result !== null) {
    built.pending.delete(added.result)
    built.reads.delete(added.result)
  }
  for (const call of added.calls) {
    built.pending.set(call.id, `${path}/blocks/${call.block}`)
    if (call.read !== null) built.reads.set(call.id, call.read)
  }
  for (const { content, block } of added.images) {
    if (built.images === null)
      built.images = { message: message.id, content: [content], blocks: [block] }
    else {
      built.images.content.push(content)
      built.images.blocks.push(block)
    }
  }
  built.items.push(...added.items)
  if (added.turn === null) return
  built.view.push(added.turn)
  built.last = added.turn.role
}

type Remembered = Readonly<{ contribution: Contribution; treatment: string | null }>

const remembered = new WeakMap<ResponsesRecord, WeakMap<ChatMessage, Remembered>>()

function treatmentKey(treatment: ReplayTreatment | undefined): string | null {
  return treatment === undefined ? null : `${String(treatment.continuable)}|${treatment.thinking}`
}

function refersToMedia(message: ChatMessage): boolean {
  return message.blocks.some(block => 'ref' in block && block.visibility.toModel)
}

// How a call of the reader goes depends on its answer, so neither is kept with the message alone.
function touchesReader(message: ChatMessage, context: MessageContext): boolean {
  if (context.reader === null) return false
  if (message.role === 'tool')
    return context.reads.has(normalizeToolCallId(message.blocks[0].callId))
  const { tool } = context.reader
  return (
    message.role === 'assistant' &&
    message.blocks.some(
      block =>
        (block.kind === 'tool_call' || block.kind === 'tool_call_unparsed') && block.name === tool,
    )
  )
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
  const reader = context.reader === null ? '' : `${context.reader.tool} ${context.reader.command}`
  const treatment = `${treatmentKey(context.treatment) ?? ''}|${reader}`
  const known = kept.get(message)
  if (known?.treatment === treatment) return { ok: known.contribution }
  const made = contributionAnew(message, path, context)
  if (
    !('ok' in made) ||
    !isJudgedModelMessage(message) ||
    refersToMedia(message) ||
    touchesReader(message, context)
  )
    return made
  kept.set(message, { contribution: freezeThrough(made.ok), treatment })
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
      return resultOf(message, path, context)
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
    content.push(json.ok.json)
    blocks.push(json.ok.block)
  }
  if (content.length === 0) return { ok: NOTHING }
  const turn: ProjectedTurn = { message: message.id, role, blocks, replay: { kind: 'none' } }
  return { ok: { ...NOTHING, items: [messageItem(role, content)], turn } }
}

type AssistantBlock = Extract<ChatMessage, { role: 'assistant' }>['blocks'][number]

type Call = Readonly<{
  callId: string
  id: string
  name: string
  arguments: string
  read: VideoReading | null
}>

type Residue = Readonly<{ payload: JsonValue; paired: readonly PairedText[] }>

type AssistantParts = {
  residues: Residue[]
  thoughts: string[]
  content: JsonValue[]
  calls: Call[]
  pending: PendingCall[]
  blocks: ProjectedPart[]
}

// A call of the reader goes natively when the reader would take it and, for a description, was answered with one.
function nativeRead(
  block: Extract<AssistantBlock, { kind: 'tool_call' | 'tool_call_unparsed' }>,
  id: string,
  context: MessageContext,
): VideoReading | null {
  const { reader } = context
  if (reader === null || block.kind !== 'tool_call' || block.name !== reader.tool) return null
  const reading = videoReadingOf(reader, block.arguments)
  if (reading?.kind !== 'describe') return reading
  const answer = context.answers.get(id)
  return answer === undefined || readVideoReadBlocks(answer).kind === 'metadata' ? reading : null
}

type AssistantContext = MessageContext &
  Readonly<{
    treatment: ReplayTreatment
    carry: ReadonlySet<number>
    message: readonly AssistantBlock[]
  }>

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
      if (context.carry.has(at.index))
        parts.residues.push({
          payload: block.payload,
          paired: pairedTexts(block.pairs, context.message),
        })
      return { ok: undefined }
    case 'thinking':
      thinkingPart(parts, block, context.treatment.thinking)
      return { ok: undefined }
    case 'tool_call':
    case 'tool_call_unparsed': {
      const id = normalizeToolCallId(block.callId)
      const name = context.names.wire(block.name)
      const args = block.kind === 'tool_call' ? writeJsonText(block.arguments) : block.raw
      const read = nativeRead(block, id, context)
      parts.calls.push({ callId: block.callId, id, name, arguments: args, read })
      parts.pending.push({ id, block: at.index, read: read === null ? null : commandOf(read) })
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
    parts.ok.residues.length === 0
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
    residues: [],
    thoughts: [],
    content: [],
    calls: [],
    pending: [],
    blocks: [],
  }
  const full: AssistantContext = { ...context, carry, message: message.blocks }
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
  for (const call of parts.calls) items.push({ kind: 'item', json: callJson(call) })
  return { ok: { items, reasoning: [] } }
}

function callJson(call: Call): JsonValue {
  if (call.read !== null) return derivedItem(call.read, call.id)
  return object({
    type: text('function_call'),
    call_id: text(call.id),
    name: text(call.name),
    arguments: text(call.arguments),
  })
}

// A reply that carries its items back in their order, its text and calls taken from its blocks.
function carriedReply(parts: AssistantParts): Outcome<Replied, TransportFailure> {
  const entries: ItemEntry[] = []
  for (const { payload, paired } of parts.residues) {
    const read = readItems(payload, paired)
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
    case 'function_call':
    case 'video_read_call':
    case 'video_metadata_call': {
      const call = parts.calls[taken.calls]
      if (call?.callId !== entry.callId) return null
      taken.calls += 1
      return { kind: 'item', json: carriedCall(entry, call) }
    }
    default: {
      const _exhaustive: never = entry
      return _exhaustive
    }
  }
}

// A call goes back as the upstream wrote it when it goes the same way; otherwise as this request needs it.
function carriedCall(
  entry: Extract<ItemEntry, { type: 'function_call' | VideoItemType }>,
  call: Call,
): JsonValue {
  if (entry.type !== 'function_call')
    return call.read !== null && ITEM_TYPES[commandOf(call.read)] === entry.type
      ? entry.item
      : callJson(call)
  if (call.read !== null) return callJson(call)
  return object({
    type: text('function_call'),
    id: text(entry.id),
    call_id: text(call.id),
    name: text(call.name),
    arguments: text(call.arguments),
    status: text('completed'),
  })
}

function detailOf(item: JsonValue): Readonly<Record<string, JsonValue>> {
  if (item.kind !== 'object') throw new Error('a reasoning item is an object')
  return Object.fromEntries(item.entries.map(entry => [entry.key, entry.value]))
}

type ToolMessage = Extract<ChatMessage, { role: 'tool' }>

function resultOf(
  message: ToolMessage,
  path: string,
  context: MessageContext,
): Outcome<Contribution, TransportFailure> {
  const { input } = context
  const [result, ...body] = message.blocks
  const id = normalizeToolCallId(result.callId)
  const read = context.reads.get(id)
  if (read !== undefined) return readResultOf(message, path, input, read)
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
    images.push({ content: sealJson(json.ok.json), block: json.ok.block })
  }
  const item: ResponsesItem = {
    kind: 'item',
    json: object({
      type: text('function_call_output'),
      call_id: text(id),
      output: text(texts.join('')),
    }),
  }
  const turn: ProjectedTurn = {
    message: message.id,
    role: 'tool',
    blocks,
    replay: { kind: 'none' },
  }
  return { ok: { ...NOTHING, items: [item], turn, result: id, images } }
}

type Answered = Readonly<{ output: JsonValue; blocks: readonly ProjectedPart[] }>

function readResultOf(
  message: ToolMessage,
  path: string,
  input: ResponsesProjectionInput,
  command: VideoCommand,
): Outcome<Contribution, TransportFailure> {
  const [result, ...body] = message.blocks
  const id = normalizeToolCallId(result.callId)
  const answer = readVideoReadBlocks(body)
  const texts = body.filter(block => block.kind === 'text' && block.visibility.toModel)
  let answered: Outcome<Answered, TransportFailure>
  if (answer.kind === 'metadata' && command === 'metadata')
    answered = { ok: { output: metadataJson(answer.metadata), blocks: texts } }
  else if (answer.kind === 'read' && command === 'read')
    answered = readJson(answer, message, path, input)
  else if (command === 'read') {
    const words = texts.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('')
    answered = { ok: { output: readWords(words), blocks: texts } }
  } else return invalid(`${path}/blocks/0`, 'unanswered-metadata-call')
  if (!('ok' in answered)) return answered
  const turn: ProjectedTurn = {
    message: message.id,
    role: 'tool',
    blocks: [result, ...answered.ok.blocks],
    replay: { kind: 'none' },
  }
  const item: ResponsesItem = { kind: 'item', json: outputItem(command, id, answered.ok.output) }
  return { ok: { ...NOTHING, items: [item], turn, result: id } }
}

function readJson(
  answer: Extract<VideoReadResult, { kind: 'read' }>,
  message: ToolMessage,
  path: string,
  input: ResponsesProjectionInput,
): Outcome<Answered, TransportFailure> {
  const at = (block: ContentBlock) =>
    `${path}/blocks/${message.blocks.findIndex(each => each === block)}`
  const [header] = message.blocks.slice(1)
  const blocks: ProjectedPart[] = header === undefined ? [] : [header]
  const frames: JsonValue[] = []
  for (const frame of answer.frames) {
    if (input.media.omitted(frame.block) !== null) continue
    const sent = sentImage(frame.block, input.record.wire.image?.mediaTypes, input.media)
    if (sent === null) return unsupported(at(frame.block), input.adapter)
    const url = text(`data:${sent.mime};base64,${sent.data}`)
    frames.push(object({ timestamp_seconds: finite(frame.timestampSeconds), image_url: url }))
    blocks.push(frame.block)
  }
  let audio: JsonValue | undefined
  if (answer.audio !== null) {
    const { block, startSeconds } = answer.audio
    const sent = sentVoiceUrl(block, input.record.wire.voice?.mediaTypes, input.media)
    if (sent === null) return unsupported(at(block), input.adapter)
    const url = text(`data:${sent.mime};base64,${sent.data}`)
    audio = object({ start_seconds: finite(startSeconds), audio_url: url })
    blocks.push(block)
  }
  const listed = answer.frames.length === 0 ? undefined : list(frames)
  return { ok: { output: object({ frames: listed, audio }), blocks } }
}

type Flushed = Readonly<{ images: Images; item: ResponsesItem; turn: ProjectedTurn }>

const flushed = new WeakMap<JsonValue, Flushed>()

const sameList = (left: readonly unknown[], right: readonly unknown[]): boolean =>
  left.length === right.length && left.every((each, at) => each === right[at])

function imagesMessage(images: Images): Flushed {
  const [first] = images.content
  const known = flushed.get(first)
  if (known !== undefined && sameList(known.images.content, images.content)) return known
  const made: Flushed = {
    images,
    item: messageItem('user', images.content),
    turn: {
      message: images.message,
      role: 'user',
      blocks: images.blocks,
      replay: { kind: 'none' },
    },
  }
  flushed.set(first, made)
  return made
}

// Images of tool results go in one user message after the results.
function flushImages(built: Built): void {
  const images = built.images
  built.images = null
  if (images === null) return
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
  if (nativeReader(input) !== null) json.push(NATIVE_READER)
  return { ok: { json, declared } }
}

const NATIVE_READER = object({ type: text('video_read'), execution: text('client') })

/** The tool the model reads a video with by itself; null when the record has none, or the request does not declare the tool. */
export function nativeReader(
  input: Pick<ResponsesProjectionInput, 'record' | 'reader' | 'tools'>,
): MediaReaderBinding | null {
  return input.record.wire.video === undefined ? null : declaredReader(input.reader, input.tools)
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
