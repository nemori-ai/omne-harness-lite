import type { RecordEntryRef } from '@omne-harness/message'
import { isPriorFolded, type FoldEntry } from './folded-entries.ts'
import { estimateTokens, flattenText } from './folded-text.ts'

export type LedgerItem = { ordinal: number; archive: string | null; text: string }

const LEDGER_KEYWORDS = [
  'never',
  'prefer',
  'goal',
  'decid',
  'chose',
  'choose',
  'start with',
  'go with',
  'reschedul',
  'chang',
  'updat',
  'cancel',
  'instead',
  'must',
  'always',
  'only',
  'reject',
  'bought',
  'paid',
  'spent',
]

const SKIP_LEDGER_PREFIXES = [
  '<task-notification>',
  '<command-message>',
  '# /loop',
  'This session is being continued',
  'A session-scoped Stop hook',
]
export const OMIT_LINE = '  ...[user turns omitted; call Sessions read/search if needed]...'

export const LEDGER_LINE_RE = /^e(\d+): (.*)$/u

function isSkipUserText(text: string): boolean {
  if (text.length === 0 || text === '[Request interrupted by user]') return true
  return SKIP_LEDGER_PREFIXES.some(prefix => text.startsWith(prefix))
}

/** Opens what reached the agent as an input without a person saying it: work handed to it, a report, how a background call ended. */
export const SENT_MARK = '[sent by the system]'

const isSent = (item: LedgerItem | undefined): boolean => item?.text.startsWith(SENT_MARK) === true

export const LEDGER_HEADER =
  '## Chronological User-Turn Ledger (grouped by session; exact user statements in order)'

function clipUserText(raw: string, genre: 'dialogue' | 'trajectory'): string {
  if (genre === 'dialogue')
    return raw.length <= 360 ? raw : `${raw.slice(0, 265)} ... ${raw.slice(-85)}`
  return raw.length <= 1200 ? raw : `${raw.slice(0, 860)} ... ${raw.slice(-300)}`
}

function highSignalIndexes(lines: readonly string[]): number[] {
  const result: number[] = []
  lines.forEach((line, index) => {
    const low = line.toLowerCase()
    if (/\d/u.test(line) || LEDGER_KEYWORDS.some(keyword => low.includes(keyword)))
      result.push(index)
  })
  return result
}

type LedgerFill = { kept: Set<number>; used: number }

function fillHighSignal(
  highSignal: readonly number[],
  tokens: readonly number[],
  avail: number,
  initialUsed: number,
): LedgerFill {
  const fill: LedgerFill = { kept: new Set<number>(), used: initialUsed }
  for (const index of [...highSignal].reverse()) {
    const size = tokens[index] ?? 0
    if (fill.used + size > Math.floor(avail * 0.78)) continue
    fill.kept.add(index)
    fill.used += size
  }
  return fill
}

function strideIndexes(count: number, stride: number): number[] {
  const result: number[] = []
  for (let index = 0; index < count; index += stride) result.push(index)
  return result
}

function fillLedgerStride(
  fill: LedgerFill,
  lines: readonly string[],
  tokens: readonly number[],
  avail: number,
): void {
  const remaining = lines.map((_, index) => index).filter(index => !fill.kept.has(index))
  if (remaining.length === 0 || fill.used >= avail) return
  const total = remaining.reduce((sum, index) => sum + (tokens[index] ?? 0), 0)
  const average = Math.max(14, Math.floor(total / remaining.length))
  const slots = Math.max(1, Math.floor((avail - fill.used) / average))
  const stride = Math.max(1, Math.floor(remaining.length / slots))
  for (const index of strideIndexes(remaining.length, stride)) {
    const at = remaining[index]
    if (at !== undefined) takeStrideLedger(fill, at, tokens, avail)
  }
}

function takeStrideLedger(
  fill: LedgerFill,
  at: number,
  tokens: readonly number[],
  avail: number,
): void {
  const size = tokens[at] ?? 0
  if (fill.used + size > avail) return
  fill.kept.add(at)
  fill.used += size
}

function selectLedgerIndexes(
  items: readonly LedgerItem[],
  lines: readonly string[],
  tokens: readonly number[],
  groups: number,
  avail: number,
): Set<number> {
  const total = tokens.reduce((sum, value) => sum + value, 0) + groups * 10
  if (total <= avail) return new Set(lines.map((_, index) => index))
  const kept = new Set<number>()
  let used = groups * 9
  // What a person said goes first; what was sent to the agent has what that leaves.
  for (const sent of [false, true]) {
    const own = lines.map((_, index) => index).filter(index => isSent(items[index]) === sent)
    const [ownLines, ownTokens] = [own.map(at => lines[at] ?? ''), own.map(at => tokens[at] ?? 0)]
    if (ownTokens.reduce((sum, size) => sum + size, used) <= avail) {
      for (const at of own) kept.add(at)
      used = ownTokens.reduce((sum, size) => sum + size, used)
      continue
    }
    const fill = fillHighSignal(highSignalIndexes(ownLines), ownTokens, avail, used)
    fillLedgerStride(fill, ownLines, ownTokens, avail)
    for (const index of fill.kept) kept.add(own[index] ?? 0)
    used = fill.used
  }
  return kept
}

function ledgerUsesHeaders(items: readonly LedgerItem[]): boolean {
  if (items.some(item => item.archive !== null)) return true
  return items.some((item, index) => index > 0 && item.archive !== items[index - 1]?.archive)
}

type LedgerRender = {
  out: string[]
  currentArchive: string | null | undefined
  skipped: number
}

function flushLedgerSkipped(state: LedgerRender): void {
  if (state.skipped === 0) return
  state.out.push(OMIT_LINE)
  state.skipped = 0
}

function ledgerItemHeader(state: LedgerRender, item: LedgerItem, useHeaders: boolean): void {
  if (!useHeaders || item.archive === state.currentArchive) {
    flushLedgerSkipped(state)
    return
  }
  if (state.currentArchive !== undefined) flushLedgerSkipped(state)
  state.out.push(`### session="${item.archive ?? ''}"`)
  state.currentArchive = item.archive
}

function renderLedger(
  items: readonly LedgerItem[],
  lines: readonly string[],
  kept: ReadonlySet<number>,
  useHeaders: boolean,
): string[] {
  const state: LedgerRender = {
    out: [LEDGER_HEADER],
    currentArchive: undefined,
    skipped: 0,
  }
  for (const [index, item] of items.entries()) {
    if (!kept.has(index)) {
      state.skipped += 1
      continue
    }
    ledgerItemHeader(state, item, useHeaders)
    state.out.push(lines[index] ?? '')
  }
  if (state.skipped > 0) state.out.push(OMIT_LINE)
  return state.out
}

export function buildUserLedger(items: readonly LedgerItem[], budgetTokens: number): string {
  if (items.length === 0) return ''
  const headerTokens = estimateTokens(LEDGER_HEADER) + 24
  const avail = Math.max(120, budgetTokens - headerTokens)
  const lines = items.map(item => `e${item.ordinal}: ${item.text}`)
  const tokens = lines.map(line => estimateTokens(line) + 1)
  const groups = new Set(items.map(item => item.archive ?? '')).size
  const kept = selectLedgerIndexes(items, lines, tokens, groups, avail)
  return renderLedger(items, lines, kept, ledgerUsesHeaders(items)).join('\n')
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
