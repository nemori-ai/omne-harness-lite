import { createHash } from 'node:crypto'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { PlacedMark, WireLayer, WirePrefix, WireRelation } from '@omne-harness/model-contract'
import type { ContinuedPrefix } from '@omne-harness/model-contract/provider'

export type WireBlocks = Readonly<{
  summary: WirePrefix
  /** The digest of the first blocks of the request; null past its end. */
  digestAt(blocks: number): string | null
  bytesAt(blocks: number): string | null
}>
/** One block as the upstream renders it, without its cache mark; the lifetime of the mark is in seconds. */
type Block = Readonly<{ text: string; mark?: string | null }>

const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
const START = sha('wire-prefix/1')
const MARK = 'cache_control'
const SECONDS: Readonly<Record<string, number>> = { m: 60, h: 3600 }

function member(value: JsonValue | undefined, key: string): JsonValue | undefined {
  return value?.kind === 'object'
    ? value.entries.find(entry => entry.key === key)?.value
    : undefined
}

const itemsOf = (value: JsonValue | undefined): readonly JsonValue[] =>
  value?.kind === 'array' ? value.items : []

function without(value: JsonValue, ...keys: readonly string[]): JsonValue {
  if (value.kind !== 'object') return value
  return { kind: 'object', entries: value.entries.filter(entry => !keys.includes(entry.key)) }
}

/** The seconds a mark keeps its entry: an unstated lifetime is five minutes, an unread one is unknown. */
function lifetimeOf(mark: JsonValue): string | null {
  const ttl = member(mark, 'ttl')
  if (ttl === undefined) return '300'
  const read = ttl.kind === 'string' ? /^([1-9][0-9]*)([mh])$/u.exec(ttl.value) : null
  return read === null ? null : String(Number(read[1]) * (SECONDS[read[2] ?? ''] ?? 0))
}

function blockOf(value: JsonValue, head = ''): Block {
  const mark = member(value, MARK)
  const text = `${head}${writeJsonText(without(value, MARK))}`
  return mark === undefined ? { text } : { text, mark: lifetimeOf(mark) }
}

/** A message with a list of parts is one block for each part, so that a part added to it extends it. */
function messageBlocks(message: JsonValue): readonly Block[] {
  const parts = itemsOf(member(message, 'content'))
  if (parts.length === 0) return [blockOf(message)]
  const head = `${writeJsonText(without(message, 'content', MARK))}\n`
  const blocks = parts.map(part => blockOf(part, head))
  const mark = member(message, MARK)
  const last = blocks.at(-1)
  if (mark === undefined || last === undefined) return blocks
  return [...blocks.slice(0, -1), { ...last, mark: lifetimeOf(mark) }]
}

function isInstruction(message: JsonValue): boolean {
  const role = member(message, 'role')
  return role?.kind === 'string' && (role.value === 'system' || role.value === 'developer')
}

function layersOf(body: JsonValue): Readonly<Record<WireLayer, readonly Block[]>> | null {
  const history = member(body, 'messages') ?? member(body, 'input')
  if (history?.kind !== 'array') return null
  const stated = member(body, 'system') ?? member(body, 'instructions')
  const leading = history.items.findIndex(message => !isInstruction(message))
  const first = leading === -1 ? history.items.length : leading
  return {
    tools: itemsOf(member(body, 'tools')).map(tool => blockOf(tool)),
    system: [
      ...(stated === undefined ? [] : stated.kind === 'array' ? stated.items : [stated]).map(
        block => blockOf(block),
      ),
      ...history.items.slice(0, first).flatMap(messageBlocks),
    ],
    history: history.items.slice(first).flatMap(messageBlocks),
  }
}

/** The blocks of a request body in the order the upstream renders them: tools, system, history. */
export function wireBlocks(body: JsonValue): WireBlocks | null {
  const layers = layersOf(body)
  if (layers === null) return null
  const blocks = [...layers.tools, ...layers.system, ...layers.history]
  const digests = [START]
  const bytes = [0]
  const marks: PlacedMark[] = []
  for (const [index, block] of blocks.entries()) {
    const digest = sha(`${digests[index] ?? START}${sha(block.text)}`)
    digests.push(digest)
    bytes.push((bytes[index] ?? 0) + Buffer.byteLength(block.text))
    if (block.mark !== undefined) marks.push({ at: index + 1, digest, lifetime: block.mark })
  }
  const digestAt = (count: number): string | null =>
    Number.isInteger(count) && count >= 0 ? (digests[count] ?? null) : null
  const at = (count: number) => ({ blocks: count, digest: digests[count] ?? START })
  return {
    summary: {
      blocks: blocks.length,
      whole: digests[blocks.length] ?? START,
      tools: at(layers.tools.length),
      system: at(layers.tools.length + layers.system.length),
      marks,
      bytes: String(bytes[blocks.length] ?? 0),
    },
    digestAt,
    bytesAt: count => (digestAt(count) === null ? null : String(bytes[count] ?? 0)),
  }
}

function divergence(previous: WirePrefix, current: WireBlocks): WireRelation {
  const holds = (blocks: number, digest: string): boolean => current.digestAt(blocks) === digest
  const leaves = (layer: WireLayer, kept: number): WireRelation => ({
    kind: 'diverges',
    layer,
    kept,
    keptBytes: current.bytesAt(kept) ?? '0',
  })
  if (!holds(previous.tools.blocks, previous.tools.digest)) return leaves('tools', 0)
  if (!holds(previous.system.blocks, previous.system.digest))
    return leaves('system', previous.tools.blocks)
  const kept = previous.marks
    .filter(mark => mark.at >= previous.system.blocks && holds(mark.at, mark.digest))
    .reduce((most, mark) => Math.max(most, mark.at), previous.system.blocks)
  return leaves('history', kept)
}

/** How a request stands to the one it continues: it begins with all of it, or leaves it in one layer. */
export function relate(continued: ContinuedPrefix | undefined, current: WireBlocks): WireRelation {
  if (continued === undefined || continued.kind === 'none')
    return { kind: 'first', why: 'declared' }
  if (continued.kind === 'unreadable') return { kind: 'first', why: 'unreadable' }
  const { prefix } = continued
  return current.digestAt(prefix.blocks) === prefix.whole
    ? { kind: 'extends' }
    : divergence(prefix, current)
}
