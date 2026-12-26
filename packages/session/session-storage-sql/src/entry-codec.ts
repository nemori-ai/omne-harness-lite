import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import type { HistoryEntry } from '@omne-harness/session-contract'
import type { JsonValue as JsonTree } from '@omne-harness/json-text'
import type { JsonValue } from '@omne-harness/sql-contract'
import { decodeValue, plainOf, stringifyEncodedValue } from './codec.ts'

const BODY = 'body'
const PAYLOAD = 'payload'

export class StoredEntryMalformed extends Error {
  override readonly name = 'StoredEntryMalformed'
}

const UNBOUNDED: JsonLimits = {
  maxBytes: Number.MAX_SAFE_INTEGER,
  maxDepth: Number.MAX_SAFE_INTEGER,
  maxItems: Number.MAX_SAFE_INTEGER,
  maxMembers: Number.MAX_SAFE_INTEGER,
  maxStringLength: Number.MAX_SAFE_INTEGER,
  maxNumberLength: Number.MAX_SAFE_INTEGER,
}

const JSON_NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/

function malformedTree(what: string): TypeError {
  return new TypeError(`the payload is not a json-text tree: ${what}`)
}

function writeTreeNode(node: unknown): string {
  if (typeof node !== 'object' || node === null) throw malformedTree('a node is not an object')
  const tree = node as Record<string, unknown>
  switch (tree['kind']) {
    case 'null':
      return 'null'
    case 'boolean': {
      const value = tree['value']
      if (typeof value !== 'boolean') malformedTreeAndThrow('a boolean value has the wrong type')
      return value ? 'true' : 'false'
    }
    case 'string': {
      const value = tree['value']
      if (typeof value !== 'string') malformedTreeAndThrow('a string value has the wrong type')
      return JSON.stringify(value)
    }
    case 'number': {
      const lexeme = tree['lexeme']
      if (typeof lexeme !== 'string') malformedTreeAndThrow('a number lexeme is not text')
      if (!JSON_NUMBER.test(lexeme)) malformedTreeAndThrow('a number lexeme is not a JSON number')
      return lexeme
    }
    case 'array': {
      const items = tree['items']
      if (!Array.isArray(items)) malformedTreeAndThrow('items is not a list')
      let out = '['
      for (let index = 0; index < items.length; index += 1) {
        if (index > 0) out += ','
        out += writeTreeNode(items[index])
      }
      return `${out}]`
    }
    case 'object': {
      const entries = tree['entries']
      if (!Array.isArray(entries)) malformedTreeAndThrow('entries is not a list')
      const seen = new Set<string>()
      let out = '{'
      for (let index = 0; index < entries.length; index += 1) {
        const entry: unknown = entries[index]
        if (typeof entry !== 'object' || entry === null)
          malformedTreeAndThrow('an entry is not an object')
        const { key, value } = entry as { key?: unknown; value?: unknown }
        if (typeof key !== 'string') malformedTreeAndThrow('an entry key is not text')
        if (seen.has(key)) malformedTreeAndThrow(`the key ${JSON.stringify(key)} repeats`)
        seen.add(key)
        if (index > 0) out += ','
        out += `${JSON.stringify(key)}:${writeTreeNode(value)}`
      }
      return `${out}}`
    }
    default:
      throw malformedTree('a node has no known kind')
  }
}

function malformedTreeAndThrow(what: string): never {
  throw malformedTree(what)
}

function payloadText(payload: unknown): string {
  const written = writeTreeNode(payload)
  return written.includes('\ud800') ? writeJsonText(payload as JsonTree) : written
}

export function writeEntryText(entry: HistoryEntry): string {
  let out = '{'
  let first = true
  let body = false
  for (const [key, member] of Object.entries(entry)) {
    if (member === undefined) continue
    if (key === BODY) throw new TypeError(`an entry member named ${BODY} is reserved`)
    if (!first) out += ','
    first = false
    if (key === PAYLOAD) {
      out += `"${BODY}":${payloadText(member)}`
      body = true
    } else {
      out += `${JSON.stringify(key)}:${stringifyEncodedValue(member)}`
    }
  }
  if (!body) throw new TypeError('an entry without a payload')
  return `${out}}`
}

export function treeOf(value: unknown): JsonTree {
  if (value === null) return { kind: 'null' }
  switch (typeof value) {
    case 'string':
      return { kind: 'string', value }
    case 'boolean':
      return { kind: 'boolean', value }
    case 'number':
      return { kind: 'number', lexeme: String(value) }
  }
  if (Array.isArray(value)) {
    const items: JsonTree[] = []
    for (let index = 0; index < value.length; index += 1) items.push(treeOf(value[index]))
    return { kind: 'array', items }
  }
  const object = value as Record<string, unknown>
  const keys = Object.keys(object)
  const entries: { key: string; value: JsonTree }[] = []
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index]!
    entries.push({ key, value: treeOf(object[key]) })
  }
  return { kind: 'object', entries }
}

function readFastRaw(text: string): Record<string, unknown> | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  if (JSON.stringify(parsed) !== text) return undefined
  return parsed as Record<string, unknown>
}

function readFast(text: string): Record<string, unknown> | undefined {
  const members = readFastRaw(text)
  if (members === undefined) return undefined
  if (Object.hasOwn(members, BODY)) members[BODY] = treeOf(members[BODY])
  return members
}

function readExact(text: string, where: string): Record<string, unknown> {
  const read = readJsonText(text, UNBOUNDED)
  if (read.kind !== 'ok')
    throw new StoredEntryMalformed(`${where}: the text is not strict JSON (${read.kind})`)
  if (read.value.kind !== 'object')
    throw new StoredEntryMalformed(`${where}: the text is not a JSON object`)
  const members: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const { key, value } of read.value.entries)
    members[key] = key === BODY ? value : plainOf(value)
  return members
}

export function readEntryTexts(texts: unknown): HistoryEntry[] {
  if (!Array.isArray(texts))
    throw new StoredEntryMalformed('session.history: the page has no entry list')
  return texts.map(item => {
    if (typeof item !== 'string')
      throw new StoredEntryMalformed('session.history: an entry is not a text')
    return readEntryText(item)
  })
}

export function readEntryText(text: string, where = 'sl_entry'): HistoryEntry {
  if (text.isWellFormed() === false)
    throw new StoredEntryMalformed(`${where}: the text has a lone surrogate`)
  const members = readFast(text) ?? readExact(text, where)
  return buildEntry(members, where)
}

export function readEntryWithPlainPayload(
  text: string,
  where = 'sl_entry',
): Readonly<{ entry: HistoryEntry; data: Record<string, unknown> }> {
  if (text.isWellFormed() === false)
    throw new StoredEntryMalformed(`${where}: the text has a lone surrogate`)
  const fast = readFastRaw(text)
  if (fast !== undefined) {
    const rawBody = Object.hasOwn(fast, BODY) ? fast[BODY] : undefined
    if (Object.hasOwn(fast, BODY)) fast[BODY] = treeOf(rawBody)
    const entry = buildEntry(fast, where)
    const data =
      typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : {}
    return { entry, data }
  }
  const exact = readExact(text, where)
  const entry = buildEntry(exact, where)
  return { entry, data: (plainOf(entry.payload) ?? {}) as Record<string, unknown> }
}

export function readEntrySchemaOnly(text: string): JsonValue | null {
  if (text.isWellFormed() === false) return null
  const fast = readFastRaw(text)
  if (fast !== undefined && Object.hasOwn(fast, BODY) && !Object.hasOwn(fast, PAYLOAD)) {
    return Object.hasOwn(fast, 'schema')
      ? (decodeValue(fast['schema'] as JsonValue) as JsonValue)
      : null
  }
  return readEntryText(text).schema as unknown as JsonValue
}

function buildEntry(members: Record<string, unknown>, where: string): HistoryEntry {
  if (!Object.hasOwn(members, BODY))
    throw new StoredEntryMalformed(
      Object.hasOwn(members, PAYLOAD)
        ? `${where}: the row is in the retired value-tree encoding (payload as a tree); this store predates the plain-payload codec`
        : `${where}: the row has no ${BODY}`,
    )
  if (Object.hasOwn(members, PAYLOAD))
    throw new StoredEntryMalformed(`${where}: the row has both ${BODY} and ${PAYLOAD}`)
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(members)) {
    if (key === '__proto__')
      throw new StoredEntryMalformed(`${where}: the row has a member __proto__`)
    out[key === BODY ? PAYLOAD : key] =
      key === BODY ? members[key] : decodeValue(members[key] as JsonValue)
  }
  return out as HistoryEntry
}
