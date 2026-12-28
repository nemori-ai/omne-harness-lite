import { createHash } from 'node:crypto'
import { canonicalRecordText } from '@omne-harness/canonical-json/record'
import { tenantCodec, workspaceCodec } from '@omne-harness/legal-identity'
import type { JsonValue } from '@omne-harness/sql-contract'

const TENANT = '$tenant'
const WORKSPACE = '$workspace'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Writes a member under its own name: a plain assignment to `__proto__` would change the prototype instead. */
function put(out: Record<string, unknown>, key: string, value: unknown): void {
  if (key === '__proto__')
    Object.defineProperty(out, key, { value, enumerable: true, configurable: true, writable: true })
  else out[key] = value
}

/** The members of a record, each written by `member`; an identity is written as its text. */
export function encodeRecord(
  value: Record<string, unknown>,
  member: (value: unknown) => JsonValue,
): Record<string, JsonValue> {
  if (value['name'] === 'TenantId') {
    const text = tenantCodec.encode(value as never)
    if (!text.ok) throw new TypeError('a tenant that legal-identity did not mint')
    return { [TENANT]: text.value }
  }
  if (value['name'] === 'WorkspaceId') {
    const text = workspaceCodec.encode(value as never)
    if (!text.ok) throw new TypeError('a workspace that legal-identity did not mint')
    return { [WORKSPACE]: text.value }
  }
  const out: Record<string, JsonValue> = {}
  for (const [key, held] of Object.entries(value)) {
    if (key === TENANT || key === WORKSPACE)
      throw new TypeError(`the member name ${key} is reserved`)
    if (held !== undefined) put(out, key, member(held))
  }
  return out
}

export function encodeValue(value: unknown): JsonValue {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('a non-finite number is not JSON')
    return value
  }
  if (Array.isArray(value)) return value.map(item => encodeValue(item))
  if (!isRecord(value)) throw new TypeError(`a ${typeof value} is not JSON data`)
  return encodeRecord(value, encodeValue)
}

export function stringifyEncodedValue(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('a non-finite number is not JSON')
    return String(value)
  }
  if (Array.isArray(value)) {
    let out = '['
    for (let index = 0; index < value.length; index += 1) {
      if (index > 0) out += ','
      out += stringifyEncodedValue(value[index])
    }
    return `${out}]`
  }
  if (!isRecord(value)) throw new TypeError(`a ${typeof value} is not JSON data`)
  if (value['name'] === 'TenantId') {
    const text = tenantCodec.encode(value as never)
    if (!text.ok) throw new TypeError('a tenant that legal-identity did not mint')
    return `{"${TENANT}":${JSON.stringify(text.value)}}`
  }
  if (value['name'] === 'WorkspaceId') {
    const text = workspaceCodec.encode(value as never)
    if (!text.ok) throw new TypeError('a workspace that legal-identity did not mint')
    return `{"${WORKSPACE}":${JSON.stringify(text.value)}}`
  }
  let out = '{'
  let first = true
  for (const [key, member] of Object.entries(value)) {
    if (key === TENANT || key === WORKSPACE)
      throw new TypeError(`the member name ${key} is reserved`)
    if (member === undefined) continue
    if (!first) out += ','
    first = false
    out += `${JSON.stringify(key)}:${stringifyEncodedValue(member)}`
  }
  return `${out}}`
}

export function decodeRecord(
  value: Readonly<Record<string, unknown>>,
  member: (value: JsonValue) => unknown,
): unknown {
  const keys = Object.keys(value)
  if (keys.length === 1 && keys[0] === TENANT) {
    const parsed = tenantCodec.parse(String(value[TENANT]))
    if (!parsed.ok) throw new TypeError('the tenant text does not parse')
    return parsed.value
  }
  if (keys.length === 1 && keys[0] === WORKSPACE) {
    const parsed = workspaceCodec.parse(String(value[WORKSPACE]))
    if (!parsed.ok) throw new TypeError('the workspace text does not parse')
    return parsed.value
  }
  const out: Record<string, unknown> = {}
  for (const [key, held] of Object.entries(value)) put(out, key, member(held as JsonValue))
  return out
}

export function decodeValue(value: JsonValue): unknown {
  if (Array.isArray(value)) return value.map(item => decodeValue(item))
  return isRecord(value) ? decodeRecord(value, decodeValue) : value
}

const UNDEF_AS_NULL = { undefinedAsNull: true } as const

export function canonicalText(value: unknown): string {
  return canonicalRecordText(value, UNDEF_AS_NULL)
}

export const isCount = (value: unknown): value is string =>
  typeof value === 'string' && /^\d+$/.test(value)

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

export const valueDigest = (value: unknown): string =>
  `sha256:${sha256(canonicalText(encodeValue(value)))}`

export function plainOf(tree: unknown): unknown {
  if (!isRecord(tree)) return null
  switch (tree['kind']) {
    case 'boolean':
    case 'string':
      return tree['value']
    case 'number':
      return Number(tree['lexeme'])
    case 'array':
      return Array.isArray(tree['items']) ? tree['items'].map(item => plainOf(item)) : []
    case 'object': {
      const out: Record<string, unknown> = {}
      if (Array.isArray(tree['entries']))
        for (const entry of tree['entries'] as { key: string; value: unknown }[])
          put(out, entry.key, plainOf(entry.value))
      return out
    }
    default:
      return null
  }
}

export const blobDigest = (payload: string): string => `sha256:${sha256(payload)}`

export type BlobFact = Readonly<{
  digest: string
  media: string
  payload: string
  shared?: boolean
  size?: number
}>

export const blobFacts = (blobs: readonly BlobFact[]): JsonValue[] =>
  blobs.map(({ digest, media, payload, shared, size }) => ({
    digest,
    media,
    payload,
    ...(shared === true ? { shared } : {}),
    ...(size === undefined ? {} : { size }),
  }))

/** An execution opens with every input that waits, two facts each, in one commit. */
export const EXECUTION_BATCH_MAX_FACTS = 4096

export const EXECUTION_FACT_MAX_BYTES = 4096

export type ExecutionItemKeyRecord = Readonly<{ execution?: string; family: string; item: string }>

export type ExecutionItemContentRecord = ExecutionItemKeyRecord & Readonly<{ payload: string }>

const keyFields = ({ execution, family, item }: ExecutionItemKeyRecord) => ({
  ...(execution === undefined ? {} : { execution }),
  family,
  item,
})

export const itemContent = Object.freeze({
  facts(
    contents: readonly ExecutionItemContentRecord[],
    discards: readonly ExecutionItemKeyRecord[],
  ): Readonly<Record<string, JsonValue>> {
    return {
      ...(contents.length === 0
        ? {}
        : {
            contents: contents.map(content => ({
              ...keyFields(content),
              payload: content.payload,
            })),
          }),
      ...(discards.length === 0 ? {} : { discards: discards.map(keyFields) }),
    }
  },
  of(item: Readonly<Record<string, JsonValue>> | null): Readonly<{ content?: string }> | null {
    const content = item?.['content']
    if (content === undefined) return {}
    return typeof content === 'string' ? { content } : null
  },
})
