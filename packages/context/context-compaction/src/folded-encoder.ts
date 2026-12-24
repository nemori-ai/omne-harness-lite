import type { CompactionInput } from '@omne-harness/agent-contract'
import type { RecordEntryRef } from '@omne-harness/message'
import type { StateFoldedWzConfiguration } from './default-configuration.ts'
import { foldEntriesOf, isPriorFolded, type FoldEntry } from './folded-entries.ts'
import { estimateTokens } from './folded-text.ts'
import type { FoldMeta } from './folded-progress.ts'
import {
  LEDGER_HEADER,
  LEDGER_LINE_RE,
  LEFT_OUT_RE,
  NOTHING_LEFT_OUT,
  buildUserLedger,
  collectLedger,
  type LedgerItem,
  type LeftOut,
} from './folded-ledger.ts'
import { MAP_HEADER, buildMap, collectMap, type MapItem } from './folded-map.ts'
import { buildStatements, latestStatements, statementsIn, type Statement } from './folded-recent.ts'
import { scoreAssistantSignal } from './folded-receipts.ts'
import { atOnce } from './stretches.ts'
import {
  CHANGES_HEADER,
  SPINE_HEADER,
  buildSpine,
  changesOf,
  collectSpine,
  type SpineItem,
} from './folded-spine.ts'

export type FoldEncodeKind = 'compaction' | 'baton'
export type FoldEncodeRequest = Readonly<{
  input: CompactionInput
  summarized: readonly FoldEntry[]
  kind: FoldEncodeKind
  genre: 'dialogue' | 'trajectory'
  configuration: StateFoldedWzConfiguration
  budgetTokens: number
  meta: FoldMeta
  diagnostic?: string
}>

const META_LINE_RE = /^\[OMNE_FOLD_META epoch=(\d+) inv=(\d+) mut=(\d+(?:\.\d+)?) dup=(\d+)\]$/
const LABELS_LINE_RE = /^\[OMNE_FOLD_LABELS base=(\d+)\]$/
const SPINE_LINE_RE = /^\[e(\d+) /
const MAP_LINE_RE = /^- e(\d+)\.\.e(\d+)[ :]/
const SESSION_GROUP_RE = /^### session="(.*)"$/

export function syntaxCard(archive: string | null): string {
  if (archive === null)
    return [
      '[Session Log Access] Every omitted entry remains verbatim in the original log.',
      'Labels `e<number>` are chronological markers; later positions supersede earlier ones when a value or plan was revised.',
    ].join('\n')
  return [
    `[Session Log Access — archive: "${archive}". Every omitted entry remains verbatim in the session log; call \`Sessions\` with these wrapped JSON shapes:]`,
    '1. Search across sessions of this tenant (omit `sessions` to search all of them; all terms in `text` must appear in one message, or use `regex`):',
    '   {"command":"search","params":{"text":["DistinctiveTerm"],"limit":15}}',
    '2. Read a session verbatim from a coordinate (pass `session` and the `after` reference from a map line; `read` has no `limit`; omit `after` to start at the beginning of that session):',
    `   {"command":"read","params":{"session":"${archive}","after":"<after-ref>"}}`,
    '3. Continue from a read response `next` token:',
    `   {"command":"read","params":{"session":"${archive}","cursor":"<next-token>"}}`,
    '4. Chronological state: when a value or plan was revised, later positions supersede earlier ones.',
    'Map and ledger labels `e<number>` are chronological markers; to read verbatim, pass the `session` and `after` reference printed in the map line.',
  ].join('\n')
}

const EPISTEMIC_RULES = [
  'Epistemic & Attribution Rules for Session Recall:',
  '- User-Stated vs Assistant-Suggested: lines under the User-Turn Ledger are what the USER stated, chose, or did; assistant replies often list extra options or examples the user never adopted. Count or attribute only what the user stated or confirmed. A ledger line that opens with "[sent by the system]" is an input nobody typed: work handed to this session, a report, or how a background call ended.',
  '- State Updates vs Self-Contradictions: when a mutable metric, schedule, or target evolved over time, report the latest state; HOWEVER, if the user made two mutually incompatible claims about past history, explicitly report BOTH conflicting statements.',
  '- Whole-Timeline Macro Progression: when asked how a topic, project, or focus evolved in order, synthesize macro-stages spanning the ENTIRE timeline from the earliest entries through the latest retained tail.',
  '- No Hallucination: if a requested detail or premise was never stated in the session (even after `Sessions` search/read), answer "unknown". A `[Left out until now: ...]` line says that the ledger does not hold all the user stated: search before answering so.',
].join('\n')

export type PriorArtifacts = {
  ledger: Map<number, LedgerItem>
  leftOut: LeftOut
  statements: readonly Statement[]
  spine: Map<number, SpineItem>
  map: Map<number, MapItem>
  meta: FoldMeta | null
  blocks: number
  carriedMax: number
  /** What the labels of this session stand above, where the fold says it. */
  base: number | null
}

type PriorCarry = {
  ledger: Map<number, LedgerItem>
  leftOut: LeftOut
  spine: Map<number, SpineItem>
  map: Map<number, MapItem>
  meta: FoldMeta | null
  archive: string | null
  carriedMax: number
  base: number | null
}

function applyMetaLine(state: PriorCarry, trimmed: string): boolean {
  const matched = META_LINE_RE.exec(trimmed)
  if (matched === null) return false
  state.meta = {
    epoch: Number(matched[1]),
    inv: Number(matched[2]),
    mut: Number(matched[3]),
    dup: Number(matched[4]),
  }
  return true
}

function applyLabelsLine(state: PriorCarry, trimmed: string): boolean {
  const matched = LABELS_LINE_RE.exec(trimmed)
  if (matched === null) return false
  state.base = Number(matched[1])
  return true
}

function applyGroupLine(state: PriorCarry, trimmed: string): boolean {
  const group = SESSION_GROUP_RE.exec(trimmed)
  if (group === null) return false
  state.archive = (group[1] ?? '') === '' ? null : (group[1] ?? null)
  return true
}

function applyLedgerLine(state: PriorCarry, line: string): boolean {
  const matched = LEDGER_LINE_RE.exec(line)
  if (matched === null) return false
  const ordinal = Number(matched[1])
  state.ledger.set(ordinal, { ordinal, archive: state.archive, text: matched[2] ?? '' })
  state.carriedMax = Math.max(state.carriedMax, ordinal)
  return true
}

function applyLeftOutLine(state: PriorCarry, line: string): boolean {
  const matched = LEFT_OUT_RE.exec(line)
  if (matched === null) return false
  state.leftOut = {
    said: Number(matched[1] ?? 0),
    first: Number(matched[2] ?? 0),
    last: Number(matched[3] ?? 0),
    sent: Number(matched[4]),
  }
  state.carriedMax = Math.max(state.carriedMax, state.leftOut.last)
  return true
}

function applySpineLine(state: PriorCarry, trimmed: string): boolean {
  if (!trimmed.startsWith('[e') || !SPINE_LINE_RE.test(trimmed)) return false
  const close = trimmed.indexOf(']')
  const prefix = trimmed.slice(0, close + 1)
  if (!prefix.includes(' ASST') && !prefix.includes(' ACT')) return true
  const ordinal = Number(SPINE_LINE_RE.exec(trimmed)?.[1] ?? 0)
  const kind = prefix.includes(' ACT') ? 'receipt' : 'assistant'
  state.spine.set(ordinal, {
    ordinal,
    kind,
    signal: scoreAssistantSignal(trimmed, trimmed.slice(0, 56).includes('->')),
    tokens: estimateTokens(trimmed) + 1,
    line: trimmed,
  })
  state.carriedMax = Math.max(state.carriedMax, ordinal)
  return true
}

function applyMapLine(state: PriorCarry, trimmed: string): boolean {
  const matched = MAP_LINE_RE.exec(trimmed)
  if (matched === null) return false
  const start = Number(matched[1])
  const end = Number(matched[2])
  state.map.set(start, { start, end, tokens: estimateTokens(trimmed) + 1, line: trimmed })
  state.carriedMax = Math.max(state.carriedMax, end)
  return true
}

function applyPriorLine(state: PriorCarry, line: string): void {
  const trimmed = line.trim()
  if (applyMetaLine(state, trimmed) || applyLabelsLine(state, trimmed)) return
  if (applyGroupLine(state, trimmed)) return
  if (applyLeftOutLine(state, trimmed)) return
  if (applyLedgerLine(state, line)) return
  if (applySpineLine(state, trimmed)) return
  applyMapLine(state, trimmed)
}

export function parsePriorArtifacts(summarized: readonly FoldEntry[]): PriorArtifacts {
  const state: PriorCarry = {
    ledger: new Map(),
    leftOut: NOTHING_LEFT_OUT,
    spine: new Map(),
    map: new Map(),
    meta: null,
    archive: null,
    carriedMax: 0,
    base: null,
  }
  let blocks = 0
  let statements: readonly Statement[] = []
  for (const entry of summarized) {
    if (!isPriorFolded(entry)) continue
    blocks += 1
    statements = statementsIn(entry.text)
    state.archive = null
    state.base = null
    for (const line of entry.text.split(/\r?\n/u)) applyPriorLine(state, line)
  }
  return {
    ledger: state.ledger,
    leftOut: state.leftOut,
    statements,
    spine: state.spine,
    map: state.map,
    meta: state.meta,
    blocks,
    carriedMax: state.carriedMax,
    base: state.base,
  }
}

/**
 * A message has one label for good: its place in the log of its session, above all labels of the sessions before.
 * Where no fold says what that is above, the labels go on from the highest one carried.
 */
export function freshOrdinals(
  fresh: readonly FoldEntry[],
  carriedMax: number,
  base: number | null = null,
): Map<RecordEntryRef, number> {
  const result = new Map<RecordEntryRef, number>()
  const sorted = [...fresh].sort((left, right) => left.index - right.index)
  const numeric = sorted.map(entry =>
    /^\d+$/u.test(entry.sequence) ? Number(entry.sequence) : null,
  )
  if (numeric.every((value): value is number => value !== null && Number.isSafeInteger(value))) {
    const minimum = Math.min(...numeric)
    const shift = base ?? (minimum <= carriedMax ? carriedMax + 1 - minimum : 0)
    let previous = Number.NEGATIVE_INFINITY
    for (const [position, entry] of sorted.entries()) {
      let ordinal = (numeric[position] ?? 0) + shift
      if (ordinal <= previous) ordinal = previous + 1
      previous = ordinal
      result.set(entry.ref, ordinal)
    }
    return result
  }
  sorted.forEach((entry, position) => result.set(entry.ref, carriedMax + 1 + position))
  return result
}

/** The nearest ancestors a baton names; the ones before them are reached through these. */
const CHAIN_SHOWN = 8

export function batonHeaderOf(request: FoldEncodeRequest, archive: string | null): string {
  if (request.kind !== 'baton') return ''
  const known = [
    ...(request.input.history.originChain ?? []),
    ...(archive === null ? [] : [archive]),
  ]
  const chain = [...new Set(known)]
  const shown = [...(chain.length > CHAIN_SHOWN ? ['...'] : []), ...chain.slice(-CHAIN_SHOWN)]
  return [
    '[OMNE_CONTINUITY_BATON_V1]',
    `[Kernel Session Handoff Baton | archive=\`${archive ?? 'none'}\` | origin_chain=\`${chain.length > 0 ? shown.join(' -> ') : 'none'}\` | reason=\`${request.diagnostic ?? 'degradation-sensor'}\`]`,
    'All ancestor session logs remain immutable and searchable/readable verbatim in this tenant via `Sessions`; use the map coordinates below (`session` and `after`) to read any ancestor session around a position.',
  ].join('\n')
}

/** What a fold can say, gathered once: how much of it is said is a matter of room. */
export type FoldMaterial = Readonly<{
  request: Omit<FoldEncodeRequest, 'budgetTokens'>
  ledger: readonly LedgerItem[]
  leftOut: LeftOut
  statements: readonly Statement[]
  /** What the labels of the session that reads the fold stand above; null where they are no places in a log. */
  base: number | null
  spine: readonly SpineItem[]
  map: readonly MapItem[]
}>

export type FoldText = Readonly<{
  text: string
  /** Whether everything gathered is in the text. */
  whole: boolean
}>

/** Gathers what a fold can say; it stops after each piece, so that a caller can give way between them. */
export function* gatherFold(
  request: Omit<FoldEncodeRequest, 'budgetTokens'>,
): Generator<void, FoldMaterial> {
  const { input, summarized, kind, genre, meta } = request
  const archive = input.history.archive ?? null
  const prior = parsePriorArtifacts(summarized)
  const { entries, logOrder } = input.history
  const all = foldEntriesOf(entries, logOrder).filter(entry => !isPriorFolded(entry))
  const ordinals = freshOrdinals(all, prior.carriedMax, prior.base)
  const ledger = collectLedger(prior.ledger, summarized, archive, genre, ordinals)
  yield
  const spine = yield* collectSpine(input, prior.spine, summarized, ordinals, meta.epoch)
  const map = yield* collectMap(input, summarized, prior.map, archive, ordinals)
  // What a compaction leaves in the history as it was is not told beside it.
  const covered = new Set(summarized.map(entry => entry.ref))
  const statements = latestStatements(prior.statements, all, ordinals).filter(
    ({ ref }) => kind === 'baton' || ref === undefined || covered.has(ref),
  )
  const base = baseFor(kind, all, ordinals, prior.carriedMax)
  return { request, ledger, leftOut: prior.leftOut, statements, base, spine, map }
}

function baseFor(
  kind: FoldEncodeKind,
  all: readonly FoldEntry[],
  ordinals: ReadonlyMap<RecordEntryRef, number>,
  carriedMax: number,
): number | null {
  if (kind === 'baton') return Math.max(carriedMax, ...ordinals.values())
  const [first] = all
  const label = first === undefined ? undefined : ordinals.get(first.ref)
  if (first === undefined || label === undefined || !/^\d+$/u.test(first.sequence)) return null
  return Math.max(0, label - Number(first.sequence))
}

const LEDGER_ITEM_RE = /^e\d+: /u
const countOf = (text: string, line: RegExp): number =>
  text.split('\n').filter(each => line.test(each)).length

const STATEMENTS_SHARE = 0.5

type Parts = Readonly<{ ledger: string; spine: string; map: string; whole: boolean }>

export function writeFold(material: FoldMaterial, budgetTokens: number): FoldText {
  const { input, kind, meta } = material.request
  const archive = input.history.archive ?? null
  const batonHeader = batonHeaderOf({ ...material.request, budgetTokens }, archive)
  const marker = [
    '[OMNE_WZ_SPINE_V3]',
    `[OMNE_FOLD_META epoch=${meta.epoch} inv=${meta.inv} mut=${meta.mut} dup=${meta.dup}]`,
    ...(material.base === null ? [] : [`[OMNE_FOLD_LABELS base=${material.base}]`]),
  ].join('\n')
  const before = [batonHeader, marker, syntaxCard(archive), EPISTEMIC_RULES]
  const headers = [LEDGER_HEADER, kind === 'baton' ? CHANGES_HEADER : SPINE_HEADER, MAP_HEADER]
  const fixedTokens = [...before, ...headers]
    .filter(part => part.length > 0)
    .reduce((sum, part) => sum + estimateTokens(part) + 2, 0)
  const room = Math.max(120, budgetTokens - fixedTokens)
  const statements = buildStatements(material.statements, Math.floor(room * STATEMENTS_SHARE))
  const left = room - (statements.text === '' ? 0 : estimateTokens(statements.text))
  const parts = kind === 'baton' ? batonParts(material, left) : compactionParts(material, left)
  return {
    text: [...before, statements.text, parts.ledger, parts.spine, parts.map]
      .filter(part => part.length > 0)
      .join('\n\n'),
    whole: parts.whole && statements.whole,
  }
}

const mapTokensOf = ({ request }: FoldMaterial): number => {
  const { context } = request.input.target.profile.profile.definition
  const window = Number(BigInt(context.window.provided))
  return Math.floor((window * request.configuration.mapMaxPercent) / 100)
}

function compactionParts(material: FoldMaterial, room: number): Parts {
  const { genre, configuration } = material.request
  const mapBudget = Math.min(mapTokensOf(material), Math.floor(room * 0.33))
  const afterMap = Math.max(120, room - mapBudget)
  const ledgerBudget = Math.floor(afterMap * (genre === 'dialogue' ? 0.62 : 0.36))
  const ledger = buildUserLedger(material.ledger, material.leftOut, ledgerBudget)
  const map = buildMap(material.map, mapBudget)
  // What the ledger and the map leave of their parts goes to the spine.
  const taken = estimateTokens(ledger) + estimateTokens(map)
  const spineBudget = Math.max(120, room - taken)
  const spine = buildSpine(material.spine, spineBudget, configuration.receiptMaxShare)
  const said =
    countOf(ledger, LEDGER_ITEM_RE) + countOf(spine, SPINE_LINE_RE) + countOf(map, MAP_LINE_RE)
  const whole = said >= material.ledger.length + material.spine.length + material.map.length
  return { ledger, spine, map, whole }
}

const BATON_LEDGER_SHARE = 0.8
const BATON_CHANGES_SHARE = 0.4
const BATON_MAP_SHARE = 0.25

/**
 * The session a baton comes from stands as it was, so a baton says what its reader could not know to look up:
 * what the user said and what was changed. Findings stay there, and the map is a short one.
 */
function batonParts(material: FoldMaterial, room: number): Parts {
  const ledger = buildUserLedger(
    material.ledger,
    material.leftOut,
    Math.floor(room * BATON_LEDGER_SHARE),
  )
  const spine = buildSpine(
    changesOf(material.spine),
    Math.min(Math.floor(room * BATON_CHANGES_SHARE), room - estimateTokens(ledger)),
    1,
    CHANGES_HEADER,
  )
  const left = room - estimateTokens(ledger) - estimateTokens(spine)
  const mapBudget = Math.min(Math.floor(mapTokensOf(material) * BATON_MAP_SHARE), left)
  const map = mapBudget < 120 ? '' : buildMap(material.map, mapBudget)
  return { ledger, spine, map, whole: countOf(ledger, LEDGER_ITEM_RE) >= material.ledger.length }
}

export function encodeFoldedState({ budgetTokens, ...request }: FoldEncodeRequest): string {
  return writeFold(atOnce(gatherFold(request)), budgetTokens).text
}
