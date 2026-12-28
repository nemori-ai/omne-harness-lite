import {
  coverablePrefix,
  type CompactionInput,
  type CompactionOutcome,
  type CompactionReply,
} from '@omne-harness/agent-contract'
import type { Message, RecordEntryRef } from '@omne-harness/message'
import { succeed } from '@omne-harness/operation-result'
import {
  DEFAULT_COMPACTION_CONFIGURATION,
  retainPercentOf,
  type StateFoldedWzConfiguration,
} from './default-configuration.ts'
import {
  foldEntryOf,
  genreOf,
  isPriorFolded,
  type FoldEntry,
  type FoldGenre,
} from './folded-entries.ts'

export type FoldedPlan = Readonly<{
  kind: 'planned'
  coverTo: RecordEntryRef
  retained: readonly RecordEntryRef[]
  genre: FoldGenre
  retainedTokens: bigint
}>

export type CannotFit = Extract<CompactionOutcome, { kind: 'cannot-fit' }>
export type Unit = {
  indexes: number[]
  refs: RecordEntryRef[]
  forced: boolean
  blocked: boolean
  tokens: number
  entry: FoldEntry | null
}
export type Selection = { kept: Set<number>; used: number; budget: number }

export const floor = (diagnostic: string): CannotFit => ({
  kind: 'cannot-fit',
  reason: 'protected-floor',
  diagnostic,
})
export const afterCompaction = (diagnostic: string): CannotFit => ({
  kind: 'cannot-fit',
  reason: 'after-compaction',
  diagnostic,
})

export function messagesOf(refs: readonly RecordEntryRef[], input: CompactionInput): Message[] {
  const byRef = new Map(input.history.entries.map(entry => [entry.ref, entry] as const))
  return refs.flatMap(ref => byRef.get(ref)?.represented ?? [])
}

export function unite(parent: number[], left: number, right: number): void {
  let leftRoot = left
  while (parent[leftRoot] !== leftRoot) leftRoot = parent[leftRoot] as number
  let rightRoot = right
  while (parent[rightRoot] !== rightRoot) rightRoot = parent[rightRoot] as number
  parent[leftRoot] = rightRoot
}

export function linkPairings(
  input: CompactionInput,
  index: ReadonlyMap<RecordEntryRef | undefined, number>,
  parent: number[],
  blocked: Set<number>,
): void {
  for (const { result, call } of input.history.base.pairings) {
    const at = index.get(result)
    if (at === undefined || call === null) continue
    const callAt = index.get(call)
    if (callAt === undefined) blocked.add(at)
    else unite(parent, at, callAt)
  }
}

export function forcedIndexes(
  input: CompactionInput,
  index: ReadonlyMap<RecordEntryRef | undefined, number>,
): Set<number> {
  const forced = new Set<number>()
  for (const ref of input.history.protected) {
    const at = index.get(ref)
    if (at !== undefined) forced.add(at)
  }
  return forced
}

export function aggregateUnits(
  covered: readonly (FoldEntry | null)[],
  parent: readonly number[],
  forced: ReadonlySet<number>,
  blocked: ReadonlySet<number>,
): Unit[] {
  const groups = new Map<number, Unit>()
  for (const [at, entry] of covered.entries()) {
    const root = parent[at] ?? at
    const unit = groups.get(root) ?? {
      indexes: [],
      refs: [],
      forced: false,
      blocked: false,
      tokens: 0,
      entry: null,
    }
    unit.indexes.push(at)
    if (entry !== null) {
      unit.refs.push(entry.ref)
      unit.tokens += entry.tokens
    } else {
      unit.tokens += 1200
    }
    unit.forced ||= forced.has(at)
    unit.blocked ||= blocked.has(at) || entry === null || isPriorFolded(entry)
    unit.entry = entry
    groups.set(root, unit)
  }
  return [...groups.values()]
}

export function unitsOf(
  covered: readonly (FoldEntry | null)[],
  input: CompactionInput,
): { units: Unit[]; error: CannotFit | null } {
  const index = new Map(covered.map((entry, at) => [entry?.ref, at] as const))
  const parent = covered.map((_, at) => at)
  const blocked = new Set<number>()
  linkPairings(input, index, parent, blocked)
  const forced = forcedIndexes(input, index)
  const units = aggregateUnits(covered, parent, forced, blocked)
  if (units.some(unit => unit.forced && unit.blocked))
    return {
      units,
      error: floor('a protected retention unit has no model-visible representation'),
    }
  return { units, error: null }
}

export function isSingleUser(unit: Unit): boolean {
  return unit.indexes.length === 1 && unit.entry?.role === 'user'
}

export function isSingleAssistant(unit: Unit): boolean {
  return unit.indexes.length === 1 && unit.entry?.role === 'assistant'
}

export function dropRank(
  unit: Unit,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): number {
  if (isSingleAssistant(unit) && unit.tokens <= by.retainReplyMostTokens) return 0
  if (!isSingleUser(unit)) return 1
  return 2
}

export function initialSelection(units: readonly Unit[], targetBudget: number): Selection {
  const kept = new Set<number>()
  let used = 0
  for (const [at, unit] of units.entries()) {
    if (!unit.forced) continue
    kept.add(at)
    used += unit.tokens
  }
  return { kept, used, budget: targetBudget }
}

export function adjustedBudget(
  units: readonly Unit[],
  targetBudget: number,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): number {
  const total = units.reduce((sum, unit) => sum + unit.tokens, 0)
  const firstTokens = units[0]?.tokens ?? 0
  if (total > targetBudget || units.length <= 1) return targetBudget
  return Math.max(
    Math.min(512, targetBudget),
    Math.min(targetBudget, Math.floor((total - firstTokens) * by.retainShortHistoryShare)),
  )
}

export function selectTail(
  units: readonly Unit[],
  selection: Selection,
  tailCap: number,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): void {
  for (let at = units.length - 1; at >= 0; at -= 1) {
    const unit = units[at]
    if (unit === undefined || selection.kept.has(at) || unit.blocked) continue
    const fits = selection.used + unit.tokens <= tailCap
    const seed = selection.kept.size === 0 && unit.tokens < by.retainLastTokens
    if (!fits && !seed) break
    selection.kept.add(at)
    selection.used += unit.tokens
  }
}

export function userCandidateOrder(count: number): number[] {
  const order = [0]
  for (let at = count - 1; at >= 0; at -= 1) order.push(at)
  return [...new Set(order)]
}

export function skipUserCandidate(unit: Unit): boolean {
  const text = (unit.entry?.text ?? '').trim()
  if (text === '[Request interrupted by user]') return true
  return text.startsWith('<task-notification>')
}

export function userCandidateFits(
  at: number,
  unit: Unit,
  selection: Selection,
  userCap: number,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): boolean {
  if (at === 0 && unit.tokens <= Math.floor(selection.budget * by.retainFirstUserShare)) return true
  return unit.tokens <= by.retainUserTokens && selection.used + unit.tokens <= userCap
}

export function selectUsers(
  units: readonly Unit[],
  selection: Selection,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): void {
  const userCap = Math.floor(selection.budget * by.retainUserShare)
  for (const at of userCandidateOrder(units.length)) {
    if (selection.kept.has(at)) continue
    const unit = units[at]
    if (unit === undefined || unit.blocked || !isSingleUser(unit)) continue
    if (skipUserCandidate(unit)) continue
    if (!userCandidateFits(at, unit, selection, userCap, by)) continue
    selection.kept.add(at)
    selection.used += unit.tokens
  }
}

export function assistantDensity(
  unit: Unit,
  at: number,
  count: number,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): number {
  const text = unit.entry?.text ?? ''
  const recency = 1 - by.retainRecencyShare + by.retainRecencyShare * (at / Math.max(1, count))
  const structural = text.includes('=') || text.includes('`') || text.includes(':')
  return (
    (recency * (structural ? by.retainStructuredFactor : 1)) / Math.sqrt(Math.max(40, unit.tokens))
  )
}

export function densityCandidate(
  units: readonly Unit[],
  at: number,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): { score: number; at: number; tokens: number } | null {
  const unit = units[at]
  if (unit === undefined || unit.blocked || !isSingleAssistant(unit)) return null
  if (unit.tokens < by.retainReplyLeastTokens || unit.tokens > by.retainReplyMostTokens) return null
  return { score: assistantDensity(unit, at, units.length, by), at, tokens: unit.tokens }
}

export function densityCandidates(
  units: readonly Unit[],
  kept: ReadonlySet<number>,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): { score: number; at: number; tokens: number }[] {
  const candidates: { score: number; at: number; tokens: number }[] = []
  for (let at = units.length - 1; at >= 0; at -= 1) {
    if (kept.has(at)) continue
    const candidate = densityCandidate(units, at, by)
    if (candidate !== null) candidates.push(candidate)
  }
  return candidates
}

export function selectAssistantDensity(
  units: readonly Unit[],
  selection: Selection,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): void {
  if (selection.used >= selection.budget) return
  const candidates = densityCandidates(units, selection.kept, by)
  candidates.sort((left, right) => right.score - left.score)
  for (const candidate of candidates) {
    if (selection.used + candidate.tokens > selection.budget) continue
    selection.kept.add(candidate.at)
    selection.used += candidate.tokens
  }
}

export function dropIfAllKept(units: readonly Unit[], kept: Set<number>): void {
  if (units.length === 0 || kept.size !== units.length) return
  const droppable = units.findIndex((unit, at) => kept.has(at) && !unit.forced)
  if (droppable >= 0) kept.delete(droppable)
}

export function selectByDensity(
  units: readonly Unit[],
  targetBudget: number,
  genre: FoldGenre,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): Set<number> {
  const selection = initialSelection(units, targetBudget)
  selection.budget = adjustedBudget(units, targetBudget, by)
  const tailFraction =
    genre === 'trajectory' ? by.retainTrajectoryTailShare : by.retainDialogueTailShare
  selectTail(units, selection, Math.floor(selection.budget * tailFraction), by)
  selectUsers(units, selection, by)
  if (genre === 'trajectory') selectAssistantDensity(units, selection, by)
  dropIfAllKept(units, selection.kept)
  return selection.kept
}

export function prepareCovered(
  input: CompactionInput,
  refs: readonly RecordEntryRef[],
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): { covered: (FoldEntry | null)[]; genre: FoldGenre } {
  const byRef = new Map(input.history.entries.map(entry => [entry.ref, entry] as const))
  const visible = input.history.logOrder.map((ref, index) => {
    const entry = byRef.get(ref)
    return entry === undefined ? null : foldEntryOf(entry, index)
  })
  const covered = visible.slice(0, refs.length)
  const genre = genreOf(
    visible.filter((entry): entry is FoldEntry => entry !== null),
    by,
  )
  return { covered, genre }
}

export function retainedRefsOf(
  units: readonly Unit[],
  kept: ReadonlySet<number>,
): RecordEntryRef[] {
  return units
    .filter((_, at) => kept.has(at))
    .flatMap(({ indexes, refs }) => refs.map((ref, at) => ({ ref, at: indexes[at] ?? 0 })))
    .sort((left, right) => left.at - right.at)
    .map(({ ref }) => ref)
}

export function droppableOrder(
  units: readonly Unit[],
  kept: ReadonlySet<number>,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): number[] {
  return [...kept]
    .filter(at => !units[at]?.forced && !units[at]?.blocked)
    .sort((left, right) => {
      const l = units[left]
      const r = units[right]
      if (l === undefined || r === undefined) return left - right
      return dropRank(l, by) - dropRank(r, by) || (l.indexes.at(-1) ?? 0) - (r.indexes.at(-1) ?? 0)
    })
}

export function keptTokenEstimate(units: readonly Unit[], kept: ReadonlySet<number>): number {
  return units.filter((_, at) => kept.has(at)).reduce((sum, unit) => sum + unit.tokens, 0)
}

export function dropTargetEstimate(
  budget: bigint,
  measuredTokens: bigint,
  estimate: number,
): number {
  const ratio = Number(budget) / Math.max(1, Number(measuredTokens))
  return Math.floor(estimate * Math.min(0.98, ratio) * 0.98)
}

export function dropToTarget(
  units: readonly Unit[],
  kept: Set<number>,
  droppable: number[],
  estimate: number,
  estimateTarget: number,
): number {
  let remaining = estimate
  let dropped = 0
  while (droppable.length > 0 && remaining > estimateTarget) {
    const at = droppable.shift()
    if (at === undefined) break
    kept.delete(at)
    remaining -= units[at]?.tokens ?? 0
    dropped += 1
  }
  return dropped
}

export function dropUnderBudget(
  units: readonly Unit[],
  kept: Set<number>,
  budget: bigint,
  measuredTokens: bigint,
  droppable: number[],
): void {
  const estimate = keptTokenEstimate(units, kept)
  const target = dropTargetEstimate(budget, measuredTokens, estimate)
  if (dropToTarget(units, kept, droppable, estimate, target) > 0) return
  const at = droppable.shift()
  if (at !== undefined) kept.delete(at)
}

export async function measureForced(
  units: readonly Unit[],
  input: CompactionInput,
  measure: (messages: readonly Message[]) => CompactionReply<bigint>,
  targetBudget: number,
): Promise<bigint | CompactionReply<CannotFit>> {
  const forcedRefs = units.filter(unit => unit.forced).flatMap(unit => unit.refs)
  const forcedMessages = messagesOf(forcedRefs, input)
  if (forcedMessages.length === 0) return 0n
  const measured = await measure(forcedMessages)
  if ('failure' in measured) return measured
  if (measured.ok > BigInt(targetBudget))
    return succeed(floor('protected retention exceeds the configured window share'))
  return measured.ok
}

export async function shrinkToBudget(
  units: readonly Unit[],
  input: CompactionInput,
  measure: (messages: readonly Message[]) => CompactionReply<bigint>,
  kept: Set<number>,
  targetBudget: number,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): Promise<bigint | CompactionReply<CannotFit>> {
  const budget = BigInt(targetBudget)
  const droppable = droppableOrder(units, kept, by)
  let retainedRefs = retainedRefsOf(units, kept)
  let measuredTokens = 0n
  for (let round = 0; round < 8; round += 1) {
    const messages = messagesOf(retainedRefs, input)
    if (messages.length === 0) {
      measuredTokens = 0n
      break
    }
    const measured = await measure(messages)
    if ('failure' in measured) return measured
    measuredTokens = measured.ok
    if (measuredTokens <= budget) break
    if (droppable.length === 0)
      return succeed(floor('protected retention exceeds the configured window share'))
    dropUnderBudget(units, kept, budget, measuredTokens, droppable)
    retainedRefs = retainedRefsOf(units, kept)
  }
  if (measuredTokens > budget)
    return succeed(floor('protected retention exceeds the configured window share'))
  return measuredTokens
}

export type PlanRoom = Readonly<{
  /** The tokens the kept messages and the folded text may take together. */
  available: number
  /** How much of its configured part the kept messages take, from 1 down. */
  kept: number
}>

/** Plans what stays as it is within the room; protected messages come first. */
export async function planFoldedCompaction(
  input: CompactionInput,
  measure: (messages: readonly Message[]) => CompactionReply<bigint>,
  configuration: StateFoldedWzConfiguration,
  { available, kept: share }: PlanRoom,
): Promise<Awaited<CompactionReply<FoldedPlan | CannotFit>>> {
  const history = input.history
  const refs = coverablePrefix(history)
  const last = refs.at(-1)
  if (
    last === undefined ||
    (history.base.kind === 'previous' && !refs.includes(history.base.record))
  )
    return succeed(floor('no complete prefix before the current work barrier'))
  const { covered, genre } = prepareCovered(input, refs, configuration)
  const { units, error } = unitsOf(covered, input)
  if (error !== null) return succeed(error)
  const retainPercent = retainPercentOf(configuration, genre)
  const forcedTokens = await measureForced(
    units,
    input,
    measure,
    Math.max(0, Math.floor(available * configuration.retainProtectedShare)),
  )
  if (typeof forcedTokens !== 'bigint') return forcedTokens
  const targetBudget = Math.max(
    Number(forcedTokens),
    Math.floor((available * share * retainPercent) / configuration.postCompactionMaxPercent),
  )
  const kept = selectByDensity(units, targetBudget, genre, configuration)
  const measuredTokens = await shrinkToBudget(
    units,
    input,
    measure,
    kept,
    targetBudget,
    configuration,
  )
  if (typeof measuredTokens !== 'bigint') return measuredTokens
  const retainedSet = new Set(retainedRefsOf(units, kept))
  const summarizedCount = refs.filter(ref => !retainedSet.has(ref)).length
  if (summarizedCount === 0)
    return succeed(afterCompaction('the retention policy leaves no material to summarize'))
  return succeed({
    kind: 'planned',
    coverTo: last,
    retained: retainedRefsOf(units, kept),
    genre,
    retainedTokens: measuredTokens,
  })
}
