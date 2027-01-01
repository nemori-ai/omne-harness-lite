// Derived from pi 1.0.0, commit a13d35a742c6ef8462812a28fbe1d8c8b7431c32 (convertMessages,
// convertTools, addCacheControlToTextContent; the source file is named in provenance.json).
// Copyright (c) 2025 Mario Zechner. MIT: ../../LICENSE.pi. See provenance.json.
import { sentFile, sentImage, sentVoice, sentWords, wordsBlock, type MediaView } from '../media.ts'
import { declaredReader, videoHandle, videoOfBlock } from '../video-handle.ts'
import { createHash } from 'node:crypto'
import { judgeContentBlock, type ContentBlock } from '@omne-harness/content-block'
import { sealJson, writeJsonText, type JsonValue } from '@omne-harness/json-text'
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
import { freezeThrough, isFrozenThrough } from '../frozen.ts'
import { pairedTexts } from '../reasoning-residue.ts'
import { howTreated, rememberedPerMessage } from '../remembered.ts'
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
  systemMessages: number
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

type Contribution = Readonly<{
  message: WireMessage | null
  calls: readonly Readonly<{ id: string; block: number }>[]
  /** The pictures a tool gave: they go in a message of their own after its results. */
  images: readonly WirePart[]
  imageBlocks: readonly ProjectedPart[]
}>

const NOTHING: Contribution = Object.freeze({
  message: null,
  calls: [],
  images: [],
  imageBlocks: [],
})

const byHooks = new WeakMap<VendorHooks, ReturnType<typeof rememberedPerMessage<Contribution>>>()

function rememberedUnder(hooks: VendorHooks) {
  let remembered = byHooks.get(hooks)
  if (remembered === undefined) {
    remembered = rememberedPerMessage<Contribution>()
    byHooks.set(hooks, remembered)
  }
  return remembered
}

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

  const pending = new Map<string, string>()
  let toolImages: { message: ChatMessageId; parts: WirePart[]; blocks: ProjectedPart[] } | null =
    null
  const flushToolImages = (): void => {
    if (toolImages !== null && toolImages.parts.length > 0)
      messages.push(plainMessage('user', toolImages.message, toolImages.parts, toolImages.blocks))
    toolImages = null
  }

  const remembered = rememberedUnder(hooks)
  for (const [index, message] of input.messages.entries()) {
    const path = `/messages/${index}`
    if (message.role !== 'tool') flushToolImages()
    else if (!pending.delete(normalizeToolCallId(message.blocks[0].callId)))
      return invalid(`${path}/blocks/0`, 'orphan-tool-result')
    const treatment = treatments.get(index)
    const how = howTreated(treatment)
    const added = remembered({ record, message, how }, () =>
      contributionOf(message, path, treatment, names, input),
    )
    if (!('ok' in added)) return added
    const { message: made, calls, images, imageBlocks } = added.ok
    for (const { id, block } of calls) pending.set(id, `${path}/blocks/${block}`)
    if (made !== null) messages.push(made)
    if (images.length === 0) continue
    toolImages ??= { message: message.id, parts: [], blocks: [] }
    toolImages.parts.push(...images)
    toolImages.blocks.push(...imageBlocks)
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
      systemMessages: instruction.ok === null ? 0 : 1,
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

function contributionOf(
  message: ChatMessage,
  path: string,
  treatment: ReplayTreatment | undefined,
  names: ToolNames,
  input: ProjectionInput,
): Outcome<Contribution, TransportFailure> {
  switch (message.role) {
    case 'tool_internal':
      return { ok: NOTHING }
    case 'user':
    case 'compaction':
    case 'system_reminder': {
      const { reminder } = input.record.wire.roles
      const role = message.role === 'system_reminder' ? reminder : 'user'
      return contentMessage(message, path, role, input)
    }
    case 'assistant':
      if (treatment === undefined) throw new Error(`the replay projection lacks message ${path}`)
      return assistantMessage(message, path, treatment, names, input)
    case 'tool':
      return toolMessage(message, path, input)
    default: {
      const _exhaustive: never = message
      return _exhaustive
    }
  }
}

const WORDS_OF_SYSTEM = 'words-of-system' as ChatMessageId

/** Words of the system in no history: they go out, and are counted, with this request alone. */
export function wordsOfSystem(words: string, wire: WireProfile): WireMessage {
  const tag = wire.reminderTag
  const said = tag === undefined ? words : `<${tag}>\n${words}\n</${tag}>`
  const visibility = { toHuman: false, toModel: true }
  const judged = judgeContentBlock({ kind: 'text', id: WORDS_OF_SYSTEM, visibility, text: said })
  if (!('ok' in judged)) throw new TypeError('the words of the system are no text block')
  const parts = [{ type: 'text', text: said }] as const
  return plainMessage(wire.roles.reminder, WORDS_OF_SYSTEM, parts, [judged.ok])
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
): Outcome<Contribution, TransportFailure> {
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
  if (parts.length === 0) return { ok: NOTHING }
  return { ok: { ...NOTHING, message: plainMessage(role, message.id, parts, blocks) } }
}

function assistantMessage(
  message: Extract<ChatMessage, { role: 'assistant' }>,
  path: string,
  treatment: ReplayTreatment,
  names: ToolNames,
  input: ProjectionInput,
): Outcome<Contribution, TransportFailure> {
  const parts: WirePart[] = []
  const blocks: ProjectedPart[] = []
  const toolCalls: JsonValue[] = []
  const calls: { id: string; block: number }[] = []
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
        calls.push({ id, block: index })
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
  if (parts.length === 0 && toolCalls.length === 0 && replay.ok.kind === 'none')
    return { ok: NOTHING }
  const made: WireMessage = {
    role: 'assistant',
    message: message.id,
    parts,
    blocks,
    toolCalls,
    replay: replay.ok,
    toolCallId: null,
  }
  return { ok: { ...NOTHING, message: made, calls } }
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
  input: ProjectionInput,
): Outcome<Contribution, TransportFailure> {
  const [result, ...body] = message.blocks
  const id = normalizeToolCallId(result.callId)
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
      ...NOTHING,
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

const wireMessages = new WeakMap<
  WireMessage,
  Readonly<{ mode: WireProfile['content']; json: JsonValue }>
>()

/** A message no cache mark goes on, worked out once while it is the same one that never changes. */
function unmarkedJson(message: WireMessage, mode: WireProfile['content']): JsonValue {
  const known = wireMessages.get(message)
  if (known?.mode === mode) return known.json
  const json = messageJson(message, contentJson(message, mode, null, object({})))
  if (isFrozenThrough(message)) wireMessages.set(message, { mode, json: sealJson(json) })
  return json
}

function messageJson(message: WireMessage, content: JsonValue): JsonValue {
  switch (message.role) {
    case 'assistant':
      return object({
        role: text('assistant'),
        content,
        tool_calls: message.toolCalls.length > 0 ? list(message.toolCalls) : undefined,
        ...replayMembers(message.replay),
      })
    case 'tool':
      return object({ role: text('tool'), tool_call_id: text(message.toolCallId ?? ''), content })
    case 'system':
    case 'developer':
    case 'user':
      return object({ role: text(message.role), content })
    default: {
      const _exhaustive: never = message.role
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
    messages.map((message, index) =>
      target?.message === index
        ? messageJson(message, contentJson(message, wire.content, target.part, cache))
        : unmarkedJson(message, wire.content),
    ),
  )
}

const turns = new WeakMap<WireMessage, ProjectedTurn>()

/** The message as the meter reads it, one object while the message is the same one; null for the instruction. */
export function turnOf(message: WireMessage): ProjectedTurn | null {
  const known = turns.get(message)
  if (known !== undefined) return known
  const { message: id, role, blocks, replay } = message
  if (id === null) return null
  const turn = { message: id, role, blocks, replay }
  if (isFrozenThrough(message)) turns.set(message, freezeThrough(turn))
  return turn
}
