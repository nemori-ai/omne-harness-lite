import {
  isSealedJson,
  writeJsonText,
  type JsonEntry,
  type JsonValue,
} from '@omne-harness/json-text'
import { digestText, type DigestPiece, type DigestState } from '@omne-harness/prefix-digest'

export type ListText = Readonly<{
  head: string
  items: readonly JsonValue[]
  tail: string
  write: (item: JsonValue) => string
}>

const COMMA: DigestPiece = Object.freeze({ key: Object.freeze({}), text: () => ',' })

export const entriesText = (entries: readonly JsonEntry[]): string =>
  writeJsonText({ kind: 'object', entries }).slice(1, -1)

export function listDigester(): (list: ListText) => string | null {
  const progress = new WeakMap<JsonValue, DigestState>()
  return ({ head, items, tail, write }) => {
    const [first] = items
    if (first === undefined || !isSealedJson(first)) return null
    const pieces = items.flatMap((each, index): DigestPiece[] => {
      const piece = { key: isSealedJson(each) ? each : {}, text: () => write(each) }
      return index === 0 ? [piece] : [COMMA, piece]
    })
    const done = digestText({ head, pieces, tail }, 'hex', progress.get(first) ?? null)
    progress.set(first, done.state)
    return done.digest
  }
}
