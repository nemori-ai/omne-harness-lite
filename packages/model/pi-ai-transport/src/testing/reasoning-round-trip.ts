import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  readJsonText,
  writeJsonText,
  type JsonEntry,
  type JsonValue,
} from '@omne-harness/json-text'
import type { LlmModelRequest, ModelBlock, Supplier } from '@omne-harness/model-contract'
import { judgeFixedModelRequest } from '@omne-harness/model-contract/provider'
import { sorted } from '../chat-completions/json.ts'
import { composeFamilies, familyRecords, recordProvider, type PiFamily } from '../family-table.ts'
import { chatBindingsOf, type PiChatBinding } from '../family.ts'
import { fixtureDirectory, replayStream, type FixtureMedia } from './fixtures.ts'

/** What one real reply shows of its reasoning between the stream and the next request. */
export type ReasoningRoundTrip = Readonly<{
  /** The reasoning state parts the reply sealed. */
  states: number
  /** Texts of the native items that the residues keep as a place in the paired thinking. */
  placed: number
  /** Each native reasoning item the upstream sent, in its canonical JSON text, in order. */
  natives: readonly string[]
  /** Each native reasoning item the next request carries back, in its canonical JSON text, in order. */
  replayed: readonly string[]
  /** Texts of at least 16 code units a residue keeps that its paired thinking also holds. */
  repeated: readonly string[]
  /** Why the next request could not be written, when it could not. */
  refused: string | null
}>

/** A change to the reply's blocks before they go into the next request. */
export type BlockTamper = (blocks: readonly ModelBlock[]) => readonly ModelBlock[]

const SHOWN = { toHuman: true, toModel: true }
const REPEATED_LENGTH = 16

function parsed(text: string): JsonValue | null {
  const bound = Math.max(1, Buffer.byteLength(text))
  const read = readJsonText(text, {
    maxBytes: bound,
    maxDepth: bound,
    maxItems: bound,
    maxMembers: bound,
    maxStringLength: bound,
    maxNumberLength: bound,
  })
  return read.kind === 'ok' ? read.value : null
}

/** The JSON value a test writes as JSON text. */
export function jsonTree(text: string): JsonValue {
  const value = parsed(text)
  if (value === null) throw new Error(`not JSON: ${text}`)
  return value
}

function framesOf(stream: Uint8Array): readonly JsonValue[] {
  return new TextDecoder()
    .decode(stream)
    .split('\n')
    .flatMap(line => {
      if (!line.startsWith('data: ')) return []
      const value = parsed(line.slice('data: '.length))
      return value === null ? [] : [value]
    })
}

function member(value: JsonValue | undefined, key: string): JsonValue | undefined {
  return value?.kind === 'object'
    ? value.entries.find(entry => entry.key === key)?.value
    : undefined
}

function word(value: JsonValue | undefined, key: string): string | null {
  const found = member(value, key)
  return found?.kind === 'string' ? found.value : null
}

function itemsOf(value: JsonValue | undefined): readonly JsonValue[] {
  return value?.kind === 'array' ? value.items : []
}

const canonical = (value: JsonValue): string => writeJsonText(sorted(value))

const string = (value: string): JsonValue => ({ kind: 'string', value })

// A detail goes on over the fragments that follow it with its type and index; its text and summary
// grow, and a member it lacks or holds as null is taken from the first fragment that has it.
function chatNatives(frames: readonly JsonValue[]): readonly JsonValue[] {
  const items: JsonEntry[][] = []
  const heads: string[] = []
  for (const frame of frames)
    for (const choice of itemsOf(member(frame, 'choices')))
      for (const detail of itemsOf(member(member(choice, 'delta'), 'reasoning_details'))) {
        if (detail.kind !== 'object') continue
        const head = `${word(detail, 'type')}|${writeJsonText(member(detail, 'index') ?? { kind: 'null' })}`
        const last = items.at(-1)
        if (last === undefined || heads.at(-1) !== head) {
          items.push([...detail.entries])
          heads.push(head)
          continue
        }
        for (const entry of detail.entries) {
          const at = last.findIndex(kept => kept.key === entry.key)
          const kept = last[at]?.value
          if (kept === undefined) last.push(entry)
          else if ((entry.key === 'text' || entry.key === 'summary') && kept.kind === 'string')
            last[at] = {
              key: entry.key,
              value: string(kept.value + (word(detail, entry.key) ?? '')),
            }
          else if (kept.kind === 'null') last[at] = entry
        }
      }
  return items.map(entries => ({ kind: 'object', entries }))
}

type Block = { type: string; thinking: string; signature: string; data: string }

function messagesNatives(frames: readonly JsonValue[]): readonly JsonValue[] {
  const blocks = new Map<string, Block>()
  for (const frame of frames) {
    const index = writeJsonText(member(frame, 'index') ?? { kind: 'null' })
    const type = word(frame, 'type')
    if (type === 'content_block_start') {
      const block = member(frame, 'content_block')
      blocks.set(index, {
        type: word(block, 'type') ?? '',
        thinking: word(block, 'thinking') ?? '',
        signature: word(block, 'signature') ?? '',
        data: word(block, 'data') ?? '',
      })
    }
    const delta = member(frame, 'delta')
    const block = blocks.get(index)
    if (type !== 'content_block_delta' || block === undefined) continue
    if (word(delta, 'type') === 'thinking_delta') block.thinking += word(delta, 'thinking') ?? ''
    if (word(delta, 'type') === 'signature_delta') block.signature += word(delta, 'signature') ?? ''
  }
  return [...blocks.values()].flatMap((block): JsonValue[] => {
    if (block.type === 'redacted_thinking')
      return [
        {
          kind: 'object',
          entries: [
            { key: 'data', value: string(block.data) },
            { key: 'type', value: string(block.type) },
          ],
        },
      ]
    if (block.type !== 'thinking' || block.signature === '') return []
    return [
      {
        kind: 'object',
        entries: [
          { key: 'signature', value: string(block.signature) },
          { key: 'thinking', value: string(block.thinking) },
          { key: 'type', value: string(block.type) },
        ],
      },
    ]
  })
}

function responsesNatives(frames: readonly JsonValue[]): readonly JsonValue[] {
  return frames.flatMap((frame): JsonValue[] => {
    const item = member(frame, 'item')
    if (word(frame, 'type') !== 'response.output_item.done' || item?.kind !== 'object') return []
    if (word(item, 'type') !== 'reasoning') return []
    return [{ kind: 'object', entries: item.entries.filter(entry => entry.key !== 'status') }]
  })
}

const NATIVES: Readonly<
  Record<PiChatBinding['endpoint'], (frames: readonly JsonValue[]) => readonly JsonValue[]>
> = {
  'chat-completions': chatNatives,
  messages: messagesNatives,
  responses: responsesNatives,
}

const TURNS: Readonly<Record<PiChatBinding['endpoint'], string>> = {
  'chat-completions': 'messages',
  messages: 'messages',
  responses: 'input',
}

// The native items a request carries back for the reply that follows the request it extends.
function carriedBack(
  endpoint: PiChatBinding['endpoint'],
  before: JsonValue,
  after: JsonValue,
): readonly JsonValue[] {
  const key = TURNS[endpoint]
  const added = itemsOf(member(after, key)).slice(itemsOf(member(before, key)).length)
  if (endpoint === 'responses') return added.filter(item => word(item, 'type') === 'reasoning')
  const reply = added.find(turn => word(turn, 'role') === 'assistant')
  if (endpoint === 'chat-completions') return itemsOf(member(reply, 'reasoning_details'))
  return itemsOf(member(reply, 'content')).filter(item => {
    const type = word(item, 'type')
    return type === 'thinking' || type === 'redacted_thinking'
  })
}

function places(value: JsonValue): number {
  switch (value.kind) {
    case 'array':
      return value.items.reduce((sum, item) => sum + places(item), 0)
    case 'object': {
      const keys = value.entries.map(entry => entry.key).join(',')
      if (keys === 'block,start,end') return 1
      return value.entries.reduce((sum, entry) => sum + places(entry.value), 0)
    }
    default:
      return 0
  }
}

function strings(value: JsonValue): readonly string[] {
  switch (value.kind) {
    case 'string':
      return [value.value]
    case 'array':
      return value.items.flatMap(strings)
    case 'object':
      return value.entries.flatMap(entry => strings(entry.value))
    default:
      return []
  }
}

type Plain = Record<string, unknown>

function encodeBody(
  binding: PiChatBinding,
  request: LlmModelRequest,
  media: FixtureMedia,
): Readonly<{ body: JsonValue; replayPrefix: string }> | string {
  const index = request.suppliers.findIndex(
    supplier => supplier.adoption.digest === binding.adoption.digest,
  )
  const declaration = request.declarations[index]
  if (declaration === undefined) return 'no supplier of the request is this binding'
  const encoded = binding.encode({ request, declaration, media: media(request), unaccepted: [] })
  if (!('ok' in encoded)) return JSON.stringify(encoded.failure)
  return { body: encoded.ok.body, replayPrefix: encoded.ok.replayPrefix }
}

function judged(value: unknown): LlmModelRequest | string {
  const request = judgeFixedModelRequest(value)
  if (!('ok' in request)) return JSON.stringify(request.failure)
  return request.ok.kind === 'llm' ? request.ok : 'the request is not a chat request'
}

const messageId = (letter: string): string => `msg_${letter.repeat(22)}`

function following(blocks: readonly ModelBlock[]): readonly Plain[] {
  const calls = blocks.flatMap(block => (block.kind === 'tool_call' ? [block.callId] : []))
  if (calls.length === 0)
    return [
      {
        id: messageId('u'),
        role: 'user',
        blocks: [{ kind: 'text', id: 'next', visibility: SHOWN, text: 'Go on.' }],
      },
    ]
  return calls.map((callId, at) => ({
    id: messageId(String.fromCharCode(0x62 + at)),
    role: 'tool',
    blocks: [
      { kind: 'tool_result', id: 'result', visibility: SHOWN, callId },
      { kind: 'text', id: 'answer', visibility: SHOWN, text: 'Done.' },
    ],
  }))
}

/**
 * Decodes one real stream, writes its reply into the request that follows, and reads back the
 * native reasoning items that request carries, beside the ones the stream itself sent.
 */
export async function reasoningRoundTrip(
  binding: PiChatBinding,
  plain: Plain,
  stream: Uint8Array,
  options: Readonly<{ media?: FixtureMedia; tamper?: BlockTamper }> = {},
): Promise<ReasoningRoundTrip> {
  const media = options.media ?? (() => [])
  const natives = NATIVES[binding.endpoint](framesOf(stream)).map(canonical)
  const empty = { states: 0, placed: 0, natives, replayed: [], repeated: [] }
  const request = judged(plain)
  if (typeof request === 'string') return { ...empty, refused: request }
  const facts = await replayStream(binding, stream, request)
  const blocks = facts
    .flatMap(fact => (fact.kind === 'block-seal' ? [fact] : []))
    .toSorted((left, right) => Number(left.index) - Number(right.index))
    .map(fact => fact.block)
  const states = blocks.flatMap(block => (block.kind === 'reasoning_state' ? [block] : []))
  const thinking = new Map(
    blocks.flatMap(block => (block.kind === 'thinking' ? [[block.id, block.text] as const] : [])),
  )
  const repeated = states.flatMap(state =>
    strings(state.payload).filter(
      text =>
        text.length >= REPEATED_LENGTH &&
        state.pairs.some(id => thinking.get(id)?.includes(text) === true),
    ),
  )
  const placed = states.reduce((sum, state) => sum + places(state.payload), 0)
  const found = { ...empty, states: states.length, placed, repeated }
  if (states.length === 0) return { ...found, refused: null }
  const before = encodeBody(binding, request, media)
  if (typeof before === 'string') return { ...found, refused: before }
  const reply = options.tamper === undefined ? blocks : options.tamper(blocks)
  const index = request.suppliers.findIndex(
    supplier => supplier.adoption.digest === binding.adoption.digest,
  )
  const next = judged({
    ...plain,
    messages: [
      ...(Array.isArray(plain['messages']) ? plain['messages'] : []),
      {
        id: messageId('r'),
        role: 'assistant',
        blocks: reply,
        replay: {
          scope: request.declarations[index]?.produces,
          format: binding.replayFormat,
          at: reply.flatMap((block, at) => (block.kind === 'reasoning_state' ? [at] : [])),
          prefix: before.replayPrefix,
        },
      },
      ...following(reply),
    ],
  })
  if (typeof next === 'string') return { ...found, refused: next }
  const after = encodeBody(binding, next, media)
  if (typeof after === 'string') return { ...found, refused: after }
  const replayed = carriedBack(binding.endpoint, before.body, after.body).map(canonical)
  return { ...found, replayed, refused: null }
}

/** What is wrong with a round trip: the request refused, an item not sent back as it came, a text kept twice. */
export function roundTripProblems(trip: ReasoningRoundTrip): readonly string[] {
  const problems: string[] = []
  if (trip.refused !== null) problems.push(`the next request was refused: ${trip.refused}`)
  if (trip.states > 0 && trip.replayed.length === 0)
    problems.push('the next request carries no reasoning item back')
  let at = 0
  for (const item of trip.replayed) {
    const found = trip.natives.indexOf(item, at)
    if (found < 0) {
      problems.push(`carried back an item the stream did not send: ${item.slice(0, 200)}`)
      continue
    }
    at = found + 1
  }
  for (const text of trip.repeated)
    problems.push(`a residue keeps a text its paired thinking holds: ${text.slice(0, 80)}`)
  return problems
}

/** The reply with each thinking text changed by one space, so a place in it names different text. */
export const respaceThinking: BlockTamper = blocks =>
  blocks.map(block =>
    block.kind === 'thinking' ? { ...block, text: block.text.replace(' ', '  ') } : block,
  )

function withoutFirstMember(value: JsonValue): JsonValue {
  if (value.kind === 'array') {
    const [first, ...rest] = value.items
    return first === undefined
      ? value
      : { kind: 'array', items: [withoutFirstMember(first), ...rest] }
  }
  if (value.kind === 'object') return { kind: 'object', entries: value.entries.slice(1) }
  return value
}

/** The reply with the first member of each residue's first object left out. */
export const dropResidueMember: BlockTamper = blocks =>
  blocks.map(block =>
    block.kind === 'reasoning_state'
      ? { ...block, payload: withoutFirstMember(block.payload) }
      : block,
  )

export type RecordRoundTrip = Readonly<{ label: string; trip: ReasoningRoundTrip }>

/**
 * Takes every record of the family through its fixture stream, and through it again with the
 * thinking respaced and with a residue member left out; a tampered trip that still carries
 * every item back as it came is a problem, for then the check would not see the change.
 */
export async function checkReasoningRoundTrips(
  family: PiFamily,
  root: string,
  media: FixtureMedia = () => [],
): Promise<Readonly<{ records: readonly RecordRoundTrip[]; problems: readonly string[] }>> {
  const contributions = composeFamilies([family])
  const records: RecordRoundTrip[] = []
  const problems: string[] = []
  for (const { adoption, record } of familyRecords(family)) {
    const label = `${record.name}/${record.revision}`
    const directory = join(root, fixtureDirectory(record))
    const file = JSON.parse(await readFile(join(directory, 'request.json'), 'utf8')) as {
      request: Plain
    }
    const stream = await readFile(join(directory, 'stream.sse'))
    const supplier: Supplier = {
      adoption,
      provider: recordProvider(record),
      model: record.route.model,
      credential: { layer: 'official' },
    }
    const acquired = await chatBindingsOf(contributions).acquire(
      supplier,
      new AbortController().signal,
    )
    if (!('ok' in acquired)) {
      problems.push(`${label}: acquire failed: ${JSON.stringify(acquired.failure)}`)
      continue
    }
    try {
      const trip = await reasoningRoundTrip(acquired.ok, file.request, stream, { media })
      records.push({ label, trip })
      problems.push(...roundTripProblems(trip).map(problem => `${label}: ${problem}`))
      if (trip.replayed.length === 0) continue
      for (const [name, tamper] of [
        ['respaced thinking', respaceThinking],
        ['a residue member left out', dropResidueMember],
      ] as const) {
        if (name === 'respaced thinking' && trip.placed === 0) continue
        const tampered = await reasoningRoundTrip(acquired.ok, file.request, stream, {
          media,
          tamper,
        })
        if (roundTripProblems(tampered).length === 0)
          problems.push(`${label}: the round trip does not see ${name}`)
      }
    } finally {
      await acquired.ok.release()
    }
  }
  return { records, problems }
}
