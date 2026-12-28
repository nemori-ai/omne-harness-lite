import { describe, expect, it } from 'vitest'
import * as plans from '../verification/turns-plans.ts'
import { TURNS, turnsModel, type Turns, type TurnsPlan } from '../verification/turns-world.ts'
import { explore } from './explore.ts'

function everyOrder(plan: TurnsPlan) {
  const model = turnsModel(plan)
  const step = (name: string, take: (turns: Turns) => Turns) => ({ name, take })
  return explore(
    TURNS,
    [
      ...(['long', 'short', 'other'] as const).flatMap(line =>
        (['ask', 'ask with marks', 'decide', 'step away', 'die'] as const).map(act =>
          step(`${act} ${line}`, turns => model.ofLine(turns, line, act)),
        ),
      ),
      ...(['give', 'write', 'time is up', 'ask to undo', 'undone'] as const).map(act =>
        step(act, turns => model.ofPlace(turns, act)),
      ),
    ],
    model.broken,
  )
}

describe('everyone gets a turn, in the order they asked, and an end', () => {
  it.each([
    ['short lines come again and again', { ...plans.LONG_AMONG_SHORT, ends: 6 }],
    ['an agent is gone', { ...plans.SOME_GONE, ends: 3, undoings: 1 }],
    ['a line never passes', { ...plans.ONE_FAILS, ends: 3, undoings: 1 }],
    ['a line gets nowhere', { ...plans.ONE_STUCK, ends: 3, undoings: 1 }],
    ['agents are slow or called away', { ...plans.ALL_SLOW, ends: 3 }],
  ] as const)('%s', (_name, plan) => {
    const { states, broken, way } = everyOrder(plan)
    expect({ broken, way }).toEqual({ broken: null, way: [] })
    const isHeld = ({ queue }: Turns) =>
      queue.turns.some(({ copy, at }) => at === 'with-agent' && copy === queue.place?.copy)
    expect(states.some(isHeld)).toBe(true)
  })
})

describe('each part of the design is needed', () => {
  it.each([
    ['noHold', 'one in time and in order gave up'],
    ['noOrder', 'one that asked before was passed over'],
    ['noEnd', 'an agent keeps the place without end'],
    ['noHeadway', 'one that gets nowhere is sent back again'],
    ['noGivingUp', 'one is sent back without end'],
  ] as const)('%s: %s', (name, what) => {
    expect(everyOrder(plans.BROKEN_TURNS[name]).broken).toBe(what)
  })
})
