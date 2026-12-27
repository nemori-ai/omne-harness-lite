import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  stepTurn,
  TURN_START,
  TURNS_WAITING,
  type TurnEffect,
  type TurnEvent,
  type TurnState,
} from '../src/app-turn.ts'

const run = (events: readonly TurnEvent[], from: TurnState = TURN_START) => {
  let state = from
  const effects: TurnEffect[] = []
  for (const event of events) {
    const next = stepTurn(state, event)
    state = next.state
    effects.push(...next.effects)
  }
  return { state, effects }
}
const come = (batch: number, scope: string, heldUp = false): TurnEvent => ({
  kind: 'come',
  turn: { batch, scope },
  heldUp,
})
const over = (batch: number, more: object = {}): TurnEvent => ({
  kind: 'over',
  batch,
  dialog: false,
  keysTaken: true,
  ...more,
})
const start = (batch: number) => ({ do: 'start', batch })
const refuse = (batch: number, why: string) => ({ do: 'refuse', batch, why })

describe('whose keys an application takes', () => {
  it('serves one batch at a time, in the order they came', () => {
    expect(run([come(1, 'a'), come(2, 'b'), come(3, 'a'), over(1), over(2)]).effects).toEqual(
      [1, 2, 3].map(start),
    )
  })
  it('waits until the last key was taken before the next has it', () => {
    const { state, effects } = run([come(1, 'a'), come(2, 'b'), over(1, { keysTaken: false })])
    expect(effects).toEqual([start(1)])
    expect(run([{ kind: 'up' }], state).effects).toEqual([start(2)])
  })
  it('keeps the application for the one whose dialog is up, and says so to the others at once', () => {
    const { state, effects } = run([
      come(1, 'a'),
      come(2, 'b'),
      over(1, { dialog: true }),
      come(3, 'b'),
      come(4, 'a'),
    ])
    expect(effects).toEqual([start(1), refuse(2, 'dialog'), refuse(3, 'dialog'), start(4)])
    expect(run([over(4), { kind: 'dialog-closed' }, come(5, 'b')], state).effects).toEqual([
      start(5),
    ])
  })
  it('lets nobody wait who has a dialog open elsewhere, so no two ever wait for each other', () => {
    expect(run([come(1, 'b'), come(2, 'a', true)]).effects.at(-1)).toEqual(refuse(2, 'busy'))
    expect(run([come(1, 'a', true)]).effects).toEqual([start(1)])
  })
  it('turns away whoever comes to a full line, and whoever waited long', () => {
    expect(TURNS_WAITING).toBeGreaterThan(8)
    const line = Array.from({ length: TURNS_WAITING + 2 }, (_, at) => come(at + 1, 'a'))
    const { state, effects } = run(line)
    expect(effects).toEqual([start(1), refuse(TURNS_WAITING + 2, 'busy')])
    expect(
      run(
        [
          { kind: 'waited-long', batch: 3 },
          { kind: 'waited-long', batch: 1 },
        ],
        state,
      ).effects,
    ).toEqual([refuse(3, 'busy')])
  })
  it('forgets a scope that is gone, though not the keys it still has out', () => {
    const { state, effects } = run([
      come(1, 'a'),
      come(2, 'a'),
      come(3, 'b'),
      { kind: 'gone', scope: 'a' },
    ])
    expect(effects).toEqual([start(1), refuse(2, 'gone')])
    expect(run([over(1)], state).effects).toEqual([start(3)])
    const dialog = run([
      come(1, 'a'),
      over(1, { dialog: true }),
      { kind: 'gone', scope: 'a' },
      come(2, 'b'),
    ])
    expect(dialog.effects.at(-1)).toEqual(start(2))
  })
  it('serves nobody while nobody knows whether a key is down', () => {
    const { state, effects } = run([come(1, 'a'), come(2, 'b'), { kind: 'stuck' }, come(3, 'a')])
    expect(effects).toEqual([start(1), refuse(2, 'unclear'), refuse(3, 'unclear')])
    expect(run([{ kind: 'up' }, come(4, 'b')], state).effects).toEqual([start(4)])
    expect(run([{ kind: 'stuck' }]).state).toEqual(TURN_START)
  })
  it('tells everyone exactly once, whatever happens in whatever order', () => {
    const scope = fc.constantFrom('a', 'b', 'c')
    const event = fc.oneof(
      {
        weight: 4,
        arbitrary: fc.record({ kind: fc.constant('come' as const), scope, heldUp: fc.boolean() }),
      },
      {
        weight: 3,
        arbitrary: fc.record({
          kind: fc.constant('over' as const),
          dialog: fc.boolean(),
          keysTaken: fc.boolean(),
        }),
      },
      fc.record({
        kind: fc.constant('waited-long' as const),
        batch: fc.integer({ min: 1, max: 40 }),
      }),
      fc.record({ kind: fc.constant('gone' as const), scope }),
      {
        weight: 2,
        arbitrary: fc.record({
          kind: fc.constantFrom('up' as const, 'stuck' as const, 'dialog-closed' as const),
        }),
      },
    )
    fc.assert(
      fc.property(fc.array(event, { maxLength: 60 }), events => {
        let state = TURN_START
        let came = 0
        const told: number[] = []
        for (const one of events) {
          if (one.kind === 'come') came += 1
          const next = stepTurn(
            state,
            one.kind === 'come'
              ? come(came, one.scope, one.heldUp)
              : one.kind === 'over'
                ? { ...one, batch: state.by?.batch ?? 0 }
                : one,
          )
          state = next.state
          told.push(...next.effects.map(({ batch }) => batch))
          const waits = state.waiting.map(({ batch }) => batch)
          expect([...told, ...waits].toSorted((a, b) => a - b)).toEqual(
            Array.from({ length: came }, (_, at) => at + 1),
          )
        }
      }),
      { numRuns: 400 },
    )
  })
})
