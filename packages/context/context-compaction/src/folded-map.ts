import type { CompactionInput } from '@omne-harness/agent-contract'
import type { RecordEntryRef } from '@omne-harness/message'
import { isPriorFolded, supersededOf, type FoldEntry, type FoldRole } from './folded-entries.ts'
import {
  CJK_SEG_RE,
  UNICODE_SCRIPT_RE,
  WORD_RE,
  estimateTokens,
  flattenText,
  isAnchorTerm,
  isMachineNumber,
  normalizeTerm,
  upperCount,
} from './folded-text.ts'
import { hasNonAscii, matches, type FoldCall } from './folded-receipts.ts'
import { decileIndexOf } from './folded-spine.ts'

export type MapItem = { start: number; end: number; tokens: number; line: string }

export const MAP_HEADER =
  '## Whole-Timeline Stratified BM25 Episode Map & Versioned Cold-Log Coordinates'

type TermEntry = { value: number; surface: string }
type EpisodeTerms = { tf: Map<string, TermEntry> }
type EpisodeChunk = readonly { entry: FoldEntry; ordinal: number }[]

function roleTermWeight(role: FoldRole): number {
  if (role === 'user') return 3.4
  if (role === 'assistant') return 1.5
  return 0.85
}

function callScanText(call: FoldCall): string {
  const args = call.arguments
  if (args.length <= 2400) return `${call.name} ${args}`
  const middle = Math.floor(args.length / 2)
  return `${call.name} ${args.slice(0, 1200)} ${args.slice(middle - 600, middle + 600)} ${args.slice(-1000)}`
}

function textScanOf({ role, text }: FoldEntry): string {
  if (role === 'user') return text.slice(0, 8000)
  if (role === 'assistant')
    return text.slice(0, 3500) + (text.length > 3500 ? ` ${text.slice(-1500)}` : '')
  return text.slice(0, 1600) + (text.length > 1600 ? ` ${text.slice(-800)}` : '')
}

/** A number a machine made up is a word only where it was spoken of: in an answer or a call it says nothing of the content. */
function addWordTerms(
  tf: Map<string, TermEntry>,
  scan: string,
  weight: number,
  isSpoken: boolean,
): void {
  for (const raw of matches(WORD_RE, scan)) {
    const word = normalizeTerm(raw)
    if (!isAnchorTerm(word) || (!isSpoken && isMachineNumber(word))) continue
    const lower = word.toLowerCase()
    const existing = tf.get(lower)
    if (existing === undefined) {
      tf.set(lower, { value: weight, surface: word })
      continue
    }
    existing.value += weight
    if (upperCount(word) > upperCount(existing.surface)) existing.surface = word
  }
}

function addUnicodeTerms(tf: Map<string, TermEntry>, scan: string, weight: number): void {
  for (const unicode of matches(UNICODE_SCRIPT_RE, scan.slice(0, 4000))) {
    if (!hasNonAscii(unicode)) continue
    const lower = unicode.toLowerCase()
    const existing = tf.get(lower)
    if (existing === undefined) tf.set(lower, { value: weight * 1.15, surface: unicode })
    else existing.value += weight * 1.15
  }
}

function addCjkTerms(tf: Map<string, TermEntry>, scan: string, weight: number): void {
  for (const cjk of matches(CJK_SEG_RE, scan.slice(0, 2500))) {
    if (cjk.length < 2) continue
    const existing = tf.get(cjk)
    if (existing === undefined) tf.set(cjk, { value: weight * 0.85, surface: cjk })
    else existing.value += weight * 0.85
  }
}

function hasCjkRole(role: FoldRole): boolean {
  return role === 'user' || role === 'assistant'
}

const termsOfEntries = new WeakMap<FoldEntry, ReadonlyMap<string, TermEntry>>()

/** The terms of one entry with their weights: the costly part of the map, gathered once for each entry. */
export function entryTerms(entry: FoldEntry): ReadonlyMap<string, TermEntry> {
  const known = termsOfEntries.get(entry)
  if (known !== undefined) return known
  const tf = new Map<string, TermEntry>()
  const weight = roleTermWeight(entry.role)
  const text = textScanOf(entry)
  const calls = entry.calls.map(callScanText).join(' ')
  const scan = entry.calls.length === 0 ? text : `${text} ${calls}`
  addWordTerms(tf, text, weight, entry.role !== 'tool')
  addWordTerms(tf, calls, weight, false)
  addUnicodeTerms(tf, scan, weight)
  if (hasCjkRole(entry.role)) addCjkTerms(tf, scan, weight)
  termsOfEntries.set(entry, tf)
  return tf
}

function episodeTerms(chunk: EpisodeChunk): EpisodeTerms {
  const tf = new Map<string, TermEntry>()
  for (const { entry } of chunk)
    for (const [term, { value, surface }] of entryTerms(entry)) {
      const existing = tf.get(term)
      if (existing === undefined) {
        tf.set(term, { value, surface })
        continue
      }
      existing.value += value
      if (upperCount(surface) > upperCount(existing.surface)) existing.surface = surface
    }
  return { tf }
}

function freshMapEntries(
  summarized: readonly FoldEntry[],
  ordinals: ReadonlyMap<RecordEntryRef, number>,
  superseded: ReadonlyMap<RecordEntryRef, number>,
): { entry: FoldEntry; ordinal: number }[] {
  return (
    summarized
      .filter(entry => !isPriorFolded(entry))
      .filter(entry => !superseded.has(entry.ref))
      // What tells the agent of the state of things is told whole again after a compaction.
      .filter(entry => entry.role !== 'system_reminder' || entry.delivered === true)
      .filter(entry => entry.text.trim().length > 0 || entry.calls.length > 0)
      .map(entry => ({ entry, ordinal: ordinals.get(entry.ref) ?? entry.index }))
  )
}

function chunkEntries(
  fresh: readonly { entry: FoldEntry; ordinal: number }[],
  step: number,
): { entry: FoldEntry; ordinal: number }[][] {
  const chunks: { entry: FoldEntry; ordinal: number }[][] = []
  for (let at = 0; at < fresh.length; at += step) chunks.push(fresh.slice(at, at + step))
  return chunks
}

function documentFrequencies(terms: readonly EpisodeTerms[]): Map<string, number> {
  const df = new Map<string, number>()
  for (const { tf } of terms) {
    for (const term of tf.keys()) df.set(term, (df.get(term) ?? 0) + 1)
  }
  return df
}

function isCommonTerm(lower: string, df: ReadonlyMap<string, number>, nEps: number): boolean {
  return nEps >= 10 && (df.get(lower) ?? 0) > Math.floor(nEps * 0.45)
}

function surfaceSpecificity(surface: string): number {
  let spec = 1
  if (/[_/.:]/u.test(surface)) spec += 0.85
  if (/\d/u.test(surface) && /[A-Za-z]/u.test(surface)) spec += 0.85
  if (upperCount(surface) >= 2) spec += 0.75
  return spec
}

function anchorTermsOf(
  tf: ReadonlyMap<string, TermEntry>,
  df: ReadonlyMap<string, number>,
  nEps: number,
): string {
  const scored: { score: number; surface: string }[] = []
  for (const [lower, { value, surface }] of tf) {
    if (isCommonTerm(lower, df, nEps)) continue
    const idf = Math.log(1 + nEps / (1 + (df.get(lower) ?? 0)))
    scored.push({ score: Math.log1p(value) * surfaceSpecificity(surface) * idf, surface })
  }
  scored.sort((left, right) => right.score - left.score)
  return scored
    .slice(0, 9)
    .map(item => item.surface)
    .join(', ')
}

function isSkippableNote(clean: string): boolean {
  if (clean.length === 0) return true
  if (clean.startsWith('<task-notification>')) return true
  if (clean.startsWith('<command-message>loop')) return true
  return clean === '[Request interrupted by user]'
}

function maybeAssistantSnip(
  entry: FoldEntry,
  ordinal: number,
  clean: string,
  aSnips: string[],
): void {
  if (entry.role !== 'assistant' || entry.calls.length > 0 || aSnips.length >= 1) return
  aSnips.push(`e${ordinal} A:${clean.slice(0, 78)}`)
}

function episodeNotes(chunk: EpisodeChunk): string {
  const uSnips: string[] = []
  const aSnips: string[] = []
  for (const { entry, ordinal } of chunk) {
    const clean = flattenText(entry.text)
    if (isSkippableNote(clean)) continue
    if (entry.role === 'user') {
      uSnips.push(`e${ordinal} U:${clean.slice(0, 78)}`)
      continue
    }
    maybeAssistantSnip(entry, ordinal, clean, aSnips)
  }
  const picked = uSnips.length <= 2 ? uSnips : [uSnips[0] ?? '', uSnips.at(-1) ?? '']
  return [...picked, ...aSnips.slice(0, 1)].filter(note => note.length > 0).join(' ; ')
}

function mapLocation(archive: string | null, prevRef: RecordEntryRef | undefined): string {
  const location: string[] = []
  if (archive !== null) location.push(`session="${archive}"`)
  if (prevRef !== undefined) location.push(`after="${prevRef}"`)
  return location.length > 0 ? ` (${location.join(', ')})` : ''
}

function formatMapLine(
  first: { entry: FoldEntry; ordinal: number },
  last: { entry: FoldEntry; ordinal: number },
  anchors: string,
  notes: string,
  loc: string,
): string {
  return `- e${first.ordinal}..e${last.ordinal}${loc}: [${anchors}] ${notes}`.trimEnd()
}

function episodeItem(
  chunk: EpisodeChunk,
  terms: EpisodeTerms | undefined,
  df: ReadonlyMap<string, number>,
  nEps: number,
  before: (entry: FoldEntry) => RecordEntryRef | undefined,
  archive: string | null,
): MapItem | null {
  const first = chunk[0]
  const last = chunk[chunk.length - 1]
  if (first === undefined || last === undefined) return null
  const anchors = anchorTermsOf(terms?.tf ?? new Map(), df, nEps)
  const notes = episodeNotes(chunk)
  const loc = mapLocation(archive, before(first.entry))
  const line = formatMapLine(first, last, anchors, notes, loc)
  return {
    start: first.ordinal,
    end: last.ordinal,
    tokens: estimateTokens(line) + 1,
    line,
  }
}

/** The position in the log to read an entry from: the one before it in the view, or where the compaction before it ends. */
function readsFrom(input: CompactionInput, summarized: readonly FoldEntry[]) {
  const ends = new Map(summarized.map(entry => [entry.ref, entry.coveredTo] as const))
  return (entry: FoldEntry): RecordEntryRef | undefined => {
    const previous = entry.index > 0 ? input.history.logOrder[entry.index - 1] : undefined
    return previous === undefined ? undefined : (ends.get(previous) ?? previous)
  }
}

function* addMapEpisodes(
  map: Map<number, MapItem>,
  fresh: readonly { entry: FoldEntry; ordinal: number }[],
  before: (entry: FoldEntry) => RecordEntryRef | undefined,
  archive: string | null,
): Generator<void, void> {
  if (fresh.length === 0) return
  const targetEpisodes = Math.min(90, Math.max(16, Math.floor(fresh.length / 20)))
  const step = Math.max(1, Math.ceil(fresh.length / Math.max(1, targetEpisodes)))
  const chunks = chunkEntries(fresh, step)
  const terms = chunks.map(chunk => episodeTerms(chunk))
  const df = documentFrequencies(terms)
  const nEps = Math.max(1, chunks.length)
  for (const [index, chunk] of chunks.entries()) {
    const item = episodeItem(chunk, terms[index], df, nEps, before, archive)
    if (item !== null) map.set(item.start, item)
    yield
  }
}

type MapState = { kept: Set<number>; used: number }

function mapBucketIndexes(lines: readonly MapItem[], maxPosition: number): MapItem[][] {
  const buckets: MapItem[][] = Array.from({ length: 10 }, () => [])
  for (const item of lines) {
    const decile = decileIndexOf(item.start, maxPosition)
    ;(buckets[decile] ?? []).push(item)
  }
  return buckets
}

function takeMapItem(item: MapItem | undefined, state: MapState, avail: number): void {
  if (item === undefined || state.kept.has(item.start)) return
  if (state.used + item.tokens > avail) return
  state.kept.add(item.start)
  state.used += item.tokens
}

function bucketSampleIndexes(length: number, want: number): number[] {
  const indices = new Set<number>([0, length - 1])
  for (let at = 0; at < want; at += 1) {
    const index = Math.min(length - 1, Math.round((at * (length - 1)) / Math.max(1, want - 1)))
    indices.add(index)
  }
  return [...indices].sort((left, right) => left - right)
}

function fillMapBucket(
  bucket: readonly MapItem[],
  state: MapState,
  perDecile: number,
  avail: number,
): void {
  const bucketTokens = bucket.reduce((sum, item) => sum + item.tokens, 0)
  if (bucketTokens <= perDecile) {
    for (const item of bucket) takeMapItem(item, state, avail)
    return
  }
  const average = Math.max(18, Math.floor(bucketTokens / bucket.length))
  const want = Math.max(1, Math.floor(perDecile / average))
  for (const index of bucketSampleIndexes(bucket.length, want))
    takeMapItem(bucket[index], state, avail)
}

function fillMapLeftovers(lines: readonly MapItem[], state: MapState, avail: number): void {
  if (state.used >= avail) return
  for (const item of [...lines].reverse()) takeMapItem(item, state, avail)
}

function selectMapLines(lines: readonly MapItem[], avail: number): string[] {
  const maxPosition = Math.max(1, lines[lines.length - 1]?.start ?? 1)
  const perDecile = Math.max(100, Math.floor(avail / 10))
  const buckets = mapBucketIndexes(lines, maxPosition)
  const state: MapState = { kept: new Set<number>(), used: 0 }
  for (const bucket of buckets)
    if (bucket.length > 0) fillMapBucket(bucket, state, perDecile, avail)
  fillMapLeftovers(lines, state, avail)
  return lines.filter(item => state.kept.has(item.start)).map(item => item.line)
}

export function* collectMap(
  input: CompactionInput,
  summarized: readonly FoldEntry[],
  priorMap: ReadonlyMap<number, MapItem>,
  archive: string | null,
  ordinals: ReadonlyMap<RecordEntryRef, number>,
): Generator<void, MapItem[]> {
  const fresh = freshMapEntries(summarized, ordinals, supersededOf(summarized, ordinals))
  const map = new Map<number, MapItem>(priorMap)
  yield* addMapEpisodes(map, fresh, readsFrom(input, summarized), archive)
  return [...map.values()].sort((left, right) => left.start - right.start)
}

export function buildMap(lines: readonly MapItem[], budgetTokens: number): string {
  if (lines.length === 0) return ''
  const headerTokens = estimateTokens(MAP_HEADER) + 24
  const avail = Math.max(120, budgetTokens - headerTokens)
  const total = lines.reduce((sum, item) => sum + item.tokens, 0)
  if (total <= avail) return [MAP_HEADER, ...lines.map(item => item.line)].join('\n')
  const chosen = selectMapLines(lines, avail)
  return chosen.length === 0 ? '' : [MAP_HEADER, ...chosen].join('\n')
}
