import type { VisibleHistoryEntry } from '@omne-harness/agent-contract'
import type { Message, RecordEntryRef } from '@omne-harness/message'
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
  tokens: number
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

function plainJson(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  const tagged = value as Record<string, unknown>
  switch (tagged.kind) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return tagged.value
    case 'number':
      return tagged.lexeme
    case 'array':
      return Array.isArray(tagged.items) ? tagged.items.map(plainJson) : []
    case 'object':
      return Object.fromEntries(
        Array.isArray(tagged.entries)
          ? tagged.entries.map(item => {
              const pair = item as { key?: unknown; value?: unknown }
              return [String(pair.key ?? ''), plainJson(pair.value)]
            })
          : [],
      )
    default:
      return value
  }
}

export function callsOfMessage(message: Message): FoldCall[] {
  if (message.role !== 'assistant') return []
  const calls: FoldCall[] = []
  for (const block of message.blocks) {
    if (block.kind !== 'tool_call') continue
    let args = ''
    try {
      args = JSON.stringify(plainJson(block.arguments))
    } catch {
      args = ''
    }
    calls.push({ callId: block.callId, name: block.name, arguments: args })
  }
  return calls
}

export function resultCallIdOfMessage(message: Message): string | null {
  if (message.role !== 'tool') return null
  const first = message.blocks[0]
  return first.kind === 'tool_result' ? first.callId : null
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
    tokens,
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

export function genreOf(entries: readonly FoldEntry[]): FoldGenre {
  let total = 0
  let tool = 0
  for (const entry of entries) {
    total += entry.tokens
    if (entry.role === 'tool' || entry.calls.length > 0) tool += entry.tokens
  }
  return tool / Math.max(1, total) < 0.25 ? 'dialogue' : 'trajectory'
}
