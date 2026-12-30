import type { CompactionInput } from '@omne-harness/agent-contract'
import type { RecordEntryRef } from '@omne-harness/message'
import type { StateFoldedWzConfiguration } from './default-configuration.ts'
import { foldEntriesOf, isPriorFolded, supersededOf, type FoldEntry } from './folded-entries.ts'
import { estimateTokens, flattenText } from './folded-text.ts'
import {
  ANSWERED_TOOLS,
  callText,
  extractToolOutcomeMicro,
  quotaAmount,
  READ_ONLY_TOOLS,
  scoreAssistantSignal,
  type FoldCall,
  wentWell,
} from './folded-receipts.ts'

type SpineSource = Readonly<{
  history: Pick<CompactionInput['history'], 'entries' | 'logOrder'>
}>
export type SpineItem = {
  ordinal: number
  kind: 'assistant' | 'receipt'
  signal: number
  tokens: number
  line: string
}

export const SPINE_HEADER =
  '## Folded Chronological Milestone Reasoning & Action-Outcome Spine (cold details via Sessions)'

export const CHANGES_HEADER =
  '## What Was Done: Actions That Changed Something or Failed (findings and reads via Sessions)'

const OUTCOME = ' | outcome: '
const CALLED_RE = /^\[e\d+ ASST \[->/u
const READS_RE = /^\[e\d+ ACT\]: Read\/Search x/u

/** The actions of a spine without what was found, replaced, or done to read alone. */
export function changesOf(items: readonly SpineItem[]): SpineItem[] {
  return items.flatMap(item => {
    if (item.kind === 'receipt')
      return READS_RE.test(item.line) || item.line.includes(' superseded-by=') ? [] : [item]
    const at = CALLED_RE.test(item.line) ? item.line.lastIndexOf(OUTCOME) : -1
    if (at < 0) return []
    const line = `[e${item.ordinal} ACT]: ${item.line.slice(at + OUTCOME.length)}`
    return [{ ...item, kind: 'receipt' as const, tokens: estimateTokens(line) + 1, line }]
  })
}

type SpineBudget = Readonly<{ avail: number; receiptCap: number }>
type SpineTake = { kept: Set<number>; used: number; usedReceipts: number }

export function decileIndexOf(ordinal: number, maxPosition: number): number {
  return Math.min(9, Math.floor((ordinal / (maxPosition + 1)) * 10))
}

function limitSpineReceipts(
  ordered: readonly SpineItem[],
  avail: number,
  receiptCap: number,
  receiptMaxShare: number,
): readonly SpineItem[] {
  if (receiptMaxShare >= 0.99) return ordered
  const nonReceipt = ordered
    .filter(item => item.kind !== 'receipt')
    .reduce((sum, item) => sum + item.tokens, 0)
  const receipts = ordered.filter(item => item.kind === 'receipt')
  const receiptTokens = receipts.reduce((sum, item) => sum + item.tokens, 0)
  if (nonReceipt + Math.min(receiptTokens, receiptCap) > avail || receiptTokens <= receiptCap)
    return ordered
  const sorted = [...receipts].sort(
    (left, right) => right.signal - left.signal || right.ordinal - left.ordinal,
  )
  const kept = new Set<number>()
  let used = 0
  for (const item of sorted) {
    if (used + item.tokens > receiptCap) continue
    kept.add(item.ordinal)
    used += item.tokens
  }
  return ordered.filter(item => item.kind !== 'receipt' || kept.has(item.ordinal))
}

function canTakeSpine(
  take: SpineTake,
  budget: SpineBudget,
  ordered: readonly SpineItem[],
  index: number,
  cap: number,
): boolean {
  const item = ordered[index]
  if (item === undefined || take.used + item.tokens > cap) return false
  if (item.kind === 'receipt' && take.usedReceipts + item.tokens > budget.receiptCap) return false
  return true
}

function takeSpine(take: SpineTake, ordered: readonly SpineItem[], index: number): void {
  const item = ordered[index]
  if (item === undefined) return
  take.kept.add(index)
  take.used += item.tokens
  if (item.kind === 'receipt') take.usedReceipts += item.tokens
}

function decileReceiptCandidates(
  ordered: readonly SpineItem[],
  kept: ReadonlySet<number>,
  decile: number,
  maxPosition: number,
): { item: SpineItem; index: number }[] {
  const candidates: { item: SpineItem; index: number }[] = []
  ordered.forEach((item, index) => {
    if (kept.has(index) || item.kind !== 'receipt') return
    if (decileIndexOf(item.ordinal, maxPosition) !== decile) return
    candidates.push({ item, index })
  })
  candidates.sort(
    (left, right) => right.item.signal - left.item.signal || right.item.ordinal - left.item.ordinal,
  )
  return candidates
}

function seedSpineDecileReceipts(
  ordered: readonly SpineItem[],
  take: SpineTake,
  budget: SpineBudget,
  receiptMaxShare: number,
  maxPosition: number,
  by: StateFoldedWzConfiguration,
): void {
  if (receiptMaxShare >= 0.99) return
  const reserved = Math.min(
    by.spineReceiptReserveMost,
    receiptMaxShare * by.spineReceiptReserveShare,
  )
  const reserve = Math.max(160, Math.floor(budget.avail * reserved))
  const perDecileReceipt = Math.max(24, Math.floor(reserve / 10))
  for (let decile = 0; decile < 10; decile += 1)
    seedDecileReceipts(ordered, take, budget, decile, perDecileReceipt, maxPosition)
}

function seedDecileReceipts(
  ordered: readonly SpineItem[],
  take: SpineTake,
  budget: SpineBudget,
  decile: number,
  perDecileReceipt: number,
  maxPosition: number,
): void {
  let decileUsed = 0
  for (const { item, index } of decileReceiptCandidates(ordered, take.kept, decile, maxPosition)) {
    const fits = decileUsed + item.tokens <= perDecileReceipt
    if (!fits || !canTakeSpine(take, budget, ordered, index, budget.avail)) continue
    takeSpine(take, ordered, index)
    decileUsed += item.tokens
  }
}

function selectSpineRecentNonReceipts(
  ordered: readonly SpineItem[],
  take: SpineTake,
  budget: SpineBudget,
  count: number,
  by: StateFoldedWzConfiguration,
): void {
  const recentFloor = Math.floor(count * by.spineRecentFrom)
  const recentCap = Math.floor(budget.avail * by.spineRecentShare)
  for (let index = count - 1; index >= recentFloor; index -= 1) {
    const item = ordered[index]
    if (item === undefined || take.kept.has(index) || item.kind === 'receipt') continue
    if (canTakeSpine(take, budget, ordered, index, recentCap)) takeSpine(take, ordered, index)
  }
}

function compareSpineIndex(ordered: readonly SpineItem[], left: number, right: number): number {
  const l = ordered[left]
  const r = ordered[right]
  if (l === undefined || r === undefined) return left - right
  const kind = (l.kind === 'receipt' ? 1 : 0) - (r.kind === 'receipt' ? 1 : 0)
  return kind || r.signal - l.signal || r.ordinal - l.ordinal
}

function bucketSpineIndexes(
  ordered: readonly SpineItem[],
  kept: ReadonlySet<number>,
  maxPosition: number,
): number[][] {
  const buckets: number[][] = Array.from({ length: 10 }, () => [])
  ordered.forEach((item, index) => {
    if (!kept.has(index)) (buckets[decileIndexOf(item.ordinal, maxPosition)] ?? []).push(index)
  })
  return buckets
}

function fillSpineBuckets(
  ordered: readonly SpineItem[],
  take: SpineTake,
  budget: SpineBudget,
  maxPosition: number,
): void {
  const remaining = Math.max(0, budget.avail - take.used)
  const perDecileCap = Math.max(120, Math.floor(remaining / 10))
  const buckets = bucketSpineIndexes(ordered, take.kept, maxPosition)
  const compare = (left: number, right: number) => compareSpineIndex(ordered, left, right)
  for (const bucket of buckets) {
    let decileUsed = 0
    for (const index of [...bucket].sort(compare)) {
      const item = ordered[index]
      if (item === undefined) continue
      if (decileUsed + item.tokens > perDecileCap) continue
      if (!canTakeSpine(take, budget, ordered, index, budget.avail)) continue
      takeSpine(take, ordered, index)
      decileUsed += item.tokens
    }
  }
}

function fillSpineLeftover(
  ordered: readonly SpineItem[],
  take: SpineTake,
  budget: SpineBudget,
): void {
  if (take.used >= budget.avail) return
  const compare = (left: number, right: number) => compareSpineIndex(ordered, left, right)
  const leftover = ordered
    .map((_, index) => index)
    .filter(index => !take.kept.has(index))
    .sort(compare)
  for (const index of leftover) {
    if (canTakeSpine(take, budget, ordered, index, budget.avail)) takeSpine(take, ordered, index)
  }
}

function chooseSpineLines(
  ordered: readonly SpineItem[],
  avail: number,
  receiptMaxShare: number,
  receiptCap: number,
  by: StateFoldedWzConfiguration,
): string[] {
  const count = ordered.length
  const last = ordered[count - 1]
  const maxPosition = Math.max(1, last?.ordinal ?? 1)
  const take: SpineTake = { kept: new Set<number>(), used: 0, usedReceipts: 0 }
  const budget: SpineBudget = { avail, receiptCap }
  seedSpineDecileReceipts(ordered, take, budget, receiptMaxShare, maxPosition, by)
  selectSpineRecentNonReceipts(ordered, take, budget, count, by)
  fillSpineBuckets(ordered, take, budget, maxPosition)
  fillSpineLeftover(ordered, take, budget)
  const chosen = [...take.kept].sort((left, right) => left - right)
  return chosen.map(index => ordered[index]?.line ?? '')
}

export function buildSpine(
  items: readonly SpineItem[],
  budgetTokens: number,
  receiptMaxShare: number,
  by: StateFoldedWzConfiguration,
  header = SPINE_HEADER,
): string {
  if (items.length === 0) return ''
  const headerTokens = estimateTokens(header) + 24
  const avail = Math.max(160, budgetTokens - headerTokens)
  // Receipts keep to their share while there are findings to tell; what findings leave is theirs.
  const findings = items.reduce((sum, item) => sum + (item.kind === 'receipt' ? 0 : item.tokens), 0)
  const receiptCap = Math.max(Math.floor(avail * receiptMaxShare), avail - findings)
  const ordered = limitSpineReceipts(
    [...items].sort((left, right) => left.ordinal - right.ordinal),
    avail,
    receiptCap,
    receiptMaxShare,
  )
  if (ordered.length === 0) return ''
  const total = ordered.reduce((sum, item) => sum + item.tokens, 0)
  if (total <= avail) return [header, ...ordered.map(item => item.line)].join('\n')
  const lines = chooseSpineLines(ordered, avail, receiptMaxShare, receiptCap, by)
  return [header, ...lines].join('\n')
}

type SpineCollect = {
  spine: Map<number, SpineItem>
  roNames: string[]
  roStart: FoldEntry | null
}

/** Whether a call only read: as its result was written down, else by the names other harnesses give such tools. */
function isReadOnly(call: FoldCall, results: ReadonlyMap<string, FoldResult>): boolean {
  const name = call.name.toLowerCase()
  if (ANSWERED_TOOLS.has(name)) return false
  return results.get(call.callId)?.readOnly === true || READ_ONLY_TOOLS.has(name)
}

function flushReadOnlyRun(
  state: SpineCollect,
  ordinals: ReadonlyMap<RecordEntryRef, number>,
  by: StateFoldedWzConfiguration,
): void {
  const { roStart, roNames } = state
  state.roNames = []
  state.roStart = null
  if (roStart === null) return
  const ordinal = ordinals.get(roStart.ref) ?? roStart.index
  const uniq = [...new Set(roNames)].slice(0, by.spineCallsNamed)
  const line = `[e${ordinal} ACT]: Read/Search x${roNames.length} (${uniq.join(', ')})`
  state.spine.set(ordinal, {
    ordinal,
    kind: 'receipt',
    signal: by.signalReads,
    tokens: estimateTokens(line) + 1,
    line,
  })
}

function pushReadOnlyNames(
  state: SpineCollect,
  calls: readonly FoldCall[],
  by: StateFoldedWzConfiguration,
): void {
  for (const call of calls) state.roNames.push(callText(call, by))
}

type FoldResult = Readonly<{
  text: string
  grouped: boolean
  supersededBy: number | null
  outcome?: FoldEntry['outcome']
  readOnly: boolean
}>

function receiptEntries(
  calls: readonly FoldCall[],
  rawTxt: string,
  resultByCallId: ReadonlyMap<string, FoldResult>,
  by: StateFoldedWzConfiguration,
): string[] {
  const receipts: { line: string; well: boolean }[] = []
  for (const call of calls) {
    const result = resultByCallId.get(call.callId)
    const well = result === undefined || wentWell(result, by)
    // Beside words a read is left out unless it came to nothing.
    if (isReadOnly(call, resultByCallId) && rawTxt.length > 0 && well) continue
    const target = callText(call, by)
    if (result === undefined) receipts.push({ line: target, well })
    else if (result.supersededBy !== null)
      receipts.push({ line: `${target}->superseded-by=e${result.supersededBy}`, well })
    else {
      const told = { urlAnchors: result.grouped, outcome: result.outcome }
      receipts.push({ line: `${target}->${extractToolOutcomeMicro(result.text, told, by)}`, well })
    }
  }
  return told(receipts, rawTxt.length > 0 ? by.spineReceiptsBesideWords : by.spineReceiptsAlone)
}

/** As many as there is room for, in their order; what went wrong is told before what went well. */
function told(receipts: readonly { line: string; well: boolean }[], most: number): string[] {
  const rest = Math.max(0, most - receipts.filter(({ well }) => !well).length)
  const well = new Set(receipts.filter(receipt => receipt.well).slice(0, rest))
  const chosen = receipts.filter(receipt => !receipt.well || well.has(receipt)).slice(0, most)
  const left = receipts.length - chosen.length
  return [...chosen.map(({ line }) => line), ...(left > 0 ? [`+${left} more`] : [])]
}

function mutatingCallTag(calls: readonly FoldCall[], most: number): string {
  if (calls.length === 0) return ''
  return ` [->${calls
    .slice(0, most)
    .map(call => call.said.tool)
    .join(', ')}]`
}

function clipAssistant(flat: string, epoch: number, by: StateFoldedWzConfiguration): string {
  const clipLimit = Math.max(
    by.spineReplyLeastChars,
    by.spineReplyMostChars - Math.max(0, epoch - 1) * by.spineReplyCharsPerFold,
  )
  if (flat.length <= clipLimit) return flat
  const head = Math.floor(clipLimit * by.spineReplyHeadShare)
  const tail = Math.max(by.spineReplyTailLeastChars, clipLimit - head - 10)
  return `${flat.slice(0, head)} ... ${flat.slice(-tail)}`
}

function assistantSpineLine(
  ordinal: number,
  rawTxt: string,
  calls: readonly FoldCall[],
  rcSuffix: string,
  epoch: number,
  by: StateFoldedWzConfiguration,
): string {
  const callTag = mutatingCallTag(calls, by.spineCallsNamed)
  const flat = clipAssistant(flattenText(rawTxt), epoch, by)
  return `[e${ordinal} ASST${callTag}]: ${flat}${rcSuffix}`
}

function appendAssistantSpine(
  state: SpineCollect,
  entry: FoldEntry,
  ordinal: number,
  rawTxt: string,
  resultByCallId: ReadonlyMap<string, FoldResult>,
  epoch: number,
  by: StateFoldedWzConfiguration,
): void {
  const receipts = receiptEntries(entry.calls, rawTxt, resultByCallId, by)
  if (rawTxt.length === 0) {
    if (receipts.length === 0) return
    const line = `[e${ordinal} ACT]: ${receipts.join('; ')}`
    state.spine.set(ordinal, {
      ordinal,
      kind: 'receipt',
      signal: quotaAmount(line) ? by.signalTellingReceipt : by.signalReceipt,
      tokens: estimateTokens(line) + 1,
      line,
    })
    return
  }
  const rcSuffix = receipts.length > 0 ? `${OUTCOME}${receipts.join('; ')}` : ''
  const line = assistantSpineLine(ordinal, rawTxt, entry.calls, rcSuffix, epoch, by)
  state.spine.set(ordinal, {
    ordinal,
    kind: 'assistant',
    signal: scoreAssistantSignal(rawTxt + rcSuffix, receipts.length > 0, by) + by.signalReply,
    tokens: estimateTokens(line) + 1,
    line,
  })
}

function collectResultTexts(
  input: SpineSource,
  superseded: ReadonlyMap<RecordEntryRef, number>,
): Map<string, FoldResult> {
  const resultByCallId = new Map<string, FoldResult>()
  for (const entry of foldEntriesOf(input.history.entries, input.history.logOrder)) {
    if (entry.resultCallId === null || resultByCallId.has(entry.resultCallId)) continue
    const by = superseded.get(entry.ref)
    resultByCallId.set(entry.resultCallId, {
      text: entry.text,
      grouped: entry.group !== null,
      supersededBy: by ?? null,
      outcome: entry.outcome,
      readOnly: entry.readOnly === true,
    })
  }
  return resultByCallId
}

function callNamesOf(entries: readonly FoldEntry[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const entry of entries) {
    for (const call of entry.calls) if (!names.has(call.callId)) names.set(call.callId, call.name)
  }
  return names
}

function addSupersededSpine(
  state: SpineCollect,
  entries: readonly FoldEntry[],
  superseded: ReadonlyMap<RecordEntryRef, number>,
  ordinals: ReadonlyMap<RecordEntryRef, number>,
  by: StateFoldedWzConfiguration,
): void {
  const names = callNamesOf(entries)
  for (const entry of entries) {
    const latest = superseded.get(entry.ref)
    if (latest === undefined) continue
    const ordinal = ordinals.get(entry.ref) ?? entry.index
    const name = (entry.resultCallId === null ? undefined : names.get(entry.resultCallId)) ?? 'tool'
    const options = { urlAnchors: true, outcome: entry.outcome }
    const micro = extractToolOutcomeMicro(entry.text, options, by)
    const line = `[e${ordinal} ACT ${name} superseded-by=e${latest} ${micro}]`
    state.spine.set(ordinal, {
      ordinal,
      kind: 'receipt',
      signal: by.signalSuperseded,
      tokens: estimateTokens(line) + 1,
      line,
    })
  }
}

export function* collectSpine(
  input: SpineSource,
  priorSpine: ReadonlyMap<number, SpineItem>,
  summarized: readonly FoldEntry[],
  ordinals: ReadonlyMap<RecordEntryRef, number>,
  epoch: number,
  by: StateFoldedWzConfiguration,
): Generator<void, SpineItem[]> {
  const superseded = supersededOf(summarized, ordinals)
  const resultByCallId = collectResultTexts(input, superseded)
  const state: SpineCollect = { spine: new Map(priorSpine), roNames: [], roStart: null }
  addSupersededSpine(state, summarized, superseded, ordinals, by)
  const freshOrdered = summarized
    .filter(entry => !isPriorFolded(entry))
    .sort((left, right) => left.index - right.index)
  for (const entry of freshOrdered) {
    if (entry.role !== 'assistant') continue
    const ordinal = ordinals.get(entry.ref) ?? entry.index
    const rawTxt = entry.text.trim()
    const reads =
      entry.calls.length > 0 && entry.calls.every(call => isReadOnly(call, resultByCallId))
    const missed = entry.calls.some(call => {
      const result = resultByCallId.get(call.callId)
      return result !== undefined && !wentWell(result, by)
    })
    if (rawTxt.length === 0 && reads && !missed) {
      if (state.roStart === null) state.roStart = entry
      pushReadOnlyNames(state, entry.calls, by)
      continue
    }
    flushReadOnlyRun(state, ordinals, by)
    yield
    appendAssistantSpine(state, entry, ordinal, rawTxt, resultByCallId, epoch, by)
  }
  flushReadOnlyRun(state, ordinals, by)
  return [...state.spine.values()].sort((left, right) => left.ordinal - right.ordinal)
}
