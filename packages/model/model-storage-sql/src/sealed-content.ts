import { createHash } from 'node:crypto'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { ModelBlock } from '@omne-harness/model-contract'

const TEXT_FIELDS = ['text', 'inline', 'raw'] as const
const TREE_FIELDS = ['arguments', 'payload'] as const
export const CONTENT_FIELDS = [...TEXT_FIELDS, ...TREE_FIELDS, 'block'] as const
export type ContentField = (typeof CONTENT_FIELDS)[number]
type TreeField = (typeof TREE_FIELDS)[number]
export type SealContent = Readonly<{ field: ContentField; length: number; digest: string }>
export type SealHead = Readonly<Record<string, unknown>>
export type Sealed = Readonly<{ head: SealHead; content: SealContent | null }>

export const contentDigest = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex')

const sameJson = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right)

function treeOf(text: string): JsonValue | undefined {
  if (!text.isWellFormed()) return undefined
  const read = readJsonText(text, {
    maxBytes: Math.max(Buffer.byteLength(text), 1),
    maxDepth: 256,
    maxItems: 100_000,
    maxMembers: 100_000,
    maxStringLength: Math.max(text.length, 1),
    maxNumberLength: Math.max(text.length, 1),
  })
  return read.kind === 'ok' ? read.value : undefined
}

const without = (block: ModelBlock, field: string): SealHead =>
  Object.fromEntries(
    Object.entries(block).map(([key, value]) => [key, key === field ? null : value]),
  )

const marked = (field: ContentField, text: string): SealContent => ({
  field,
  length: text.length,
  digest: contentDigest(text),
})

const valueOf = (block: ModelBlock, field: string): unknown =>
  Object.entries(block).find(([key]) => key === field)?.[1]

const textField = (block: ModelBlock): (typeof TEXT_FIELDS)[number] | undefined =>
  TEXT_FIELDS.find(field => typeof valueOf(block, field) === 'string')

// A value tree is kept as its JSON text, written once.
function treeContent(block: ModelBlock): Readonly<{ field: TreeField; value: JsonValue }> | null {
  if (block.kind === 'tool_call') return { field: 'arguments', value: block.arguments }
  if (block.kind === 'reasoning_state') return { field: 'payload', value: block.payload }
  return null
}

/** The seal of a block whose content is the text already stored for it, when that text is its content. */
export function sealOver(block: ModelBlock, grown: string): Sealed | null {
  const content = treeContent(block)
  if (content !== null) {
    const tree = treeOf(grown)
    return tree !== undefined && sameJson(tree, content.value)
      ? { head: without(block, content.field), content: marked(content.field, grown) }
      : null
  }
  const field = textField(block)
  return field !== undefined && valueOf(block, field) === grown
    ? { head: without(block, field), content: marked(field, grown) }
    : null
}

/** The seal of a block and the content text to store for it; a block without content is its own head. */
export function sealWith(
  block: ModelBlock,
  whole: (block: ModelBlock) => string,
): Sealed & Readonly<{ text: string }> {
  const content = treeContent(block)
  if (content !== null) {
    const text = writeJsonText(content.value)
    const over = sealOver(block, text)
    if (over !== null) return { ...over, text }
    const all = whole(block)
    return { head: {}, content: marked('block', all), text: all }
  }
  const field = textField(block)
  if (field === undefined) return { head: { ...block }, content: null, text: '' }
  const text = String(valueOf(block, field))
  return { head: without(block, field), content: marked(field, text), text }
}

export type ContentDefect = 'length' | 'digest' | TreeField | 'block'

/** The block a seal and its stored content text make; the name of the defect when they do not agree. */
export function unsealed(
  seal: Sealed,
  text: string,
  whole: (text: string) => unknown,
): Readonly<{ block: ModelBlock }> | Readonly<{ defect: ContentDefect }> {
  const { head, content } = seal
  if (content === null) return { block: head as ModelBlock }
  if (text.length !== content.length) return { defect: 'length' }
  if (contentDigest(text) !== content.digest) return { defect: 'digest' }
  if (content.field === 'block') {
    const block = whole(text)
    return typeof block === 'object' && block !== null
      ? { block: block as ModelBlock }
      : { defect: 'block' }
  }
  if (content.field !== 'arguments' && content.field !== 'payload')
    return { block: filled(head, content.field, text) }
  const tree = treeOf(text)
  return tree === undefined
    ? { defect: content.field }
    : { block: filled(head, content.field, tree) }
}

function filled(head: SealHead, field: ContentField, value: unknown): ModelBlock {
  const entries = Object.entries(head).map(([key, kept]) => [key, key === field ? value : kept])
  return Object.fromEntries(entries) as ModelBlock
}
