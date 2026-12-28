import { describe, expect, it } from 'vitest'
import { LAID_WITHIN_MS, onLodging, type Lodging } from '../src/copy-lodging.ts'
import {
  BROKEN,
  lodgingModel,
  START,
  type Plan,
  type World,
} from '../verification/lodging-world.ts'
import { explore } from './explore.ts'

function everyWay(plan: Plan) {
  const model = lodgingModel(plan)
  const of = (name: 'x' | 'y') => [
    {
      name: `${name} sets about taking it away`,
      take: (world: World) => model.begin(world, name, 'take it away'),
    },
    {
      name: `${name} sets about bringing it back`,
      take: (world: World) => model.begin(world, name, 'bring it back'),
    },
    {
      name: `${name} looks whether it is done with`,
      take: (world: World) => model.begin(world, name, 'close it'),
    },
    { name: `a round begins, by ${name}`, take: (world: World) => model.beginRound(world, name) },
    { name: `${name} goes on`, take: (world: World) => model.goOn(world, name) },
    { name: `${name} is gone`, take: (world: World) => model.stop(world, name) },
  ]
  return explore(
    START,
    [
      { name: 'edit', take: model.edit },
      { name: 'land', take: model.land },
      { name: 'close', take: model.close },
      { name: 'wait', take: model.later },
      ...of('x'),
      ...of('y'),
    ],
    model.broken,
  )
}

describe('the directory of a copy, whoever takes it away or lays it out, and wherever they stop', () => {
  it.each<[string, Plan]>([
    ['three set about it and one is gone', { closes: 1, begins: 3, stops: 1 }],
    ['it closes by itself while its line goes on', { closes: 1, begins: 3, stops: 0, rounds: 1 }],
    ['its time is over while somebody is at it', { closes: 1, begins: 3, stops: 1, expires: true }],
    ['it is closed twice', { closes: 2, begins: 3, stops: 1 }],
    [
      'one lays it out for longer than anybody waits',
      { closes: 1, begins: 3, stops: 1, outlasts: true },
    ],
  ])('keeps every promise: %s', (_name, plan) => {
    const { broken, way } = everyWay(plan)
    expect({ broken, way }).toEqual({ broken: null, way: [] })
  })

  it('is brought back after a stop, lands what was made in it, and one is overtaken by another', () => {
    const { states } = everyWay({ closes: 1, begins: 3, stops: 1 })
    const some = (what: (world: World) => boolean) => states.some(what)
    const isBack = ({ copy, closes }: World) => copy.kind === 'open' && closes === 1
    expect({
      landsAfterAStop: some(w => isBack(w) && w.stops === 1 && w.source.includes('m')),
      isGone: some(w => w.lodging.kind === 'gone' && w.place === null),
      isOvertaken: some(w => isBack(w) && Object.values(w.workers).some(each => each !== null)),
    }).toEqual({ landsAfterAStop: true, isGone: true, isOvertaken: true })
  })

  it.each([
    ['recordsAfterAStop', 'what it had last lacks a file nobody took out of it'],
    ['standsWhereverThereIsOne', 'it comes back without what it had'],
    ['laysInPlace', 'two lay it out at one place'],
    ['takesWhateverIsThere', 'a copy is open and nothing is at its place'],
    ['slowOneEnds', 'git knows of one that is gone'],
    ['keepsByPlace', 'git does not know an open copy'],
    ['beginsUnseen', 'it is closed under the round that goes on in it'],
    ['neverMindsMeanwhile', 'work is lost'],
  ] as const)('finds what was wrong before: %s: %s', (name, what) => {
    expect(everyWay(BROKEN[name]).broken).toBe(what)
  })

  it('finds each of them', () => {
    expect(Object.keys(BROKEN)).toHaveLength(8)
  })
})

describe('who may take a directory away, lay it out, or say that it is done', () => {
  const whole: Lodging = { kind: 'whole' }
  const going: Lodging = { kind: 'going', token: 'a' }
  const gone: Lodging = { kind: 'gone' }
  const coming: Lodging = { kind: 'coming', token: 'a', sinceMs: 0 }
  const kindOf = (now: Lodging, by: Parameters<typeof onLodging>[1]) => {
    const decision = onLodging(now, by)
    return decision.kind === 'do'
      ? decision.next.kind
      : decision.kind === 'refused'
        ? decision.reason
        : decision.kind
  }

  it('answers for every state', () => {
    const table = [whole, going, gone, coming].map(now => [
      now.kind,
      kindOf(now, { act: 'stand-again' }),
      kindOf(now, { act: 'lay-anew', token: 'b', seen: now, nowMs: 1 }),
      kindOf(now, { act: 'go', token: 'b', seen: now, sinceMs: 1 }),
      kindOf(now, { act: 'went', token: 'a' }),
      kindOf(now, { act: 'came', token: 'a' }),
    ])
    expect(table).toEqual([
      ['whole', 'whole', 'coming', 'going', 'superseded', 'superseded'],
      ['going', 'not-there', 'coming', 'going', 'gone', 'superseded'],
      ['gone', 'not-there', 'coming', 'unchanged', 'unchanged', 'superseded'],
      ['coming', 'not-there', 'coming', 'coming-back', 'superseded', 'whole'],
    ])
  })

  it('takes away what somebody was laying out once that one must be gone', () => {
    const go = { act: 'go', token: 'b', seen: coming, sinceMs: LAID_WITHIN_MS } as const
    expect(kindOf(coming, go)).toBe('going')
  })

  it('does nothing for one who looked before somebody else began', () => {
    const go = { act: 'go', token: 'b', seen: whole, sinceMs: LAID_WITHIN_MS } as const
    const layAnew = { act: 'lay-anew', token: 'b', seen: going, nowMs: 1 } as const
    expect(kindOf(coming, go)).toBe('superseded')
    expect(kindOf({ kind: 'going', token: 'c' }, layAnew)).toBe('superseded')
    expect(kindOf(going, { act: 'went', token: 'b' })).toBe('superseded')
  })
})
