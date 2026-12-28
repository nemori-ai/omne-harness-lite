import type { CompactionInput } from '@omne-harness/agent-contract'
import type { RecordEntryRef } from '@omne-harness/message'
import {
  DEFAULT_COMPACTION_CONFIGURATION,
  type StateFoldedWzConfiguration,
} from './default-configuration.ts'
import { foldEntriesOf, isPriorFolded, type FoldEntry } from './folded-entries.ts'
import { estimateTokens } from './folded-text.ts'
import { metaLineOf, readMetaLine, type FoldMeta } from './folded-progress.ts'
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
import { readPointing } from './pointing.ts'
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
    '1. Search (omit `sessions` to search all of them): `text` is what you look for in your own words, closest messages first; `exact` lists every message with those very words:',
    '   {"command":"search","params":{"text":"what was decided about it"}}',
    '2. Read around a hit: pass its `session`, and its `position` as `at`. Read on from a map line: pass its `session` and its `after` (`read` has no `limit`; with neither it starts at the beginning):',
    `   {"command":"read","params":{"session":"${archive}","after":"<after-ref>"}}`,
    '3. Read on from a page that is not the last: pass the `after` it gives in the same way.',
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
  const meta = readMetaLine(trimmed)
  if (meta === null) return false
  state.meta = meta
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

function applyPointsAtLine(state: PriorCarry, line: string): boolean {
  const read = readPointing(line, ordinal => state.ledger.get(ordinal)?.pointing)
  const item = read === null ? undefined : state.ledger.get(read.ordinal)
  if (read === null || item === undefined) return false
  item.pointing = read.pointing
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

function applySpineLine(
  state: PriorCarry,
  trimmed: string,
  by: StateFoldedWzConfiguration,
): boolean {
  if (!trimmed.startsWith('[e') || !SPINE_LINE_RE.test(trimmed)) return false
  const close = trimmed.indexOf(']')
  const prefix = trimmed.slice(0, close + 1)
  if (!prefix.includes(' ASST') && !prefix.includes(' ACT')) return true
  const ordinal = Number(SPINE_LINE_RE.exec(trimmed)?.[1] ?? 0)
  const kind = prefix.includes(' ACT') ? 'receipt' : 'assistant'
  state.spine.set(ordinal, {
    ordinal,
    kind,
    signal: scoreAssistantSignal(trimmed, trimmed.slice(0, 56).includes('->'), by),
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

function applyPriorLine(state: PriorCarry, line: string, by: StateFoldedWzConfiguration): void {
  const trimmed = line.trim()
  if (applyMetaLine(state, trimmed) || applyLabelsLine(state, trimmed)) return
  if (applyGroupLine(state, trimmed)) return
  if (applyLeftOutLine(state, trimmed)) return
  if (applyLedgerLine(state, line) || applyPointsAtLine(state, line)) return
  if (applySpineLine(state, trimmed, by)) return
  applyMapLine(state, trimmed)
}

export function parsePriorArtifacts(
  summarized: readonly FoldEntry[],
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): PriorArtifacts {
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
    for (const line of entry.text.split(/\r?\n/u)) applyPriorLine(state, line, by)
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

/** A message has one label for good: its place in the log of its session, above all labels of the sessions before. */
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

export function batonHeaderOf(request: FoldEncodeRequest, archive: string | null): string {
  if (request.kind !== 'baton') return ''
  return [
    '[OMNE_CONTINUITY_BATON_V1]',
    `[Kernel Session Handoff Baton | archive=\`${archive ?? 'none'}\` | reason=\`${request.diagnostic ?? 'degradation-sensor'}\`]`,
    'This is one conversation: what follows tells the part of it before this point, which you no longer have in your context. The log of this same session still holds that part verbatim; read it with `Sessions` by the map coordinates below (`session` and `after`).',
    'What you found, chose, decided or reported in that part is not retold here, because some of it may since have been overtaken; the log holds it all, also what you only thought and did not say. So before you look into something, choose it, decide it or report on it again, search the log for it, and go by the latest that still holds. A search that misses does not mean it was not done: read that part then, from the `after` of its map line.',
  ].join('\n')
}

export type FoldMaterial = Readonly<{
  request: Omit<FoldEncodeRequest, 'budgetTokens'>
  ledger: readonly LedgerItem[]
  leftOut: LeftOut
  statements: readonly Statement[]
  base: number | null
  spine: readonly SpineItem[]
  map: readonly MapItem[]
}>

export type FoldText = Readonly<{
  text: string
  whole: boolean
}>

/** Gathers what a fold can say; it stops after each piece, so that a caller can give way between them. */
export function* gatherFold(
  request: Omit<FoldEncodeRequest, 'budgetTokens'>,
): Generator<void, FoldMaterial> {
  const { input, summarized, kind, genre, meta, configuration: by } = request
  const archive = input.history.archive ?? null
  const prior = parsePriorArtifacts(summarized, by)
  const { entries, logOrder } = input.history
  const all = foldEntriesOf(entries, logOrder).filter(entry => !isPriorFolded(entry))
  const ordinals = freshOrdinals(all, prior.carriedMax, prior.base)
  const ledger = collectLedger(prior.ledger, summarized, archive, genre, ordinals, by)
  yield
  const spine = yield* collectSpine(input, prior.spine, summarized, ordinals, meta.epoch, by)
  const map = yield* collectMap(input, summarized, prior.map, archive, ordinals, by)
  // What a compaction leaves in the history as it was is not told beside it.
  const covered = new Set(summarized.map(entry => entry.ref))
  const isTold = ({ ref }: Readonly<{ ref?: RecordEntryRef }>) =>
    kind === 'baton' || ref === undefined || covered.has(ref)
  const statements = latestStatements(prior.statements, all, ordinals, by.statementsKept).filter(
    statement =>
      isTold(statement) || (statement.answers !== undefined && isTold(statement.answers)),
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

type Parts = Readonly<{ ledger: string; spine: string; map: string; whole: boolean }>

export function writeFold(material: FoldMaterial, budgetTokens: number): FoldText {
  const { input, kind, meta } = material.request
  const archive = input.history.archive ?? null
  const batonHeader = batonHeaderOf({ ...material.request, budgetTokens }, archive)
  const marker = [
    '[OMNE_WZ_SPINE_V3]',
    metaLineOf(meta),
    ...(material.base === null ? [] : [`[OMNE_FOLD_LABELS base=${material.base}]`]),
  ].join('\n')
  const before = [batonHeader, marker, syntaxCard(archive), EPISTEMIC_RULES]
  const headers = [LEDGER_HEADER, kind === 'baton' ? CHANGES_HEADER : SPINE_HEADER, MAP_HEADER]
  const fixedTokens = [...before, ...headers]
    .filter(part => part.length > 0)
    .reduce((sum, part) => sum + estimateTokens(part) + 2, 0)
  const room = Math.max(120, budgetTokens - fixedTokens)
  const { configuration } = material.request
  const statements = buildStatements(
    material.statements,
    Math.floor(room * configuration.statementsShare),
    configuration,
  )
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
  const mapBudget = Math.min(mapTokensOf(material), Math.floor(room * configuration.mapShare))
  const afterMap = Math.max(120, room - mapBudget)
  const ledgerShare =
    genre === 'dialogue' ? configuration.dialogueLedgerShare : configuration.trajectoryLedgerShare
  const ledgerBudget = Math.floor(afterMap * ledgerShare)
  const ledger = buildUserLedger(material.ledger, material.leftOut, ledgerBudget, configuration)
  const map = buildMap(material.map, mapBudget)
  const taken = estimateTokens(ledger) + estimateTokens(map)
  const spineBudget = Math.max(120, room - taken)
  const spine = buildSpine(
    material.spine,
    spineBudget,
    configuration.receiptMaxShare,
    configuration,
  )
  const said =
    countOf(ledger, LEDGER_ITEM_RE) + countOf(spine, SPINE_LINE_RE) + countOf(map, MAP_LINE_RE)
  const whole = said >= material.ledger.length + material.spine.length + material.map.length
  return { ledger, spine, map, whole }
}

/** The log holds what a baton tells of as it was, so a baton says only what its reader could not know to look up. */
function batonParts(material: FoldMaterial, room: number): Parts {
  const { configuration } = material.request
  const { batonLedgerShare, batonChangesShare, batonMapShare } = configuration
  const ledger = buildUserLedger(
    material.ledger,
    material.leftOut,
    Math.floor(room * batonLedgerShare),
    configuration,
  )
  const spine = buildSpine(
    changesOf(material.spine),
    Math.min(Math.floor(room * batonChangesShare), room - estimateTokens(ledger)),
    1,
    configuration,
    CHANGES_HEADER,
  )
  const left = room - estimateTokens(ledger) - estimateTokens(spine)
  const mapBudget = Math.min(Math.floor(mapTokensOf(material) * batonMapShare), left)
  const map = mapBudget < 120 ? '' : buildMap(material.map, mapBudget)
  return { ledger, spine, map, whole: countOf(ledger, LEDGER_ITEM_RE) >= material.ledger.length }
}

export function encodeFoldedState({ budgetTokens, ...request }: FoldEncodeRequest): string {
  return writeFold(atOnce(gatherFold(request)), budgetTokens).text
}
