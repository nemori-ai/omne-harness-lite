import {
  readJsonText,
  type JsonBudgetName,
  type JsonLimits,
  type JsonRead,
} from '@omne-harness/json-text'
import {
  close,
  createSchemaProvider,
  defineSchema,
  jsonSchemaDefinition,
  validate,
  zodDefinition,
  type SchemaBudget,
  type SchemaIssue,
  type SchemaProvider,
  type SchemaVerdict,
} from '@omne-harness/schema-provider'
import { z } from 'zod'

export const adoptionShape = z.strictObject({
  owner: z.string(),
  name: z.string(),
  revision: z.string(),
  digest: z.string(),
})

const DECLARATION_BYTES = 100_000

// A text of N bytes holds at most N / 2 values: the bytes bound the count, which has no bound of its own.
export const DECLARATION_LIMITS: JsonLimits = {
  maxBytes: DECLARATION_BYTES,
  maxDepth: 20,
  maxItems: DECLARATION_BYTES / 2,
  maxMembers: 80,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}

/** The bounds of data a run hands on: an object a loop hands a point, an output a member gives back. */
export const RUNTIME_DATA_LIMITS: JsonLimits = {
  maxDepth: 64,
  maxMembers: 10_000,
  maxItems: 1_000_000,
  maxStringLength: 10_000_000,
  maxNumberLength: 100,
  maxBytes: 50_000_000,
}

const budget: SchemaBudget = {
  maxSnapshots: 4,
  maxConstructDepth: 40,
  maxConstructNodes: 400,
  failureBackoffMs: 0,
  maxAttempts: 1,
}

export type Checked<T> =
  | { readonly kind: 'valid'; readonly value: T }
  | { readonly kind: 'invalid'; readonly issues: readonly [SchemaIssue, ...SchemaIssue[]] }
  | {
      readonly kind: 'local-refusal'
      readonly reason: 'executable' | 'malformed' | 'checker-failed' | 'over-limit'
      /** On `over-limit`: which bound, and what it is. */
      readonly detail?: string
    }

type Plain =
  | { readonly ok: true; readonly value: unknown }
  | {
      readonly ok: false
      readonly reason: 'executable' | 'malformed' | 'over-limit'
      readonly index: number
      readonly detail?: string
    }

const BOUND: Readonly<Record<JsonBudgetName, (limits: JsonLimits) => string>> = {
  bytes: limits => `more than ${String(limits.maxBytes)} bytes`,
  depth: limits => `nested deeper than ${String(limits.maxDepth)} levels`,
  items: limits => `more than ${String(limits.maxItems)} values`,
  members: limits => `an object of more than ${String(limits.maxMembers)} members`,
  string: limits => `a text of more than ${String(limits.maxStringLength)} characters`,
  number: limits => `a number of more than ${String(limits.maxNumberLength)} characters`,
}

/** The bound a JSON text or value went over, with what it is: "more than 100000 bytes". */
export function boundText(name: JsonBudgetName, limits: JsonLimits): string {
  return BOUND[name](limits)
}

function over(name: JsonBudgetName, limits: JsonLimits, index: number): Plain {
  return { ok: false, reason: 'over-limit', index, detail: boundText(name, limits) }
}

type Walk = {
  ancestors: Set<object>
  nodes: number
  readonly limits: JsonLimits
}

function refuse(reason: 'executable' | 'malformed', index: number): Plain {
  return { ok: false, reason, index }
}

function plainText(value: unknown, walk: Walk, index: number): Plain | undefined {
  if (typeof value === 'string') {
    if (value.length > walk.limits.maxStringLength) return over('string', walk.limits, index)
    return { ok: true, value }
  }
  if (typeof value !== 'number') return undefined
  if (!Number.isFinite(value)) return refuse('malformed', index)
  if (JSON.stringify(value).length > walk.limits.maxNumberLength)
    return over('number', walk.limits, index)
  return { ok: true, value }
}

function opensTooDeep(value: unknown, walk: Walk, depth: number): boolean {
  return typeof value === 'object' && value !== null && depth + 1 > walk.limits.maxDepth
}

function plainJson(value: unknown, walk: Walk, depth: number, index: number): Plain {
  if (opensTooDeep(value, walk, depth)) return over('depth', walk.limits, index)
  walk.nodes += 1
  if (walk.nodes > walk.limits.maxItems) return over('items', walk.limits, 0)
  if (value === null || typeof value === 'boolean') return { ok: true, value }
  const text = plainText(value, walk, index)
  if (text !== undefined) return text
  if (typeof value === 'function') return refuse('executable', index)
  if (typeof value !== 'object') return refuse('malformed', index)
  return copyContainer(value, walk, depth, index)
}

function copyContainer(value: object, walk: Walk, depth: number, index: number): Plain {
  if (walk.ancestors.has(value)) return refuse('malformed', index)
  walk.ancestors.add(value)
  try {
    if (Array.isArray(value)) return copyArray(value, walk, depth, index)
    return copyObject(value, walk, depth, index)
  } catch {
    return refuse('malformed', index)
  } finally {
    walk.ancestors.delete(value)
  }
}

function copyArray(value: unknown[], walk: Walk, depth: number, index: number): Plain {
  if (Object.getPrototypeOf(value) !== Array.prototype)
    return { ok: false, reason: 'malformed', index }
  const copy: unknown[] = []
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'length') continue
    if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length) {
      return ownKeyRefusal(value, key, index)
    }
  }
  for (let itemIndex = 0; itemIndex < value.length; itemIndex += 1) {
    const child = readOwn(value, String(itemIndex), index)
    if (!child.ok) return { ...child, index: depth === 0 ? itemIndex : index }
    const nested = plainJson(child.value, walk, depth + 1, depth === 0 ? itemIndex : index)
    if (!nested.ok) return nested
    copy.push(nested.value)
  }
  return { ok: true, value: copy }
}

function copyObject(value: object, walk: Walk, depth: number, index: number): Plain {
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null)
    return { ok: false, reason: 'malformed', index }
  const keys = Reflect.ownKeys(value)
  if (keys.length > walk.limits.maxMembers) return over('members', walk.limits, index)
  const copy = Object.create(null) as Record<string, unknown>
  for (const key of keys) {
    if (typeof key !== 'string') return ownKeyRefusal(value, key, index)
    const child = readOwn(value, key, index)
    if (!child.ok) return child
    const nested = plainJson(child.value, walk, depth + 1, index)
    if (!nested.ok) return nested
    Object.defineProperty(copy, key, {
      value: nested.value,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return { ok: true, value: copy }
}

function ownKeyRefusal(value: object, key: string | symbol, index: number): Plain {
  const description = Object.getOwnPropertyDescriptor(value, key)
  if (
    description !== undefined &&
    (typeof description.value === 'function' || typeof description.get === 'function')
  ) {
    return { ok: false, reason: 'executable', index }
  }
  return { ok: false, reason: 'malformed', index }
}

function readOwn(value: object, key: string, index: number): Plain {
  const description = Object.getOwnPropertyDescriptor(value, key)
  if (description === undefined) return { ok: false, reason: 'malformed', index }
  if (typeof description.get === 'function' || typeof description.set === 'function') {
    return { ok: false, reason: 'executable', index }
  }
  return { ok: true, value: description.value }
}

function settle<T>(verdict: SchemaVerdict<T>): Checked<T> {
  switch (verdict.kind) {
    case 'valid':
      return { kind: 'valid', value: verdict.value }
    case 'invalid':
      return { kind: 'invalid', issues: verdict.issues }
    case 'unreadable':
      return { kind: 'local-refusal', reason: 'malformed' }
    case 'refused':
    case 'unavailable':
    case 'cancelled':
      return { kind: 'local-refusal', reason: 'checker-failed' }
    default: {
      const unreachable: never = verdict
      return unreachable
    }
  }
}

function readPlainDocument(value: unknown, limits: JsonLimits): JsonRead | undefined {
  const encoded = JSON.stringify(value)
  if (typeof encoded !== 'string') return undefined
  return readJsonText(encoded, limits)
}

type LocalRefusal = Extract<Checked<never>, { kind: 'local-refusal' }>

function notPlain(plain: Extract<Plain, { ok: false }>): LocalRefusal {
  return plain.detail === undefined
    ? { kind: 'local-refusal', reason: plain.reason }
    : { kind: 'local-refusal', reason: plain.reason, detail: plain.detail }
}

function unread(read: JsonRead | undefined, limits: JsonLimits): LocalRefusal {
  return read?.kind === 'budget'
    ? { kind: 'local-refusal', reason: 'over-limit', detail: boundText(read.name, limits) }
    : { kind: 'local-refusal', reason: 'malformed' }
}

/** Why the JSON text of a plain value does not read within the limits; undefined when it does. */
export function textRefusal(
  value: unknown,
  limits: JsonLimits = DECLARATION_LIMITS,
): { readonly reason: 'malformed' | 'over-limit'; readonly detail?: string } | undefined {
  const read = readPlainDocument(value, limits)
  if (read?.kind === 'ok') return undefined
  return read?.kind === 'budget'
    ? { reason: 'over-limit', detail: boundText(read.name, limits) }
    : { reason: 'malformed' }
}

async function validatePlain<T>(
  provider: SchemaProvider,
  id: string,
  schema: z.ZodType<T>,
  plain: unknown,
): Promise<Checked<T>> {
  const read = readPlainDocument(plain, DECLARATION_LIMITS)
  if (read === undefined || read.kind !== 'ok') return unread(read, DECLARATION_LIMITS)
  const ref = defineSchema({
    id,
    load: async () =>
      zodDefinition({
        revision: '1',
        numbers: 'exact-or-reject',
        schema,
      }),
  })
  return settle(await validate<T>(provider, ref, read))
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function openCheckDomain(): SchemaProvider {
  return createSchemaProvider(budget)
}

export function closeCheckDomain(provider: SchemaProvider): void {
  close(provider)
}

export function copyPlain(value: unknown, limits: JsonLimits = DECLARATION_LIMITS): Plain {
  return plainJson(value, { ancestors: new Set(), nodes: 0, limits }, 0, 0)
}

export async function checkJson<T>(
  id: string,
  schema: z.ZodType<T>,
  value: unknown,
  domain?: SchemaProvider,
): Promise<Checked<T>> {
  const plain = copyPlain(value)
  if (!plain.ok) return notPlain(plain)
  if (domain !== undefined) return validatePlain(domain, id, schema, plain.value)
  const owned = openCheckDomain()
  try {
    return await validatePlain(owned, id, schema, plain.value)
  } finally {
    closeCheckDomain(owned)
  }
}

/** The value checked against a JSON Schema document in a domain of its own. */
export async function checkJsonSchema(
  id: string,
  document: Readonly<Record<string, unknown>>,
  value: unknown,
  limits: JsonLimits = DECLARATION_LIMITS,
): Promise<Checked<unknown>> {
  const plain = copyPlain(value, limits)
  if (!plain.ok) return notPlain(plain)
  const read = readPlainDocument(plain.value, limits)
  if (read === undefined || read.kind !== 'ok') return unread(read, limits)
  const ref = defineSchema({
    id,
    load: async () => jsonSchemaDefinition<unknown>({ document, numbers: 'exact-or-reject' }),
  })
  const owned = openCheckDomain()
  try {
    return settle(await validate<unknown>(owned, ref, read))
  } finally {
    closeCheckDomain(owned)
  }
}
