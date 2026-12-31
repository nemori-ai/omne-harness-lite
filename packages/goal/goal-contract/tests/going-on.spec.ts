import { describe, expect, it } from 'vitest'
import {
  BrokeSchema,
  attested,
  examinedAgain,
  goingOnAgain,
  interrupted,
  NO_EXAMINATION,
  NO_PROGRESS,
  NO_READINGS,
  validateDraft,
  type CriterionId,
  type Examination,
  type GoalRecord,
} from '@omne-harness/goal-contract'

const NOW = '2026-12-01T00:00:00.000Z'
const LIMITS = { stall: 3, againAfterMs: [1000, 60_000], askAgain: 0 }
const HOW = { execution: 'exec-1', now: NOW, limits: LIMITS }
const [A1, A2, A3] = ['A1', 'A2', 'A3'] as CriterionId[]

function bodyOf(examinations: number) {
  const checked = validateDraft(
    {
      purpose: '换一张首页的图',
      criteria: [
        { statement: '图换上了', evidence: { kind: 'file', path: 'home.png' } },
        { statement: '我看过，好看', evidence: { kind: 'person' } },
        { statement: '点得开', evidence: { kind: 'examination', method: '点一下' } },
      ],
      exits: [
        {
          statement: '预算用尽',
          kind: 'budget',
          limits: [
            { amount: 7, unit: 'rounds' },
            { amount: examinations, unit: 'examinations' },
          ],
          deliver: '做到哪一步',
          counts: 'failure',
        },
      ],
    },
    { attendance: 'attended' },
  )
  if (checked.kind !== 'valid') throw new Error(JSON.stringify(checked.issues))
  return checked.body
}

const ACTIVE = {
  status: 'active',
  attendance: 'attended',
  generation: 2,
  revision: 1,
  rounds: 1,
  stalled: 0,
  gap: null,
} as const
const recordOf = (over: object = {}, examinations = 3) =>
  ({
    session: 'work',
    version: 4,
    state: ACTIVE,
    body: bodyOf(examinations),
    history: [],
    readings: NO_READINGS,
    progress: NO_PROGRESS,
    since: '0',
    wake: null,
    observed: null,
    examination: NO_EXAMINATION,
    closure: null,
    proposals: [],
    ...over,
  }) as unknown as GoalRecord
const brokenOff = (times: number, over: object = {}) =>
  recordOf({ state: { ...ACTIVE, interrupted: times }, ...over })

describe('a round of the work that broke off', () => {
  it('is followed by a reminder of its own, later each time, that names what broke off', () => {
    const first = interrupted(recordOf(), { ...HOW, call: 'c-1' })
    expect(first).toMatchObject({
      version: 5,
      state: { status: 'active', rounds: 1, interrupted: 1 },
      observed: { call: 'c-1', answer: 'pass' },
      wake: {
        kind: 'again',
        request: 'again/2/5',
        notBefore: '2026-12-01T00:00:01.000Z',
        after: { why: 'round-failed', execution: 'exec-1' },
      },
    })
    expect(interrupted(brokenOff(1), { ...HOW, call: 'c-2' })?.wake?.notBefore).toBe(
      '2026-12-01T00:01:00.000Z',
    )
    expect(goingOnAgain(recordOf(), 'judge-silent', HOW)?.after?.why).toBe('judge-silent')
  })

  it('stops the goal when it broke off too often, or only a person can mend it', () => {
    expect(interrupted(brokenOff(2), { ...HOW, call: 'c' })).toMatchObject({
      state: { status: 'paused', pause: { row: 9, broke: 'kept-breaking' } },
      wake: null,
    })
    for (const broke of BrokeSchema.options)
      expect(interrupted(recordOf(), { ...HOW, call: 'c', broke })).toMatchObject({
        state: { status: 'paused', pause: { row: 9, broke } },
        wake: null,
      })
    expect(goingOnAgain(brokenOff(2), 'round-failed', HOW)).toBeNull()
  })

  it('ends a goal nobody attends instead, and takes back the batch that is out', () => {
    const batch = { key: { revision: 1, written: 'w' }, criteria: [A3], delivery: 'taken' }
    const alone = { ...ACTIVE, attendance: 'unattended', interrupted: 2 }
    const over = { state: alone, examination: { ...NO_EXAMINATION, batch, used: 1 } }
    const next = interrupted(recordOf(over), { ...HOW, call: 'c' })
    expect(next?.state).toMatchObject({
      status: 'settled',
      outcome: { kind: 'aborted', broke: 'kept-breaking' },
    })
    expect(next?.examination.batch).toBeNull()
    const goesOn = interrupted(recordOf({ ...over, state: { ...alone, interrupted: 0 } }), {
      ...HOW,
      call: 'c',
    })
    expect(goesOn?.examination.batch).toEqual(batch)
  })

  it('changes nothing of a goal that is not in progress', () => {
    const state = { ...ACTIVE, status: 'paused', pause: { by: 'person' } }
    expect(interrupted(recordOf({ state }), { ...HOW, call: 'c' })).toBeNull()
  })
})

describe('an examination whose round broke off', () => {
  const out = (over: object = {}): Examination =>
    ({
      ...NO_EXAMINATION,
      used: 1,
      batch: { key: { revision: 1, written: 'w' }, criteria: [A3], delivery: 'taken', ...over },
    }) as unknown as Examination

  it('goes out again after a while, as one more examination', () => {
    const next = examinedAgain(recordOf({ examination: out() }), HOW)
    expect(next).toMatchObject({
      version: 5,
      examination: {
        used: 2,
        batch: {
          delivery: 'owed',
          tries: 1,
          notBefore: '2026-12-01T00:00:01.000Z',
          criteria: [A3],
        },
      },
    })
    const later = examinedAgain(recordOf({ examination: out({ tries: 1 }) }), HOW)
    expect(later?.examination.batch?.notBefore).toBe('2026-12-01T00:01:00.000Z')
  })

  it.each([
    ['it went out too often', { examination: out({ tries: 2 }) }, 9],
    ['the budget holds no more of them', { examination: { ...out(), used: 3 } }, 3],
    ['none is out', {}, 3],
    [
      'the goal is over',
      {
        examination: out(),
        state: { ...ACTIVE, status: 'settled', outcome: { kind: 'cancelled' } },
      },
      3,
    ],
  ])('does not when %s', (_label, over, most) => {
    expect(examinedAgain(recordOf(over, most), HOW)).toBeNull()
  })
})

describe('what the person read of a criterion that is theirs', () => {
  const said = { holds: true, note: '好看', written: 'w', running: true, limits: LIMITS }

  it('is kept as theirs, with where the work stood', () => {
    const step = attested(recordOf(), { ...said, criterion: A2! })
    expect(step?.record.examination.attested).toEqual({
      A2: { key: { revision: 1, written: 'w' }, value: 'holds', note: '好看', refs: [] },
    })
    const not = attested(recordOf(), { ...said, criterion: A2!, holds: false })
    expect(not?.record.examination.attested).toMatchObject({ A2: { value: 'fails' } })
  })

  it('is taken while the goal is paused as well, and never of a criterion that is not theirs or a goal that is over', () => {
    const paused = { ...ACTIVE, status: 'paused', pause: { by: 'verdict', row: 9, exit: null } }
    expect(attested(recordOf({ state: paused }), { ...said, criterion: A2! })).not.toBeNull()
    expect(attested(recordOf(), { ...said, criterion: A1! })).toBeNull()
    const over = { ...ACTIVE, status: 'settled', outcome: { kind: 'cancelled' } }
    expect(attested(recordOf({ state: over }), { ...said, criterion: A2! })).toBeNull()
  })
})
