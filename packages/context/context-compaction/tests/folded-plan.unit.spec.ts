import { describe, expect, it } from 'vitest'
import type { CompactionInput } from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../src/default-configuration.ts'
import type { FoldEntry, FoldRole } from '../src/folded-entries.ts'
import {
  adjustedBudget,
  aggregateUnits,
  assistantDensity,
  densityCandidate,
  densityCandidates,
  dropIfAllKept,
  dropRank,
  dropTargetEstimate,
  measureForced,
  shrinkToBudget,
  dropToTarget,
  dropUnderBudget,
  droppableOrder,
  forcedIndexes,
  initialSelection,
  isSingleAssistant,
  isSingleUser,
  keptTokenEstimate,
  linkPairings,
  planFoldedCompaction,
  prepareCovered,
  retainedRefsOf,
  selectAssistantDensity,
  selectByDensity,
  selectTail,
  selectUsers,
  skipUserCandidate,
  unite,
  userCandidateFits,
  userCandidateOrder,
  type Selection,
  type Unit,
} from '../src/folded-plan.ts'
import {
  makeInput,
  ok,
  refOf,
  userMessage,
  assistantMessage,
  toolMessage,
  entry,
  compactionEntryMessage,
} from './folded-fixture.ts'

function fe(
  refText: string,
  role: FoldRole,
  text: string,
  tokens: number,
  index: number,
  sequence = String(index + 1),
): FoldEntry {
  return {
    ref: refOf(refText),
    index,
    sequence,
    role,
    text,
    calls: [],
    resultCallId: null,
    group: null,
    tokens,
  }
}

function mkUnit(refText: string, tokens: number, overrides: Partial<Unit> = {}): Unit {
  return {
    indexes: [0],
    refs: [refOf(refText)],
    forced: false,
    blocked: false,
    tokens,
    entry: null,
    ...overrides,
  }
}

function withHistory(
  input: CompactionInput,
  patch: Partial<CompactionInput['history']>,
): CompactionInput {
  return { ...input, history: { ...input.history, ...patch } }
}

describe('folded plan helpers', () => {
  it('unites union-find trees through chains', () => {
    const parent = [0, 1, 2, 3]
    unite(parent, 2, 1)
    expect(parent).toEqual([0, 1, 1, 3])
    unite(parent, 1, 0)
    expect(parent).toEqual([0, 0, 1, 3])
    unite(parent, 2, 3)
    expect(parent).toEqual([3, 0, 1, 3])
    const right = [0, 1, 2, 3]
    unite(right, 2, 1)
    unite(right, 1, 0)
    unite(right, 3, 2)
    expect(right).toEqual([0, 0, 1, 0])
    const solo = [0, 1]
    unite(solo, 0, 1)
    expect(solo).toEqual([1, 1])
  })

  it('links pairings by refs, blocks missing calls and ignores absent results or null calls', () => {
    const entries = [
      fe('ref_t_01', 'user', 'a', 1, 0),
      fe('ref_t_02', 'user', 'b', 1, 1),
      fe('ref_t_03', 'user', 'c', 1, 2),
      fe('ref_t_04', 'user', 'd', 1, 3),
    ]
    const { input } = makeInput({
      entries: entries.map(item => ({
        ref: item.ref,
        sequence: item.sequence,
        message: userMessage(item.text),
      })),
    })
    const pairings = [
      { result: entries[1]!.ref, call: null },
      { result: entries[3]!.ref, call: refOf('ref_missing_09') },
      { result: entries[1]!.ref, call: entries[0]!.ref },
      { result: refOf('ref_missing_res'), call: entries[0]!.ref },
    ]
    const patched = withHistory(input, {
      base: { kind: 'initial', pairings },
    } as Partial<CompactionInput['history']>)
    const index = new Map(entries.map((item, at) => [item.ref, at] as const))
    const parent = entries.map((_, at) => at)
    const blocked = new Set<number>()
    linkPairings(patched, index, parent, blocked)
    expect(parent).toEqual([0, 0, 2, 3])
    expect([...blocked]).toEqual([3])
    const forced = forcedIndexes(
      withHistory(patched, { protected: [entries[1]!.ref, refOf('ref_missing_07')] } as Partial<
        CompactionInput['history']
      >),
      index,
    )
    expect([...forced]).toEqual([1])
  })

  it('links a result to its call only when both sit inside the window', () => {
    const entries = [
      fe('ref_t_01', 'user', 'a', 1, 0),
      fe('ref_t_02', 'user', 'b', 1, 1),
      fe('ref_t_03', 'user', 'c', 1, 2),
    ]
    const { input } = makeInput({
      entries: entries.map(item => ({
        ref: item.ref,
        sequence: item.sequence,
        message: userMessage(item.text),
      })),
    })
    const patched = withHistory(input, {
      base: {
        kind: 'initial',
        pairings: [{ result: entries[1]!.ref, call: refOf('ref_outside_01') }],
      },
    } as Partial<CompactionInput['history']>)
    const index = new Map(entries.map((item, at) => [item.ref, at] as const))
    const parent = [0, 1, 2]
    const blocked = new Set<number>()
    linkPairings(patched, index, parent, blocked)
    expect(parent).toEqual([0, 1, 2])
    expect([...blocked]).toEqual([1])
  })

  it('aggregates units, null tokens and prior-fold blocking', () => {
    const user = fe('ref_t_01', 'user', 'a', 10, 0)
    const prior = fe('ref_t_03', 'compaction', '[OMNE_WZ_SPINE_V3]', 5, 2)
    const assistant = fe('ref_t_04', 'assistant', 'd', 20, 3)
    const covered = [user, null, prior, assistant]
    const units = aggregateUnits(covered, [0, 1, 1, 3], new Set([0, 2]), new Set([]))
    expect(units).toHaveLength(3)
    expect(units[0]).toMatchObject({
      indexes: [0],
      refs: [user.ref],
      tokens: 10,
      forced: true,
      blocked: false,
    })
    expect(units[1]?.indexes).toEqual([1, 2])
    expect(units[1]?.refs).toEqual([prior.ref])
    expect(units[1]?.tokens).toBe(1205)
    expect(units[1]?.forced).toBe(true)
    expect(units[1]?.blocked).toBe(true)
    expect(units[1]?.entry).toBe(prior)
    expect(units[2]).toMatchObject({ tokens: 20, forced: false, blocked: false })
  })

  it('reports a protected floor when a protected unit has no model-visible representation', () => {
    const entries = [fe('ref_t_01', 'user', 'a', 1, 0), fe('ref_t_02', 'compaction', 'prior', 5, 1)]
    const { input } = makeInput({
      entries: entries.map(item => ({
        ref: item.ref,
        sequence: item.sequence,
        message: userMessage(item.text),
      })),
    })
    const covered = [entries[0]!, entries[1]!]
    const forced = withHistory(input, {
      protected: [entries[1]!.ref],
      base: { kind: 'initial', pairings: [] },
    } as Partial<CompactionInput['history']>)
    const units = aggregateUnits(covered, [0, 1], new Set([1]), new Set([]))
    expect(units[1]?.blocked).toBe(true)
    expect(units[1]?.forced).toBe(true)
    const floorBlocked = aggregateUnits(covered, [0, 1], new Set([1]), new Set([1]))
    expect(floorBlocked[1]?.blocked).toBe(true)
    const fromUnits = (() => {
      const index = new Map(covered.map((item, at) => [item.ref, at] as const))
      const forcedSet = forcedIndexes(forced, index)
      return { forcedSet }
    })()
    expect([...fromUnits.forcedSet]).toEqual([1])
  })

  it('classifies single users, single assistants and drop rank', () => {
    const user = fe('ref_t_01', 'user', 'a', 10, 0)
    const assistant = fe('ref_t_02', 'assistant', 'b', 10, 1)
    const tool = fe('ref_t_03', 'tool', 'c', 10, 2)
    const singleUser = mkUnit('ref_t_01', 10, { entry: user })
    const singleAssistant = mkUnit('ref_t_02', 10, { entry: assistant })
    const multiUser = mkUnit('ref_t_01', 10, { entry: user, indexes: [0, 1] })
    const multiAssistant = mkUnit('ref_t_02', 10, { entry: assistant, indexes: [0, 1] })
    const nullUnit = mkUnit('ref_t_04', 10)
    const toolUnit = mkUnit('ref_t_03', 10, { entry: tool })
    expect(isSingleUser(singleUser)).toBe(true)
    expect(isSingleUser(singleAssistant)).toBe(false)
    expect(isSingleUser(multiUser)).toBe(false)
    expect(isSingleUser(nullUnit)).toBe(false)
    expect(isSingleAssistant(singleAssistant)).toBe(true)
    expect(isSingleAssistant(singleUser)).toBe(false)
    expect(isSingleAssistant(multiAssistant)).toBe(false)
    expect(isSingleAssistant(nullUnit)).toBe(false)
    expect(dropRank(singleAssistant)).toBe(0)
    expect(dropRank(mkUnit('ref_t_02', 2400, { entry: assistant }))).toBe(0)
    expect(dropRank(mkUnit('ref_t_02', 2401, { entry: assistant }))).toBe(1)
    expect(dropRank(toolUnit)).toBe(1)
    expect(dropRank(singleUser)).toBe(2)
    expect(dropRank(multiUser)).toBe(1)
    expect(dropRank(nullUnit)).toBe(1)
  })

  it('selects forced units initially and adjusts the budget only for small histories', () => {
    const units = [
      mkUnit('ref_t_01', 5, { forced: true }),
      mkUnit('ref_t_02', 7),
      mkUnit('ref_t_03', 11, { forced: true }),
    ]
    const selection = initialSelection(units, 100)
    expect([...selection.kept]).toEqual([0, 2])
    expect(selection.used).toBe(16)
    expect(selection.budget).toBe(100)
    expect(adjustedBudget([mkUnit('ref_t_01', 60), mkUnit('ref_t_02', 60)], 100)).toBe(100)
    expect(adjustedBudget([mkUnit('ref_t_01', 10)], 1000)).toBe(1000)
    expect(adjustedBudget([mkUnit('ref_t_01', 40), mkUnit('ref_t_02', 30)], 1000)).toBe(512)
    expect(adjustedBudget([mkUnit('ref_t_01', 10), mkUnit('ref_t_02', 700)], 1000)).toBe(630)
    expect(adjustedBudget([], 1000)).toBe(1000)
    expect(adjustedBudget([mkUnit('ref_t_01', 604), mkUnit('ref_t_02', 4)], 1000)).toBe(512)
  })

  it('selects the tail with blocking, seed and cap rules', () => {
    const a = mkUnit('ref_t_01', 100)
    const b = mkUnit('ref_t_02', 100)
    const blocked = mkUnit('ref_t_03', 100, { blocked: true })
    const baseSel = (): Selection => ({ kept: new Set<number>(), used: 0, budget: 1000 })
    const seeded = baseSel()
    selectTail([a, b], seeded, 50)
    expect([...seeded.kept]).toEqual([1])
    expect(seeded.used).toBe(100)
    const skipped = baseSel()
    selectTail([a, blocked], skipped, 150)
    expect([...skipped.kept]).toEqual([0])
    expect(skipped.used).toBe(100)
    const already = baseSel()
    already.kept.add(1)
    already.used = 1000
    selectTail([a, mkUnit('ref_t_02', 30)], already, 1100)
    expect([...already.kept].sort()).toEqual([0, 1])
    expect(already.used).toBe(1100)
    const exact = baseSel()
    selectTail([a], exact, 100)
    expect([...exact.kept]).toEqual([0])
    const huge = baseSel()
    selectTail([a, mkUnit('ref_t_02', 14_000)], huge, 100)
    expect([...huge.kept]).toEqual([])
    const bit = baseSel()
    selectTail([a, mkUnit('ref_t_02', 13_999)], bit, 100)
    expect([...bit.kept]).toEqual([1])
  })

  it('orders user candidates newest first then the opening turn', () => {
    expect(userCandidateOrder(0)).toEqual([0])
    expect(userCandidateOrder(1)).toEqual([0])
    expect(userCandidateOrder(3)).toEqual([0, 2, 1])
  })

  it('skips interrupted and task-notification user turns', () => {
    const entryOf = (text: string) =>
      mkUnit('ref_t_01', 10, { entry: fe('ref_t_01', 'user', text, 10, 0) })
    expect(skipUserCandidate(entryOf('  [Request interrupted by user]  '))).toBe(true)
    expect(skipUserCandidate(entryOf('<task-notification>done'))).toBe(true)
    expect(skipUserCandidate(entryOf(' <task-notification>done'))).toBe(true)
    expect(skipUserCandidate(entryOf('keep going'))).toBe(false)
    expect(skipUserCandidate(mkUnit('ref_t_01', 10))).toBe(false)
  })

  it('decides user candidate fit by the opening share and the remaining user cap', () => {
    const sel: Selection = { kept: new Set(), used: 2000, budget: 1000 }
    expect(userCandidateFits(0, mkUnit('ref_t_01', 250), sel, 900)).toBe(true)
    expect(userCandidateFits(0, mkUnit('ref_t_01', 251), sel, 900)).toBe(false)
    const open = { ...sel, used: 600 }
    expect(userCandidateFits(0, mkUnit('ref_t_01', 250), open, 900)).toBe(true)
    expect(userCandidateFits(1, mkUnit('ref_t_01', 250), { ...open, used: 700 }, 900)).toBe(false)
    expect(userCandidateFits(1, mkUnit('ref_t_01', 6500), { ...sel, used: 0 }, 6500)).toBe(true)
    expect(userCandidateFits(1, mkUnit('ref_t_01', 6501), { ...sel, used: 0 }, 6500)).toBe(false)
    expect(userCandidateFits(1, mkUnit('ref_t_01', 100), { ...sel, used: 800 }, 900)).toBe(true)
    expect(userCandidateFits(1, mkUnit('ref_t_01', 101), { ...sel, used: 800 }, 900)).toBe(false)
  })

  it('selects user turns in candidate order under the cap', () => {
    const user = (text: string, tokens: number) =>
      mkUnit('ref_t_01', tokens, { entry: fe('ref_t_01', 'user', text, tokens, 0) })
    const units = [
      user('normal', 100),
      user('[Request interrupted by user]', 100),
      mkUnit('ref_t_03', 100, { entry: fe('ref_t_03', 'assistant', 'hi', 100, 1) }),
      user('blocked', 100),
      user('huge', 9000),
      user('later', 100),
    ]
    units[3] = { ...units[3]!, blocked: true }
    const selection: Selection = { kept: new Set(), used: 0, budget: 1000 }
    selectUsers(units, selection)
    expect([...selection.kept].sort((l, r) => l - r)).toEqual([0, 5])
    expect(selection.used).toBe(200)
  })

  it('computes assistant density from recency, structure and token size', () => {
    const mk = (text: string, tokens: number) =>
      mkUnit('ref_t_01', tokens, { entry: fe('ref_t_01', 'assistant', text, tokens, 0) })
    expect(assistantDensity(mk('a=b', 40), 0, 10)).toBeCloseTo((0.65 * 1.25) / Math.sqrt(40), 10)
    expect(assistantDensity(mk('plain', 100), 9, 10)).toBeCloseTo(0.965 / 10, 10)
    expect(assistantDensity(mk('`x', 100), 9, 10)).toBeCloseTo((0.965 * 1.25) / 10, 10)
    expect(assistantDensity(mk('x:y', 100), 9, 10)).toBeCloseTo((0.965 * 1.25) / 10, 10)
    expect(assistantDensity(mk('plain', 40), 0, 1)).toBeCloseTo(0.65 / Math.sqrt(40), 10)
    expect(assistantDensity(mkUnit('ref_t_02', 100), 0, 10)).toBeCloseTo(0.65 / 10, 10)
    expect(assistantDensity({ ...mk('plain', 100), entry: null }, 0, 4)).toBeCloseTo(0.65 / 10, 10)
  })

  it('filters density candidates by assistant role, blocking and token bounds', () => {
    const assistant = (tokens: number, text = '') =>
      mkUnit('ref_t_01', tokens, { entry: fe('ref_t_01', 'assistant', text, tokens, 0) })
    const units = [
      assistant(34),
      assistant(35),
      assistant(2400),
      assistant(2401),
      { ...assistant(100), blocked: true },
      { ...assistant(100), indexes: [0, 1] },
      mkUnit('ref_t_02', 100, { entry: fe('ref_t_02', 'tool', 'x', 100, 1) }),
    ]
    for (const at of [0, 3, 4, 5, 6, 99]) expect(densityCandidate(units, at)).toBeNull()
    expect(densityCandidate(units, 1)).toEqual({
      at: 1,
      tokens: 35,
      score: assistantDensity(units[1]!, 1, units.length),
    })
    expect(densityCandidate(units, 2)).toEqual({
      at: 2,
      tokens: 2400,
      score: assistantDensity(units[2]!, 2, units.length),
    })
  })

  it('collects density candidates while skipping kept indexes', () => {
    const assistant = (text: string) =>
      mkUnit('ref_t_01', 100, { entry: fe('ref_t_01', 'assistant', text, 100, 0) })
    const units = [assistant('a'), assistant('b'), assistant('c')]
    const found = densityCandidates(units, new Set([1]))
    expect(found.map(item => item.at)).toEqual([2, 0])
    expect(found[0]?.score).toBe(assistantDensity(units[2]!, 2, 3))
    expect(found[1]?.score).toBe(assistantDensity(units[0]!, 0, 3))
  })

  it('fills assistant density candidates in score order within the budget', () => {
    const assistant = (text: string, tokens: number) =>
      mkUnit('ref_t_01', tokens, { entry: fe('ref_t_01', 'assistant', text, tokens, 0) })
    const units = [
      assistant('=', 100),
      assistant('plain', 100),
      assistant('=', 1000),
      assistant('plain', 50),
    ]
    const selection: Selection = { kept: new Set(), used: 0, budget: 150 }
    selectAssistantDensity(units, selection)
    expect([...selection.kept].sort((l, r) => l - r)).toEqual([0, 3])
    expect(selection.used).toBe(150)
    const tight: Selection = { kept: new Set(), used: 100, budget: 100 }
    selectAssistantDensity(units, tight)
    expect(tight.kept.size).toBe(0)
    expect(tight.used).toBe(100)
  })

  it('drops the first unforced kept unit only when everything is kept', () => {
    const a = mkUnit('ref_t_01', 1, { forced: true })
    const b = mkUnit('ref_t_02', 1)
    const c = mkUnit('ref_t_03', 1)
    const unchanged = new Set([0, 1])
    dropIfAllKept([a, b, c], unchanged)
    expect([...unchanged].sort()).toEqual([0, 1])
    const all = new Set([0, 1, 2])
    dropIfAllKept([a, b, c], all)
    expect([...all].sort()).toEqual([0, 2])
    const empty = new Set<number>()
    dropIfAllKept([], empty)
    expect(empty.size).toBe(0)
    const forcedOnly = new Set([0])
    dropIfAllKept([a], forcedOnly)
    expect([...forcedOnly]).toEqual([0])
  })

  it('combines tail, user and assistant selection by genre', () => {
    const user = (tokens: number) =>
      mkUnit('ref_t_01', tokens, { entry: fe('ref_t_01', 'user', 'u', tokens, 0) })
    const assistant = (text: string, tokens: number) =>
      mkUnit('ref_t_02', tokens, { entry: fe('ref_t_02', 'assistant', text, tokens, 0) })
    const units = [
      user(30),
      user(100),
      assistant('=', 100),
      assistant('plain', 50),
      assistant('plain', 800),
    ]
    const trajectory = selectByDensity(units, 1000, 'trajectory')
    const dialogue = selectByDensity(units, 1000, 'dialogue')
    expect([...trajectory].sort((l, r) => l - r)).toEqual([0, 2, 3, 4])
    expect([...dialogue].sort((l, r) => l - r)).toEqual([0, 3, 4])
    const dropped = selectByDensity([user(10), user(20)], 1000, 'dialogue')
    expect([...dropped].sort((l, r) => l - r)).toEqual([1])
  })

  it('prepares covered entries and genre from the input log', () => {
    const toolEntries = [
      entry('ref_t_01', 1, userMessage('do it')),
      entry(
        'ref_t_02',
        2,
        assistantMessage('', [{ callId: 'c1', name: 'bash', arguments: { command: 'ls' } }]),
      ),
      entry('ref_t_03', 3, toolMessage('c1', 'exit code 0')),
    ]
    const trajectoryInput = makeInput({ entries: toolEntries }).input
    const visible = trajectoryInput.history.logOrder.map(ref => refOf(ref))
    const prepared = prepareCovered(trajectoryInput, visible)
    expect(prepared.covered).toHaveLength(3)
    expect(prepared.genre).toBe('trajectory')
    expect(prepared.covered.every(item => item !== null)).toBe(true)
    const dialogueEntries = [
      entry('ref_d_01', 1, userMessage('hello')),
      entry('ref_d_02', 2, assistantMessage('plain reply')),
    ]
    const dialogueInput = makeInput({ entries: dialogueEntries }).input
    const patched = withHistory(dialogueInput, {
      logOrder: [...dialogueInput.history.logOrder, refOf('ref_d_99')],
    })
    const partial = prepareCovered(patched, patched.history.logOrder.slice(0, 2))
    expect(partial.covered).toHaveLength(2)
    expect(partial.genre).toBe('dialogue')
    const withNull = prepareCovered(patched, patched.history.logOrder)
    expect(withNull.covered[0]).not.toBeNull()
    expect(withNull.covered[1]).not.toBeNull()
    expect(withNull.covered[2]).toBeNull()
  })

  it('flattens retained refs in unit order and skips unkept units', () => {
    const units = [
      mkUnit('ref_t_01', 1, { refs: [refOf('ref_t_01'), refOf('ref_t_02')] }),
      mkUnit('ref_t_03', 1, { refs: [refOf('ref_t_03')] }),
      mkUnit('ref_t_04', 1, { refs: [refOf('ref_t_04')] }),
    ]
    expect(retainedRefsOf(units, new Set([0, 2]))).toEqual([
      refOf('ref_t_01'),
      refOf('ref_t_02'),
      refOf('ref_t_04'),
    ])
  })

  it('orders droppable units by rank and last index and ignores forced or blocked units', () => {
    const tool = (refText: string, indexes: number[], tokens = 100) =>
      mkUnit(refText, tokens, {
        indexes,
        entry: fe(refText, 'tool', 'x', tokens, indexes[0] ?? 0),
      })
    const assistant = (refText: string, tokens: number, indexes = [0]) =>
      mkUnit(refText, tokens, {
        indexes,
        entry: fe(refText, 'assistant', 'x', tokens, indexes[0] ?? 0),
      })
    const user = (refText: string) =>
      mkUnit(refText, 100, { entry: fe(refText, 'user', 'x', 100, 0) })
    const units: Unit[] = [
      assistant('ref_t_01', 100, [0]),
      user('ref_t_02'),
      { ...tool('ref_t_03', [8, 7, 2]), indexes: [8, 7, 2] },
      { ...tool('ref_t_04', [1, 3, 4]), indexes: [1, 3, 4] },
      mkUnit('ref_t_05', 50, { forced: true }),
      mkUnit('ref_t_06', 50, { blocked: true }),
      { ...assistant('ref_t_07', 3000, [6]), indexes: [6] },
      { ...assistant('ref_t_08', 100, [7]), indexes: [7] },
    ]
    const all = new Set(units.map((_, at) => at))
    const order = droppableOrder(units, all)
    expect(order.slice(0, 6)).toEqual([0, 7, 2, 3, 6, 1])
    const withOutOfRange = droppableOrder(units, new Set([...all, 10]))
    expect(withOutOfRange).toContain(10)
    expect(withOutOfRange).toContain(0)
  })

  it('sums kept tokens, plans the drop target and drops to it', () => {
    const units = [mkUnit('ref_t_01', 100), mkUnit('ref_t_02', 200), mkUnit('ref_t_03', 300)]
    expect(keptTokenEstimate(units, new Set([0, 2]))).toBe(400)
    expect(dropTargetEstimate(100n, 200n, 1000)).toBe(490)
    expect(dropTargetEstimate(100n, 100n, 1000)).toBe(960)
    expect(dropTargetEstimate(100n, 0n, 1000)).toBe(960)
    const kept = new Set([0, 1, 2])
    const droppable = [2, 1, 0]
    expect(dropToTarget(units, kept, droppable, 600, 250)).toBe(2)
    expect([...kept]).toEqual([0])
    expect(droppable).toEqual([0])
    const zero = new Set([0])
    expect(dropToTarget(units, zero, [0], 100, 100)).toBe(0)
    expect([...zero]).toEqual([0])
    const sparse = new Set([0])
    expect(dropToTarget(units, sparse, [undefined as unknown as number], 100, 50)).toBe(0)
    expect([...sparse]).toEqual([0])
  })

  it('drops through the target or falls back to a single drop', () => {
    const units = [mkUnit('ref_t_01', 100), mkUnit('ref_t_02', 200), mkUnit('ref_t_03', 300)]
    const kept = new Set([0, 1, 2])
    dropUnderBudget(units, kept, 250n, 600n, [2, 1, 0])
    expect([...kept]).toEqual([0])
    const zeroTokens = [mkUnit('ref_t_01', 0), mkUnit('ref_t_02', 0)]
    const fallback = new Set([0, 1])
    dropUnderBudget(zeroTokens, fallback, 10n, 0n, [1])
    expect([...fallback]).toEqual([0])
    const noDrop = new Set([0, 1])
    dropUnderBudget(zeroTokens, noDrop, 1n, 0n, [])
    expect([...noDrop].sort()).toEqual([0, 1])
  })
})

describe('folded plan measurement and planning', () => {
  function twoEntryInput() {
    return makeInput({
      entries: [
        entry('ref_m_01', 1, userMessage('first turn')),
        entry('ref_m_02', 2, userMessage('second turn')),
      ],
    }).input
  }

  it('measures only forced units and checks them against the budget', async () => {
    const input = twoEntryInput()
    const noForced = [mkUnit('ref_m_01', 10), mkUnit('ref_m_02', 10)]
    let calls = 0
    const zero = await measureForced(
      noForced,
      input,
      async () => {
        calls += 1
        return succeed(99n)
      },
      100,
    )
    expect(zero).toBe(0n)
    expect(calls).toBe(0)
    const forced = [mkUnit('ref_m_01', 10, { forced: true }), mkUnit('ref_m_02', 10)]
    const within = await measureForced(
      forced,
      input,
      async messages => {
        calls += 1
        expect(messages).toHaveLength(1)
        return succeed(10n)
      },
      10,
    )
    expect(within).toBe(10n)
    expect(calls).toBe(1)
    const over = await measureForced(forced, input, async () => succeed(11n), 10)
    expect(over).toMatchObject({ ok: { kind: 'cannot-fit', reason: 'protected-floor' } })
    const failed = await measureForced(
      forced,
      input,
      async () => fail({ kind: 'unavailable', dependency: 'meter', diagnostic: 'away' }),
      100,
    )
    expect(failed).toMatchObject({ failure: { kind: 'unavailable' } })
    const absent = await measureForced(
      [mkUnit('ref_missing_01', 10, { forced: true })],
      input,
      async () => succeed(99n),
      100,
    )
    expect(absent).toBe(0n)
  })

  it('converges when the measured kept set fits the budget', async () => {
    const input = twoEntryInput()
    const units = [mkUnit('ref_m_01', 100, { forced: true }), mkUnit('ref_m_02', 200)]
    const kept = new Set([0, 1])
    let calls = 0
    const result = await shrinkToBudget(
      units,
      input,
      async () => {
        calls += 1
        return succeed(calls === 1 ? 300n : 100n)
      },
      kept,
      100,
    )
    expect(result).toBe(100n)
    expect([...kept]).toEqual([0])
    expect(calls).toBe(2)
  })

  it('stops retrying once the measured size reaches the budget exactly', async () => {
    const input = twoEntryInput()
    const units = [mkUnit('ref_m_01', 100)]
    const kept = new Set([0])
    let calls = 0
    const result = await shrinkToBudget(
      units,
      input,
      async () => {
        calls += 1
        return succeed(100n)
      },
      kept,
      100,
    )
    expect(result).toBe(100n)
    expect([...kept]).toEqual([0])
    expect(calls).toBe(1)
  })

  it('propagates measurement failure and reports protected floors without droppable units', async () => {
    const input = twoEntryInput()
    const failed = await shrinkToBudget(
      [mkUnit('ref_m_01', 100)],
      input,
      async () => fail({ kind: 'invalid', field: 'tokenInput', reason: 'schema' }),
      new Set([0]),
      100,
    )
    expect(failed).toMatchObject({ failure: { kind: 'invalid' } })
    const strict = await shrinkToBudget(
      [mkUnit('ref_m_01', 100, { forced: true })],
      input,
      async () => succeed(100n),
      new Set([0]),
      50,
    )
    expect(strict).toMatchObject({ ok: { kind: 'cannot-fit', reason: 'protected-floor' } })
    let called = 0
    const empty = await shrinkToBudget(
      [mkUnit('ref_m_01', 100, { refs: [] })],
      input,
      async () => {
        called += 1
        return succeed(99n)
      },
      new Set([0]),
      100,
    )
    expect(empty).toBe(0n)
    expect(called).toBe(0)
  })

  it('gives up after eight shrinking rounds and reports the protected floor', async () => {
    const entries = Array.from({ length: 20 }, (_, index) =>
      entry(`ref_m_${String(index + 2).padStart(2, '0')}`, index + 1, userMessage(`turn ${index}`)),
    )
    const input = makeInput({ entries }).input
    const refs = input.history.logOrder
    const units = refs.map(ref => mkUnit(String(ref), 100, { refs: [ref] }))
    const kept = new Set(units.map((_, at) => at))
    let calls = 0
    const result = await shrinkToBudget(
      units,
      input,
      async () => {
        calls += 1
        return succeed(1040n)
      },
      kept,
      1000,
    )
    expect(calls).toBe(8)
    expect(result).toMatchObject({ ok: { kind: 'cannot-fit', reason: 'protected-floor' } })
  })

  it('returns protected-floor when the covered prefix is empty or misses the previous record', async () => {
    const single = entry('ref_p_01', 1, userMessage('hello'))
    const blockedInput = makeInput({ entries: [single], barriers: [single.ref] }).input
    const measure = async () => succeed(1n)
    const noPrefix = ok(
      await planFoldedCompaction(blockedInput, measure, DEFAULT_COMPACTION_CONFIGURATION, {
        available: 13_800,
        kept: 1,
      }),
    )
    expect(noPrefix).toMatchObject({
      kind: 'cannot-fit',
      reason: 'protected-floor',
      diagnostic: 'no complete prefix before the current work barrier',
    })
    const previousInput = makeInput({
      entries: [single],
      base: { kind: 'previous', record: 'cmp_prev' as never, pairings: [] },
    }).input
    const missingRecord = ok(
      await planFoldedCompaction(previousInput, measure, DEFAULT_COMPACTION_CONFIGURATION, {
        available: 13_800,
        kept: 1,
      }),
    )
    expect(missingRecord).toMatchObject({
      kind: 'cannot-fit',
      reason: 'protected-floor',
      diagnostic: 'no complete prefix before the current work barrier',
    })
    const includedInput = makeInput({
      entries: [single],
      base: { kind: 'previous', record: single.ref, pairings: [] },
    }).input
    const included = ok(
      await planFoldedCompaction(includedInput, measure, DEFAULT_COMPACTION_CONFIGURATION, {
        available: 13_800,
        kept: 1,
      }),
    )
    expect(included).toMatchObject({ kind: 'planned', retained: [] })
  })

  it('surfaces protected-floor from units and propagates measurement failures', async () => {
    const first = entry('ref_c_01', 1, userMessage('hello'))
    const prior = entry(
      'ref_c_02',
      2,
      compactionEntryMessage(
        '[OMNE_WZ_SPINE_V3]\n[OMNE_FOLD_META epoch=1 inv=1 mut=1 dup=1 steps=0]',
        {
          from: first.ref,
          to: first.ref,
        },
      ),
    )
    const protectedInput = makeInput({ entries: [first, prior], protected: [prior.ref] }).input
    let calls = 0
    const protectedResult = ok(
      await planFoldedCompaction(
        protectedInput,
        async () => {
          calls += 1
          return succeed(1n)
        },
        DEFAULT_COMPACTION_CONFIGURATION,
        { available: 13_800, kept: 1 },
      ),
    )
    expect(protectedResult).toMatchObject({
      kind: 'cannot-fit',
      reason: 'protected-floor',
      diagnostic: 'a protected retention unit has no model-visible representation',
    })
    expect(calls).toBe(0)
    const dialogueInput = makeInput({
      entries: [
        entry('ref_d_01', 1, userMessage('hello there')),
        entry('ref_d_02', 2, assistantMessage('reply')),
      ],
    }).input
    const forcedFailure = await planFoldedCompaction(
      makeInput({
        entries: [entry('ref_f_01', 1, userMessage('protected'))],
        protected: [refOf('ref_f_01')],
      }).input,
      async () => fail({ kind: 'unavailable', dependency: 'meter', diagnostic: 'down' }),
      DEFAULT_COMPACTION_CONFIGURATION,
      { available: 13_800, kept: 1 },
    )
    expect(forcedFailure).toMatchObject({ failure: { kind: 'unavailable' } })
    const measuredFailure = await planFoldedCompaction(
      dialogueInput,
      async () => fail({ kind: 'invalid', field: 'tokenInput', reason: 'schema' }),
      DEFAULT_COMPACTION_CONFIGURATION,
      { available: 13_800, kept: 1 },
    )
    expect(measuredFailure).toMatchObject({ failure: { kind: 'invalid' } })
  })

  it('chooses the retain share by genre and marks all-retained input as after-compaction', async () => {
    const dialogueInput = makeInput({
      entries: [
        entry('ref_g_01', 1, userMessage('hello there')),
        entry('ref_g_02', 2, assistantMessage('reply here')),
      ],
      protected: [refOf('ref_g_01')],
      window: 1000,
    }).input
    const config = {
      ...DEFAULT_COMPACTION_CONFIGURATION,
      dialogueRetainPercent: 0.001,
      trajectoryRetainPercent: 50,
    }
    const measure = async () => succeed(10n)
    const tinyDialogue = ok(
      await planFoldedCompaction(dialogueInput, measure, config, { available: 138, kept: 1 }),
    )
    // A protected turn stays even where the part of the kept ones is nothing; past the room it cannot.
    expect(tinyDialogue).toMatchObject({ kind: 'planned', retained: [refOf('ref_g_01')] })
    const crowded = await planFoldedCompaction(dialogueInput, async () => succeed(130n), config, {
      available: 138,
      kept: 1,
    })
    expect(ok(crowded)).toMatchObject({ kind: 'cannot-fit', reason: 'protected-floor' })
    const toolInput = makeInput({
      entries: [
        entry('ref_t_01', 1, userMessage('edit file')),
        entry(
          'ref_t_02',
          2,
          assistantMessage('', [{ callId: 'c1', name: 'bash', arguments: { command: 'ls' } }]),
        ),
        entry('ref_t_03', 3, toolMessage('c1', 'exit code 0')),
      ],
      protected: [refOf('ref_t_01')],
      window: 1000,
    }).input
    const toolTrajectory = ok(
      await planFoldedCompaction(toolInput, measure, config, { available: 138, kept: 1 }),
    )
    expect(toolTrajectory).toMatchObject({ kind: 'planned', genre: 'trajectory' })
    const singleProtected = makeInput({
      entries: [entry('ref_s_01', 1, userMessage('only turn'))],
      protected: [refOf('ref_s_01')],
    }).input
    const allKept = ok(
      await planFoldedCompaction(singleProtected, measure, DEFAULT_COMPACTION_CONFIGURATION, {
        available: 13_800,
        kept: 1,
      }),
    )
    expect(allKept).toMatchObject({
      kind: 'cannot-fit',
      reason: 'after-compaction',
      diagnostic: 'the retention policy leaves no material to summarize',
    })
    const twoTurn = makeInput({
      entries: [
        entry('ref_u_01', 1, userMessage('first user turn')),
        entry('ref_u_02', 2, assistantMessage('second assistant reply')),
      ],
    }).input
    const planned = ok(
      await planFoldedCompaction(twoTurn, measure, DEFAULT_COMPACTION_CONFIGURATION, {
        available: 13_800,
        kept: 1,
      }),
    )
    expect(planned).toMatchObject({
      kind: 'planned',
      genre: 'dialogue',
      retainedTokens: 10n,
      coverTo: refOf('ref_u_02'),
    })
  })
})

describe('folded plan boundaries', () => {
  it('keeps the small-history budget adjustment at the exact budget total', () => {
    expect(adjustedBudget([mkUnit('ref_b_01', 100), mkUnit('ref_b_02', 900)], 1000)).toBe(810)
    expect(adjustedBudget([mkUnit('ref_b_01', 100), mkUnit('ref_b_02', 901)], 1000)).toBe(1000)
  })

  it('admits oversized user turns only through the opening share', () => {
    const user = (tokens: number) =>
      mkUnit('ref_b_01', tokens, { entry: fe('ref_b_01', 'user', 'u', tokens, 0) })
    const roomy: Selection = { kept: new Set(), used: 0, budget: 100_000 }
    expect(userCandidateFits(1, user(6501), roomy, 50_000)).toBe(false)
    expect(userCandidateFits(1, user(6500), roomy, 50_000)).toBe(true)
  })

  it('does not count an already kept user turn twice', () => {
    const user = (tokens: number) =>
      mkUnit('ref_b_01', tokens, { entry: fe('ref_b_01', 'user', 'u', tokens, 0) })
    const units = [user(100), user(100)]
    const selection: Selection = { kept: new Set([1]), used: 100, budget: 1000 }
    selectUsers(units, selection)
    expect([...selection.kept].sort((l, r) => l - r)).toEqual([0, 1])
    expect(selection.used).toBe(200)
  })

  it('breaks drop-rank ties by the earliest last index', () => {
    const assistant = (refText: string, last: number) =>
      mkUnit(refText, 100, {
        indexes: [last],
        entry: fe(refText, 'assistant', 'x', 100, last),
      })
    const units = [assistant('ref_b_01', 1), assistant('ref_b_02', 5), assistant('ref_b_03', 9)]
    expect(droppableOrder(units, new Set([2, 1, 0]))).toEqual([0, 1, 2])
  })

  it('names the protected-floor diagnostics and stops at the first unshrinkable measure', async () => {
    const input = makeInput({
      entries: [
        entry('ref_b_01', 1, userMessage('first')),
        entry('ref_b_02', 2, userMessage('second')),
      ],
    }).input
    const forced = [mkUnit('ref_b_01', 10, { forced: true })]
    expect(await measureForced(forced, input, async () => succeed(11n), 10)).toEqual(
      succeed({
        kind: 'cannot-fit',
        reason: 'protected-floor',
        diagnostic: 'protected retention exceeds the configured window share',
      }),
    )
    let calls = 0
    const strict = await shrinkToBudget(
      forced,
      input,
      async () => {
        calls += 1
        return succeed(100n)
      },
      new Set([0]),
      50,
    )
    expect(calls).toBe(1)
    expect(strict).toEqual(
      succeed({
        kind: 'cannot-fit',
        reason: 'protected-floor',
        diagnostic: 'protected retention exceeds the configured window share',
      }),
    )
    const entries = Array.from({ length: 20 }, (_, index) =>
      entry(`ref_b_${String(index + 10)}`, index + 1, userMessage(`turn ${index}`)),
    )
    const many = makeInput({ entries }).input
    const units = many.history.logOrder.map(ref => mkUnit(String(ref), 100, { refs: [ref] }))
    const exhausted = await shrinkToBudget(
      units,
      many,
      async () => succeed(1040n),
      new Set(units.map((_, at) => at)),
      1000,
    )
    expect(exhausted).toEqual(
      succeed({
        kind: 'cannot-fit',
        reason: 'protected-floor',
        diagnostic: 'protected retention exceeds the configured window share',
      }),
    )
  })
})
