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

/** Every state some order of the commits leads to, with the shortest way to the first one a promise is broken in, and to the first one from which nobody who runs can bring all of it to rest. */
function everyOrder(plan: Plan) {
  const model = commitsModel(plan)
  const steps = [
    ...plan.lines.flatMap(who =>
      stepsOf(LINE, (world, act) => model.ofLine(world, who, act), `${who} `),
    ),
    ...stepsOf(LANDING, model.ofLanding),
    ...stepsOf(OTHERS, model.ofOthers),
  ]
  const at = new Map([[JSON.stringify(START), 0]])
  const states = [START]
  const from: (readonly [number, string])[] = [[-1, '']]
  const before: number[][] = [[]]
  const wayTo = (state: number) => {
    const way: string[] = []
    for (let each = state; each > 0; each = from[each]![0]) way.unshift(from[each]![1])
    return way
  }
  for (let state = 0; state < states.length; state += 1)
    for (const { name, runs, take } of steps) {
      const next = take(states[state]!)
      if (next === states[state]) continue
      const key = JSON.stringify(next)
      let reached = at.get(key)
      if (reached === undefined) {
        reached = states.push(next) - 1
        at.set(key, reached)
        from.push([state, name])
        before.push([])
        const broken = model.broken(next)
        if (broken !== '') return { states, broken, way: wayTo(reached) }
      }
      if (runs) before[reached]!.push(state)
    }
  const comesToRest = new Set(
    states.flatMap((state, index) => (model.isAtRest(state) ? index : [])),
  )
  for (const index of comesToRest) for (const earlier of before[index]!) comesToRest.add(earlier)
  const stuck = states.findIndex((_, index) => !comesToRest.has(index))
  return stuck < 0
    ? { states, broken: null, way: [] }
    : { states, broken: 'nobody goes on with it', way: wayTo(stuck) }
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
      const { states, broken, way } = everyOrder(plan)
      expect({ broken, way }).toEqual({ broken: null, way: [] })
      expect(endings.filter(ending => !states.some(REACHED[ending]!))).toEqual([])
    },
    60_000,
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
