import { createHash } from 'node:crypto'
import { isSealedJson, writeJsonText, type JsonEntry, type JsonValue } from '@omne-harness/json-text'
import { digestText, type DigestPiece, type DigestState } from '@omne-harness/prefix-digest'

const encoder = new TextEncoder()
const written = new WeakMap<JsonValue, Uint8Array>()

/** The bytes of a body; a sealed body cannot change, so it is written once. */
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

// The member that holds the conversation is the list with the most items; a later body of the
// same conversation repeats them, so its digest goes on from where the last one ended.
function longestList(entries: readonly JsonEntry[]): number {
  let at = -1
  let longest = -1
  for (const [index, { value }] of entries.entries())
    if (value.kind === 'array' && value.items.length > longest) {
      at = index
      longest = value.items.length
    }
  return at
}

/** The digest of the bytes of a body; it is the digest of those bytes, however it is reached. */
export function bodyDigest(body: JsonValue, bytes: Uint8Array): string {
  const at = body.kind === 'object' && isSealedJson(body) ? longestList(body.entries) : -1
  const list = at === -1 || body.kind !== 'object' ? undefined : body.entries[at]
  if (list === undefined || list.value.kind !== 'array') return digestOf(bytes)
  const before = body.kind === 'object' ? body.entries.slice(0, at) : []
  const after = body.kind === 'object' ? body.entries.slice(at + 1) : []
  const head = `{${before.length === 0 ? '' : `${entriesText(before)},`}${JSON.stringify(list.key)}:[`
  const pieces = list.value.items.flatMap((item, index): DigestPiece[] => {
    const piece = { key: isSealedJson(item) ? item : {}, text: () => writeJsonText(item) }
    return index === 0 ? [piece] : [COMMA, piece]
  })
  const tail = `]${after.length === 0 ? '' : `,${entriesText(after)}`}}`
  const first = pieces[0]?.key
  const done = digestText({ head, pieces, tail }, 'hex', first === undefined ? null : (progress.get(first) ?? null))
  if (first !== undefined) progress.set(first, done.state)
  return done.digest
}
