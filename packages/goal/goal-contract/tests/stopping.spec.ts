import { describe, expect, it } from 'vitest'
import {
  GoalRecordSchema,
  NO_EXAMINATION,
  NO_PROGRESS,
  NO_READINGS,
  spentUnder,
  stopReason,
  validateDraft,
  type GoalDraft,
  type GoalRecord,
  type SetGoalState,
} from '@omne-harness/goal-contract'
import { HOME } from './fixtures.ts'

type Pause = Extract<SetGoalState, { status: 'paused' }>['pause']
type Limits = readonly Readonly<{ amount: number; unit: 'rounds' | 'examinations' }>[]

/** HOME with its budget last among the exits, so nothing finds it by standing first. */
function bodyOf(limits: Limits) {
  const [budget, ...others] = HOME.exits ?? []
  const draft = { ...HOME, exits: [...others, { ...budget, limits }] } as GoalDraft
  const checked = validateDraft(draft, { attendance: 'attended' })
  if (checked.kind !== 'valid') throw new Error(JSON.stringify(checked.issues))
  return checked.body
}

const LINE = { attendance: 'attended', generation: 1, revision: 1 } as const
const recordOf = (state: SetGoalState, limits: Limits, used = 0): GoalRecord =>
  GoalRecordSchema.parse({
    session: 's',
    version: 1,
    state,
    body: bodyOf(limits),
    history: [
      {
        revision: 1,
        via: 'direct',
        words: null,
        draftedBy: 'person',
        confirmedBy: 'acc-1',
        operation: 'op-1',
        at: '2026-12-31T00:00:00.000Z',
      },
    ],
    readings: NO_READINGS,
    progress: NO_PROGRESS,
    examination: { ...NO_EXAMINATION, used },
    since: '1',
    wake: null,
    observed: null,
  })
const pausedAt = (pause: Pause, rounds: number, stalled = 0): SetGoalState => ({
  ...LINE,
  status: 'paused',
  rounds,
  stalled,
  gap: null,
  pause,
})
const spentOn = (spent: 'rounds' | 'examinations'): Pause => ({
  by: 'verdict',
  row: 3,
  exit: 'X3',
  spent,
})
const BOTH: Limits = [
  { amount: 5, unit: 'rounds' },
  { amount: 2, unit: 'examinations' },
]

describe('what of the budget still holds a stopped goal', () => {
  it('counts each unit by its own use, wherever the budget stands among the exits', () => {
    const held = (spent: 'rounds' | 'examinations', rounds: number, used: number) =>
      spentUnder(recordOf(pausedAt(spentOn(spent), rounds), BOTH, used))
    expect(held('rounds', 5, 0)).toBe('rounds')
    expect(held('rounds', 4, 2)).toBeNull()
    expect(held('examinations', 0, 2)).toBe('examinations')
    expect(held('examinations', 5, 1)).toBeNull()
  })

  it('holds nothing that is not stopped by it', () => {
    const active = { ...LINE, status: 'active', rounds: 9, stalled: 0, gap: null } as const
    for (const state of [active, pausedAt({ by: 'person' }, 9)])
      expect(spentUnder(recordOf(state, BOTH, 9))).toBeNull()
    expect(
      spentUnder(recordOf(pausedAt({ by: 'verdict', row: 7, exit: null }, 9), BOTH, 9)),
    ).toBeNull()
  })
})

describe('why a goal stopped, in one sentence', () => {
  const said = (state: SetGoalState, limits: Limits = BOTH, used = 0) =>
    stopReason(recordOf(state, limits, used))

  it('names the number of the unit that ran out, and says so once it holds more', () => {
    expect(said(pausedAt(spentOn('rounds'), 5))).toContain('定的是 5 轮，都用了')
    expect(said(pausedAt(spentOn('examinations'), 0), BOTH, 2)).toContain('定的是查验 2 次，都用了')
    expect(said(pausedAt(spentOn('rounds'), 4))).toContain('预算加过了')
  })

  it('tells a goal nobody worked on from one whose work came no closer', () => {
    const stall: Pause = { by: 'verdict', row: 7, exit: null }
    expect(said(pausedAt(stall, 3, 0))).toContain('没有再做任何事')
    expect(said(pausedAt({ ...stall, idle: true }, 3, 2))).toContain('没有再做任何事')
    expect(said(pausedAt(stall, 3, 2))).toContain('连续 2 次核对')
  })

  it('says nothing of one the person stopped, one in progress, or one that ended as it was written', () => {
    const active = { ...LINE, status: 'active', rounds: 1, stalled: 0, gap: null } as const
    expect(said(pausedAt({ by: 'person' }, 1))).toBeNull()
    expect(said(active)).toBeNull()
    for (const outcome of [
      { kind: 'achieved' },
      { kind: 'unattainable' },
      { kind: 'stalled' },
      { kind: 'judge-unavailable' },
      { kind: 'cancelled' },
      { kind: 'aborted' },
    ] as const)
      expect(said({ ...LINE, status: 'settled', rounds: 1, outcome })).toBeNull()
  })

  it('says of one broken off for good what broke it', () => {
    const outcome = { kind: 'aborted', broke: 'cannot-fit' } as const
    expect(said({ ...LINE, status: 'settled', rounds: 1, outcome })).not.toBeNull()
  })
})
