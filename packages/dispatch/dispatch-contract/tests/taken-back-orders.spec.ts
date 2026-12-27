import { describe, expect, it } from 'vitest'
import {
  BROKEN,
  DEAF,
  HANDOFF,
  IN_COPIES,
  PLAIN,
  TWICE_LOST,
  WORKFLOW,
} from '../verification/dispatch-plans.ts'
import {
  dispatchModel,
  startOf,
  type OfDriver,
  type OfOthers,
  type OfWork,
  type Plan,
  type World,
} from '../verification/dispatch-world.ts'

/** What is bound to happen, for as long as somebody runs; the rest may happen or not. */
const DRIVER: Readonly<Record<OfDriver, boolean>> = {
  'reads it': true,
  acts: true,
  writes: true,
  fails: false,
  'gets no answer': true,
  'stops halfway': false,
  'loses it': false,
}
const WORK: Readonly<Record<OfWork, boolean>> = {
  ends: true,
  stops: true,
  'its changes are in': true,
  'is made late': true,
  'is never made': true,
  fails: false,
  'has more to do': false,
  reports: false,
  'its changes stay out': false,
  'is cancelled where it runs': false,
}
const OTHERS: Readonly<Record<OfOthers, boolean>> = {
  'the wait takes it': true,
  withdraw: false,
  'archive the parent': false,
  'close the wait': false,
  'take the grant away': false,
}
type Step = Readonly<{ name: string; isBound: boolean; take(world: World): World }>
const stepsOf = <A extends string>(
  acts: Readonly<Record<A, boolean>>,
  take: (world: World, act: A) => World,
): readonly Step[] =>
  (Object.keys(acts) as A[]).map(act => ({
    name: act,
    isBound: acts[act],
    take: world => take(world, act),
  }))

function everyOrder(plan: Plan, comesTo: 'isAtRest' | 'isHeard' = 'isAtRest') {
  const model = dispatchModel(plan)
  const steps = [
    ...stepsOf(DRIVER, model.ofDriver),
    ...stepsOf(WORK, model.ofWork),
    ...stepsOf(OTHERS, model.ofOthers),
  ]
  const start = startOf(plan)
  const at = new Map([[JSON.stringify(start), 0]])
  const states = [start]
  const from: (readonly [number, string])[] = [[-1, '']]
  const before: number[][] = [[]]
  const wayTo = (state: number) => {
    const way: string[] = []
    for (let each = state; each > 0; each = from[each]![0]) way.unshift(from[each]![1])
    return way
  }
  for (let state = 0; state < states.length; state += 1)
    for (const { name, isBound, take } of steps) {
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
      if (isBound) before[reached]!.push(state)
    }
  const comesToRest = new Set(
    states.flatMap((state, index) => (model[comesTo](state) ? index : [])),
  )
  for (const index of comesToRest) for (const earlier of before[index]!) comesToRest.add(earlier)
  const stuck = states.findIndex((_, index) => !comesToRest.has(index))
  return stuck < 0
    ? { states, broken: null, way: [] }
    : { states, broken: 'nobody goes on with it', way: wayTo(stuck) }
}

/** Each has to be reached, or the promises would hold because nothing happens. */
const REACHED: readonly (readonly [string, (world: World) => boolean])[] = [
  [
    'its late session was stopped',
    ({ dispatch, losses, work }) =>
      dispatch.stop === 'confirmed' && losses > 0 && work === 'cancelled',
  ],
  [
    'its late session can never be made',
    ({ dispatch, isOnItsWay, isTaken }) => dispatch.stop === 'not-needed' && isOnItsWay && isTaken,
  ],
  [
    'it was told that it is not known, and it became known',
    ({ dispatch, atWait }) => atWait === 'not known' && dispatch.stop === 'confirmed',
  ],
  [
    'it was told that it is not known, and then why no report comes',
    ({ dispatch, atWait, asInput }) =>
      atWait === 'not known' && asInput !== null && dispatch.report === null,
  ],
  [
    'nobody waited any more when it failed',
    ({ dispatch, atWait }) =>
      (dispatch.state === 'failed' && atWait === null && dispatch.delivery?.kind === 'delivered') ||
      (dispatch.mode === 'workflow' && dispatch.delivery?.kind === 'wait-closed'),
  ],
]

describe('whenever work is taken back, whatever answer is lost (DP-04, DP-05, DP-21)', () => {
  it.each([
    ['plain work', PLAIN],
    ['work in copies', IN_COPIES],
    ['a workflow', WORKFLOW],
    ['work in copies, with two answers lost', TWICE_LOST],
  ])('it stops if it is there, and is told once and as it is known: %s', (_name, plan) => {
    const { states, broken, way } = everyOrder(plan)
    expect({ broken, way }).toEqual({ broken: null, way: [] })
    expect(REACHED.filter(([, isReached]) => !states.some(isReached)).map(([n]) => n)).toEqual([])
  })

  it('a handoff is told as it is known, and once it is made nothing more of it comes', () => {
    const { states, broken, way } = everyOrder(HANDOFF)
    expect({ broken, way }).toEqual({ broken: null, way: [] })
    const isMadeLater = ({ dispatch, atWait }: World) =>
      dispatch.state === 'handed-off' && atWait === 'not known'
    expect(states.some(isMadeLater)).toBe(true)
  })

  it('its dispatcher hears that nothing can be told, where nothing ever is', () => {
    const { broken, way } = everyOrder(DEAF, 'isHeard')
    expect({ broken, way }).toEqual({ broken: null, way: [] })
    expect(everyOrder(BROKEN.neverSaid, 'isHeard').broken).toBe('nobody goes on with it')
  })

  const MAY_BE_THERE = 'it is said that it never started, and it did or still can'
  it.each([
    ['takenForUnstarted', MAY_BE_THERE],
    ['absenceTrusted', MAY_BE_THERE],
    ['denialTrusted', MAY_BE_THERE],
    ['saidFirst', 'a session with nothing to do is left'],
    ['goingOnUnsaid', 'the outcome was told twice'],
    ['failureUnsaid', 'what it came to reached nobody'],
  ] as const)('finds out %s', (name, what) => {
    expect(everyOrder(BROKEN[name]).broken).toBe(what)
  })
})
