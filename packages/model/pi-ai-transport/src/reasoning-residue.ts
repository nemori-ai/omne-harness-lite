import type { BlockId } from '@omne-harness/content-block'
import type { JsonEntry, JsonValue } from '@omne-harness/json-text'

/** A thinking block that a reasoning state pairs with: its id and its text. */
export type PairedText = Readonly<{ id: BlockId; text: string }>

const COUNT = /^(0|[1-9][0-9]{0,15})$/
const PLACE_KEYS = ['block', 'start', 'end'] as const

function place(id: string, start: number, end: number): JsonValue {
  return {
    kind: 'object',
    entries: [
      { key: 'block', value: { kind: 'string', value: id } },
      { key: 'start', value: { kind: 'number', lexeme: String(start) } },
      { key: 'end', value: { kind: 'number', lexeme: String(end) } },
    ],
  }
}

/** For each text of the native items in order: where a paired thinking block holds it byte for byte, else the text. */
export function residueTexts(paired: readonly PairedText[]): (text: string) => JsonValue {
  let pair = 0
  let offset = 0
  return text => {
    if (text.length > 0)
      for (const [at, block] of paired.entries()) {
        if (at < pair) continue
        const from = at === pair ? offset : 0
        if (!block.text.startsWith(text, from)) continue
        pair = at
        offset = from + text.length
        return place(block.id, from, offset)
      }
    return { kind: 'string', value: text }
  }
}

function count(value: JsonValue): number | null {
  return value.kind === 'number' && COUNT.test(value.lexeme) ? Number(value.lexeme) : null
}

function isPlace(entries: readonly JsonEntry[]): boolean {
  return (
    entries.length === PLACE_KEYS.length &&
    entries.every((entry, at) => entry.key === PLACE_KEYS[at])
  )
}

/** The text a residue keeps in one place: itself, or the paired text it names; null when it names none. */
export function residueText(value: JsonValue, paired: readonly PairedText[]): string | null {
  if (value.kind === 'string') return value.value
  if (value.kind !== 'object' || !isPlace(value.entries)) return null
  const [block, from, to] = value.entries.map(entry => entry.value)
  if (block?.kind !== 'string' || from === undefined || to === undefined) return null
  const text = paired.find(item => item.id === block.value)?.text
  const start = count(from)
  const end = count(to)
  if (text === undefined || start === null || end === null) return null
  return start <= end && end <= text.length ? text.slice(start, end) : null
}

type Block = Readonly<{ kind: string; id: BlockId }>
type Thinking = Readonly<{ kind: 'thinking'; id: BlockId; text: string }>

const isThinking = (block: Block): block is Thinking => block.kind === 'thinking'

/** The thinking blocks of a message that a reasoning state pairs with, in the order of its pairs. */
export function pairedTexts(
  pairs: readonly BlockId[],
  blocks: readonly Block[],
): readonly PairedText[] {
  const thinking = new Map(blocks.filter(isThinking).map(block => [block.id, block.text]))
  return pairs.flatMap(id => {
    const text = thinking.get(id)
    return text === undefined ? [] : [{ id, text }]
  })
}
