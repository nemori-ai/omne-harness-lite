import type { JsonEntry, JsonValue as JsonTree } from '@omne-harness/json-text'
import type { JsonValue } from '@omne-harness/sql-contract'
import { decodeRecord, encodeRecord, encodeValue, isRecord } from './codec.ts'
import { treeOf } from './entry-codec.ts'

// A tree is written as the JSON it stands for, under TREE; so is, inside one, an object that spells a tree itself.
// NUMBER holds a lexeme JavaScript writes otherwise, ENTRIES an object whose keys it would reorder, merge or drop.
const TREE = '$tree'
const NUMBER = '$number'
const ENTRIES = '$entries'
const LITERAL = '$literal'
const REORDERED = /^(?:0|[1-9][0-9]*)$/u

type Json = Readonly<{ readonly [key: string]: JsonValue }>

const isMark = (key: string): boolean => key === TREE || key === NUMBER || key === ENTRIES

const onlyKey = (value: Json): string | null => {
  const keys = Object.keys(value)
  return keys.length === 1 ? keys[0]! : null
}

type Held = Exclude<JsonTree['kind'], 'null'>

const MEMBER: Readonly<Record<Held, string>> = {
  boolean: 'value',
  string: 'value',
  number: 'lexeme',
  array: 'items',
  object: 'entries',
}
const HOLDS: Readonly<Record<Held, (value: unknown) => boolean>> = {
  boolean: value => typeof value === 'boolean',
  string: value => typeof value === 'string',
  number: value => typeof value === 'string',
  array: value => Array.isArray(value) && value.every(isTree),
  object: value => Array.isArray(value) && value.every(isEntry),
}
const SPELLED: Readonly<Record<Held, (value: JsonTree) => JsonTree | undefined>> = {
  boolean: value => (value.kind === 'boolean' ? value : undefined),
  string: value => (value.kind === 'string' ? value : undefined),
  number: value => (value.kind === 'string' ? { kind: 'number', lexeme: value.value } : undefined),
  array: value => {
    const items = value.kind === 'array' ? allOf(value.items, spelled) : undefined
    return items && { kind: 'array', items }
  },
  object: value => {
    const entries = value.kind === 'array' ? allOf(value.items, spelledEntry) : undefined
    return entries && { kind: 'object', entries }
  },
}

const isHeld = (kind: unknown): kind is Held =>
  typeof kind === 'string' && Object.hasOwn(MEMBER, kind)

function allOf<T>(
  trees: readonly JsonTree[],
  read: (tree: JsonTree) => T | undefined,
): readonly T[] | undefined {
  const out = trees.map(tree => read(tree))
  return out.includes(undefined) ? undefined : (out as T[])
}

function isTree(value: unknown): value is JsonTree {
  if (!isRecord(value)) return false
  const { kind } = value
  const size = Object.keys(value).length
  if (!isHeld(kind)) return kind === 'null' && size === 1
  return size === 2 && HOLDS[kind](value[MEMBER[kind]])
}

const isEntry = (value: unknown): value is JsonEntry =>
  isRecord(value) &&
  Object.keys(value).length === 2 &&
  typeof value['key'] === 'string' &&
  isTree(value['value'])

function spelledBy(entries: readonly JsonEntry[]): JsonTree | undefined {
  const [first, second] = entries
  if (first?.key !== 'kind' || first.value.kind !== 'string') return undefined
  const kind = first.value.value
  if (!isHeld(kind)) return kind === 'null' && entries.length === 1 ? { kind } : undefined
  return entries.length === 2 && second?.key === MEMBER[kind]
    ? SPELLED[kind](second.value)
    : undefined
}

const spelled = (tree: JsonTree): JsonTree | undefined =>
  tree.kind === 'object' ? spelledBy(tree.entries) : undefined

function spelledEntry(tree: JsonTree): JsonEntry | undefined {
  if (tree.kind !== 'object' || tree.entries.length !== 2) return undefined
  const [key, value] = tree.entries as readonly [JsonEntry, JsonEntry]
  if (key.key !== 'key' || key.value.kind !== 'string' || value.key !== 'value') return undefined
  const held = spelled(value.value)
  return held === undefined ? undefined : { key: key.value.value, value: held }
}

function plainKeys(entries: readonly JsonEntry[]): boolean {
  if (entries.length === 1 && isMark(entries[0]!.key)) return false
  return (
    entries.every(({ key }) => key !== '__proto__' && !REORDERED.test(key)) &&
    new Set(entries.map(({ key }) => key)).size === entries.length
  )
}

function packedNumber(lexeme: string): JsonValue {
  const value = Number(lexeme)
  return String(value) === lexeme && Number.isFinite(value) ? value : { [NUMBER]: lexeme }
}

function packed(tree: JsonTree): JsonValue {
  switch (tree.kind) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return tree.value
    case 'number':
      return packedNumber(tree.lexeme)
    case 'array':
      return tree.items.map(item => packed(item))
    case 'object': {
      const inner = spelledBy(tree.entries)
      if (inner !== undefined) return { [TREE]: packed(inner) }
      if (!plainKeys(tree.entries))
        return { [ENTRIES]: tree.entries.map(({ key, value }) => [key, packed(value)]) }
      const out: Record<string, JsonValue> = {}
      for (const { key, value } of tree.entries) out[key] = packed(value)
      return out
    }
  }
}

function unpacked(value: JsonValue): JsonTree {
  if (value === null) return { kind: 'null' }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(item => unpacked(item)) }
  if (typeof value !== 'object') return treeOf(value)
  const object = value as Json
  switch (onlyKey(object)) {
    case TREE:
      return treeOf(unpacked(object[TREE]!))
    case NUMBER:
      return { kind: 'number', lexeme: String(object[NUMBER]) }
    case ENTRIES:
      return {
        kind: 'object',
        entries: (object[ENTRIES] as readonly (readonly [string, JsonValue])[]).map(
          ([key, held]) => ({ key, value: unpacked(held) }),
        ),
      }
    default:
      return {
        kind: 'object',
        entries: Object.keys(object).map(key => ({ key, value: unpacked(object[key]!) })),
      }
  }
}

/** `encodeValue`, with each json-text tree written as the JSON it stands for. */
export function encodeCompact(value: unknown): JsonValue {
  if (Array.isArray(value)) return value.map(item => encodeCompact(item))
  if (!isRecord(value)) return encodeValue(value)
  if (isTree(value)) return { [TREE]: packed(value) }
  const out = encodeRecord(value, encodeCompact)
  const only = onlyKey(out)
  return only === TREE || only === LITERAL ? { [LITERAL]: out } : out
}

export function decodeCompact(value: JsonValue): unknown {
  if (Array.isArray(value)) return value.map(item => decodeCompact(item))
  if (!isRecord(value)) return value
  switch (onlyKey(value as Json)) {
    case TREE:
      return unpacked(value[TREE] as JsonValue)
    case LITERAL:
      return decodeRecord(value[LITERAL] as Json, decodeCompact)
    default:
      return decodeRecord(value, decodeCompact)
  }
}
