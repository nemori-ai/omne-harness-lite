import type { HistoryEntry } from './content.ts'
import { isRecord, textOf, type Plain } from './plain.ts'

type LiveOutcome = 'completed' | 'interrupted' | 'failed'

/** How a call ended; an end written before the outcome was kept knows neither. */
export type CallEnd = Readonly<{ outcome: LiveOutcome | null; reason: string | null }>

/** What the first block of a call says above its lines: when it began, and how it ended once it has. */
export type CallHead = Readonly<{ startedAt: string | null; end: CallEnd | null; said: number }>

export type CallLine =
  | Readonly<{
      kind: 'said'
      key: string
      who: 'user' | 'agent'
      text: string
      atMs: number | null
    }>
  | Readonly<{ kind: 'gap'; key: string }>
  | Readonly<{ kind: 'handed'; key: string }>

export type CallBlock = Readonly<{
  kind: 'call'
  key: string
  call: string
  head: CallHead | null
  ended: boolean
  lines: readonly CallLine[]
}>

const LIVE_SOURCES: ReadonlySet<string> = new Set(['session.live-call', 'session.live-trace'])
const OUTCOMES: ReadonlySet<string> = new Set<LiveOutcome>(['completed', 'interrupted', 'failed'])

type Frame = Readonly<{ call: string; kind: string; fields: { readonly [key: string]: Plain } }>

function frameOf(entry: HistoryEntry): Frame | null {
  if (entry.kind !== 'intake.routed' || !isRecord(entry.payload)) return null
  const { source, frame } = entry.payload
  const name = isRecord(source) ? textOf(source['name']) : undefined
  if (name === undefined || !LIVE_SOURCES.has(name) || !isRecord(frame)) return null
  const call = textOf(frame['call'])
  const kind = textOf(frame['kind'])
  return call === undefined || kind === undefined ? null : { call, kind, fields: frame }
}

const numberOf = (value: Plain | undefined): number | null =>
  typeof value === 'number' ? value : null

function lineOf(frame: Frame, key: string): CallLine | null {
  const { kind, fields } = frame
  if (kind === 'gap') return { kind: 'gap', key }
  if (kind === 'delegation') return { kind: 'handed', key }
  if (kind !== 'transcript') return null
  const who = fields['who'] === 'caller' ? 'user' : 'agent'
  return {
    kind: 'said',
    key,
    who,
    text: textOf(fields['text']) ?? '',
    atMs: numberOf(fields['startMs']),
  }
}

function endOf(fields: Frame['fields']): CallEnd {
  const outcome = textOf(fields['outcome'])
  return {
    outcome: outcome !== undefined && OUTCOMES.has(outcome) ? (outcome as LiveOutcome) : null,
    reason: textOf(fields['reason']) ?? null,
  }
}

/** What each call's head says, from all the entries read: its start and its end wherever they stand. */
export function callHeads(entries: readonly HistoryEntry[]): ReadonlyMap<string, CallHead> {
  const heads = new Map<string, CallHead>()
  for (const entry of entries) {
    const frame = frameOf(entry)
    if (frame === null) continue
    const head = heads.get(frame.call) ?? { startedAt: null, end: null, said: 0 }
    if (frame.kind === 'transcript') heads.set(frame.call, { ...head, said: head.said + 1 })
    else if (frame.kind === 'started')
      heads.set(frame.call, { ...head, startedAt: textOf(frame.fields['at']) ?? null })
    else if (frame.kind === 'ended') heads.set(frame.call, { ...head, end: endOf(frame.fields) })
    else heads.set(frame.call, head)
  }
  return heads
}

/** The block one routed input of a call draws: its line, or none but the head where the call opened. */
export function callPiece(
  entry: HistoryEntry,
  heads: ReadonlyMap<string, CallHead>,
  headed: Set<string>,
): CallBlock | null {
  const frame = frameOf(entry)
  if (frame === null) return null
  const line = lineOf(frame, entry.entryId)
  if (line === null && frame.kind !== 'started') return null
  const known = heads.get(frame.call) ?? null
  const head = headed.has(frame.call) ? null : known
  headed.add(frame.call)
  const { entryId: key } = entry
  const ended = known?.end !== null && known?.end !== undefined
  return { kind: 'call', key, call: frame.call, head, ended, lines: line === null ? [] : [line] }
}

/** The call of the session that is open as the log read so far tells, the latest begun; null when none is. */
export function openCall(entries: readonly HistoryEntry[]): string | null {
  const open = new Set<string>()
  for (const entry of entries) {
    const frame = frameOf(entry)
    if (frame?.kind === 'started') open.add(frame.call)
    else if (frame?.kind === 'ended') open.delete(frame.call)
  }
  return [...open].at(-1) ?? null
}

export const callOpen = (entries: readonly HistoryEntry[]): boolean => openCall(entries) !== null

export type CallSaid = Extract<CallLine, { kind: 'said' }>

/** How many things this call handed to the background, as the log read so far tells. */
export function handedBy(entries: readonly HistoryEntry[], call: string): number {
  return entries.filter(entry => {
    const frame = frameOf(entry)
    return frame?.call === call && frame.kind === 'delegation'
  }).length
}

export function lastSaid(
  entries: readonly HistoryEntry[],
  call: string,
  count = 2,
): readonly CallSaid[] {
  const said: CallSaid[] = []
  for (const entry of entries) {
    const frame = frameOf(entry)
    if (frame?.call !== call) continue
    const line = lineOf(frame, entry.entryId)
    if (line?.kind === 'said') said.push(line)
  }
  return said.slice(-count)
}
