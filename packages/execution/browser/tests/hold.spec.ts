import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { barredHold, type TabHold } from '@omne-harness/browser-contract'
import {
  AGENT_HOLD,
  givenBackHold,
  givenHold,
  lapsing,
  lockedHold,
  operable,
  takenBackHold,
  takenHold,
  unlockedHold,
} from '../src/hold.ts'

const token = fc.constantFrom('t1', 't2')
const hold: fc.Arbitrary<TabHold> = fc.oneof(
  fc.record({ holder: fc.constant('agent' as const), locked: fc.boolean() }),
  fc.record({
    holder: fc.constant('person' as const),
    locked: fc.boolean(),
    operating: fc.boolean(),
    why: fc.constant('card' as const),
    token,
  }),
  fc.record({
    holder: fc.constant('person' as const),
    locked: fc.boolean(),
    operating: fc.boolean(),
    why: fc.constant('person' as const),
    token: fc.option(token),
  }),
)

describe('who has a tab and its lock', () => {
  it('lets nothing but the person take a lock off', () => {
    fc.assert(
      fc.property(hold, token, fc.boolean(), (was, card, answered) => {
        const locked = { ...was, locked: true } as TabHold
        const given = givenHold(locked, card)
        if (given.kind === 'moved') expect(given.hold.locked).toBe(true)
        const back = takenBackHold(locked, { token: card, answered })
        if (back.kind === 'moved') expect(back.hold.locked).toBe(true)
        expect(lapsing(locked)).toBe(false)
      }),
    )
  })

  it('keeps a locked tab from being taken back for a dead card, and gives it back for an answered one', () => {
    const locked = lockedHold({
      holder: 'person',
      locked: false,
      operating: true,
      why: 'card',
      token: 't1',
    }).hold
    expect(takenBackHold(locked, { token: 't1', answered: false })).toEqual({ kind: 'conflict' })
    expect(takenBackHold(locked, { token: 't1', answered: true })).toEqual({
      kind: 'moved',
      hold: { holder: 'agent', locked: true },
    })
  })

  it('leaves a tab the person took themselves with them when a card on it dies, for another card to wait on', () => {
    const given = givenHold(takenHold(AGENT_HOLD).hold, 't1')
    if (given.kind !== 'moved') throw new Error('not given')
    const dead = takenBackHold(given.hold, { token: 't1', answered: false })
    expect(dead).toEqual({ kind: 'moved', hold: takenHold(AGENT_HOLD).hold })
    expect(givenHold((dead as { hold: TabHold }).hold, 't2').kind).toBe('moved')
    expect(takenBackHold(given.hold, { token: 't1', answered: true })).toEqual({
      kind: 'moved',
      hold: AGENT_HOLD,
    })
  })

  it('lets the person operate a tab only after take over, and never a locked one', () => {
    const given = givenHold(AGENT_HOLD, 't1')
    if (given.kind !== 'moved') throw new Error('not given')
    expect(operable(given.hold)).toBe(false)
    const taken = takenHold(given.hold)
    expect(taken).toMatchObject({ cut: false, hold: { why: 'card', token: 't1' } })
    expect(operable(taken.hold)).toBe(true)
    expect(operable(lockedHold(taken.hold).hold)).toBe(false)
    expect(operable(unlockedHold(lockedHold(taken.hold).hold))).toBe(true)
  })

  it('cuts the agent off when a tab leaves its hands, and only then', () => {
    expect(takenHold(AGENT_HOLD).cut).toBe(true)
    expect(lockedHold(AGENT_HOLD).cut).toBe(true)
    expect(lockedHold(lockedHold(AGENT_HOLD).hold).cut).toBe(false)
    expect(lockedHold(takenHold(AGENT_HOLD).hold).cut).toBe(false)
    expect(takenHold(lockedHold(AGENT_HOLD).hold)).toMatchObject({
      cut: true,
      hold: { holder: 'person', locked: false, operating: true },
    })
  })

  it('asks about the card of a tab before giving it back, and rests it meanwhile', () => {
    fc.assert(
      fc.property(hold, was => {
        const back = givenBackHold(was, null)
        if (was.holder === 'agent') {
          expect(back).toEqual({ kind: 'returned', hold: AGENT_HOLD, used: false })
          return
        }
        if (was.token === null) {
          expect(back).toEqual({ kind: 'returned', hold: AGENT_HOLD, used: true })
          return
        }
        expect(back).toMatchObject({
          kind: 'ask',
          token: was.token,
          hold: { holder: 'person', locked: false, operating: false, token: was.token },
        })
        if (back.kind === 'ask') expect(barredHold(back.hold)).toBe(true)
        expect(givenBackHold(was, { token: was.token, waits: 'yes' }).kind).toBe('card-waits')
        expect(givenBackHold(was, { token: was.token, waits: 'unknown' }).kind).toBe('card-waits')
        expect(givenBackHold(was, { token: 'other', waits: 'no' }).kind).toBe('card-waits')
        expect(givenBackHold(was, { token: was.token, waits: 'no' }).kind).toBe('returned')
      }),
    )
  })

  it('takes one card at a time', () => {
    const given = givenHold(takenHold(AGENT_HOLD).hold, 't1')
    if (given.kind !== 'moved') throw new Error('not given')
    expect(given.hold).toMatchObject({ why: 'person', token: 't1', operating: true })
    expect(givenHold(given.hold, 't2').kind).toBe('conflict')
    expect(takenBackHold(given.hold, { token: 't2', answered: true }).kind).toBe('conflict')
    expect(takenBackHold(AGENT_HOLD, { token: 't1', answered: true }).kind).toBe('same')
  })
})
