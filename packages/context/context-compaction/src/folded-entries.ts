import type { VisibleHistoryEntry } from '@omne-harness/agent-contract'
import type { Message, RecordEntryRef, ToolCallPart } from '@omne-harness/message'
import { estimateTokens } from './folded-text.ts'

export type FoldCall = Readonly<{ callId: string; name: string; arguments: string }>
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
  tokens: number
  /** The last entry a compaction covers. */
  coveredTo?: RecordEntryRef
}>

const VISIBLE = { toModel: true } as const

function modelTextBlocks(message: Message): string[] {
  const texts: string[] = []
  for (const block of message.blocks) {
    if (block.kind !== 'text') continue
    if (block.visibility.toModel !== VISIBLE.toModel) continue
    texts.push(block.text)
  }
  return texts
}

export function textOfMessage(message: Message): string {
  return modelTextBlocks(message).join('\n')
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
    if (block.kind !== 'tool_call') continue
    const args = JSON.stringify(plainJson(block.arguments))
    calls.push({ callId: block.callId, name: block.name, arguments: args })
  }
  return calls
}

export function resultCallIdOfMessage(message: Message): string | null {
  if (message.role !== 'tool') return null
  const first = message.blocks[0]
  return first.kind === 'tool_result' ? first.callId : null
}

export function groupOfMessage(message: Message): string | null {
  if (message.role !== 'tool') return null
  const first = message.blocks[0]
  return first.kind === 'tool_result' && first.group !== undefined ? first.group : null
}

export function isPriorFolded(entry: FoldEntry): boolean {
  return (
    entry.role === 'compaction' ||
    entry.text.includes('[OMNE_CONTINUITY_BATON_V1]') ||
    entry.text.includes('[OMNE_WZ_SPINE_V3]')
  )
}

export function foldEntryOf(entry: VisibleHistoryEntry, index: number): FoldEntry {
  const message = entry.message
  const text = textOfMessage(message)
  const calls = callsOfMessage(message)
  const callText = calls.map(call => `${call.name} ${call.arguments}`).join(' ')
  const role = message.role as FoldRole
  const tokens = estimateTokens(`${text}${callText.length > 0 ? ` ${callText}` : ''}`)
  return {
    ref: entry.ref,
    index,
    sequence: entry.sequence,
    role,
    text,
    calls,
    resultCallId: resultCallIdOfMessage(message),
    group: groupOfMessage(message),
    tokens,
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

export function genreOf(entries: readonly FoldEntry[]): FoldGenre {
  let total = 0
  let tool = 0
  for (const entry of entries) {
    total += entry.tokens
    if (entry.role === 'tool' || entry.calls.length > 0) tool += entry.tokens
  }
  return tool / Math.max(1, total) < 0.25 ? 'dialogue' : 'trajectory'
}
