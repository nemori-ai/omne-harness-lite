import { hash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  BROKEN,
  CLASHES,
  COMES_BACK,
  ENDS_EARLY,
  GIVES_UP,
  ONE_LINE,
  OUT_AND_IN,
  TAKES_OUT,
  TWO_LINES,
} from '../verification/commits-plans.ts'
import {
  commitsModel,
  endsIn,
  START,
  type OfLanding,
  type OfLine,
  type OfOthers,
  type Plan,
  type World,
} from '../verification/commits-world.ts'

/** Of the agents and the people, who may do it or not; the rest is done by whoever runs. */
const LINE: Readonly<Record<OfLine, 'anybody' | 'runs'>> = {
  'says it is done': 'anybody',
  'asks how far it is': 'runs',
  'goes on working': 'anybody',
  'ran the check': 'runs',
  'takes in before a step': 'runs',
  'has taken in': 'runs',
}
const LANDING: Readonly<Record<OfLanding, 'anybody' | 'runs'>> = {
  'reads on': 'runs',
  'goes on': 'runs',
  'is sent back': 'anybody',
  cannot: 'anybody',
  'met another': 'anybody',
}
const OTHERS: Readonly<Record<OfOthers, 'anybody' | 'runs'>> = {
  'time is up': 'runs',
  stop: 'anybody',
  'the round of a is taken for over': 'anybody',
  tell: 'runs',
  'undo the first': 'anybody',
  'discard a': 'anybody',
  'bring a back': 'anybody',
  'a goes back': 'anybody',
}
type Step = Readonly<{ name: string; runs: boolean; take(world: World): World }>
const stepsOf = <A extends string>(
  acts: Readonly<Record<A, 'anybody' | 'runs'>>,
  take: (world: World, act: A) => World,
  who = '',
): readonly Step[] =>
  (Object.keys(acts) as A[]).map(act => ({
    name: `${who}${act}`,
    runs: acts[act] === 'runs',
    take: world => take(world, act),
  }))

const keyOf = (world: World): string => hash('md5', JSON.stringify(world), 'binary')

/** Every state some order of the commits leads to, with the shortest way to the first one a promise is broken in, and to the first one from which nobody who runs can bring all of it to rest. Of a state that was gone on from only its digest is kept: there are a million of them. */
function everyOrder(plan: Plan, endings: Readonly<Record<string, (world: World) => boolean>> = {}) {
  const model = commitsModel(plan)
  const steps = [
    ...plan.lines.flatMap(who =>
      stepsOf(LINE, (world, act) => model.ofLine(world, who, act), `${who} `),
    ),
    ...stepsOf(LANDING, model.ofLanding),
    ...stepsOf(OTHERS, model.ofOthers),
  ]
  const at = new Map([[keyOf(START), 0]])
  const waiting: (World | null)[] = [START]
  const [parent, by] = [[-1], [-1]]
  /** Each step of whoever runs: from which state it goes, to which, and the one before it that goes there. */
  const [goesFrom, earlier, last] = [[-1], [-1], [-1]]
  const comesToRest: number[] = model.isAtRest(START) ? [0] : []
  const missing = new Map(Object.entries(endings))
  const wayTo = (state: number) => {
    const way: string[] = []
    for (let each = state; each > 0; each = parent[each]!) way.unshift(steps[by[each]!]!.name)
    return way
  }
  for (let state = 0; state < waiting.length; state += 1) {
    const world = waiting[state]!
    waiting[state] = null
    for (const [index, { runs, take }] of steps.entries()) {
      const next = take(world)
      if (next === world) continue
      const key = keyOf(next)
      let reached = at.get(key)
      if (reached === undefined) {
        reached = waiting.push(next) - 1
        at.set(key, reached)
        parent.push(state)
        by.push(index)
        last.push(-1)
        const broken = model.broken(next)
        const ways = { states: at.size, missing: [...missing.keys()] }
        if (broken !== '') return { ...ways, broken, way: wayTo(reached) }
        if (model.isAtRest(next)) comesToRest.push(reached)
        for (const [ending, isReached] of missing) if (isReached(next)) missing.delete(ending)
      }
      if (!runs) continue
      earlier.push(last[reached]!)
      last[reached] = goesFrom.push(state) - 1
    }
  }
  const rests = new Uint8Array(waiting.length)
  for (const state of comesToRest) rests[state] = 1
  for (let next = comesToRest.pop(); next !== undefined; next = comesToRest.pop())
    for (let step = last[next]!; step >= 0; step = earlier[step]!) {
      const state = goesFrom[step]!
      if (rests[state] === 1) continue
      rests[state] = 1
      comesToRest.push(state)
    }
  const ways = { states: at.size, missing: [...missing.keys()] }
  const stuck = rests.indexOf(0)
  return stuck < 0
    ? { ...ways, broken: null, way: [] }
    : { ...ways, broken: 'nobody goes on with it', way: wayTo(stuck) }
}

const isLanded = ({ held }: World) =>
  Object.values(held.landings).some(({ undoes, isPartly }) => undoes === null && !isPartly)
/** Each has to be reached, or the promises would hold because nothing happens. */
const REACHED: Readonly<Record<string, (world: World) => boolean>> = {
  landed: isLanded,
  'landed after it was sent back': world => isLanded(world) && endsIn(world).includes('sent-back'),
  'ended half done': ({ held }) => Object.values(held.landings).some(({ isPartly }) => isPartly),
  'given up after something came in': world =>
    Object.values(world.held.ends).some(
      ({ kind, value }) => kind === 'land' && JSON.stringify(value).includes('given-up'),
    ),
  'called away': world => endsIn(world).includes('called-away'),
  'out and in again': ({ held }) =>
    Object.values(held.landings).some(({ now }) => now !== null && !now.isOut),
  'met what hangs together with it': ({ held }) =>
    Object.values(held.landings).some(({ tangle }) => tangle !== null),
  'came in with a clash untold': ({ untold }) => untold.a,
  'brought back with half of what came in': ({ backs, halves, held }) =>
    backs > 0 && halves.a !== null && held.copies['a']?.state.kind === 'open',
  'closed while something came in': ({ held }) =>
    Object.values(held.copies).some(
      ({ state, more }) => state.kind === 'closed' && more.taking !== null,
    ),
}

describe('in whatever order the commits come, whoever stops', () => {
  it.each([
    ['ONE_LINE', ONE_LINE, ['landed after it was sent back', 'ended half done', 'called away']],
    ['TWO_LINES', TWO_LINES, ['landed', 'ended half done']],
    ['OUT_AND_IN', OUT_AND_IN, ['out and in again', 'met what hangs together with it']],
    ['GIVES_UP', GIVES_UP, ['given up after something came in']],
    ['CLASHES', CLASHES, ['landed after it was sent back', 'came in with a clash untold']],
    ['COMES_BACK', COMES_BACK, ['landed', 'brought back with half of what came in']],
    ['ENDS_EARLY', ENDS_EARLY, ['landed', 'closed while something came in']],
  ] as const)(
    'each attempt has one end, whoever is to hear of it hears once, and nothing is left under way: %s',
    (_name, plan, endings) => {
      const wanted = Object.fromEntries(endings.map(ending => [ending, REACHED[ending]!]))
      const { missing, broken, way } = everyOrder(plan, wanted)
      expect({ missing, broken, way }).toEqual({ missing: [], broken: null, way: [] })
    },
    120_000,
  )

  it('with another line, and one that is taken out', { tags: ['slow'], timeout: 300_000 }, () => {
    const { broken, way } = everyOrder(TAKES_OUT)
    expect({ broken, way }).toEqual({ broken: null, way: [] })
  })
})

it.each([
  ['calledAwayUnsaid', 'a line waits for what nobody will answer'],
  ['closedInPlace', 'a copy and its turn tell different things'],
  ['takingLeft', 'nobody goes on with it'],
  ['halfForgotten', 'half of what came in is on no record'],
  ['halfForgottenClosed', 'half of what came in is on no record'],
  ['wentBackFromHalf', 'half of what came in is taken for work of the copy'],
  ['anothersHalf', 'half of what came in is on no record'],
  ['clashUntold', 'what clashed is written over and nobody was told'],
  ['givenUpHalf', 'what is in whole is on record as half'],
  ['halfUntold', 'a landing ended half done and nobody hears of it'],
  ['toldTwice', 'one is told twice'],
  ['notDue', 'one waits and nothing is due'],
] as const)('finds out %s: %s', (name, what) => {
  expect(everyOrder(BROKEN[name]).broken).toBe(what)
})
