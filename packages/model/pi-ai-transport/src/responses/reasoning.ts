import type { JsonValue } from '@omne-harness/json-text'
import { lexeme, object, text } from '../chat-completions/json.ts'
import { residueText, residueTexts, type PairedText } from '../reasoning-residue.ts'
import { PHASE, type ItemEntry, type VideoItemType } from './vocabulary.ts'

const COUNT = /^(0|[1-9][0-9]{0,8})$/

type Place = (value: JsonValue) => JsonValue | null

// Each summary part of a reasoning item holds its text in `text`; the rest of the item is as it came.
function withSummary(item: JsonValue, place: (value: JsonValue) => JsonValue): JsonValue
function withSummary(item: JsonValue, place: Place): JsonValue | null
function withSummary(item: JsonValue, place: Place): JsonValue | null {
  if (item.kind !== 'object') return item
  const entries = []
  for (const entry of item.entries) {
    if (entry.key !== 'summary' || entry.value.kind !== 'array') {
      entries.push(entry)
      continue
    }
    const parts = []
    for (const part of entry.value.items) {
      const placed = part.kind === 'object' ? withText(part, place) : part
      if (placed === null) return null
      parts.push(placed)
    }
    entries.push({ key: entry.key, value: { kind: 'array' as const, items: parts } })
  }
  return { kind: 'object', entries }
}

function withText(part: Extract<JsonValue, { kind: 'object' }>, place: Place): JsonValue | null {
  const entries = []
  for (const entry of part.entries) {
    const value = entry.key === 'text' ? place(entry.value) : entry.value
    if (value === null) return null
    entries.push({ key: entry.key, value })
  }
  return { kind: 'object', entries }
}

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

/** The residue of a reasoning state: the output items of one reply, in the order they came, each summary text the paired thinking holds kept as where it lies. */
export function sealItems(entries: readonly ItemEntry[], paired: readonly PairedText[]): JsonValue {
  const kept = residueTexts(paired)
  const place = (value: JsonValue): JsonValue =>
    value.kind === 'string' ? kept(value.value) : value
  return {
    kind: 'array',
    items: entries.map(entry =>
      entryJson(
        entry.type === 'reasoning' ? { ...entry, item: withSummary(entry.item, place) } : entry,
      ),
    ),
  }
}

type Members = ReadonlyMap<string, JsonValue>
type Reader = (members: Members, paired: readonly PairedText[]) => ItemEntry | null

function word(members: Members, key: string): string | null {
  const value = members.get(key)
  return value?.kind === 'string' && value.value !== '' ? value.value : null
}

function membersOf(value: Extract<JsonValue, { kind: 'object' }>): Members {
  return new Map(value.entries.map(entry => [entry.key, entry.value]))
}

const reasoningOf: Reader = (members, paired) => {
  const kept = members.get('item')
  if (kept?.kind !== 'object') return null
  const item = withSummary(kept, value => {
    const written = residueText(value, paired)
    return written === null ? null : text(written)
  })
  if (item?.kind !== 'object') return null
  const inner = membersOf(item)
  return word(inner, 'type') === 'reasoning' && word(inner, 'id') !== null
    ? { type: 'reasoning', item }
    : null
}

const messageOf: Reader = members => {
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

const callOf: Reader = members => {
  const id = word(members, 'id')
  const callId = word(members, 'call_id')
  return id === null || callId === null ? null : { type: 'function_call', id, callId }
}

function videoOf(type: VideoItemType): Reader {
  return members => {
    const id = word(members, 'id')
    const callId = word(members, 'call_id')
    const item = members.get('item')
    return id === null || callId === null || item?.kind !== 'object'
      ? null
      : { type, id, callId, item }
  }
}

const READERS: ReadonlyMap<string, Reader> = new Map([
  ['reasoning', reasoningOf],
  ['message', messageOf],
  ['function_call', callOf],
  ['video_read_call', videoOf('video_read_call')],
  ['video_metadata_call', videoOf('video_metadata_call')],
])

function entryOf(value: JsonValue, paired: readonly PairedText[]): ItemEntry | null {
  if (value.kind !== 'object') return null
  const members = membersOf(value)
  const read = READERS.get(word(members, 'type') ?? '')
  return read === undefined ? null : read(members, paired)
}

function freezeTree<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) freezeTree(child)
  return Object.freeze(value)
}

type Read = Readonly<{ paired: readonly PairedText[]; entries: readonly ItemEntry[] | null }>

const readResidues = new WeakMap<JsonValue, Read>()

const samePaired = (left: readonly PairedText[], right: readonly PairedText[]): boolean =>
  left.length === right.length &&
  left.every((item, at) => item.id === right[at]?.id && item.text === right[at].text)

/** The output items a residue and its paired thinking make, or null when it is not one this engine sealed. A history carries the same frozen residues from request to request, so each is read once. */
export function readItems(
  payload: JsonValue,
  paired: readonly PairedText[],
): readonly ItemEntry[] | null {
  const kept = readResidues.get(payload)
  if (kept !== undefined && samePaired(kept.paired, paired)) return kept.entries
  const made = readItemsOnce(payload, paired)
  const entries = made === null ? null : freezeTree(made)
  readResidues.set(payload, { paired, entries })
  return entries
}

function readItemsOnce(payload: JsonValue, paired: readonly PairedText[]): ItemEntry[] | null {
  if (payload.kind !== 'array' || payload.items.length === 0) return null
  const entries: ItemEntry[] = []
  for (const item of payload.items) {
    const entry = entryOf(item, paired)
    if (entry === null) return null
    entries.push(entry)
  }
  return entries
}
