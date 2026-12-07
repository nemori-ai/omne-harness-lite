import { createHash } from 'node:crypto'
import {
  isSealedJson,
  writeJsonText,
  type JsonEntry,
  type JsonValue,
} from '@omne-harness/json-text'
import { entriesText, listDigester, type ListText } from './list-digest.ts'

const encoder = new TextEncoder()
const written = new WeakMap<JsonValue, Uint8Array>()

export function serializeBody(body: JsonValue): Uint8Array {
  const known = written.get(body)
  if (known !== undefined) return known
  const bytes = encoder.encode(writeJsonText(body))
  if (isSealedJson(body)) written.set(body, bytes)
  return bytes
}

export function digestOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const digestList = listDigester()

function longestList(entries: readonly JsonEntry[]): number {
  let at = -1
  let longest = 0
  for (const [index, { value }] of entries.entries())
    if (value.kind === 'array' && value.items.length > longest) {
      at = index
      longest = value.items.length
    }
  return at
}

function listOf(body: JsonValue): ListText | null {
  if (body.kind !== 'object' || !isSealedJson(body)) return null
  const at = longestList(body.entries)
  const list = body.entries[at]
  if (list?.value.kind !== 'array') return null
  const before = body.entries.slice(0, at)
  const after = body.entries.slice(at + 1)
  return {
    head: `{${before.length === 0 ? '' : `${entriesText(before)},`}${JSON.stringify(list.key)}:[`,
    items: list.value.items,
    tail: `]${after.length === 0 ? '' : `,${entriesText(after)}`}}`,
    write: each => writeJsonText(each),
  }
}

export function bodyDigest(body: JsonValue, bytes: Uint8Array): string {
  const list = listOf(body)
  return (list === null ? null : digestList(list)) ?? digestOf(bytes)
}
