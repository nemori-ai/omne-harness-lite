import { sentFile, sentImage, sentWords, wordsBlock, type MediaView } from '../media.ts'
import { declaredReader, videoHandle, videoOfBlock } from '../video-handle.ts'
import { readJsonText, sealJson, type JsonValue } from '@omne-harness/json-text'
import type { ContentBlock } from '@omne-harness/content-block'
import type {
  Adoption,
  LlmModelRequest,
  ReplayDeclaration,
  ToolDeclaration,
  TransportFailure,
  MediaReaderBinding,
} from '@omne-harness/model-contract'
import {
  projectReplay,
  type ReplayDiagnostic,
  type ReplayTreatment,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { CarriedState } from '../family.ts'
import { list, object, sorted, text } from '../chat-completions/json.ts'
import { normalizeToolCallId } from '../chat-completions/projection.ts'
import { toolNamesOf, type ToolNames } from '../chat-completions/tool-names.ts'
import type {
  ChatMessage,
  ChatMessageId,
  ProjectedPart,
  ProjectedTurn,
} from '../chat-completions/vocabulary.ts'
import { pairedTexts, type PairedText } from '../reasoning-residue.ts'
import { howTreated, rememberedPerMessage } from '../remembered.ts'
import { readThinking, thinkingJson } from './reasoning.ts'
import type { MessagesRecord, ThinkingBlock } from './vocabulary.ts'

export type MessagesTurn = Readonly<{
  role: 'user' | 'assistant'
  content: readonly JsonValue[]
}>

export type MessagesProjection = Readonly<{
  system: readonly JsonValue[]
  turns: readonly MessagesTurn[]
  view: readonly ProjectedTurn[]
  instruction: readonly ContentBlock[]
  tools: readonly JsonValue[]
  declared: readonly ToolDeclaration[]
  toolChoice: JsonValue | undefined
  choice: LlmModelRequest['toolChoice']
  treatments: readonly ReplayTreatment[]
  diagnostics: readonly ReplayDiagnostic[]
  replayPrefix: string
  carried: readonly CarriedState[]
}>

export type MessagesProjectionInput = Readonly<{
  record: MessagesRecord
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

type Built = {
  turns: MessagesTurn[]
  view: ProjectedTurn[]
  pending: Map<string, string>
  results: number | null
  carried: CarriedState[]
}

function unsupported(field: string, adapter: Adoption): Outcome<never, TransportFailure> {
  return { failure: { kind: 'unsupported', field, adapter } }
}

function invalid(field: string, reason: string): Outcome<never, TransportFailure> {
  return { failure: { kind: 'invalid', field, reason } }
}

type Written = Readonly<{ json: JsonValue; block: ContentBlock }>

function asWords(block: ContentBlock, words: string): Outcome<Written, TransportFailure> {
  const json = object({ type: text('text'), text: text(words) })
  return { ok: { json, block: wordsBlock(block, words) } }
}

function documentJson(
  block: ContentBlock,
  path: string,
  input: MessagesProjectionInput,
): Outcome<Written, TransportFailure> {
  const words = sentWords(block, input.media)
  if (words !== null) return asWords(block, words)
  const sent = sentFile(block, input.record.wire.file, input.media)
  if (sent === null) return unsupported(path, input.adapter)
  const source = object({
    type: text('base64'),
    media_type: text(sent.mime),
    data: text(sent.data),
  })
  return { ok: { json: object({ type: text('document'), source }), block } }
}

function contentJson(
  block: ContentBlock,
  path: string,
  input: MessagesProjectionInput,
): Outcome<Written | null, TransportFailure> {
  if (!block.visibility.toModel) return { ok: null }
  if (block.kind === 'text')
    return { ok: { json: object({ type: text('text'), text: text(block.text) }), block } }
  const left = 'ref' in block ? input.media.omitted(block) : null
  if (left !== null) return asWords(block, left)
  if (videoOfBlock(block) !== null) {
    const reader = declaredReader(input.reader, input.tools)
    if (reader === null) return unsupported(path, input.adapter)
    return asWords(block, videoHandle(reader))
  }
  if (block.kind === 'file') return documentJson(block, path, input)
  const sent = sentImage(block, input.record.wire.image?.mediaTypes, input.media)
  if (sent === null) return unsupported(path, input.adapter)
  const source = object({
    type: text('base64'),
    media_type: text(sent.mime),
    data: text(sent.data),
  })
  return { ok: { json: object({ type: text('image'), source }), block } }
}

export function projectMessages(
  input: MessagesProjectionInput,
): Outcome<MessagesProjection, TransportFailure> {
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
  const treatments = new Map(replay.treatments.map(treatment => [treatment.index, treatment]))
  const system: JsonValue[] = []
  for (const [index, block] of input.system.entries()) {
    const json = contentJson(block, `/system/${index}`, input)
    if (!('ok' in json)) return json
    if (json.ok !== null) system.push(json.ok.json)
  }
  const built: Built = { turns: [], view: [], pending: new Map(), results: null, carried: [] }
  for (const [index, message] of input.messages.entries()) {
    const added = addMessage(built, message, `/messages/${index}`, {
      input,
      names: named.ok,
      treatment: treatments.get(index),
    })
    if (!('ok' in added)) return added
  }
  const orphan = built.pending.values().next()
  if (orphan.done !== true) return invalid(orphan.value, 'orphan-tool-call')
  const last = built.turns.at(-1)
  const judged = input.unfinished !== true && !input.record.accepts.endsWithAssistant
  if (last?.role === 'assistant' && judged)
    return unsupported(`/messages/${input.messages.length - 1}`, input.adapter)
  const tools = toolsJson(input, named.ok)
  if (!('ok' in tools)) return tools
  const choice = toolChoiceOf(input, named.ok)
  if (!('ok' in choice)) return choice
  return {
    ok: {
      system,
      turns: built.turns,
      view: built.view,
      instruction: input.system.filter(block => block.visibility.toModel),
      tools: tools.ok.json,
      declared: tools.ok.declared,
      toolChoice: choice.ok.json,
      choice: choice.ok.choice,
      treatments: replay.treatments,
      diagnostics: replay.diagnostics,
      replayPrefix: replay.prefix,
      carried: built.carried,
    },
  }
}

type MessageContext = Readonly<{
  input: MessagesProjectionInput
  names: ToolNames
  treatment: ReplayTreatment | undefined
}>

type Contribution = Readonly<{
  content: readonly JsonValue[]
  turn: ProjectedTurn | null
  calls: readonly Readonly<{ id: string; block: number }>[]
  /** How many parts at its start carry the state of the turn. */
  carried: number
}>

const NOTHING: Contribution = Object.freeze({ content: [], turn: null, calls: [], carried: 0 })

const remembered = rememberedPerMessage<Contribution>()

function addMessage(
  built: Built,
  message: ChatMessage,
  path: string,
  context: MessageContext,
): Outcome<void, TransportFailure> {
  if (message.role === 'tool_internal') return { ok: undefined }
  if (message.role !== 'tool') built.results = null
  else if (!built.pending.delete(normalizeToolCallId(message.blocks[0].callId)))
    return invalid(`${path}/blocks/0`, 'orphan-tool-result')
  const { record } = context.input
  const how = howTreated(context.treatment)
  const added = remembered({ record, message, how }, () => contributionOf(message, path, context))
  if (!('ok' in added)) return added
  apply(built, message, added.ok, path)
  return { ok: undefined }
}

function apply(built: Built, message: ChatMessage, added: Contribution, path: string): void {
  const { content, turn, calls, carried } = added
  for (const { id, block } of calls) built.pending.set(id, `${path}/blocks/${block}`)
  if (turn === null) return
  for (let index = 0; index < carried; index += 1)
    built.carried.push({
      message: message.id,
      at: `messages.${built.turns.length}.content.${index}`,
    })
  built.view.push(turn)
  const open = built.results === null ? undefined : built.turns[built.results]
  if (message.role === 'tool' && open !== undefined) {
    built.turns[built.results as number] = { ...open, content: [...open.content, ...content] }
    return
  }
  if (message.role === 'tool') built.results = built.turns.length
  built.turns.push({ role: message.role === 'assistant' ? 'assistant' : 'user', content })
}

function contributionOf(
  message: Exclude<ChatMessage, { role: 'tool_internal' }>,
  path: string,
  context: MessageContext,
): Outcome<Contribution, TransportFailure> {
  switch (message.role) {
    case 'user':
    case 'compaction':
    case 'system_reminder':
      return userOf(message, path, context.input)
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

function userOf(
  message: Extract<ChatMessage, { role: 'user' | 'compaction' | 'system_reminder' }>,
  path: string,
  input: MessagesProjectionInput,
): Outcome<Contribution, TransportFailure> {
  const content: JsonValue[] = []
  const blocks: ProjectedPart[] = []
  for (const [index, block] of message.blocks.entries()) {
    const json = contentJson(block, `${path}/blocks/${index}`, input)
    if (!('ok' in json)) return json
    if (json.ok === null) continue
    content.push(sealJson(json.ok.json))
    blocks.push(json.ok.block)
  }
  if (content.length === 0) return { ok: NOTHING }
  const turn: ProjectedTurn = {
    message: message.id,
    role: 'user',
    blocks,
    replay: { kind: 'none' },
  }
  return { ok: { ...NOTHING, content, turn } }
}

type AssistantBlock = Extract<ChatMessage, { role: 'assistant' }>['blocks'][number]

type Residue = Readonly<{ payload: JsonValue; paired: readonly PairedText[] }>

type AssistantParts = {
  residues: Residue[]
  thoughts: string[]
  content: JsonValue[]
  blocks: ProjectedPart[]
  calls: { id: string; block: number }[]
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
  parts.content.push(object({ type: text('text'), text: text(block.text) }))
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
      const args = block.kind === 'tool_call' ? block.arguments : unparsedArguments(block.raw)
      parts.content.push(
        object({ type: text('tool_use'), id: text(id), name: text(name), input: sorted(args) }),
      )
      parts.calls.push({ id, block: at.index })
      parts.blocks.push({ ...block, name })
      return { ok: undefined }
    }
    case 'tool_call_incomplete':
      return invalid(at.path, 'incomplete-tool-call')
    case 'text':
      parts.content.push(object({ type: text('text'), text: text(block.text) }))
      parts.blocks.push(block)
      return { ok: undefined }
    default: {
      const json = contentJson(block, at.path, context.input)
      return 'ok' in json ? { ok: undefined } : json
    }
  }
}

function assistantOf(
  message: Extract<ChatMessage, { role: 'assistant' }>,
  path: string,
  context: MessageContext & Readonly<{ treatment: ReplayTreatment }>,
): Outcome<Contribution, TransportFailure> {
  const { treatment, input } = context
  const carry = new Set(treatment.continuable ? treatment.carry : [])
  const parts: AssistantParts = { residues: [], thoughts: [], content: [], blocks: [], calls: [] }
  const full: AssistantContext = { ...context, carry, message: message.blocks }
  for (const [index, block] of message.blocks.entries()) {
    if (!block.visibility.toModel) continue
    const added = assistantPart(parts, block, { index, path: `${path}/blocks/${index}` }, full)
    if (!('ok' in added)) return added
  }
  const thinking = replayedThinking(parts.residues, parts.thoughts, treatment, path, input)
  if (!('ok' in thinking)) return thinking
  if (thinking.ok.length === 0 && parts.content.length === 0) return { ok: NOTHING }
  const turn: ProjectedTurn = {
    message: message.id,
    role: 'assistant',
    blocks: parts.blocks,
    replay:
      thinking.ok.length === 0
        ? { kind: 'none' }
        : { kind: 'details', details: thinking.ok.map(detailOf) },
  }
  return {
    ok: {
      content: [...thinking.ok.map(thinkingJson), ...parts.content].map(part => sealJson(part)),
      turn,
      calls: parts.calls,
      carried: parts.residues.length > 0 ? thinking.ok.length : 0,
    },
  }
}

// Arguments the model wrote as text that is not an object go back as an empty object; the
// tool result that follows carries what went wrong.
function unparsedArguments(raw: string): JsonValue {
  const read = readJsonText(raw, {
    maxBytes: raw.length * 4 + 2,
    maxDepth: 64,
    maxItems: raw.length + 1,
    maxMembers: raw.length + 1,
    maxStringLength: raw.length + 1,
    maxNumberLength: raw.length + 1,
  })
  return read.kind === 'ok' && read.value.kind === 'object'
    ? read.value
    : { kind: 'object', entries: [] }
}

function detailOf(block: ThinkingBlock): Readonly<Record<string, JsonValue>> {
  const json = thinkingJson(block)
  if (json.kind !== 'object') throw new Error('a thinking block is an object')
  return Object.fromEntries(json.entries.map(entry => [entry.key, entry.value]))
}

function replayedThinking(
  residues: readonly Residue[],
  thoughts: readonly string[],
  treatment: ReplayTreatment,
  path: string,
  input: MessagesProjectionInput,
): Outcome<readonly ThinkingBlock[], TransportFailure> {
  if (residues.length === 0)
    return treatment.continuable || thoughts.every(thought => thought.length === 0)
      ? { ok: [] }
      : unsupported(path, input.adapter)
  const blocks: ThinkingBlock[] = []
  for (const { payload, paired } of residues) {
    const read = readThinking(payload, paired)
    if (read === null) return invalid('reasoning_state', 'payload-not-replayable')
    blocks.push(...read)
  }
  return { ok: blocks }
}

function resultOf(
  message: Extract<ChatMessage, { role: 'tool' }>,
  path: string,
  input: MessagesProjectionInput,
): Outcome<Contribution, TransportFailure> {
  const [result, ...body] = message.blocks
  const content: JsonValue[] = []
  const blocks: ProjectedPart[] = [result]
  for (const [offset, block] of body.entries()) {
    const json = contentJson(block, `${path}/blocks/${offset + 1}`, input)
    if (!('ok' in json)) return json
    if (json.ok === null) continue
    content.push(json.ok.json)
    blocks.push(json.ok.block)
  }
  const part = object({
    type: text('tool_result'),
    tool_use_id: text(normalizeToolCallId(result.callId)),
    content: list(content),
  })
  const turn: ProjectedTurn = {
    message: message.id,
    role: 'tool',
    blocks,
    replay: { kind: 'none' },
  }
  return { ok: { ...NOTHING, content: [sealJson(part)], turn } }
}

function toolsJson(
  input: MessagesProjectionInput,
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
    json.push(
      object({
        name: text(name),
        description: text(tool.description),
        input_schema: sorted(tool.argumentsSchema),
      }),
    )
    declared.push({ ...tool, name })
  }
  return { ok: { json, declared } }
}

function toolChoiceOf(
  input: MessagesProjectionInput,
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
  if (choice === 'auto' || choice === 'none')
    return { ok: { json: object({ type: text(choice) }), choice } }
  if (!input.record.accepts.forcedToolChoice) return unsupported('toolChoice', input.adapter)
  if (choice === 'required') return { ok: { json: object({ type: text('any') }), choice } }
  if (!tools.some(tool => tool.name === choice.name)) return invalid('toolChoice', 'unknown-tool')
  const name = names.wire(choice.name)
  return { ok: { json: object({ type: text('tool'), name: text(name) }), choice: { name } } }
}
