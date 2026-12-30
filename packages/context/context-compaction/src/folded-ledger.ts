import type { RecordEntryRef } from '@omne-harness/message'
import type { StateFoldedWzConfiguration } from './default-configuration.ts'
import { isPriorFolded, type FoldEntry } from './folded-entries.ts'
import { estimateTokens, flattenText } from './folded-text.ts'
import { pointingLines, shrunk, withoutScreen, type Pointing } from './pointing.ts'

export type LedgerItem = {
  ordinal: number
  archive: string | null
  text: string
  pointing?: Pointing
}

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

function clipUserText(
  raw: string,
  genre: 'dialogue' | 'trajectory',
  by: StateFoldedWzConfiguration,
): string {
  const [most, head, tail] =
    genre === 'dialogue'
      ? [by.ledgerDialogueChars, by.ledgerDialogueHeadChars, by.ledgerDialogueTailChars]
      : [by.ledgerTrajectoryChars, by.ledgerTrajectoryHeadChars, by.ledgerTrajectoryTailChars]
  return raw.length <= most ? raw : `${raw.slice(0, head)} ... ${raw.slice(-tail)}`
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

/** The opening in at most its share of the room, the newest in the rest: one hole, and it only grows. */
function choose(
  items: readonly LedgerItem[],
  sizes: ReadonlyMap<LedgerItem, number>,
  { room, openingShare }: Readonly<{ room: number; openingShare: number }>,
  hole: Pick<LeftOut, 'first' | 'last'> = NOTHING_LEFT_OUT,
) {
  const sizeOf = (item: LedgerItem) => sizes.get(item) ?? 0
  const total = items.reduce((sum, item) => sum + sizeOf(item), 0)
  if (total <= room) return items
  const opening = fitting(
    items.filter(item => hole.last === 0 || item.ordinal < hole.first),
    sizeOf,
    room * openingShare,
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
  by: StateFoldedWzConfiguration,
): string {
  if (items.length === 0 && before.said + before.sent === 0) return ''
  const least = new Map(items.map(item => [item, atLeast(item, by)] as const))
  const sizes = new Map([...least].map(([item, form]) => [item, sizeOf(form)] as const))
  const groups = new Set(items.map(item => item.archive ?? '')).size
  const room = Math.max(120, budgetTokens - estimateTokens(LEDGER_HEADER) - 90 - groups * 10)
  const openingShare = by.ledgerOpeningShare
  // What a person said goes first; what was sent to the agent has what that leaves.
  const said = items.filter(item => !isSent(item))
  const sent = items.filter(isSent)
  const kept = new Set(choose(said, sizes, { room, openingShare }, before))
  const taken = [...kept].reduce((sum, item) => sum + (sizes.get(item) ?? 0), 0)
  const { forms, left } = widened(
    [...kept].map(item => [item, least.get(item) ?? item]),
    room - taken,
    by.pointingMostTokens,
  )
  const lineOf = (item: LedgerItem) => linesOf(forms.get(item) ?? item)
  const keptSent = choose(sent, sizes, { room: left, openingShare })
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

const linesOf = ({ ordinal, text, pointing }: LedgerItem): string =>
  [`e${ordinal}: ${text}`, ...pointingLines(ordinal, pointing)].join('\n')
const sizeOf = (item: LedgerItem): number => estimateTokens(linesOf(item)) + 1

const atLeast = (item: LedgerItem, by: StateFoldedWzConfiguration): LedgerItem =>
  item.pointing === undefined
    ? item
    : { ...item, pointing: shrunk(item.pointing, by.pointingLeastTokens) }

/** What the statements leave of the room goes to what they point at, the newest first, and then to what was on the screen. */
function widened(kept: readonly (readonly [LedgerItem, LedgerItem])[], room: number, most: number) {
  const forms = new Map(kept)
  let left = room
  const widen = (item: LedgerItem, form: LedgerItem): void => {
    const more = sizeOf(form) - sizeOf(forms.get(item) ?? item)
    if (more > left) return
    left -= more
    forms.set(item, form)
  }
  const pointing = kept.flatMap(([item]) => (item.pointing === undefined ? [] : [item]))
  const newest = pointing.toSorted((one, other) => other.ordinal - one.ordinal)
  for (const item of newest) widen(item, { ...item, pointing: shrunk(item.pointing!, most) })
  for (const item of newest) {
    const { onScreen } = item.pointing!
    const { pointing: now } = forms.get(item)!
    if (onScreen !== undefined) widen(item, { ...item, pointing: { ...now!, onScreen } })
  }
  return { forms, left }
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
  by: StateFoldedWzConfiguration,
): LedgerItem[] {
  const ledger = new Map<number, LedgerItem>(priorLedger)
  // An input that comes again word for word, as a standing reminder does, is told where it came last.
  const sent = new Map<string, number>()
  for (const item of priorLedger.values()) if (isSent(item)) sent.set(item.text, item.ordinal)
  for (const entry of summarized) {
    if (isPriorFolded(entry) || (entry.role !== 'user' && entry.delivered !== true)) continue
    const { words, at } = entry.pointing ?? { words: entry.text, at: undefined }
    const raw = flattenText(words)
    const media = entry.media ?? []
    if (isSkipUserText(raw) && at === undefined && media.length === 0) continue
    const ordinal = ordinals.get(entry.ref) ?? entry.index
    const said = [clipUserText(raw, genre, by), ...media].filter(part => part !== '').join(' ')
    if (entry.role === 'user') {
      ledger.set(ordinal, { ordinal, archive, text: said, ...(at && { pointing: at }) })
      continue
    }
    const text = `${SENT_MARK} ${said}`
    const before = sent.get(text)
    if (before !== undefined) ledger.delete(before)
    sent.set(text, ordinal)
    ledger.set(ordinal, { ordinal, archive, text })
  }
  return screenOnce([...ledger.values()].sort((left, right) => left.ordinal - right.ordinal))
}

function screenOnce(items: readonly LedgerItem[]): LedgerItem[] {
  let last: string | undefined
  return items.map(({ pointing, ...item }) => {
    if (pointing === undefined) return item
    const isSame = pointing.onScreen !== undefined && pointing.onScreen === last
    last = pointing.onScreen ?? last
    const told = isSame ? withoutScreen(pointing) : pointing
    return told === null ? item : { ...item, pointing: told }
  })
}
