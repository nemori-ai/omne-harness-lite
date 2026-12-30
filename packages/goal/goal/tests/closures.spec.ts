import { describe, expect, it } from 'vitest'
import {
  closureOf as closureBy,
  settlesDebt,
  withClosure,
  type ClosureAnswer,
  type GoalClosure,
} from '@omne-harness/goal'
import { conformanceGoal } from '@omne-harness/goal/testing'
import { DEFAULT_GOAL_LIMITS, impliedKey, type GoalRecord } from '@omne-harness/goal-contract'
import { KEY, OWNER, SESSION, TENANT, value, world } from './world.ts'

const closureOf = (record: GoalRecord) => {
  const told = closureBy(record, DEFAULT_GOAL_LIMITS)
  return told?.kind === 'waits' ? null : told
}
const AT = '2026-12-01T00:00:00.000Z'
const live = conformanceGoal()
const settled = (outcome: Extract<GoalRecord['state'], { status: 'settled' }>['outcome']) =>
  conformanceGoal({
    state: {
      status: 'settled',
      attendance: 'attended',
      generation: 1,
      revision: 1,
      rounds: 0,
      outcome,
    },
  })
const CANCELLED = settled({ kind: 'cancelled' })
/** A goal whose owner is not the person in the session: a Job's, set through the direct entry. */
const ESTABLISHED = {
  ...CANCELLED,
  state: { ...CANCELLED.state, attendance: 'unattended' as const },
}

describe('which write owes a closure', () => {
  it('only the write that settles a set goal owes one, once', () => {
    const next = conformanceGoal({ state: { ...live.state, generation: 2 } })
    const implied = { ...CANCELLED, session: impliedKey(SESSION) }
    const table = [
      ['live to settled', withClosure(live, CANCELLED, AT).closure],
      ['nothing to settled', withClosure(null, CANCELLED, AT).closure],
      ['settled written again', withClosure(CANCELLED, CANCELLED, AT).closure],
      ['settled to a new live goal', withClosure(CANCELLED, next, AT).closure],
      ['live to live', withClosure(live, live, AT).closure],
      ['implied settles', withClosure(live, implied, AT).closure],
      ['a goal its establisher owns settles', withClosure(live, ESTABLISHED, AT).closure],
    ]
    expect(table).toEqual([
      ['live to settled', { at: AT }],
      ['nothing to settled', { at: AT }],
      ['settled written again', null],
      ['settled to a new live goal', null],
      ['live to live', null],
      ['implied settles', null],
      ['a goal its establisher owns settles', null],
    ])
  })

  it('a new goal that begins settled owes its closure though the one before was settled', () => {
    const second = conformanceGoal({
      state: { ...CANCELLED.state, generation: 2 },
    })
    expect(withClosure(CANCELLED, second, AT).closure).toEqual({ at: AT })
  })

  it('each answer of the port ends the debt or leaves it owed', () => {
    const answers: ClosureAnswer[] = [
      { kind: 'taken' },
      { kind: 'refused', reason: 'no' },
      { kind: 'unavailable' },
      { kind: 'unknown' },
    ]
    expect(answers.map(answer => [answer.kind, settlesDebt(answer)])).toEqual([
      ['taken', true],
      ['refused', true],
      ['unavailable', false],
      ['unknown', false],
    ])
  })

  it('the closure is told in the words of goals; an exit carries its statement', () => {
    const exit = { kind: 'exit', exit: 'X1', counts: 'failure' } as const
    const body = {
      ...live.body,
      exits: [
        {
          id: 'X1',
          statement: '超过十轮就停',
          kind: 'budget',
          limits: [],
          by: [],
          deliver: '交报告',
          counts: 'failure',
        },
      ],
    } as GoalRecord['body']
    const owed = { ...settled(exit), body, closure: { at: AT } }
    expect(closureOf(owed)).toEqual({
      kind: 'closed',
      session: live.session,
      generation: 1,
      outcome: exit,
      purpose: '把事做完',
      exit: '超过十轮就停',
      at: AT,
    })
    expect(closureOf({ ...CANCELLED, closure: { at: AT } })?.exit).toEqual(null)
    expect(closureOf(CANCELLED)).toEqual(null)
  })

  it('names the exit that was taken among several, or the id when the goal has no such exit', () => {
    const entry = (id: `X${number}`, statement: string) => ({
      id,
      statement,
      kind: 'budget',
      limits: [],
      by: [],
      deliver: '交报告',
      counts: 'failure',
    })
    const body = {
      ...live.body,
      exits: [entry('X1', '第一条'), entry('X2', '第二条')],
    } as GoalRecord['body']
    const exited = (id: `X${number}`) =>
      closureOf({
        ...settled({ kind: 'exit', exit: id, counts: 'failure' }),
        body,
        closure: { at: AT },
      })?.exit
    expect([exited('X2'), exited('X9')]).toEqual(['第二条', 'X9'])
  })

  it('a goal that has not settled owes no closure whatever its record carries', () => {
    expect(closureOf({ ...live, closure: { at: AT } })).toEqual(null)
  })
})

function port(first: ClosureAnswer['kind']) {
  const told: GoalClosure[] = []
  const state = { kind: first }
  const closures = {
    told: async (_tenant: string, closure: GoalClosure): Promise<ClosureAnswer> => {
      told.push(closure)
      return state.kind === 'refused' ? { kind: 'refused', reason: 'no' } : { kind: state.kind }
    },
  }
  return { told, state, closures }
}

async function cancelOne(first: ClosureAnswer['kind']) {
  const tell = port(first)
  const w = world(undefined, tell.closures)
  value(await w.goals.write(OWNER, w.direct()))
  value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'cancel' } }))
  const latest = await w.store.latest(TENANT, KEY)
  return { ...w, tell, latest: latest.kind === 'read' ? latest.value : null }
}

describe('telling a closure through the port', () => {
  it('taken or refused clears the debt; unavailable or unknown keeps it for the next reconcile', async () => {
    const rows = []
    for (const kind of ['taken', 'refused', 'unavailable', 'unknown'] as const) {
      const { latest, tell, hinted } = await cancelOne(kind)
      rows.push([kind, tell.told.length, latest?.closure === null, hinted.length > 0])
    }
    expect(rows).toEqual([
      ['taken', 1, true, false],
      ['refused', 1, true, false],
      ['unavailable', 1, false, true],
      ['unknown', 1, false, true],
    ])
  })

  it('a debt left owed is told again by reconcile, with the same identity, and then cleared', async () => {
    const { goals, tell, store } = await cancelOne('unavailable')
    tell.state.kind = 'taken'
    await goals.reconcile(TENANT)
    expect(tell.told).toHaveLength(2)
    expect(tell.told[1]).toEqual(tell.told[0])
    const owing = await store.owing(TENANT)
    expect(owing).toEqual({ kind: 'read', value: [] })
    await goals.reconcile(TENANT)
    expect(tell.told).toHaveLength(2)
  })

  it('without the port goals settle as before and the debt stays owed', async () => {
    const w = world()
    value(await w.goals.write(OWNER, w.direct()))
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'cancel' } }))
    const owing = await w.store.owing(TENANT)
    expect(owing.kind === 'read' ? owing.value.map(row => row.closure) : null).toEqual([
      { at: expect.any(String) },
    ])
  })

  it('a debt left owed is cleared after the next goal was set, and is not told again', async () => {
    const { goals, tell, store, direct } = await cancelOne('unavailable')
    value(await goals.write(OWNER, direct({ operation: 'op-2' })))
    tell.state.kind = 'taken'
    await goals.reconcile(TENANT)
    expect(tell.told).toHaveLength(2)
    const owing = await store.owing(TENANT)
    expect(owing.kind === 'read' ? owing.value.map(row => row.state.generation) : null).toEqual([])
    await goals.reconcile(TENANT)
    expect(tell.told).toHaveLength(2)
  })
})
