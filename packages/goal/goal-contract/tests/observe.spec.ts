import { describe, expect, it } from 'vitest'
import {
  BrokeSchema,
  compactedNote,
  continueRequest,
  GoalRecordSchema,
  NO_PROGRESS,
  NO_READINGS,
  observe,
  observedReadings,
  openGap,
  handedNote,
  priorPeriodNote,
  progressSummary,
  DEFAULT_GOAL_LIMITS,
  validateDraft,
  type Attendance,
  type Findings,
  type GoalRecord,
  type SetGoalState,
} from '@omne-harness/goal-contract'
import { HOME } from './fixtures.ts'

const checked = validateDraft(HOME, { attendance: 'attended' })
if (checked.kind !== 'valid') throw new Error(JSON.stringify(checked.issues))
const BODY = checked.body

const active = (attendance: Attendance, change: Partial<SetGoalState> = {}): SetGoalState =>
  ({
    status: 'active',
    attendance,
    generation: 1,
    revision: 2,
    rounds: 3,
    stalled: 0,
    gap: null,
    ...change,
  }) as SetGoalState

function recordOf(state: SetGoalState, change: Partial<GoalRecord> = {}): GoalRecord {
  return GoalRecordSchema.parse({
    session: 's',
    version: 7,
    state,
    body: BODY,
    history: [
      {
        revision: 1,
        via: 'direct',
        words: null,
        draftedBy: 'person',
        confirmedBy: 'acc-1',
        operation: 'op-1',
        at: '2026-11-25T00:00:00.000Z',
      },
    ],
    readings: NO_READINGS,
    progress: NO_PROGRESS,
    since: '4172',
    wake: null,
    observed: null,
    ...change,
  })
}

const DONE: Findings = {
  judge: 'answered',
  criteria: { A2: 'holds', A3: 'holds' },
  metrics: { M1: 780 },
  rules: { N1: 'kept', N2: 'kept' },
  exits: [],
  unattainable: false,
}
const found = (change: Partial<Findings>): Findings => ({ ...DONE, ...change })
const AT = { generation: 1, revision: 2, rounds: 3, written: 'call-9' }
const CALL = 'exec-1/cand-4/before_terminal/call/0'
const HOW = { execution: 'exec-1', now: '2026-12-01T00:00:00.000Z', limits: DEFAULT_GOAL_LIMITS }
const noteOf = (record: GoalRecord) => handedNote(record)
const seen = (record: GoalRecord, findings: Findings, at = AT) =>
  observe(record, {
    ...HOW,
    call: CALL,
    at,
    written: 'call-9',
    decided: { A2: findings.criteria.A2 ?? 'holds' },
    findings,
  })

describe('one observation of a goal', () => {
  it('lets the round end, and writes nothing, when no goal is in progress', () => {
    const paused = active('attended', { status: 'paused', pause: { by: 'person' } } as never)
    const settled = {
      status: 'settled',
      attendance: 'attended',
      generation: 1,
      revision: 2,
      rounds: 3,
      outcome: { kind: 'cancelled' },
    } as SetGoalState
    for (const state of [paused, settled])
      expect(seen(recordOf(state), DONE)).toEqual({ kind: 'pass' })
  })

  it('settles the goal as achieved and lets the round end when every entry is met', () => {
    const step = seen(recordOf(active('attended')), DONE)
    if (step.kind !== 'next') throw new Error(step.kind)
    expect(step.answer).toBe('pass')
    expect(step.record.state).toMatchObject({ status: 'settled', outcome: { kind: 'achieved' } })
    expect(step.record).toMatchObject({
      version: 8,
      wake: null,
      observed: { call: CALL, answer: 'pass' },
    })
  })

  it('counts a round, owes the reminder of that round and answers to go on when an entry is open', () => {
    const step = seen(
      recordOf(active('attended')),
      found({ criteria: { A2: 'holds', A3: 'fails' } }),
    )
    if (step.kind !== 'next') throw new Error(step.kind)
    expect(step.answer).toBe('continue')
    expect(step.record.state).toMatchObject({ status: 'active', rounds: 4, revision: 2 })
    expect(step.record.wake).toEqual({ kind: 'continue', request: 'continue/1/2/4' })
    expect(step.record.observed).toEqual({ call: CALL, answer: 'continue' })
    expect(continueRequest({ generation: 1, revision: 2, rounds: 4 })).toBe('continue/1/2/4')
  })

  it('hands the goal to the person where one attends, and settles it where nobody does', () => {
    const stalled = { stalled: DEFAULT_GOAL_LIMITS.stall - 1, gap: { open: 1, remaining: {} } }
    const open = found({ criteria: { A2: 'holds', A3: 'fails' } })
    const attended = seen(recordOf(active('attended', stalled as never)), open)
    if (attended.kind !== 'next') throw new Error(attended.kind)
    expect(attended.answer).toBe('tell')
    expect(attended.record.state).toMatchObject({
      status: 'paused',
      pause: { by: 'verdict', row: 7, exit: null },
    })
    expect(attended.record.wake).toBeNull()
    const unattended = seen(recordOf(active('unattended', stalled as never)), open)
    if (unattended.kind !== 'next') throw new Error(unattended.kind)
    expect(unattended.answer).toBe('pass')
    expect(unattended.record.state).toMatchObject({
      status: 'settled',
      outcome: { kind: 'stalled' },
    })
  })

  it('is to be made again, and writes nothing, when it began on another revision or round', () => {
    const record = recordOf(active('attended'))
    expect(seen(record, DONE, { ...AT, revision: 1 })).toEqual({ kind: 'reobserve' })
    expect(seen(record, DONE, { ...AT, rounds: 2 })).toEqual({ kind: 'reobserve' })
    expect(seen(record, DONE, { ...AT, generation: 2 })).toEqual({ kind: 'reobserve' })
  })

  it('keeps what it read: the system for what it settled itself, the judge for what was asked, and what it did not read stays', () => {
    const before = {
      criteria: { A3: { value: 'holds', source: 'agent', ref: 'call-1' } },
      metrics: {},
      rules: { N2: { value: 'kept', source: 'judge', ref: null } },
    } as GoalRecord['readings']
    const findings = found({ criteria: { A2: 'holds', A3: 'stale' }, rules: { N1: 'broken' } })
    expect(observedReadings(before, { A2: 'holds' }, findings)).toEqual({
      criteria: {
        A2: { value: 'holds', source: 'system', ref: null },
        A3: { value: 'stale', source: 'judge', ref: null },
      },
      metrics: { M1: { value: 780, source: 'system', ref: null } },
      rules: {
        N1: { value: 'broken', source: 'judge', ref: null },
        N2: { value: 'kept', source: 'judge', ref: null },
      },
    })
  })
})

describe('what a goal says when a round does not simply end', () => {
  const going = seen(
    recordOf(active('attended')),
    found({ criteria: { A2: 'holds', A3: 'fails' } }),
  )
  if (going.kind !== 'next') throw new Error(going.kind)

  it('names the rows that are still open, and only those: an entry never read is open', () => {
    const { body, readings, state } = going.record
    const open = openGap(body, readings, state.rounds)
    expect(open).toBe('- [A3] 改动说明写进了 CHANGELOG：证据显示没做到（判定）')
    const unread = recordOf(active('attended'))
    expect(openGap(unread.body, unread.readings, 3)).toContain('- [A2] 现有端到端用例全过：没读过')
  })

  it('tells the person why a verdict stopped the goal, what is open, and what they can do', () => {
    const stalled = { stalled: DEFAULT_GOAL_LIMITS.stall - 1, gap: { open: 1, remaining: {} } }
    const step = seen(
      recordOf(active('attended', stalled as never)),
      found({ criteria: { A2: 'holds', A3: 'fails' } }),
    )
    if (step.kind !== 'next') throw new Error(step.kind)
    const note = noteOf(step.record)
    expect(note).toContain(
      `连续 ${String(DEFAULT_GOAL_LIMITS.stall)} 次核对，agent 都做了事，差距却没有比最好的一次更近。`,
    )
    expect(note).toContain('[A3]')
    expect(note).toContain('你可以恢复、修订或取消这个目标。')
    const still = { stalled: 2, gap: { open: 1, remaining: {} }, seen: 'sight-1' }
    const same = observe(recordOf(active('attended', still as never)), {
      ...HOW,
      call: CALL,
      at: AT,
      written: 'call-9',
      decided: {},
      findings: found({ criteria: { A2: 'holds', A3: 'fails' } }),
      sight: 'sight-1',
    })
    if (same.kind !== 'next') throw new Error(same.kind)
    expect(noteOf(same.record)).toContain('这一次核对读到的与上一次完全一样')
    expect(noteOf(same.record)).not.toContain('连续')
    const byExit = seen(recordOf(active('attended')), found({ metrics: {}, exits: ['X3'] }))
    if (byExit.kind !== 'next') throw new Error(byExit.kind)
    const asked = noteOf(byExit.record)
    expect(asked).toContain('[X3] 要改公共接口才能达标')
    expect(asked).toContain('，或照 [X3] 收场。')
  })

  it('names each cause a verdict can pause on', () => {
    const paused = (row: 6 | 8 | 9) =>
      recordOf({
        ...active('attended'),
        status: 'paused',
        pause: { by: 'verdict', row, exit: null },
      } as SetGoalState)
    expect(noteOf(paused(6))).toContain('达不成')
    expect(noteOf(paused(8))).toContain('判定都答不出')
    expect(noteOf(paused(9))).toContain('这份工作中断了')
  })

  it('says of each break only a person can mend what to do about it', () => {
    const said = BrokeSchema.options.map(broke =>
      noteOf(
        recordOf({
          ...active('attended'),
          status: 'paused',
          pause: { by: 'verdict', row: 9, exit: null, broke },
        } as SetGoalState),
      ),
    )
    for (const [at, what] of [
      '接连中断',
      '意外退出',
      '上下文',
      '不限交接次数',
      '型号拒绝',
      '拓展件',
    ].entries())
      expect(said[at]).toContain(what)
    expect(new Set(said).size).toBe(BrokeSchema.options.length)
  })

  it('says of a budget that is used up how to go on, and of one that was raised that it only needs resuming', () => {
    const spent = (rounds: number) =>
      recordOf({
        ...active('attended', { rounds } as never),
        status: 'paused',
        pause: { by: 'verdict', row: 3, exit: 'X1', spent: 'rounds' },
      } as SetGoalState)
    const note = noteOf(spent(30))
    expect(note).toContain('预算用完了：定的是 30 轮，都用了。')
    expect(note).toContain('要接着做，先加预算')
    expect(note).toContain('，或照 [X1] 收场。')
    expect(noteOf(spent(12))).toContain('预算加过了，还停着')
  })

  it('says nothing of a pause for a goal the person paused, or one that is not paused', () => {
    const byPerson = { ...active('attended'), status: 'paused', pause: { by: 'person' } }
    expect(noteOf(recordOf(byPerson as SetGoalState))).toBeNull()
    expect(noteOf(recordOf(active('attended')))).toBeNull()
  })

  it('after a compaction tells the agent the purpose, where the material is and what is open; nothing when no goal is in progress', () => {
    const note = compactedNote(going.record)
    expect(note).toContain('Purpose: 把首页的加载时间降下来')
    expect(note).toContain(
      'Progress: criteria 2/3 holding (A1, A2 — keep holding); metrics 1/1 at target; open now 1 (best so far: 1); round 4/30.',
    )
    expect(note).toContain('- [R1] 首页的渲染路径与已知的慢点')
    expect(note).toContain('Still open:\n- [A3]')
    const settled = seen(recordOf(active('attended')), DONE)
    if (settled.kind !== 'next') throw new Error(settled.kind)
    expect(compactedNote(settled.record)).toBeNull()
  })

  it('progressSummary reports held criteria, metric status, best gap, budget rounds, and standalone-command guidance when command or metric evidence is missing', () => {
    const fresh = recordOf(active('attended'))
    expect(progressSummary(fresh.body, NO_READINGS, fresh.state)).toBe(
      'Progress: criteria 0/3 holding; metrics 0/1 at target; open now 4; round 3/30. Run each declared command or metric command standalone (not chained with && or ;) so its output and exit code are recorded.',
    )
    expect(progressSummary(going.record.body, going.record.readings, going.record.state)).toBe(
      'Progress: criteria 2/3 holding (A1, A2 — keep holding); metrics 1/1 at target; open now 1 (best so far: 1); round 4/30.',
    )
    const noMetricOrBudgetBody = {
      ...fresh.body,
      criteria: [
        {
          id: 'A1' as const,
          statement: '写说明',
          evidence: { kind: 'file' as const, path: 'README.md' },
          pass: null,
        },
        {
          id: 'A2' as const,
          statement: '跑测试',
          evidence: { kind: 'command' as const, command: 'npm test' },
          pass: { kind: 'exit-zero' as const },
        },
      ],
      metrics: [],
      exits: [],
    }
    expect(
      progressSummary(
        noMetricOrBudgetBody,
        {
          criteria: {
            A1: { value: 'holds', source: 'judge', ref: null },
            A2: { value: 'no-evidence', source: 'system', ref: null },
          },
          metrics: {},
          rules: {},
        },
        fresh.state,
      ),
    ).toBe(
      'Progress: criteria 1/2 holding (A1 — keep holding); open now 1; round 3. Run each declared command or metric command standalone (not chained with && or ;) so its output and exit code are recorded.',
    )
  })

  it('priorPeriodNote summarizes open rows, obstacles, and deliverables only for settled unachieved goals', () => {
    expect(priorPeriodNote(going.record)).toBeNull()
    const achieved = seen(recordOf(active('unattended')), DONE)
    if (achieved.kind !== 'next') throw new Error(achieved.kind)
    expect(priorPeriodNote(achieved.record)).toBeNull()

    const stalledState = {
      status: 'settled',
      attendance: 'unattended',
      generation: 1,
      revision: 1,
      rounds: 4,
      outcome: { kind: 'stalled' },
    } as const satisfies Extract<SetGoalState, { status: 'settled' }>
    const stalledRecord: GoalRecord = {
      ...going.record,
      state: stalledState,
      progress: {
        ...NO_PROGRESS,
        obstacle: { what: 'CHANGELOG 权限只读', tried: ['call-write-1'], exit: null },
        deliverables: ['dist/home.js'],
      },
    }
    const note = priorPeriodNote(stalledRecord)
    expect(note).toBe(
      [
        'Outcome of prior period: stalled (4 rounds).',
        'Unclosed from prior period:\n- [A3] 改动说明写进了 CHANGELOG：证据显示没做到（判定）',
        'Obstacle recorded in prior period: CHANGELOG 权限只读 (tried: call-write-1)',
        'Deliverables from prior period: dist/home.js',
      ].join('\n\n'),
    )
    expect(
      priorPeriodNote({
        ...stalledRecord,
        state: { ...stalledState, outcome: { kind: 'cancelled' } },
      }),
    ).toBeNull()
    expect(
      priorPeriodNote({
        ...stalledRecord,
        state: {
          ...stalledState,
          outcome: { kind: 'exit', exit: 'X1', counts: 'failure' },
        },
        progress: NO_PROGRESS,
      }),
    ).toBe(
      [
        'Outcome of prior period: exit X1 (4 rounds).',
        'Unclosed from prior period:\n- [A3] 改动说明写进了 CHANGELOG：证据显示没做到（判定）',
      ].join('\n\n'),
    )
  })
})
