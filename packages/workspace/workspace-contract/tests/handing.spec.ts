import { describe, expect, it } from 'vitest'
import {
  BROKEN_HANDING,
  handingModel,
  START,
  type Plan,
  type World,
} from '../verification/handing-world.ts'
import { explore } from './explore.ts'

function everyWay(plan: Plan) {
  const model = handingModel(plan)
  const step = (name: string, take: (world: World) => World) => ({ name, take })
  const outcomes = ['through', 'hangs together', 'stops midway', 'stops unseen'] as const
  return explore(
    START,
    [
      step('somebody writes there', model.touch),
      step('a word goes on', model.tell),
      step('its teller is gone', model.stop),
      ...outcomes.map(outcome => step(`undo: ${outcome}`, world => model.undo(world, outcome))),
      ...(['one', 'bee'] as const).flatMap(line => [
        step(`${line} is named`, world => model.give(world, line)),
        step(`${line} takes it out`, world => model.endRound(world, line, true)),
        step(`${line} does nothing`, world => model.endRound(world, line, false)),
        step(`${line} is gone`, world => model.leave(world, line)),
      ]),
    ],
    model.broken,
  )
}

describe('who takes out by hand what could not be taken out', () => {
  it('one hears of it at most for each choice, the latest choice stands, and there is always a way on', () => {
    const { broken, way, states } = everyWay({ choices: 2, undoings: 2, stops: 1 })
    expect({ broken, way }).toEqual({ broken: null, way: [] })
    const some = (what: (world: World) => boolean) => states.some(what)
    expect({
      isOutAfterByHand: some(w => w.isOut && w.undoings === 2 && w.heard.length > 0),
      isWithAnother: some(w => w.chosen === 'bee' && w.hears.bee && !w.hears.one),
      isWithNobody: some(w => w.isGone.one && w.handing?.sorting.kind === 'nobody'),
      isLeftSaid: some(w => w.handing?.sorting.kind === 'not-sorted'),
    }).toEqual({
      isOutAfterByHand: true,
      isWithAnother: true,
      isWithNobody: true,
      isLeftSaid: true,
    })
  })

  it.each([
    ['anyWordSettles', 'whom a person named is not on record any more'],
    ['saysFirst', 'one is woken for it after another was named'],
    ['countsAnyChange', 'it is told that it was taken out by hand, and it is there'],
    ['unseenIsNothing', 'it is told that nothing was taken out, and some was'],
    ['sortedIsTheEnd', 'nobody can go on with it'],
  ] as const)('finds what was wrong before: %s: %s', (name, what) => {
    expect(everyWay(BROKEN_HANDING[name]).broken).toBe(what)
  })

  it('finds each of them', () => {
    expect(Object.keys(BROKEN_HANDING)).toHaveLength(5)
  })
})
