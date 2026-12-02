import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { standing, start, step, type LoopEngineCall } from '../../src/graph-engine/index.ts'
import { initial, stepOp, type Bad, type Bounds, type ModelState } from './reference-model.ts'
import { askedOf, modelOf, representative } from './representative.ts'

const RUNS = { seed: 20261203, numRuns: 400 }
const BUDGET = { transitions: 1_000 }

const bounds: fc.Arbitrary<Bounds> = fc.record({
  n: fc.integer({ min: 1, max: 3 }),
  l: fc.integer({ min: 1, max: 3 }),
  m: fc.integer({ min: 0, max: 2 }),
  join: fc.constantFrom('settle' as const, 'first' as const),
})
const picks = fc.array(fc.tuple(fc.nat(), fc.boolean()), { minLength: 40, maxLength: 40 })

type Seen = { done: number; won: number; exhausted: number; cancelled: number }

/** Feeds the engine and the model the same answers in the same order and compares them after each. */
function follow(
  given: Bounds,
  order: readonly (readonly [number, boolean])[],
  bad: Bad,
  seen?: Seen,
): void {
  const graph = representative(given)
  const begun = start(graph, BUDGET)
  let state = begun.state
  let model: ModelState = initial(given)
  const calls: LoopEngineCall[] = [...begun.calls]
  const fed = new Set<number>()
  for (const [pick, ok] of order) {
    expect(askedOf(calls)).toEqual(model.asked)
    expect(modelOf(given, standing(graph, state))).toEqual(
      model.top === 'map'
        ? {
            top: 'map',
            inst: expect.anything(),
            round: expect.anything(),
            won: model.won,
            next: model.next,
          }
        : { top: model.top },
    )
    if (model.top === 'map') {
      const here = modelOf(given, standing(graph, state))
      expect(here.inst).toEqual(model.inst)
      for (const [item, on] of Object.entries(model.inst))
        if (['A', 'B', 'X'].includes(on))
          expect(here.round?.[Number(item)]).toBe(model.round[Number(item)])
    }
    if (seen !== undefined) {
      if (model.won > 0) seen.won += 1
      if (Object.values(model.inst).includes('cancelled')) seen.cancelled += 1
      if (
        Object.entries(model.inst).some(
          ([item, on]) => on === 'fail' && given.m > 0 && model.round[Number(item)] === given.m,
        )
      )
        seen.exhausted += 1
    }
    if (model.top === 'failed') return
    const waiting = model.asked.map((_, at) => at + 1).filter(k => !fed.has(k))
    const k = waiting[pick % waiting.length]!
    const name = model.asked[k - 1]![0]
    if (name === 'F') {
      if (seen !== undefined) seen.done += 1
      return
    }
    const answer = name === 'C' || ok ? 'ok' : 'bad'
    fed.add(k)
    model = stepOp(given, bad, model, k, answer)
    const next = step(
      graph,
      state,
      {
        call: k,
        outcome: name === 'C' ? 'withdrawn' : answer === 'ok' ? 'result' : 'failed',
        data: null,
      },
      BUDGET,
    )
    if (!('ok' in next))
      throw new Error(`the engine refused call ${String(k)}: ${JSON.stringify(next.failure)}`)
    state = next.ok.state
    calls.push(...next.ok.calls)
  }
}

describe('the engine against the model of it', () => {
  const seen: Seen = { done: 0, won: 0, exhausted: 0, cancelled: 0 }

  it('stands where the model stands and asks what the model asks, whatever order the answers come in', () => {
    fc.assert(
      fc.property(bounds, picks, (given, order) => follow(given, order, {}, seen)),
      RUNS,
    )
  })

  it('was tried on runs that end, that have a winner, that use a bound up, and that withdraw a share', () => {
    expect(seen.done).toBeGreaterThan(20)
    expect(seen.won).toBeGreaterThan(20)
    expect(seen.exhausted).toBeGreaterThan(20)
    expect(seen.cancelled).toBeGreaterThan(20)
  })

  it.each([
    ['a way back without its bound', { noBound: true }],
    ['a map that opens more shares at once than its limit', { noLimit: true }],
    ['losers left running after a winner', { keepLosers: true }],
  ] as const)('is told apart from a model with %s', (_, bad) => {
    expect(() =>
      fc.assert(
        fc.property(bounds, picks, (given, order) => follow(given, order, bad)),
        RUNS,
      ),
    ).toThrow(/Property failed/u)
  })
})
