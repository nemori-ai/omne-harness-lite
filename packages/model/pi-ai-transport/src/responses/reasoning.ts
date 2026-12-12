import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { lexeme, object, text } from '../chat-completions/json.ts'
import { PHASE, type ItemEntry, type VideoItemType } from './vocabulary.ts'

const COUNT = /^(0|[1-9][0-9]{0,8})$/

function entryJson(entry: ItemEntry): JsonValue {
  switch (entry.type) {
    case 'reasoning':
      return object({ item: entry.item, type: text('reasoning') })
    case 'message':
      return object({
        id: text(entry.id),
        parts: lexeme(String(entry.parts)),
        phase: entry.phase === null ? { kind: 'null' } : text(entry.phase),
        type: text('message'),
      })
    case 'function_call':
      return object({
        call_id: text(entry.callId),
        id: text(entry.id),
        type: text('function_call'),
      })
    case 'video_read_call':
    case 'video_metadata_call':
      return object({
        call_id: text(entry.callId),
        id: text(entry.id),
        item: entry.item,
        type: text(entry.type),
      })
    default: {
      const _exhaustive: never = entry
      return _exhaustive
    }
  }
}

/** The payload of a reasoning state: the output items of one reply, in the order they came. */
export function sealItems(entries: readonly ItemEntry[]): string {
  return writeJsonText({ kind: 'array', items: entries.map(entryJson) })
}

type Members = ReadonlyMap<string, JsonValue>

function word(members: Members, key: string): string | null {
  const value = members.get(key)
  return value?.kind === 'string' && value.value !== '' ? value.value : null
}

function membersOf(value: Extract<JsonValue, { kind: 'object' }>): Members {
  return new Map(value.entries.map(entry => [entry.key, entry.value]))
}

function reasoningOf(members: Members): ItemEntry | null {
  const item = members.get('item')
  if (item?.kind !== 'object') return null
  const inner = membersOf(item)
  return word(inner, 'type') === 'reasoning' && word(inner, 'id') !== null
    ? { type: 'reasoning', item }
    : null
}

function messageOf(members: Members): ItemEntry | null {
  const id = word(members, 'id')
  const parts = members.get('parts')
  const phase = members.get('phase')
  if (id === null || parts?.kind !== 'number' || !COUNT.test(parts.lexeme)) return null
  const shell = { type: 'message', id, parts: Number(parts.lexeme) } as const
  if (phase?.kind === 'null') return { ...shell, phase: null }
  return phase?.kind === 'string' && PHASE.test(phase.value)
    ? { ...shell, phase: phase.value }
    : null
}

function callOf(members: Members): ItemEntry | null {
  const id = word(members, 'id')
  const callId = word(members, 'call_id')
  return id === null || callId === null ? null : { type: 'function_call', id, callId }
}

function videoOf(type: VideoItemType): (members: Members) => ItemEntry | null {
  return members => {
    const id = word(members, 'id')
    const callId = word(members, 'call_id')
    const item = members.get('item')
    return id === null || callId === null || item?.kind !== 'object'
      ? null
      : { type, id, callId, item }
  }
}

const READERS: ReadonlyMap<string, (members: Members) => ItemEntry | null> = new Map([
  ['reasoning', reasoningOf],
  ['message', messageOf],
  ['function_call', callOf],
  ['video_read_call', videoOf('video_read_call')],
  ['video_metadata_call', videoOf('video_metadata_call')],
])

function entryOf(value: JsonValue): ItemEntry | null {
  if (value.kind !== 'object') return null
  const members = membersOf(value)
  const read = READERS.get(word(members, 'type') ?? '')
  return read === undefined ? null : read(members)
}

function freezeTree<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) freezeTree(child)
  return Object.freeze(value)
}

const KEPT_PAYLOAD_CHARACTERS = 16 * 1024 * 1024
const keptPayloads = new Map<string, readonly ItemEntry[] | null>()
let keptCharacters = 0

/** The output items of a payload, or null when it is not one this engine sealed. */
export function readItems(payload: string): readonly ItemEntry[] | null {
  const kept = keptPayloads.get(payload)
  if (kept !== undefined || keptPayloads.has(payload)) {
    keptPayloads.delete(payload)
    keptPayloads.set(payload, kept ?? null)
    return kept ?? null
  }
  const read = readItemsOnce(payload)
  const frozen = read === null ? null : freezeTree(read)
  if (payload.length > KEPT_PAYLOAD_CHARACTERS) return frozen
  keptPayloads.set(payload, frozen)
  keptCharacters += payload.length
  for (const [oldest] of keptPayloads) {
    if (keptCharacters <= KEPT_PAYLOAD_CHARACTERS) break
    keptPayloads.delete(oldest)
    keptCharacters -= oldest.length
  }
  return frozen
}

function readItemsOnce(payload: string): ItemEntry[] | null {
  const bound = Math.max(1, payload.length)
  const read = readJsonText(payload, {
    maxBytes: bound * 4,
    maxDepth: 16,
    maxItems: bound,
    maxMembers: bound,
    maxStringLength: bound,
    maxNumberLength: bound,
  })
  if (read.kind !== 'ok' || read.value.kind !== 'array' || read.value.items.length === 0)
    return null
  const entries: ItemEntry[] = []
  for (const item of read.value.items) {
    const entry = entryOf(item)
    if (entry === null) return null
    entries.push(entry)
  }
  return entries
}
