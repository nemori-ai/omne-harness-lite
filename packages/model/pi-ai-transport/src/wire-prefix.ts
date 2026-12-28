import { createHash } from 'node:crypto'
import { isSealedJson, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type {
  LayerMark,
  PlacedMark,
  WireLayer,
  WirePrefix,
  WireRelation,
} from '@omne-harness/model-contract'
import type { ContinuedPrefix } from '@omne-harness/model-contract/provider'

export type ContinuedMarks = Readonly<{ prefix: WirePrefix; live: readonly PlacedMark[] }>

export function continuedMarks(
  continued: ContinuedPrefix | undefined,
  now: number,
): ContinuedMarks | undefined {
  if (continued?.kind !== 'known') return undefined
  const sent = Date.parse(continued.sentAt ?? '')
  const live = continued.prefix.marks.filter(
    mark => mark.lifetime !== null && sent + Number(mark.lifetime) * 1000 > now,
  )
  return { prefix: continued.prefix, live }
}

// How many live marks of earlier requests a fingerprint keeps, for a rewrite in the history to stand on.
export const KEPT_MARKS = 16

export function withCarried(
  summary: WirePrefix,
  carried: readonly PlacedMark[],
  current: WireBlocks,
): WirePrefix {
  const own = new Set(summary.marks.map(mark => mark.at))
  const held = carried.filter(
    mark => !own.has(mark.at) && current.digestAt(mark.at) === mark.digest,
  )
  const marks = [...summary.marks, ...held].toSorted((left, right) => left.at - right.at)
  return { ...summary, marks: marks.slice(-KEPT_MARKS) }
}

export type WireBlocks = Readonly<{
  summary: WirePrefix
  /** The end of the opening: the tools, the system and, of several messages, the first. */
  opening: LayerMark
  digestAt(blocks: number): string | null
  bytesAt(blocks: number): string | null
}>
type Block = Readonly<{ digest: string; bytes: number; mark?: string | null }>

const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
// The digest of no blocks: the SHA-256 of `wire-prefix/1`, the version of this way of counting blocks.
const START = '9f6263400f8b9b2c3fc4dd00612c1d2370eb401a17fddcb5b49d52bafbc732dc'
const MARK = 'cache_control'
const SECONDS: Readonly<Record<string, number>> = { m: 60, h: 3600 }

function member(value: JsonValue, key: string): JsonValue | undefined {
  return value.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined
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
  const block = { digest: sha(text), bytes: Buffer.byteLength(text) }
  return mark === undefined ? block : { ...block, mark: lifetimeOf(mark) }
}

const blocksOfMessage = new WeakMap<JsonValue, readonly Block[]>()

/** The blocks of a message, worked out once for one that never changes. */
function messageBlocks(message: JsonValue): readonly Block[] {
  const known = blocksOfMessage.get(message)
  if (known !== undefined) return known
  const blocks = blocksAnew(message)
  if (isSealedJson(message)) blocksOfMessage.set(message, blocks)
  return blocks
}

/** A message with a list of parts is one block for each part, so that a part added to it extends it. */
function blocksAnew(message: JsonValue): readonly Block[] {
  const parts = itemsOf(member(message, 'content'))
  if (parts.length === 0) return [blockOf(message)]
  const head = `${writeJsonText(without(message, 'content', MARK))}\n`
  const blocks = parts.map(part => blockOf(part, head))
  const mark = member(message, MARK)
  if (mark === undefined) return blocks
  const lifetime = lifetimeOf(mark)
  return blocks.map((block, index) =>
    index === blocks.length - 1 ? { ...block, mark: lifetime } : block,
  )
}

function isInstruction(message: JsonValue): boolean {
  const role = member(message, 'role')
  return role?.kind === 'string' && (role.value === 'system' || role.value === 'developer')
}

type Layers = Readonly<Record<WireLayer, readonly Block[]>> & Readonly<{ opening: number }>

function layersOf(body: JsonValue): Layers | null {
  const history = member(body, 'messages') ?? member(body, 'input')
  if (history?.kind !== 'array') return null
  const stated = member(body, 'system') ?? member(body, 'instructions')
  const leading = history.items.findIndex(message => !isInstruction(message))
  const first = leading === -1 ? history.items.length : leading
  const several = history.items.length > first + 1
  return {
    tools: itemsOf(member(body, 'tools')).map(tool => blockOf(tool)),
    system: [
      ...(stated === undefined ? [] : stated.kind === 'array' ? stated.items : [stated]).map(
        block => blockOf(block),
      ),
      ...history.items.slice(0, first).flatMap(messageBlocks),
    ],
    history: history.items.slice(first).flatMap(messageBlocks),
    opening: several ? history.items.slice(first, first + 1).flatMap(messageBlocks).length : 0,
  }
}

export function wireBlocks(body: JsonValue): WireBlocks | null {
  const layers = layersOf(body)
  if (layers === null) return null
  const blocks = [...layers.tools, ...layers.system, ...layers.history]
  const digests = [START]
  const bytes = [0]
  const marks: PlacedMark[] = []
  for (const [index, block] of blocks.entries()) {
    const digest = sha(`${digests[index] ?? START}${block.digest}`)
    digests.push(digest)
    bytes.push((bytes[index] ?? 0) + block.bytes)
    if (block.mark !== undefined) marks.push({ at: index + 1, digest, lifetime: block.mark })
  }
  const digestAt = (count: number): string | null => digests[count] ?? null
  const at = (count: number) => ({ blocks: count, digest: digests[count] ?? START })
  const system = layers.tools.length + layers.system.length
  return {
    summary: {
      blocks: blocks.length,
      whole: digests[blocks.length] ?? START,
      tools: at(layers.tools.length),
      system: at(system),
      marks,
      bytes: String(bytes[blocks.length] ?? 0),
    },
    opening: at(system + layers.opening),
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
    .filter(mark => holds(mark.at, mark.digest))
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
