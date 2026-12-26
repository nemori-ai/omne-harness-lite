import type { RecordEntryRef } from '@omne-harness/message'
import { isPriorFolded, type FoldEntry } from './folded-entries.ts'
import { estimateTokens, flattenText } from './folded-text.ts'

export type LedgerItem = {
  ordinal: number
  archive: string | null
  text: string
  /** What the statement points at, a line for each: never cut with it. */
  pointsAt?: readonly string[]
}

const SKIP_LEDGER_PREFIXES = [
  '<task-notification>',
  '<command-message>',
  '# /loop',
  'This session is being continued',
  'A session-scoped Stop hook',
]
export const LEDGER_LINE_RE = /^e(\d+): (.*)$/u
export const POINTS_AT_RE = /^e(\d+) points at (.*)$/u
const POINTS_AT_MOST = 1_500

export function isSkipUserText(text: string): boolean {
  if (text.length === 0 || text === '[Request interrupted by user]') return true
  return SKIP_LEDGER_PREFIXES.some(prefix => text.startsWith(prefix))
}

/** Opens what reached the agent as an input without a person saying it: work handed to it, a report, how a background call ended. */
export const SENT_MARK = '[sent by the system]'

const isSent = (item: LedgerItem | undefined): boolean => item?.text.startsWith(SENT_MARK) === true

export const LEDGER_HEADER =
  '## Chronological User-Turn Ledger (grouped by session; user statements in order, long ones cut at " ... ")'

function clipUserText(raw: string, genre: 'dialogue' | 'trajectory'): string {
  if (genre === 'dialogue')
    return raw.length <= 360 ? raw : `${raw.slice(0, 265)} ... ${raw.slice(-85)}`
  return raw.length <= 1200 ? raw : `${raw.slice(0, 860)} ... ${raw.slice(-300)}`
}

/** What every fold until now left out of the ledger: how much of each kind, and the stretch the user's statements among it lie in. */
export type LeftOut = Readonly<{ said: number; first: number; last: number; sent: number }>
export const NOTHING_LEFT_OUT: LeftOut = { said: 0, first: 0, last: 0, sent: 0 }

export const LEFT_OUT_RE =
  /^\[Left out until now: (?:(\d+) user statements, e(\d+) to e(\d+); )?(\d+) inputs sent by the system\./u

function leftOutLine({ said, first, last, sent }: LeftOut): string {
  const statements = said === 0 ? '' : `${said} user statements, e${first} to e${last}; `
  return `[Left out until now: ${statements}${sent} inputs sent by the system. What is left out was still said: search the log for it before answering that it was not.]`
}

/** The opening in at most half of the room, the newest in the rest: one hole, and it only grows. */
function choose(
  items: readonly LedgerItem[],
  sizes: ReadonlyMap<LedgerItem, number>,
  room: number,
  hole: Pick<LeftOut, 'first' | 'last'> = NOTHING_LEFT_OUT,
) {
  const sizeOf = (item: LedgerItem) => sizes.get(item) ?? 0
  const total = items.reduce((sum, item) => sum + sizeOf(item), 0)
  if (total <= room) return items
  const opening = fitting(
    items.filter(item => hole.last === 0 || item.ordinal < hole.first),
    sizeOf,
    room / 2,
  )
  const taken = opening.reduce((sum, item) => sum + sizeOf(item), 0)
  const after = items.slice(opening.length).filter(item => item.ordinal > hole.last)
  return [...opening, ...fitting(after.reverse(), sizeOf, room - taken)]
}

function fitting(
  items: readonly LedgerItem[],
  sizeOf: (item: LedgerItem) => number,
  room: number,
): LedgerItem[] {
  let used = 0
  const end = items.findIndex(item => (used += sizeOf(item)) > room)
  return end < 0 ? [...items] : items.slice(0, end)
}

function ledgerUsesHeaders(items: readonly LedgerItem[]): boolean {
  if (items.some(item => item.archive !== null)) return true
  return items.some((item, index) => index > 0 && item.archive !== items[index - 1]?.archive)
}

export function buildUserLedger(
  items: readonly LedgerItem[],
  before: LeftOut,
  budgetTokens: number,
): string {
  if (items.length === 0 && before.said + before.sent === 0) return ''
  const lineOf = ({ ordinal, text, pointsAt = [] }: LedgerItem) =>
    [`e${ordinal}: ${text}`, ...pointsAt.map(at => `e${ordinal} points at ${at}`)].join('\n')
  const sizes = new Map(items.map(item => [item, estimateTokens(lineOf(item)) + 1] as const))
  const groups = new Set(items.map(item => item.archive ?? '')).size
  const room = Math.max(120, budgetTokens - estimateTokens(LEDGER_HEADER) - 90 - groups * 10)
  // What a person said goes first; what was sent to the agent has what that leaves.
  const said = items.filter(item => !isSent(item))
  const sent = items.filter(isSent)
  const kept = new Set(choose(said, sizes, room, before))
  const taken = [...kept].reduce((sum, item) => sum + (sizes.get(item) ?? 0), 0)
  const keptSent = choose(sent, sizes, room - taken)
  const dropped = said.filter(item => !kept.has(item))
  const leftOut = leftOutAfter(before, dropped, sent.length - keptSent.length)
  for (const item of keptSent) kept.add(item)
  const shown = items.filter(item => kept.has(item))
  return [
    LEDGER_HEADER,
    ...(leftOut.said + leftOut.sent === 0 ? [] : [leftOutLine(leftOut)]),
    ...(ledgerUsesHeaders(items) ? groupedLines(shown, lineOf) : shown.map(lineOf)),
  ].join('\n')
}

function leftOutAfter(before: LeftOut, dropped: readonly LedgerItem[], sent: number): LeftOut {
  const [first] = dropped
  const last = dropped.at(-1)
  if (first === undefined || last === undefined) return { ...before, sent: before.sent + sent }
  return {
    said: before.said + dropped.length,
    first: before.said === 0 ? first.ordinal : Math.min(before.first, first.ordinal),
    last: Math.max(before.last, last.ordinal),
    sent: before.sent + sent,
  }
}

const groupedLines = (
  items: readonly LedgerItem[],
  lineOf: (item: LedgerItem) => string,
): string[] =>
  items.flatMap((item, index) => {
    const opens = index === 0 || item.archive !== items[index - 1]?.archive
    return [...(opens ? [`### session="${item.archive ?? ''}"`] : []), lineOf(item)]
  })

export function collectLedger(
  priorLedger: ReadonlyMap<number, LedgerItem>,
  summarized: readonly FoldEntry[],
  archive: string | null,
  genre: 'dialogue' | 'trajectory',
  ordinals: ReadonlyMap<RecordEntryRef, number>,
): LedgerItem[] {
  const ledger = new Map<number, LedgerItem>(priorLedger)
  // An input that comes again word for word, as a standing reminder does, is told where it came last.
  const sent = new Map<string, number>()
  for (const item of priorLedger.values()) if (isSent(item)) sent.set(item.text, item.ordinal)
  for (const entry of summarized) {
    if (isPriorFolded(entry) || (entry.role !== 'user' && entry.delivered !== true)) continue
    const { words, at } = entry.pointing ?? { words: entry.text, at: [] }
    const raw = flattenText(words)
    if (isSkipUserText(raw) && at.length === 0) continue
    const ordinal = ordinals.get(entry.ref) ?? entry.index
    const said = clipUserText(raw, genre)
    if (entry.role === 'user') {
      const pointsAt = at.map(line =>
        line.length <= POINTS_AT_MOST ? line : `${line.slice(0, POINTS_AT_MOST)} ...`,
      )
      ledger.set(ordinal, { ordinal, archive, text: said, ...(at.length > 0 && { pointsAt }) })
      continue
    }
    const text = `${SENT_MARK} ${said}`
    const before = sent.get(text)
    if (before !== undefined) ledger.delete(before)
    sent.set(text, ordinal)
    ledger.set(ordinal, { ordinal, archive, text })
  }
  return [...ledger.values()].sort((left, right) => left.ordinal - right.ordinal)
}
