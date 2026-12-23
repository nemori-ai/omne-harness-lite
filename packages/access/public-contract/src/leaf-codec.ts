import {
  judgeJsonValue,
  readJsonText,
  type JsonLimits,
  type JsonValue,
} from '@omne-harness/json-text'
import {
  accountCodec,
  organizationCodec,
  loginStateCodec,
  tenantCodec,
  type IdentityTextCodec,
} from '@omne-harness/legal-identity'
import { encodeInstant, parseInstant, type Instant } from '@omne-harness/utc-instant'
import type { LeafKind, Rule } from './rule.ts'
import { knownAt, livesAt } from './revision.ts'

export type Fields = Readonly<Record<string, unknown>>
export type Converted = { readonly local: unknown; readonly wire: JsonValue }
export type Refused = {
  readonly refused: true
  readonly at: readonly (string | number)[]
  readonly given: unknown
  readonly allows: string
}
export type Conversion = Converted | Refused
export const isRefused = (outcome: Conversion): outcome is Refused => 'refused' in outcome
const refuse = (
  given: unknown,
  allows: string,
  at: readonly (string | number)[] = [],
): Refused => ({
  refused: true,
  at,
  given,
  allows,
})
const under = (key: string | number, refused: Refused): Refused => ({
  ...refused,
  at: [key, ...refused.at],
})
export type Direction = 'encode' | 'decode'
type Leaf = (input: unknown, direction: Direction, limits: JsonLimits) => Converted | undefined
type TreeKind = 'parameters' | 'json' | 'user-message'

export function fields(value: unknown): Fields | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  try {
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== null && prototype !== Object.prototype) return undefined
    const result: Record<string, unknown> = Object.create(null)
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') return undefined
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor))
        return undefined
      result[key] = descriptor.value
    }
    return result
  } catch {
    return undefined
  }
}

function list(value: unknown): readonly unknown[] | undefined {
  try {
    if (!Array.isArray(value)) return undefined
    const length = Object.getOwnPropertyDescriptor(value, 'length')?.value
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) return undefined
    const keys = Reflect.ownKeys(value)
    if (keys.length !== length + 1) return undefined
    const result: unknown[] = []
    for (let i = 0; i < length; i++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(i))
      if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor))
        return undefined
      result.push(descriptor.value)
    }
    return result
  } catch {
    return undefined
  }
}

export function exact(
  value: Fields,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  return (
    required.every(key => Object.hasOwn(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key))
  )
}

export function objectWire(
  value: JsonValue | undefined,
): Readonly<Record<string, JsonValue>> | undefined {
  return value?.kind === 'object'
    ? Object.fromEntries(value.entries.map(entry => [entry.key, entry.value]))
    : undefined
}
export function textWire(value: JsonValue | undefined): string | undefined {
  return value?.kind === 'string' ? value.value : undefined
}
export function stringWire(value: string): JsonValue {
  return { kind: 'string', value }
}
export function wireObject(value: Readonly<Record<string, JsonValue>>): JsonValue {
  return { kind: 'object', entries: Object.entries(value).map(([key, value]) => ({ key, value })) }
}

function identity<T>(
  codec: IdentityTextCodec<T>,
  input: unknown,
  direction: Direction,
): Converted | undefined {
  if (direction === 'decode') {
    if (typeof input !== 'string') return undefined
    const parsed = codec.parse(input)
    return parsed.ok ? { local: parsed.value, wire: stringWire(input) } : undefined
  }
  const encoded = codec.encode(input as T)
  return encoded.ok ? { local: input, wire: stringWire(encoded.value) } : undefined
}

/** A calendar day without a time or a zone, `YYYY-MM-DD` in the proleptic Gregorian calendar. */
function isPlainDate(value: string): boolean {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (parts === null) return false
  const [year, month, dayOfMonth] = [Number(parts[1]), Number(parts[2]), Number(parts[3])]
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, dayOfMonth)
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === dayOfMonth
}

function instant(input: unknown, direction: Direction): Converted | undefined {
  if (direction === 'decode') {
    if (typeof input !== 'string') return undefined
    const parsed = parseInstant(input)
    return parsed.ok ? { local: parsed.value, wire: stringWire(input) } : undefined
  }
  try {
    return { local: input, wire: stringWire(encodeInstant(input as Instant)) }
  } catch (error) {
    if (error instanceof TypeError) return undefined
    throw error
  }
}

function tenantText(text: string, limits: JsonLimits): boolean {
  if (!text.isWellFormed()) return false
  const parsed = readJsonText(text, { ...limits, maxDepth: 1, maxItems: 3, maxMembers: 2 })
  if (parsed.kind !== 'ok') return false
  const data = objectWire(parsed.value)
  return (
    data !== undefined &&
    exact(data, ['organization', 'account']) &&
    textWire(data.organization) !== undefined &&
    textWire(data.account) !== undefined
  )
}

const TREE_KEYS: Readonly<Record<JsonValue['kind'], readonly string[]>> = {
  null: ['kind'],
  boolean: ['kind', 'value'],
  string: ['kind', 'value'],
  number: ['kind', 'lexeme'],
  array: ['kind', 'items'],
  object: ['kind', 'entries'],
}
const JSON_NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/
type TreeVisit =
  | { readonly action: 'visit'; readonly value: unknown; readonly place: (tree: JsonValue) => void }
  | { readonly action: 'leave'; readonly node: object }

function judgeTree(input: unknown, maxItems: number): JsonValue | undefined {
  if (!Number.isSafeInteger(maxItems) || maxItems < 1)
    throw new TypeError(
      'limits.maxVisits must be an integer from 1 through Number.MAX_SAFE_INTEGER',
    )
  const maxObjects = Math.min(Number.MAX_SAFE_INTEGER, maxItems * 4 + 1)
  let root: JsonValue = { kind: 'null' }
  const pending: TreeVisit[] = [
    {
      action: 'visit',
      value: input,
      place: tree => {
        root = tree
      },
    },
  ]
  const ancestors = new Set<object>()
  const built: object[] = []
  let visits = 0
  let queued = 1
  let objects = 0
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next.action === 'leave') {
      ancestors.delete(next.node)
      continue
    }
    queued -= 1
    visits += 1
    const value = next.value
    if (typeof value !== 'object' || value === null) return undefined
    if (++objects > maxObjects) return undefined
    const data = fields(value) as Record<string, unknown> | undefined
    if (data === undefined) return undefined
    const rawKind = Object.hasOwn(data, 'kind') ? data.kind : undefined
    if (typeof rawKind !== 'string' || !Object.hasOwn(TREE_KEYS, rawKind)) return undefined
    const kind = rawKind as JsonValue['kind']
    if (Object.keys(data).some(key => !TREE_KEYS[kind].includes(key))) return undefined
    switch (kind) {
      case 'null':
        next.place(Object.freeze({ kind: 'null' }))
        break
      case 'boolean':
      case 'string':
      case 'number': {
        const name = kind === 'number' ? 'lexeme' : 'value'
        if (!Object.hasOwn(data, name)) return undefined
        const field = data[name]
        if (kind === 'boolean') {
          if (typeof field !== 'boolean') return undefined
          next.place(Object.freeze({ kind, value: field }))
        } else if (kind === 'string') {
          if (typeof field !== 'string') return undefined
          next.place(Object.freeze({ kind, value: field }))
        } else {
          if (typeof field !== 'string' || !JSON_NUMBER.test(field)) return undefined
          next.place(Object.freeze({ kind, lexeme: field }))
        }
        break
      }
      case 'array': {
        if (ancestors.has(value)) return undefined
        if (!Object.hasOwn(data, 'items') || ++objects > maxObjects) return undefined
        const items = list(data.items)
        if (items === undefined) return undefined
        if (items.length > maxItems - visits - queued) return undefined
        const values: JsonValue[] = items.map(() => ({ kind: 'null' }))
        queued += items.length
        ancestors.add(value)
        pending.push({ action: 'leave', node: value })
        for (let index = items.length - 1; index >= 0; index -= 1) {
          pending.push({
            action: 'visit',
            value: items[index],
            place: tree => {
              values[index] = tree
            },
          })
        }
        const tree: JsonValue = { kind: 'array', items: values }
        built.push(values, tree)
        next.place(tree)
        break
      }
      case 'object': {
        if (ancestors.has(value)) return undefined
        if (!Object.hasOwn(data, 'entries') || ++objects > maxObjects) return undefined
        const listed = list(data.entries)
        if (listed === undefined) return undefined
        if (listed.length > maxItems - visits - queued) return undefined
        const entries: { key: string; value: JsonValue }[] = []
        const raw: unknown[] = []
        const keys = new Set<string>()
        for (const element of listed) {
          if (typeof element !== 'object' || element === null) return undefined
          if (++objects > maxObjects) return undefined
          const entry = fields(element) as Record<string, unknown> | undefined
          if (entry === undefined) return undefined
          if (Object.keys(entry).some(key => key !== 'key' && key !== 'value')) return undefined
          if (
            !Object.hasOwn(entry, 'key') ||
            !Object.hasOwn(entry, 'value') ||
            typeof entry.key !== 'string'
          )
            return undefined
          if (keys.has(entry.key)) return undefined
          keys.add(entry.key)
          const placed: { key: string; value: JsonValue } = {
            key: entry.key,
            value: { kind: 'null' },
          }
          entries.push(placed)
          raw.push(entry.value)
          built.push(placed)
        }
        queued += entries.length
        ancestors.add(value)
        pending.push({ action: 'leave', node: value })
        for (let index = entries.length - 1; index >= 0; index -= 1) {
          const entry = entries[index]
          if (entry === undefined) continue
          pending.push({
            action: 'visit',
            value: raw[index],
            place: tree => {
              entry.value = tree
            },
          })
        }
        const tree: JsonValue = { kind: 'object', entries }
        built.push(entries, tree)
        next.place(tree)
        break
      }
    }
  }
  for (const object of built) Object.freeze(object)
  return root
}

export function nodeOf(input: unknown): JsonValue | undefined {
  return input as JsonValue | undefined
}

function primitive(input: unknown, direction: Direction): unknown {
  if (direction === 'encode') return input
  const node = nodeOf(input)
  return node?.kind === 'string' || node?.kind === 'boolean' ? node.value : undefined
}

function tenant(input: unknown, direction: Direction, limits: JsonLimits): Converted | undefined {
  const converted = identity(tenantCodec, input, direction)
  return converted?.wire.kind === 'string' && tenantText(converted.wire.value, limits)
    ? converted
    : undefined
}

function isUserMessage(value: JsonValue): boolean {
  return (
    value.kind === 'object' &&
    value.entries.some(
      entry =>
        entry.key === 'role' && entry.value.kind === 'string' && entry.value.value === 'user',
    )
  )
}

function treeAccepts(kind: TreeKind, value: JsonValue): boolean {
  switch (kind) {
    case 'json':
      return true
    case 'parameters':
      return value.kind === 'object'
    case 'user-message':
      return isUserMessage(value)
  }
}

function decodeTree(input: unknown, maxItems: number): JsonValue | undefined {
  const outcome = judgeJsonValue(input, { maxVisits: maxItems })
  return 'ok' in outcome ? outcome.ok : undefined
}

function tree(kind: TreeKind): Leaf {
  return (input, direction, limits) => {
    const judged =
      direction === 'encode'
        ? judgeTree(input, limits.maxItems)
        : decodeTree(input, limits.maxItems)
    return judged !== undefined && treeAccepts(kind, judged)
      ? { local: judged, wire: judged }
      : undefined
  }
}

function onPrimitive(convert: Leaf): Leaf {
  return (input, direction, limits) => convert(primitive(input, direction), direction, limits)
}

function textLeaf(accepts: (value: string) => boolean): Leaf {
  return onPrimitive(value =>
    typeof value === 'string' && accepts(value)
      ? { local: value, wire: stringWire(value) }
      : undefined,
  )
}

function identityLeaf<T>(codec: IdentityTextCodec<T>): Leaf {
  return onPrimitive((value, direction) => identity(codec, value, direction))
}

function nullLeaf(input: unknown, direction: Direction): Converted | undefined {
  const isNull = direction === 'decode' ? nodeOf(input)?.kind === 'null' : input === null
  return isNull ? { local: null, wire: { kind: 'null' } } : undefined
}

function boundedInteger(max: number, least = 1): Leaf {
  return (input, direction) => {
    const node = direction === 'decode' ? nodeOf(input) : undefined
    const value =
      direction === 'decode' ? (node?.kind === 'number' ? Number(node.lexeme) : undefined) : input
    return typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= least &&
      value <= max
      ? { local: value, wire: { kind: 'number', lexeme: String(value) } }
      : undefined
  }
}

const HITL_PAGE_LIMIT = 100
const withinPageLimit = boundedInteger(HITL_PAGE_LIMIT)

function pageLimit(
  input: unknown,
  direction: Direction,
  limits: JsonLimits,
): Converted | undefined {
  if (direction === 'decode') {
    const node = nodeOf(input)
    if (node?.kind !== 'number' || !/^[1-9][0-9]*$/.test(node.lexeme)) return undefined
  }
  return withinPageLimit(input, direction, limits)
}

const withinCount = boundedInteger(Number.MAX_SAFE_INTEGER, 0)

function count(input: unknown, direction: Direction, limits: JsonLimits): Converted | undefined {
  if (direction === 'decode') {
    const node = nodeOf(input)
    if (node?.kind !== 'number' || !/^(0|[1-9][0-9]*)$/.test(node.lexeme)) return undefined
  }
  return withinCount(input, direction, limits)
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const CHUNK = 0x8000

type FromBase64 = (text: string, options: { lastChunkHandling: 'strict' }) => Uint8Array
type Platform = Readonly<{ from: FromBase64 | undefined; to: (() => string) | undefined }>

/** The base64 of the platform, where it has one: looked up at each use, a megabyte takes it a millisecond. */
const platform = (value?: Uint8Array): Platform => ({
  from: (Uint8Array as unknown as { fromBase64?: FromBase64 }).fromBase64,
  to: (value as unknown as { toBase64?: () => string } | undefined)?.toBase64,
})

function base64Of(value: Uint8Array): string {
  const own = platform(value).to
  if (own !== undefined) return own.call(value)
  let binary = ''
  for (let start = 0; start < value.length; start += CHUNK)
    binary += String.fromCharCode(...value.subarray(start, start + CHUNK))
  return btoa(binary)
}

/** How many bytes the one canonical spelling of this length holds; none when no canonical spelling has this length. */
function sizeOf(text: string): number | undefined {
  if (text.length % 4 !== 0) return undefined
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
  return (text.length / 4) * 3 - padding
}

/** Whether the bits a padded last group does not use are clear: with them set, the text is a second spelling. */
function tailClear(text: string): boolean {
  if (!text.endsWith('=')) return true
  const two = text.endsWith('==')
  const last = ALPHABET.indexOf(text.charAt(text.length - (two ? 3 : 2)))
  return last >= 0 && (last & (two ? 0b1111 : 0b11)) === 0
}

function decoded(text: string): Uint8Array {
  const own = platform().from
  if (own !== undefined) return own.call(Uint8Array, text, { lastChunkHandling: 'strict' })
  const binary = atob(text)
  const local = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) local[index] = binary.charCodeAt(index)
  return local
}

/** The bytes of a base64 text, or none when it is not the one canonical spelling of them. A decoder that skips or forgives anything gives another size than the text says. */
function bytesOf(text: string): Uint8Array | undefined {
  const size = sizeOf(text)
  if (size === undefined || !tailClear(text)) return undefined
  try {
    const local = decoded(text)
    return local.byteLength === size ? local : undefined
  } catch {
    return undefined
  }
}

/** Bytes on the wire are base64 text; only the one canonical spelling of a value is read. */
function bytes(input: unknown, direction: Direction): Converted | undefined {
  if (direction === 'encode')
    return input instanceof Uint8Array
      ? { local: input, wire: stringWire(base64Of(input)) }
      : undefined
  const node = nodeOf(input)
  if (node?.kind !== 'string') return undefined
  const local = bytesOf(node.value)
  return local === undefined ? undefined : { local, wire: node }
}

export const LEAF_ALLOWS: { readonly [K in LeafKind]: string } = {
  'positive-integer': `a whole number from 1 to ${String(Number.MAX_SAFE_INTEGER)}`,
  count: 'a whole number from 0 up, without a leading zero',
  'page-limit': `a whole number from 1 to ${String(HITL_PAGE_LIMIT)}`,
  text: 'a text that is not empty',
  string: 'a text',
  session: 'a session id: 64 lowercase hex digits',
  'page-bytes': 'a page cursor: a positive whole number written as text',
  bytes: 'bytes as canonical base64: padded, no spare bits, no white space',
  revision: 'a revision: a whole number from 0 written as text',
  boolean: 'true or false',
  null: 'null',
  account: 'an account id',
  organization: 'an organization id',
  login: 'a login state id',
  tenant: 'a tenant: its organization and account as JSON text',
  instant: 'an instant in UTC, ISO 8601 ending in Z',
  'plain-date': 'a calendar date YYYY-MM-DD that exists',
  parameters: 'a JSON object',
  json: 'a JSON value',
  'user-message': 'a JSON object whose role is "user"',
}

const leaves: { readonly [K in LeafKind]: Leaf } = {
  'positive-integer': boundedInteger(Number.MAX_SAFE_INTEGER),
  count,
  'page-limit': pageLimit,
  text: textLeaf(value => value !== ''),
  string: textLeaf(() => true),
  session: textLeaf(value => /^[0-9a-f]{64}$/.test(value)),
  'page-bytes': textLeaf(value => /^[1-9][0-9]*$/.test(value)),
  bytes,
  revision: textLeaf(value => /^(0|[1-9][0-9]*)$/.test(value)),
  boolean: onPrimitive(value =>
    typeof value === 'boolean' ? { local: value, wire: { kind: 'boolean', value } } : undefined,
  ),
  null: nullLeaf,
  account: identityLeaf(accountCodec),
  organization: identityLeaf(organizationCodec),
  login: identityLeaf(loginStateCodec),
  tenant: onPrimitive(tenant),
  instant: onPrimitive(instant),
  'plain-date': textLeaf(isPlainDate),
  parameters: tree('parameters'),
  json: tree('json'),
  'user-message': tree('user-message'),
}

function isLeaf(rule: Rule): rule is Extract<Rule, { readonly kind: LeafKind }> {
  return Object.hasOwn(leaves, rule.kind)
}

const literalAllows = (values: readonly (string | boolean)[]): string =>
  `one of ${values.map(value => JSON.stringify(value)).join(', ')}`

export function allowsOf(rule: Rule): string {
  if (isLeaf(rule)) return LEAF_ALLOWS[rule.kind]
  switch (rule.kind) {
    case 'literal':
      return literalAllows(rule.values)
    case 'object': {
      const names = Object.keys(rule.fields)
      return names.length === 0
        ? 'an empty object'
        : `an object with the fields ${names.join(', ')}`
    }
    case 'array': {
      const least = rule.nonempty === true ? 'at least one, ' : ''
      const most = rule.max === undefined ? '' : `at most ${String(rule.max)}, `
      return `a list (${least}${most}each ${allowsOf(rule.item)})`
    }
    case 'one-of':
      return `one of: ${rule.rules.map(allowsOf).join('; or ')}`
    default: {
      const unreachable: never = rule
      return unreachable
    }
  }
}

function literal(
  rule: Extract<Rule, { kind: 'literal' }>,
  value: unknown,
  revision: number | undefined,
): Converted | undefined {
  if (!knownAt(rule, value, revision)) return undefined
  if (typeof value === 'string' && rule.values.includes(value))
    return { local: value, wire: stringWire(value) }
  if (typeof value === 'boolean' && rule.values.includes(value))
    return { local: value, wire: { kind: 'boolean', value } }
  return undefined
}

function convertObject(
  rule: Extract<Rule, { kind: 'object' }>,
  input: unknown,
  data: Fields | undefined,
  direction: Direction,
  limits: JsonLimits,
  revision: number | undefined,
): Conversion {
  const later = (key: string): boolean => !livesAt(rule.fields[key]?.since, revision)
  const unknown = (key: string): boolean =>
    !Object.hasOwn(rule.fields, key) || (direction === 'decode' && later(key))
  if (data === undefined) return refuse(input, allowsOf(rule))
  const stray = Object.keys(data).find(unknown)
  if (stray !== undefined)
    return refuse(
      data[stray],
      Object.hasOwn(rule.fields, stray)
        ? `no field "${stray}" at revision ${String(revision)}: it is there from revision ${String(rule.fields[stray]?.since)}`
        : `no field "${stray}" here: ${allowsOf(rule)}`,
      [stray],
    )
  const local: Record<string, unknown> = {}
  const wire: Record<string, JsonValue> = {}
  for (const [key, field] of Object.entries(rule.fields)) {
    if (!Object.hasOwn(data, key)) {
      if (field.optional) continue
      return refuse(undefined, `${allowsOf(field.rule)}: the field is required`, [key])
    }
    const converted = convert(field.rule, data[key], direction, limits, revision)
    if (isRefused(converted)) return under(key, converted)
    if (later(key) || !knownAt(field.rule, converted.local, revision)) continue
    local[key] = converted.local
    wire[key] = converted.wire
  }
  return { local, wire: wireObject(wire) }
}

function convertList(
  rule: Extract<Rule, { kind: 'array' }>,
  input: unknown,
  data: readonly unknown[] | undefined,
  direction: Direction,
  limits: JsonLimits,
  revision: number | undefined,
): Conversion {
  const most = Math.min(limits.maxItems, rule.max ?? limits.maxItems)
  if (data === undefined) return refuse(input, allowsOf(rule))
  if (data.length > most) return refuse(input, `a list of at most ${String(most)} items`)
  if (rule.nonempty && data.length === 0) return refuse(input, 'a list with at least one item')
  const values: Converted[] = []
  for (const [index, item] of data.entries()) {
    const converted = convert(rule.item, item, direction, limits, revision)
    if (isRefused(converted)) return under(index, converted)
    if (knownAt(rule.item, converted.local, revision)) values.push(converted)
  }
  return {
    local: values.map(value => value.local),
    wire: { kind: 'array', items: values.map(value => value.wire) },
  }
}

function firstMatch(
  rule: Extract<Rule, { kind: 'one-of' }>,
  input: unknown,
  direction: Direction,
  limits: JsonLimits,
  revision: number | undefined,
): Conversion {
  for (const option of rule.rules) {
    const converted = convert(option, input, direction, limits, revision)
    if (!isRefused(converted)) return converted
  }
  return refuse(input, allowsOf(rule))
}

function itemsOf(input: unknown, direction: Direction): readonly unknown[] | undefined {
  if (direction === 'encode') return list(input)
  const node = nodeOf(input)
  return node?.kind === 'array' ? node.items : undefined
}

export function convert(
  rule: Rule,
  input: unknown,
  direction: Direction,
  limits: JsonLimits,
  revision?: number,
): Conversion {
  if (isLeaf(rule))
    return leaves[rule.kind](input, direction, limits) ?? refuse(input, LEAF_ALLOWS[rule.kind])
  switch (rule.kind) {
    case 'literal':
      return (
        literal(rule, primitive(input, direction), direction === 'decode' ? revision : undefined) ??
        refuse(input, literalAllows(rule.values))
      )
    case 'object':
      return convertObject(
        rule,
        input,
        direction === 'decode' ? objectWire(nodeOf(input)) : fields(input),
        direction,
        limits,
        revision,
      )
    case 'array':
      return convertList(rule, input, itemsOf(input, direction), direction, limits, revision)
    case 'one-of':
      return firstMatch(rule, input, direction, limits, revision)
    default: {
      const unreachable: never = rule
      return unreachable
    }
  }
}
