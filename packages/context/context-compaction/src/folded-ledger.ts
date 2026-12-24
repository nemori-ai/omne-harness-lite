import type { RecordEntryRef } from '@omne-harness/message'
import { isPriorFolded, type FoldEntry } from './folded-entries.ts'
import { estimateTokens, flattenText } from './folded-text.ts'

export type LedgerItem = { ordinal: number; archive: string | null; text: string }

const SKIP_LEDGER_PREFIXES = [
  '<task-notification>',
  '<command-message>',
  '# /loop',
  'This session is being continued',
  'A session-scoped Stop hook',
]
export const LEDGER_LINE_RE = /^e(\d+): (.*)$/u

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
  if (said + sent === 0) return ''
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
  const lineOf = (item: LedgerItem) => `e${item.ordinal}: ${item.text}`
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
  const leftOut = {
    said: before.said + dropped.length,
    first: Math.min(before.first || Infinity, dropped[0]?.ordinal ?? Infinity),
    last: Math.max(before.last, dropped.at(-1)?.ordinal ?? 0),
    sent: before.sent + sent.length - keptSent.length,
  }
  if (leftOut.said === 0) leftOut.first = 0
  for (const item of keptSent) kept.add(item)
  const out = [LEDGER_HEADER, leftOutLine(leftOut)].filter(line => line.length > 0)
  const useHeaders = ledgerUsesHeaders(items)
  let archive: string | null | undefined
  for (const item of items) {
    if (!kept.has(item)) continue
    if (useHeaders && item.archive !== archive) out.push(`### session="${item.archive ?? ''}"`)
    archive = item.archive
    out.push(lineOf(item))
  }
  return out.join('\n')
}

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
    const raw = flattenText(entry.text)
    if (isSkipUserText(raw)) continue
    const ordinal = ordinals.get(entry.ref) ?? entry.index
    const said = clipUserText(raw, genre)
    if (entry.role === 'user') {
      ledger.set(ordinal, { ordinal, archive, text: said })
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
