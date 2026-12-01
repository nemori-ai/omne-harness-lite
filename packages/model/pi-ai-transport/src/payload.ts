import { createHash } from 'node:crypto'
import {
  isSealedJson,
  writeJsonText,
  type JsonEntry,
  type JsonValue,
} from '@omne-harness/json-text'
import { digestText, type DigestPiece, type DigestState } from '@omne-harness/prefix-digest'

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

const COMMA: DigestPiece = Object.freeze({ key: Object.freeze({}), text: () => ',' })
const progress = new WeakMap<object, DigestState>()

const entriesText = (entries: readonly JsonEntry[]): string =>
  writeJsonText({ kind: 'object', entries }).slice(1, -1)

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

export function bodyDigest(body: JsonValue, bytes: Uint8Array): string {
  if (body.kind !== 'object' || !isSealedJson(body)) return digestOf(bytes)
  const at = longestList(body.entries)
  const list = body.entries[at]
  const items = list?.value.kind === 'array' ? list.value.items : []
  const [item] = items
  if (list === undefined || item === undefined || !isSealedJson(item)) return digestOf(bytes)
  const before = body.entries.slice(0, at)
  const after = body.entries.slice(at + 1)
  const pieces = items.flatMap((each, index): DigestPiece[] => {
    const piece = { key: isSealedJson(each) ? each : {}, text: () => writeJsonText(each) }
    return index === 0 ? [piece] : [COMMA, piece]
  })
  const done = digestText(
    {
      head: `{${before.length === 0 ? '' : `${entriesText(before)},`}${JSON.stringify(list.key)}:[`,
      pieces,
      tail: `]${after.length === 0 ? '' : `,${entriesText(after)}`}}`,
    },
    'hex',
    progress.get(item) ?? null,
  )
  progress.set(item, done.state)
  return done.digest
}
