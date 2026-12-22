// Derived from pi 1.0.0, commit a13d35a742c6ef8462812a28fbe1d8c8b7431c32 (convertMessages,
// convertTools, addCacheControlToTextContent; the source file is named in provenance.json).
// Copyright (c) 2025 Mario Zechner. MIT: ../../LICENSE.pi. See provenance.json.
import { sentFile, sentImage, sentVoice, sentWords, wordsBlock, type MediaView } from '../media.ts'
import { declaredReader, videoHandle, videoOfBlock } from '../video-handle.ts'
import { createHash } from 'node:crypto'
import type { ContentBlock } from '@omne-harness/content-block'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import {
  type Adoption,
  type LlmModelRequest,
  type ReplayDeclaration,
  type ToolDeclaration,
  type TransportFailure,
  type MediaReaderBinding,
} from '@omne-harness/model-contract'
import {
  judgeReplayDeclaration,
  projectReplay,
  type ReplayDiagnostic,
  type ReplayTreatment,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import { pairedTexts } from '../reasoning-residue.ts'
import { list, object, sorted, text } from './json.ts'
import { declarationName, toolNamesOf, type ToolNames } from './tool-names.ts'
import type {
  ChatCompletionsRecord,
  ChatMessage,
  ChatMessageId,
  ProjectedPart,
  ProjectedTurn,
  ReplayPart,
  ReplaySource,
  ReplayWire,
  VendorHooks,
  WireProfile,
} from './vocabulary.ts'

type WireRole = ProjectedTurn['role']

type WirePart =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'image'; url: string; detail: string }>
  | Readonly<{ type: 'audio'; data: string; format: string }>
  | Readonly<{ type: 'file'; filename: string; url: string }>

/** What a place in a request may carry besides words: a message of the person takes both media. */
type Senses = Readonly<{
  image: WireProfile['image']
  voice?: WireProfile['voice']
  file?: WireProfile['file']
  video?: MediaReaderBinding | null
}>
const WORDS_ONLY: Senses = { image: null }

export type WireMessage = Readonly<{
  role: WireRole
  message: ChatMessageId | null
  parts: readonly WirePart[]
  blocks: readonly ProjectedPart[]
  toolCalls: readonly JsonValue[]
  replay: ReplayWire
  toolCallId: string | null
}>

export type Projection = Readonly<{
  instruction: readonly ContentBlock[]
  messages: readonly WireMessage[]
  tools: readonly JsonValue[]
  toolChoice: JsonValue | undefined
  declared: readonly ToolDeclaration[]
  choice: LlmModelRequest['toolChoice']
  treatments: readonly ReplayTreatment[]
  diagnostics: readonly ReplayDiagnostic[]
  replayPrefix: string
}>

export type ProjectionInput = Readonly<{
  record: ChatCompletionsRecord
  hooks: VendorHooks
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
}>

const TOOL_CALL_ID = /^[A-Za-z0-9_-]{1,64}$/

export function normalizeToolCallId(id: string): string {
  return TOOL_CALL_ID.test(id)
    ? id
    : `call_${createHash('sha256').update(id).digest('base64url').slice(0, 32)}`
}

export function recordDeclaration(
  record: Pick<ChatCompletionsRecord, 'name' | 'route' | 'replay'>,
): ReplayDeclaration {
  const judged = judgeReplayDeclaration(
    {
      provider: record.route.provider,
      model: record.route.model,
      replay: record.replay.declaration,
    },
    0,
  )
  if (!('ok' in judged))
    throw new RangeError(
      `record ${record.name} has an invalid replay declaration: ${judged.failure.reason}`,
    )
  return judged.ok
}

function unsupported(field: string, adapter: Adoption): Outcome<never, TransportFailure> {
  return { failure: { kind: 'unsupported', field, adapter } }
}

function invalid(field: string, reason: string): Outcome<never, TransportFailure> {
  return { failure: { kind: 'invalid', field, reason } }
}

type Written = Readonly<{ part: WirePart; block: ContentBlock }>

function asWords(block: ContentBlock, words: string): Outcome<Written, TransportFailure> {
  return { ok: { part: { type: 'text', text: words }, block: wordsBlock(block, words) } }
}

function filePart(
  block: ContentBlock,
  path: string,
  senses: Senses,
  adapter: Adoption,
  media: MediaView,
): Outcome<Written, TransportFailure> {
  const words = sentWords(block, media)
  if (words !== null) return asWords(block, words)
  const sent = sentFile(block, senses.file, media)
  if (sent === null) return unsupported(path, adapter)
  const url = `data:${sent.mime};base64,${sent.data}`
  return { ok: { part: { type: 'file', filename: sent.filename, url }, block } }
}

function contentPart(
  block: ContentBlock,
  path: string,
  senses: Senses,
  adapter: Adoption,
  media: MediaView,
): Outcome<Written | null, TransportFailure> {
  if (!block.visibility.toModel) return { ok: null }
  if (block.kind === 'text') return { ok: { part: { type: 'text', text: block.text }, block } }
  const left = 'ref' in block ? media.omitted(block) : null
  if (left !== null) return asWords(block, left)
  if (block.kind === 'voice') {
    const heard = sentVoice(block, senses.voice?.formats, media)
    if (heard === null) return unsupported(path, adapter)
    return { ok: { part: { type: 'audio', ...heard }, block } }
  }
  if (videoOfBlock(block) !== null) {
    const reader = senses.video ?? null
    return reader === null ? unsupported(path, adapter) : asWords(block, videoHandle(reader))
  }
  if (block.kind === 'file') return filePart(block, path, senses, adapter, media)
  const { image } = senses
  const sent = sentImage(block, image?.mediaTypes, media)
  if (sent === null || image === null) return unsupported(path, adapter)
  const url = `data:${sent.mime};base64,${sent.data}`
  return { ok: { part: { type: 'image', url, detail: image.detail }, block } }
}

type PendingCalls = Map<string, string>

export function project(input: ProjectionInput): Outcome<Projection, TransportFailure> {
  const { record, hooks } = input
  const named = toolNamesOf({
    profile: record.wire.toolNames,
    tools: input.tools,
    messages: input.messages,
    adapter: input.adapter,
  })
  if (!('ok' in named)) return named
  const names = named.ok
  const replay = projectReplay({
    messages: input.messages,
    declaration: input.declaration,
    formats: new Set(record.replay.formats.accepts),
    off: input.replayOff,
    unaccepted: input.unaccepted,
    omitted: input.media.leaves,
    system: input.system,
    tools: input.tools,
    binding: 'none',
  })
  const treatments = new Map(replay.treatments.map(treatment => [treatment.index, treatment]))
  const messages: WireMessage[] = []

  const instruction = instructionMessage(input)
  if (!('ok' in instruction)) return instruction
  if (instruction.ok !== null) messages.push(instruction.ok)

  const pending: PendingCalls = new Map()
  let toolImages: { message: ChatMessageId; parts: WirePart[]; blocks: ProjectedPart[] } | null =
    null
  const flushToolImages = (): void => {
    if (toolImages !== null && toolImages.parts.length > 0)
      messages.push(plainMessage('user', toolImages.message, toolImages.parts, toolImages.blocks))
    toolImages = null
  }

  for (const [index, message] of input.messages.entries()) {
    const path = `/messages/${index}`
    if (message.role !== 'tool') flushToolImages()
    switch (message.role) {
      case 'tool_internal':
        continue
      case 'user':
      case 'compaction':
      case 'system_reminder': {
        const role = message.role === 'system_reminder' ? record.wire.roles.reminder : 'user'
        const converted = contentMessage(message, path, role, input)
        if (!('ok' in converted)) return converted
        if (converted.ok !== null) messages.push(converted.ok)
        continue
      }
      case 'assistant': {
        const treatment = treatments.get(index)
        if (treatment === undefined) throw new Error(`the replay projection lacks message ${index}`)
        const converted = assistantMessage(message, path, treatment, pending, names, input)
        if (!('ok' in converted)) return converted
        if (converted.ok !== null) messages.push(converted.ok)
        continue
      }
      case 'tool': {
        const converted = toolMessage(message, path, pending, input)
        if (!('ok' in converted)) return converted
        messages.push(converted.ok.message)
        if (converted.ok.images.length > 0) {
          toolImages ??= { message: message.id, parts: [], blocks: [] }
          toolImages.parts.push(...converted.ok.images)
          toolImages.blocks.push(...converted.ok.imageBlocks)
        }
        continue
      }
      default: {
        const _exhaustive: never = message
        return _exhaustive
      }
    }
  }
  flushToolImages()
  const orphan = pending.values().next()
  if (orphan.done !== true) return invalid(orphan.value, 'orphan-tool-call')

  const tools: JsonValue[] = []
  const declared: ToolDeclaration[] = []
  for (const [index, tool] of input.tools.entries()) {
    const gateway = { ...tool, name: names.wire(tool.name) }
    const wired = toolPayload(gateway, hooks)
    if (!('ok' in wired))
      return wired.failure.kind === 'invalid' || wired.failure.kind === 'unsupported'
        ? { failure: { ...wired.failure, field: `/tools/${index}/${wired.failure.field}` } }
        : wired
    tools.push(wired.ok)
    declared.push(gateway)
  }
  const toolChoice = toolChoiceOf(input.toolChoice, input.tools, names, input)
  if (!('ok' in toolChoice)) return toolChoice

  return {
    ok: {
      instruction: input.system.filter(block => block.visibility.toModel),
      messages,
      tools,
      toolChoice: toolChoice.ok.json,
      declared,
      choice: toolChoice.ok.choice,
      treatments: replay.treatments,
      diagnostics: replay.diagnostics,
      replayPrefix: replay.prefix,
    },
  }
}

function plainMessage(
  role: WireRole,
  message: ChatMessageId | null,
  parts: readonly WirePart[],
  blocks: readonly ProjectedPart[],
): WireMessage {
  return { role, message, parts, blocks, toolCalls: [], replay: { kind: 'none' }, toolCallId: null }
}

function instructionMessage(input: ProjectionInput): Outcome<WireMessage | null, TransportFailure> {
  const parts: WirePart[] = []
  const blocks: ContentBlock[] = []
  for (const [index, block] of input.system.entries()) {
    const path = `/system/${index}`
    if (block.visibility.toModel && block.kind !== 'text') return unsupported(path, input.adapter)
    const part = contentPart(block, path, WORDS_ONLY, input.adapter, input.media)
    if (!('ok' in part)) return part
    if (part.ok === null) continue
    parts.push(part.ok.part)
    blocks.push(part.ok.block)
  }
  if (parts.length === 0) return { ok: null }
  return { ok: plainMessage(input.record.wire.roles.instruction, null, parts, blocks) }
}

function contentMessage(
  message: Extract<ChatMessage, { role: 'user' | 'compaction' | 'system_reminder' }>,
  path: string,
  role: WireRole,
  input: ProjectionInput,
): Outcome<WireMessage | null, TransportFailure> {
  const tag = message.role === 'system_reminder' ? input.record.wire.reminderTag : undefined
  const parts: WirePart[] = []
  const blocks: ProjectedPart[] = []
  for (const [index, block] of message.blocks.entries()) {
    const part = contentPart(
      block,
      `${path}/blocks/${index}`,
      { ...input.record.wire, video: declaredReader(input.reader, input.tools) },
      input.adapter,
      input.media,
    )
    if (!('ok' in part)) return part
    if (part.ok === null) continue
    if (tag !== undefined && block.kind === 'text') {
      const wrapped = `<${tag}>\n${block.text}\n</${tag}>`
      parts.push({ type: 'text', text: wrapped })
      blocks.push({ ...block, text: wrapped })
      continue
    }
    parts.push(part.ok.part)
    blocks.push(part.ok.block)
  }
  return { ok: parts.length === 0 ? null : plainMessage(role, message.id, parts, blocks) }
}

function assistantMessage(
  message: Extract<ChatMessage, { role: 'assistant' }>,
  path: string,
  treatment: ReplayTreatment,
  pending: PendingCalls,
  names: ToolNames,
  input: ProjectionInput,
): Outcome<WireMessage | null, TransportFailure> {
  const parts: WirePart[] = []
  const blocks: ProjectedPart[] = []
  const toolCalls: JsonValue[] = []
  const carried: ReplayPart[] = []
  const thinking: string[] = []
  const carry = new Set(treatment.continuable ? treatment.carry : [])
  const thinkingRule = treatment.thinking
  for (const [index, block] of message.blocks.entries()) {
    const at = `${path}/blocks/${index}`
    if (!block.visibility.toModel) continue
    switch (block.kind) {
      case 'reasoning_state':
        if (carry.has(index) && message.replay !== undefined)
          carried.push({
            payload: block.payload,
            format: message.replay.format,
            paired: pairedTexts(block.pairs, message.blocks),
          })
        continue
      case 'thinking':
        switch (thinkingRule) {
          case 'omit':
            continue
          case 'text':
            parts.push({ type: 'text', text: block.text })
            blocks.push({
              kind: 'text',
              id: block.id,
              visibility: block.visibility,
              text: block.text,
            })
            continue
          case 'native':
          case 'adapter':
            thinking.push(block.text)
            blocks.push(block)
            continue
          default: {
            const _exhaustive: never = thinkingRule
            return _exhaustive
          }
        }
      case 'tool_call':
      case 'tool_call_unparsed': {
        const args = block.kind === 'tool_call' ? writeJsonText(block.arguments) : block.raw
        const id = normalizeToolCallId(block.callId)
        const name = names.wire(block.name)
        toolCalls.push(
          object({
            id: text(id),
            type: text('function'),
            function: object({ name: text(name), arguments: text(args) }),
          }),
        )
        pending.set(id, at)
        blocks.push({ ...block, callId: id, name })
        continue
      }
      case 'tool_call_incomplete':
        return invalid(at, 'incomplete-tool-call')
      case 'text': {
        const part = contentPart(block, at, WORDS_ONLY, input.adapter, input.media)
        if (!('ok' in part)) return part
        if (part.ok !== null) {
          parts.push(part.ok.part)
          blocks.push(part.ok.block)
        }
        continue
      }
      default: {
        const part = contentPart(block, at, WORDS_ONLY, input.adapter, input.media)
        if (!('ok' in part)) return part
        continue
      }
    }
  }
  const replay = replayWire({
    carried,
    thinking,
    source: treatment.continuable ? 'continuable' : 'foreign',
    path,
    input,
  })
  if (!('ok' in replay)) return replay
  if (parts.length === 0 && toolCalls.length === 0 && replay.ok.kind === 'none') return { ok: null }
  return {
    ok: {
      role: 'assistant',
      message: message.id,
      parts,
      blocks,
      toolCalls,
      replay: replay.ok,
      toolCallId: null,
    },
  }
}

function replayWire(
  input: Readonly<{
    carried: readonly ReplayPart[]
    thinking: readonly string[]
    source: ReplaySource
    path: string
    input: ProjectionInput
  }>,
): Outcome<ReplayWire, TransportFailure> {
  if (input.carried.length === 0 && input.thinking.length === 0) return { ok: { kind: 'none' } }
  const codec = input.input.hooks.reasoning
  if (codec === null) return unsupported(input.path, input.input.adapter)
  return codec.replay(input.carried, input.thinking, input.source)
}

function toolMessage(
  message: Extract<ChatMessage, { role: 'tool' }>,
  path: string,
  pending: PendingCalls,
  input: ProjectionInput,
): Outcome<
  Readonly<{
    message: WireMessage
    images: readonly WirePart[]
    imageBlocks: readonly ProjectedPart[]
  }>,
  TransportFailure
> {
  const [result, ...body] = message.blocks
  const id = normalizeToolCallId(result.callId)
  if (!pending.delete(id)) return invalid(`${path}/blocks/0`, 'orphan-tool-result')
  const parts: WirePart[] = []
  const blocks: ProjectedPart[] = [{ ...result, callId: id }]
  const images: WirePart[] = []
  const imageBlocks: ProjectedPart[] = []
  for (const [offset, block] of body.entries()) {
    const part = contentPart(
      block,
      `${path}/blocks/${offset + 1}`,
      { image: input.record.wire.image, video: declaredReader(input.reader, input.tools) },
      input.adapter,
      input.media,
    )
    if (!('ok' in part)) return part
    if (part.ok === null) continue
    if (part.ok.part.type === 'image') {
      images.push(part.ok.part)
      imageBlocks.push(part.ok.block)
    } else {
      parts.push(part.ok.part)
      blocks.push(part.ok.block)
    }
  }
  return {
    ok: {
      message: { ...plainMessage('tool', message.id, parts, blocks), toolCallId: id },
      images,
      imageBlocks,
    },
  }
}

export function convertTool(
  tool: ToolDeclaration,
  hooks: VendorHooks,
  profile: ChatCompletionsRecord['wire']['toolNames'],
  adapter: Adoption,
): Outcome<JsonValue, TransportFailure> {
  const name = declarationName(profile, tool.name, adapter)
  if (!('ok' in name)) return name
  return toolPayload({ ...tool, name: name.ok }, hooks)
}

function toolPayload(
  tool: ToolDeclaration,
  hooks: VendorHooks,
): Outcome<JsonValue, TransportFailure> {
  const schema = hooks.toolSchema(tool.argumentsSchema)
  if (!('ok' in schema)) return schema
  return {
    ok: object({
      type: text('function'),
      function: object({
        name: text(tool.name),
        description: text(tool.description),
        parameters: sorted(schema.ok),
      }),
    }),
  }
}

function toolChoiceOf(
  choice: LlmModelRequest['toolChoice'],
  tools: readonly ToolDeclaration[],
  names: ToolNames,
  input: Pick<ProjectionInput, 'record' | 'adapter'>,
): Outcome<
  Readonly<{ json: JsonValue | undefined; choice: LlmModelRequest['toolChoice'] }>,
  TransportFailure
> {
  if (tools.length === 0)
    return choice === 'none' || choice === 'auto'
      ? { ok: { json: undefined, choice } }
      : invalid('toolChoice', 'no-tools')
  if (choice === 'auto' || choice === 'none') return { ok: { json: text(choice), choice } }
  const accepts = input.record.accepts
  const supported =
    choice === 'required'
      ? accepts?.forcedToolChoice
      : (accepts?.namedToolChoice ?? accepts?.forcedToolChoice)
  if (supported === false) return unsupported('toolChoice', input.adapter)
  if (choice === 'required') return { ok: { json: text(choice), choice } }
  if (!tools.some(tool => tool.name === choice.name)) return invalid('toolChoice', 'unknown-tool')
  const name = names.wire(choice.name)
  return {
    ok: {
      json: object({ type: text('function'), function: object({ name: text(name) }) }),
      choice: { name },
    },
  }
}

export type CacheTarget = Readonly<{ message: number; part: number }>

export function cacheTarget(messages: readonly WireMessage[]): CacheTarget | null {
  const index = messages.length - 1
  const last = messages[index]
  if (last === undefined) return null
  const textPart = last.parts.findLastIndex(part => part.type === 'text' && part.text.length > 0)
  if (textPart >= 0) return { message: index, part: textPart }
  const imagesOnly =
    last.role === 'user' && last.parts.length > 0 && last.parts.every(part => part.type === 'image')
  return imagesOnly ? { message: index, part: last.parts.length - 1 } : null
}

function partJson(part: WirePart, cache: JsonValue | undefined): JsonValue {
  switch (part.type) {
    case 'text':
      return object({ type: text('text'), text: text(part.text), cache_control: cache })
    case 'image':
      return object({
        type: text('image_url'),
        image_url: object({ url: text(part.url), detail: text(part.detail) }),
        cache_control: cache,
      })
    case 'audio':
      return object({
        type: text('input_audio'),
        input_audio: object({ data: text(part.data), format: text(part.format) }),
        cache_control: cache,
      })
    case 'file':
      return object({
        type: text('file'),
        file: object({ filename: text(part.filename), file_data: text(part.url) }),
        cache_control: cache,
      })
    default: {
      const _exhaustive: never = part
      return _exhaustive
    }
  }
}

function contentJson(
  message: WireMessage,
  mode: WireProfile['content'],
  cachedPart: number | null,
  cache: JsonValue,
): JsonValue {
  const [only] = message.parts
  if (
    mode === 'compact' &&
    message.parts.length === 1 &&
    only?.type === 'text' &&
    cachedPart === null
  )
    return text(only.text)
  if (mode === 'compact' && message.parts.length === 0) return text('')
  return list(
    message.parts.map((part, index) => partJson(part, index === cachedPart ? cache : undefined)),
  )
}

function replayMembers(replay: ReplayWire): Readonly<Record<string, JsonValue>> {
  switch (replay.kind) {
    case 'none':
      return {}
    case 'plain':
      return { reasoning: text(replay.text) }
    case 'details':
      return { reasoning_details: list(replay.details.map(detail => sorted(object(detail)))) }
    default: {
      const _exhaustive: never = replay
      return _exhaustive
    }
  }
}

export function messagesJson(
  messages: readonly WireMessage[],
  wire: WireProfile,
  target: CacheTarget | null,
): JsonValue {
  const cache =
    wire.cache.kind === 'explicit'
      ? object({ type: text('ephemeral'), ttl: text(wire.cache.ttl) })
      : object({})
  return list(
    messages.map((message, index) => {
      const cachedPart = target !== null && target.message === index ? target.part : null
      const content = contentJson(message, wire.content, cachedPart, cache)
      switch (message.role) {
        case 'assistant':
          return object({
            role: text('assistant'),
            content,
            tool_calls: message.toolCalls.length > 0 ? list(message.toolCalls) : undefined,
            ...replayMembers(message.replay),
          })
        case 'tool':
          return object({
            role: text('tool'),
            tool_call_id: text(message.toolCallId ?? ''),
            content,
          })
        case 'system':
        case 'developer':
        case 'user':
          return object({ role: text(message.role), content })
        default: {
          const _exhaustive: never = message.role
          return _exhaustive
        }
      }
    }),
  )
}
