import type { VisibleHistoryEntry } from '@omne-harness/agent-contract'
import {
  behindHeader,
  MENTIONS_LAYER,
  ON_SCREEN_LAYER,
  type Message,
  type RecordEntryRef,
  type ToolCallPart,
  type ToolResultPart,
} from '@omne-harness/message'
import { describeCall, type CallDescription } from '@omne-harness/tool-contract'
import type { StateFoldedWzConfiguration } from './default-configuration.ts'
import { estimateTokens } from './folded-text.ts'
import { pointingAt, type Pointing } from './pointing.ts'

export type FoldCall = Readonly<{
  callId: string
  name: string
  arguments: string
  said: CallDescription
}>
export type FoldRole =
  | 'user'
  | 'assistant'
  | 'tool'
  | 'system_reminder'
  | 'compaction'
  | 'tool_internal'
export type FoldGenre = 'dialogue' | 'trajectory'

export type FoldEntry = Readonly<{
  ref: RecordEntryRef
  index: number
  sequence: string
  role: FoldRole
  text: string
  calls: readonly FoldCall[]
  resultCallId: string | null
  group: string | null
  outcome?: NonNullable<ToolResultPart['outcome']>
  readOnly?: true
  delivered?: true
  media?: readonly string[]
  tokens: number
  pointing?: Readonly<{ words: string; at: Pointing }>
  /** The last entry a compaction covers. */
  coveredTo?: RecordEntryRef
}>

const VISIBLE = { toModel: true } as const

type ModelText = Readonly<{ text: string; mayBePasted: boolean }>

function modelTexts(message: Message): ModelText[] {
  const texts: ModelText[] = []
  for (const block of message.blocks) {
    if (!('visibility' in block) || block.visibility.toModel !== VISIBLE.toModel) continue
    const mayBePasted = block.visibility.toHuman
    if (block.kind === 'text') texts.push({ text: block.text, mayBePasted })
    else if (block.kind === 'voice' && 'ref' in block && block.transcript !== null)
      texts.push({ text: block.transcript, mayBePasted })
  }
  return texts
}

function mediaOf(message: Message): string[] {
  return message.blocks.flatMap(block => {
    if (!('visibility' in block) || !block.visibility.toModel || !('ref' in block)) return []
    if (block.kind !== 'image' && block.kind !== 'voice' && block.kind !== 'file') return []
    const { storage, key, mediaType, bytes, digest } = block.ref
    return [`[${block.kind} ${JSON.stringify({ storage, key, mediaType, bytes, digest })}]`]
  })
}

export function textOfMessage(message: Message): string {
  return modelTexts(message)
    .map(({ text }) => text)
    .join('\n')
}

const QUOTES_LAYER = 'quotes'

function pointingOf(message: Message): FoldEntry['pointing'] {
  if (message.role !== 'user') return undefined
  const words: string[] = []
  const lines: string[] = []
  let onScreen: string | null = null
  for (const { text, mayBePasted } of modelTexts(message)) {
    const put = mayBePasted ? null : behindHeader(text)
    if (put?.layer === MENTIONS_LAYER)
      lines.push(...put.text.split('\n').filter(line => line !== ''))
    else if (put?.layer === ON_SCREEN_LAYER) onScreen = put.text
    else if (put?.layer !== QUOTES_LAYER) words.push(text)
  }
  const at = pointingAt(lines, onScreen)
  return at === null ? undefined : { words: words.join('\n'), at }
}

type JsonValue = ToolCallPart['arguments']

/** The plain JSON a value tree spells; a number keeps its lexeme as text, as the receipts read it. */
export function plainJson(value: JsonValue): unknown {
  switch (value.kind) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return value.value
    case 'number':
      return value.lexeme
    case 'array':
      return value.items.map(plainJson)
    case 'object':
      return Object.fromEntries(value.entries.map(entry => [entry.key, plainJson(entry.value)]))
  }
}

export function callsOfMessage(message: Message): FoldCall[] {
  if (message.role !== 'assistant') return []
  const calls: FoldCall[] = []
  for (const block of message.blocks) {
    if (block.kind === 'tool_call') {
      const args = JSON.stringify(plainJson(block.arguments))
      const said = describeCall(block.name, block.arguments)
      calls.push({ callId: block.callId, name: block.name, arguments: args, said })
    } else if (block.kind === 'tool_call_unparsed') {
      const said = describeCall(block.name, { kind: 'null' })
      calls.push({ callId: block.callId, name: block.name, arguments: block.raw, said })
    }
  }
  return calls
}

function resultOf(message: Message): ToolResultPart | null {
  if (message.role !== 'tool') return null
  const first = message.blocks[0]
  return first.kind === 'tool_result' ? first : null
}

export const resultCallIdOfMessage = (message: Message): string | null =>
  resultOf(message)?.callId ?? null

export const groupOfMessage = (message: Message): string | null => resultOf(message)?.group ?? null

const BATON_MARKER = '[OMNE_CONTINUITY_BATON_V1]'

/** A fold made before: a compaction, or the baton a session was handed. A message that quotes one is not one. */
export function isPriorFolded(entry: FoldEntry): boolean {
  return (
    entry.role === 'compaction' ||
    (entry.role === 'system_reminder' && entry.text.startsWith(BATON_MARKER))
  )
}

// An entry of a frozen input does not change, and several steps of one compaction read each: it is folded once.
const folded = new WeakMap<VisibleHistoryEntry, FoldEntry>()

export function foldEntryOf(entry: VisibleHistoryEntry, index: number): FoldEntry {
  const known = folded.get(entry)
  if (known?.index === index) return known
  const made = madeOf(entry, index)
  folded.set(entry, made)
  return made
}

function madeOf(entry: VisibleHistoryEntry, index: number): FoldEntry {
  const message = entry.message
  const text = textOfMessage(message)
  const calls = callsOfMessage(message)
  const callText = calls.map(call => `${call.name} ${call.arguments}`).join(' ')
  const role = message.role as FoldRole
  const result = resultOf(message)
  const pointing = pointingOf(message)
  const media = role === 'user' ? mediaOf(message) : []
  const tokens = estimateTokens(`${text}${callText.length > 0 ? ` ${callText}` : ''}`)
  return {
    ref: entry.ref,
    index,
    sequence: entry.sequence,
    role,
    text,
    calls,
    resultCallId: result?.callId ?? null,
    group: result?.group ?? null,
    ...(result?.outcome === undefined ? {} : { outcome: result.outcome }),
    ...(result?.readOnly === undefined ? {} : { readOnly: result.readOnly }),
    ...(entry.delivered === undefined ? {} : { delivered: entry.delivered }),
    ...(media.length === 0 ? {} : { media }),
    tokens,
    ...(pointing === undefined ? {} : { pointing }),
    ...(message.role === 'compaction' ? { coveredTo: message.covers.to } : {}),
  }
}

export function foldEntriesOf(
  entries: readonly VisibleHistoryEntry[],
  logOrder: readonly RecordEntryRef[],
): FoldEntry[] {
  const position = new Map(logOrder.map((ref, index) => [ref, index] as const))
  const ordered = [...entries].sort(
    (left, right) => (position.get(left.ref) ?? 0) - (position.get(right.ref) ?? 0),
  )
  return ordered.map(entry => foldEntryOf(entry, position.get(entry.ref) ?? 0))
}

/** Superseded grouped results among the summarized entries: ref → the ordinal of the group's latest entry. */
export function supersededOf(
  summarized: readonly FoldEntry[],
  ordinals: ReadonlyMap<RecordEntryRef, number>,
): Map<RecordEntryRef, number> {
  const latest = new Map<string, { ref: RecordEntryRef; ordinal: number }>()
  for (const entry of summarized) {
    if (isPriorFolded(entry) || entry.group === null) continue
    const ordinal = ordinals.get(entry.ref) ?? entry.index
    const seen = latest.get(entry.group)
    if (seen === undefined || ordinal > seen.ordinal)
      latest.set(entry.group, { ref: entry.ref, ordinal })
  }
  const superseded = new Map<RecordEntryRef, number>()
  for (const entry of summarized) {
    if (isPriorFolded(entry) || entry.group === null) continue
    const top = latest.get(entry.group)
    if (top !== undefined && top.ref !== entry.ref) superseded.set(entry.ref, top.ordinal)
  }
  return superseded
}

export function genreOf(
  entries: readonly FoldEntry[],
  { dialogueToolShare }: StateFoldedWzConfiguration,
): FoldGenre {
  let total = 0
  let tool = 0
  for (const entry of entries) {
    // A fold is text about the work: what the work is made of shows in what came after it.
    if (isPriorFolded(entry)) continue
    total += entry.tokens
    if (entry.role === 'tool' || entry.calls.length > 0) tool += entry.tokens
  }
  return tool / Math.max(1, total) < dialogueToolShare ? 'dialogue' : 'trajectory'
}
