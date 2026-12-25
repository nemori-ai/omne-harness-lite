import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  anyHeld,
  HOLD_START,
  mayAct,
  stepHold,
  WINDOWS_A_SCOPE,
  type HoldEffect,
  type HoldEvent,
  type HoldState,
} from '../src/window-hold.ts'

const run = (events: readonly HoldEvent[], from: HoldState = HOLD_START) => {
  let state = from
  const effects: HoldEffect[] = []
  for (const event of events) {
    const next = stepHold(state, event)
    state = next.state
    effects.push(...next.effects)
  }
  return { state, effects, last: effects.at(-1) }
}
const ready: readonly HoldEvent[] = [{ kind: 'read', rows: {}, now: 0 }, { kind: 'orphan-gone' }]
const open = (scope: string, window: string, now = 0, pastTheLimit = false): HoldEvent => ({
  kind: 'open',
  window,
  scope,
  now,
  pastTheLimit,
})
const has = (scope: string, window: string): readonly HoldEvent[] => [
  open(scope, window),
  { kind: 'written', window },
  { kind: 'looked', window },
]

describe('which scope has which window', () => {
  it('gives a window to the first who asks, and to nobody else until it is let go of', () => {
    const given = run([...ready, ...has('a', 'w')])
    expect(mayAct(given.state, 'w', 'a')).toBe('yes')
    expect(mayAct(given.state, 'w', 'b')).toBe('held')
    expect(run([open('b', 'w')], given.state).last).toEqual({
      do: 'refuse',
      window: 'w',
      why: 'held',
    })
    const free = run([{ kind: 'let-go', scope: 'a', window: 'w' }, open('b', 'w')], given.state)
    expect(free.last).toEqual({ do: 'opened', window: 'w' })
  })

  it('lets nobody act before the disk has it, nor before they looked', () => {
    const asked = run([...ready, open('a', 'w'), { kind: 'looked', window: 'w' }])
    expect(asked.effects).toContainEqual({ do: 'write', window: 'w', owner: 'a', again: false })
    expect(mayAct(asked.state, 'w', 'a')).toBe('not-kept')
    const kept = run([...ready, open('a', 'w'), { kind: 'written', window: 'w' }])
    expect(mayAct(kept.state, 'w', 'a')).toBe('look-first')
  })

  it('knows nothing of the disk once a write may have got through or not, and writes until it does', () => {
    const lost = run([...ready, open('a', 'w'), { kind: 'let-go', scope: 'a', window: 'w' }])
    const again = run([{ kind: 'not-written', window: 'w' }], lost.state)
    expect(again.last).toEqual({ do: 'write', window: 'w', owner: null, again: true })
    expect(run([{ kind: 'written', window: 'w' }], again.state).state.windows).toEqual({})
  })

  it('has every window looked at anew once the person stopped all', () => {
    const { state } = run([...ready, ...has('a', 'w'), { kind: 'stopped' }])
    expect(mayAct(state, 'w', 'a')).toBe('look-first')
  })

  it('remembers that a window was let go of while it could not be yet', () => {
    const busy = run([...ready, ...has('a', 'w'), { kind: 'begun', window: 'w' }])
    const going = run([{ kind: 'let-go', scope: 'a', window: 'w' }], busy.state)
    expect(mayAct(going.state, 'w', 'a')).toBe('closed')
    expect(run([open('b', 'w')], going.state).last).toMatchObject({ why: 'held' })
    const lost = run([{ kind: 'ended', window: 'w', how: 'lost', now: 1 }], going.state)
    expect(lost.effects).toEqual([])
    expect(run([{ kind: 'orphan-gone' }], lost.state).last).toMatchObject({ owner: null })
    const back = run([open('a', 'w')], lost.state)
    expect(run([{ kind: 'orphan-gone' }], back.state).effects).toEqual([])
  })

  it('writes again what did not get through', () => {
    const { last, state } = run([...ready, open('a', 'w'), { kind: 'not-written', window: 'w' }])
    expect(last).toEqual({ do: 'write', window: 'w', owner: 'a', again: true })
    expect(mayAct(run([{ kind: 'written', window: 'w' }], state).state, 'w', 'a')).toBe(
      'look-first',
    )
  })

  it.each(['unsure', 'lost'] as const)('has to be looked at anew when a batch ended %s', how => {
    const { state } = run([
      ...ready,
      ...has('a', 'w'),
      { kind: 'begun', window: 'w' },
      { kind: 'ended', window: 'w', how, now: 1 },
    ])
    expect(mayAct(state, 'w', 'a')).toBe('look-first')
  })

  it('knows nothing before the disk was read, and then what the disk said', () => {
    expect(run([open('a', 'w')]).last).toMatchObject({ why: 'unread' })
    const { state } = run([{ kind: 'read', rows: { w: 'a' }, now: 0 }, { kind: 'orphan-gone' }])
    expect(mayAct(state, 'w', 'b')).toBe('held')
    expect(mayAct(state, 'w', 'a')).toBe('look-first')
  })

  it('refuses one window more than a scope may have, and drops none of the others', () => {
    const windows = Array.from({ length: WINDOWS_A_SCOPE }, (_, at) => `w${String(at)}`)
    const full = run([...ready, ...windows.flatMap(window => has('a', window))])
    expect(run([open('a', 'more')], full.state).last).toMatchObject({ why: 'full' })
    expect(run([open('a', 'w3')], full.state).last).toEqual({ do: 'opened', window: 'w3' })
    expect(windows.every(window => mayAct(full.state, window, 'a') === 'yes')).toBe(true)
  })

  it('is let go of when nobody used it for long, but not while a batch is at it', () => {
    const { state } = run([
      ...ready,
      ...has('a', 'v'),
      ...has('a', 'w'),
      { kind: 'begun', window: 'v' },
    ])
    const idle = run([{ kind: 'idle', before: 5, but: [] }], state)
    expect(mayAct(idle.state, 'v', 'a')).toBe('yes')
    expect(mayAct(idle.state, 'w', 'a')).toBe('closed')
    expect(run([{ kind: 'idle', before: -1, but: [] }], state).effects).toEqual([])
  })

  it('has left at once when it had nothing, and with a window only when no key can come any more', () => {
    expect(run([...ready, { kind: 'leave', scope: 'a' }]).last).toEqual({ do: 'left', scope: 'a' })
    const busy = run([
      ...ready,
      ...has('a', 'w'),
      { kind: 'begun', window: 'w' },
      { kind: 'leave', scope: 'a' },
    ])
    expect(busy.effects).not.toContainEqual({ do: 'left', scope: 'a' })
    expect(mayAct(busy.state, 'w', 'a')).toBe('closed')
    expect(run([open('b', 'w')], busy.state).last).toMatchObject({ why: 'held' })
    const lost = run([{ kind: 'ended', window: 'w', how: 'lost', now: 1 }], busy.state)
    expect(lost.effects).toEqual([])
    expect(run([{ kind: 'orphan-gone' }], lost.state).last).toEqual({ do: 'left', scope: 'a' })
  })

  it('keeps the screen awake for as long as anybody has a window', () => {
    const { state } = run([...ready, ...has('a', 'w')])
    expect(anyHeld(state)).toBe(true)
    expect(anyHeld(run([{ kind: 'closed', window: 'w' }], state).state)).toBe(false)
  })
})

const SCOPES = ['a', 'b', 'c'] as const
const WINDOWS = ['u', 'v', 'w'] as const
const window = fc.constantFrom(...WINDOWS)
const scope = fc.constantFrom(...SCOPES)
const event: fc.Arbitrary<HoldEvent> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('open' as const),
      window,
      scope,
      now: fc.nat(9),
      pastTheLimit: fc.boolean(),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({ kind: fc.constantFrom('written' as const, 'looked' as const), window }),
  },
  fc.record({ kind: fc.constantFrom('not-written' as const, 'closed' as const), window }),
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('begun' as const), window }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('ended' as const),
      window,
      how: fc.constantFrom('sure' as const, 'unsure' as const, 'lost' as const),
      now: fc.nat(9),
    }),
  },
  fc.record({ kind: fc.constant('let-go' as const), scope, window }),
  fc.record({ kind: fc.constant('leave' as const), scope }),
  fc.record({
    kind: fc.constant('idle' as const),
    before: fc.nat(9),
    but: fc.subarray(['v', 'w', 'x']),
  }),
  fc.record({ kind: fc.constant('unseen' as const), windows: fc.subarray(['v', 'w', 'x']) }),
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('orphan-gone' as const) }) },
  fc.record({ kind: fc.constantFrom('helper-lost' as const, 'stopped' as const) }),
)

describe('three scopes at three windows, in any order', () => {
  it('writes one line at a time, forgets none, and lets a scope leave only with all its windows at rest', () => {
    fc.assert(
      fc.property(fc.array(event, { maxLength: 60 }), events => {
        let state = stepHold(HOLD_START, { kind: 'read', rows: {}, now: 0 }).state
        for (const one of events) {
          // A batch begins only where it may, and the disk answers only when it was asked.
          if (
            one.kind === 'begun' &&
            !SCOPES.some(each => mayAct(state, one.window, each) === 'yes')
          )
            continue
          const before = state
          const next = stepHold(state, one)
          state = next.state
          for (const effect of next.effects) {
            if (effect.do === 'write') {
              const wire = before.windows[effect.window]?.wire ?? null
              const settles =
                'window' in one && one.window === effect.window && one.kind.endsWith('written')
              expect(wire === null || settles).toBe(true)
              expect(state.windows[effect.window]?.wire).toEqual({ to: effect.owner })
            }
            if (effect.do !== 'left') continue
            const had = Object.values(before.windows).filter(({ owner }) => owner === effect.scope)
            const done = one.kind === 'ended' ? one.window : undefined
            expect(had.filter(({ busy }) => busy).length).toBeLessThanOrEqual(
              done === undefined && one.kind !== 'closed' ? 0 : 1,
            )
            expect(Object.values(state.windows).every(({ owner }) => owner !== effect.scope)).toBe(
              true,
            )
          }
          for (const hold of Object.values(state.windows)) {
            if (hold.disk !== hold.owner) expect(hold.wire).not.toBeNull()
            if (hold.busy) expect(hold.owner).not.toBeNull()
          }
        }
      }),
      { numRuns: 400 },
    )
  })
})
