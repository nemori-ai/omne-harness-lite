import { describe, expect, it } from 'vitest'
import {
  BROKEN,
  GOES_BACK,
  HALF_CLOSED,
  HALF_GONE_BACK,
  HALF_TAKEN,
  ONE_CLASHES,
  RACED_TWICE,
  REDONE,
  RENAMED,
  RESPELLED,
  SET_APART,
  TWICE_IN_ONE,
  TWO_BREAK,
  TWO_CLASH,
  UNDONE_HALF,
} from '../verification/landing-plans.ts'
import {
  PATHS,
  START,
  all,
  brought,
  tookOut,
  landingModel,
  type Plan,
  type World,
} from '../verification/landing-world.ts'
import { explore } from './explore.ts'

const COPIES = ['a', 'b'] as const
const upTo = (count: number) => Array.from({ length: count }, (_, index) => index)

function everyOrder(plan: Plan) {
  const model = landingModel(plan)
  const step = (name: string, take: (world: World) => World) => ({ name, take })
  return explore(
    START,
    [
      ...upTo(plan.edits.length).flatMap(at => [
        step(`edit ${plan.edits[at]!.id}`, world => model.edit(world, at)),
        ...(['alone', 'and stop'] as const).map(how =>
          step(`written over ${plan.edits[at]!.id} ${how}`, world =>
            model.writeWhilePersonDoes(world, at, how),
          ),
        ),
      ]),
      ...COPIES.flatMap(who =>
        (
          ['take in early', 'rename', 'finish', 'begin', 'rework', 'discard', 'bring back'] as const
        ).map(act => step(`${act} ${who}`, world => model.inCopy(world, who, act))),
      ),
      ...(
        ['settle', 'bring p', 'bring q', 'is gone', 'close', 'stop', 'stop waiting'] as const
      ).map(act => step(act, world => model.inSource(world, act))),
      ...PATHS.flatMap(at =>
        (['alone', 'and stop'] as const).flatMap(how => [
          step(`write ${at} ${how}`, world => model.write(world, at, how)),
          step(`write ${at} while two do ${how}`, world => model.writeWhileTwoDo(world, at, how)),
        ]),
      ),
      ...upTo(plan.landings + 1).map(of => step(`undo ${of}`, world => model.undo(world, of))),
      step('mark', model.markCopy),
      step('go back', world => model.goBack(world)),
      step('go back on that', world => model.goBack(world, 'where it went back from')),
    ],
    model.broken,
    400_000,
  )
}

const landings = ({ log }: World) => log.filter(({ of }) => of === null)
const hasLanded = (world: World, id: string) =>
  landings(world).some(({ rounds }) => brought(rounds).includes(id))

/** Each is an ending that has to be reached, or the promises would hold because nothing happens. */
const ENDINGS: Readonly<Record<string, (world: World) => boolean>> = {
  'landed after it was settled again': world => hasLanded(world, 'a1x') || hasLanded(world, 'a2x'),
  'waits for its agent with a part in the source': ({ doing }) => doing?.at === 'wait',
  'stopped with a part in the source': ({ copy }) => copy.a.kind === 'unfinished',
  'what was set aside is in the source again': ({ kept, src }) =>
    kept.length > 0 && kept.every(id => all(src).includes(id)),
  'both landed': world => hasLanded(world, 'a1') && hasLanded(world, 'b1'),
  'undone, and not the last one': ({ log }) => log.some(({ of }, at) => of !== null && of < at - 1),
  'landed in two rounds': world => landings(world).some(({ rounds }) => rounds.length > 1),
  'half undone, with the rest in the source': ({ log, src, doing }) =>
    doing === null &&
    log.some(({ of, rounds }) => of !== null && tookOut(rounds).includes('a1')) &&
    all(src).includes('a2') &&
    !all(src).includes('a1'),
  'brought in again beside what a person wrote since': ({ log, src }) =>
    log.length === 3 && ['a1', 'a2', 'm1'].every(id => all(src).includes(id)),
  'a file has its other name': ({ src }) => src.p === '' && all(src).includes('m1'),
  'it has the first one again': ({ log, src }) =>
    log.some(({ of }) => of !== null) && src.p === 'm1' && !src.q.includes('m1'),
  'stopped with a part in the source, and it has both names': ({ copy, src }) =>
    copy.a.kind === 'unfinished' && src.p.includes('m1') && src.q.includes('m1'),
  'what does not go into the file is told': ({ safe, src }) =>
    safe.includes('m1') && !src.p.includes('m1') && src.p.includes('m2'),
  'landed again after it was gone midway, with what was brought in again in the source': world =>
    world.away === 1 &&
    world.log.map(({ of }) => of === null).join() === 'true,false,false,true' &&
    all(world.src).includes('a1'),
  'half of it is in one that is discarded': ({ copy, half }) =>
    copy.a.kind === 'closed' && half.a !== null && half.a.done.length === 1,
  'went back with half of it there': ({ away, wentFrom, log }) =>
    away === 1 && wentFrom !== null && log.length === 3,
}

describe('no order of landing, writing between, stopping and undoing loses anything', () => {
  it.each([
    ['ONE_CLASHES', ONE_CLASHES, [0, 1, 2, 3, 5]],
    ['TWO_CLASH', TWO_CLASH, [0, 4, 5]],
    ['TWO_BREAK', TWO_BREAK, [3, 5]],
    ['TWICE_IN_ONE', TWICE_IN_ONE, [0, 1, 2, 6]],
    ['RACED_TWICE', RACED_TWICE, [3]],
    ['SET_APART', SET_APART, [12]],
    ['HALF_TAKEN', HALF_TAKEN, [13]],
    ['HALF_CLOSED', HALF_CLOSED, [14]],
    ['HALF_GONE_BACK', HALF_GONE_BACK, [13, 15]],
    ['GOES_BACK', GOES_BACK, [5]],
    ['UNDONE_HALF', UNDONE_HALF, [3, 7]],
    ['REDONE', REDONE, [3, 8]],
    ['RENAMED', RENAMED, [3, 9, 10]],
    ['RESPELLED', RESPELLED, [3, 9]],
  ] as const)('%s', { timeout: 30_000 }, (_name, plan, endings) => {
    const { states, broken, way } = everyOrder(plan)
    expect({ broken, way }).toEqual({ broken: null, way: [] })
    const reached = Object.entries(ENDINGS).filter((_, at) => endings.some(each => each === at))
    expect(
      reached.filter(([, isReached]) => !states.some(isReached)).map(([ending]) => ending),
    ).toEqual([])
  })
})

describe('each part of the design is needed', () => {
  it.each([
    ['uncompared', 'the source lost an edit'],
    ['unrecorded', 'a part is in the source and not on record'],
    ['unchecked', 'the source does not work'],
    ['clashTakenIn', 'the source lost an edit'],
    ['baseStays', 'the source lost an edit'],
    ['halfForgottenInCopy', 'the source lost an edit'],
    ['halfForgottenClosed', 'the source lost an edit'],
    ['stoodAtHalf', 'the source lost an edit'],
    ['ownTakenForTheirs', 'a name went and that is not on record'],
    ['takenInMidway', 'the source lost an edit'],
    ['letGoFirst', 'what was set aside is forgotten'],
    ['asideForgotten', 'what was set aside is forgotten'],
    ['otherAsideForgotten', 'what was set aside is forgotten'],
    ['asideForAll', 'the source lost an edit'],
    ['peopleAfter', 'an undoing took more'],
    ['oneRound', 'an undoing took more'],
    ['halfForgotten', 'what an undoing took out is not on record'],
    ['redoneOver', 'an undoing took more'],
    ['takenAwayFirst', 'the source lost an edit'],
    ['respelledLate', 'the source lost an edit'],
    ['waitsForNone', 'the source lost an edit'],
    ['blindAfterStop', 'what was set aside is forgotten'],
  ] as const)('%s: %s', { timeout: 30_000 }, (name, what) => {
    expect(everyOrder(BROKEN[name]).broken).toBe(what)
  })
})
