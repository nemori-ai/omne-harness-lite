import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  AGENT_HOLD,
  barred,
  dueAt,
  handoverOf,
  inHand,
  stepHandover,
  type Handover,
  type HandoverEvent,
  type HandoverStep,
  type Hold,
} from '../src/index.ts'

const HOUR = 3_600_000
const agent = (locked = false): Hold => ({ holder: 'agent', locked })
const taken = (locked = false): Hold => ({
  holder: 'person',
  locked,
  operating: true,
  why: 'person',
  token: null,
})
const asked = (locked = false, operating = false): Hold => ({
  holder: 'person',
  locked,
  operating,
  why: 'card',
  token: 'c1',
})
const run = (from: Handover, ...events: readonly HandoverEvent[]) => {
  let step: HandoverStep = { state: from, effects: [] }
  for (const event of events) step = stepHandover(step.state, event)
  return step
}
const at = (hold: Hold, more: Partial<Handover> = {}): Handover => ({
  ...handoverOf(hold),
  returnAfterMs: HOUR,
  ...more,
})
const now = 5
const take = { kind: 'take', returnAfterMs: HOUR, now } as const
const lock = { kind: 'lock', now } as const
const unlock = { kind: 'unlock', now } as const
const due = { kind: 'due', now: 2 * HOUR } as const
const back = (did: 'done' | 'cannot' = 'done') => ({ kind: 'give-back', did, now }) as const
const wake = (answered: boolean, token = 'c1') => ({ kind: 'wake', token, answered, now }) as const
const closed = (well: boolean) =>
  ({ kind: 'closed', token: 'c1', well, now: 2 * HOUR, againMs: 100 }) as const
const ask = { kind: 'ask', token: 'c2', returnAfterMs: HOUR, now } as const
const heard = (number: number, interrupted = true) =>
  ({ kind: 'heard', number, interrupted }) as const

describe('who has it after each turn', () => {
  it.each<[string, Hold, HandoverEvent, Hold]>([
    ['taken over', agent(), take, taken()],
    ['taken over, which takes its lock off', agent(true), take, taken()],
    ['taken over by whom it was given to', asked(), take, asked(false, true)],
    ['taken over from behind a lock', asked(true), take, asked(false, true)],
    ['locked', agent(), lock, agent(true)],
    ['locked in the hands of the person', taken(), lock, taken(true)],
    ['unlocked', agent(true), unlock, agent()],
    ['unlocked in the hands of the person', taken(true), unlock, taken()],
    ['given back', taken(), back(), agent()],
    ['given back, with its lock', taken(true), back(), agent()],
    ['given back while the card waits', asked(), back(), agent()],
    ['answered "I cannot"', asked(), back('cannot'), agent()],
    [
      'answered "I cannot", which is no word about the lock',
      asked(true),
      back('cannot'),
      agent(true),
    ],
    ['given back though the agent has it', agent(true), back(), agent(true)],
    ['asked for', agent(), ask, { ...asked(), token: 'c2' } as Hold],
    ['asked for behind a lock', agent(true), ask, { ...asked(true), token: 'c2' } as Hold],
    [
      'asked for in the hands of the person',
      taken(true),
      ask,
      { ...taken(true), token: 'c2' } as Hold,
    ],
    ['its card answered', asked(), wake(true), agent()],
    ['its card answered behind a lock put on since', asked(true), wake(true), agent(true)],
    ['its card dead, untouched', asked(), wake(false), agent()],
    ['its card dead, and the person at it', asked(false, true), wake(false), taken()],
    [
      'its card dead, and the person at it behind a lock',
      asked(true, true),
      wake(false),
      taken(true),
    ],
    ['left alone for long', taken(), due, agent()],
    ['left alone for long behind a lock', taken(true), due, taken(true)],
    ['left alone for long with a card, which is closed first', asked(), due, asked()],
  ])('%s', (_, from, event, to) => {
    expect(run(at(from), event).state.hold).toEqual(to)
  })

  it('is asked for once', () => {
    expect(run(at(asked()), ask).effects).toEqual([{ do: 'refuse', why: 'asked-already' }])
  })
  it.each([
    ['a card of before', asked(), wake(true, 'c0')],
    ['a dead card behind a lock', asked(true), wake(false)],
  ])('is not the agent’s for %s', (_, hold, event) => {
    expect(run(at(hold), event)).toMatchObject({
      state: { hold },
      effects: [{ do: 'refuse', why: 'not-yours' }],
    })
  })
})

describe('a hand of before', () => {
  const all = (locked: boolean) => ({ kind: 'outer', locked, now }) as const
  it.each<[string, readonly HandoverEvent[]]>([
    ['the person had it meanwhile', [take, heard(1, false), back()]],
    ['the person had it meanwhile and the agent stopped', [take, heard(1), back()]],
    ['it was locked meanwhile', [lock, unlock]],
    ['all was locked meanwhile', [all(true), all(false)]],
    ['its card was answered', [ask, wake(true, 'c2')]],
    ['nobody came to its card', [ask, due, { ...closed(true), token: 'c2' }]],
  ])('is none once %s', (_, events) => {
    const from = at(agent())
    const { state } = run(from, ...events)
    expect(inHand(from, from.turn)).toBe(true)
    expect(inHand(state, state.turn)).toBe(true)
    expect(state.turn).toBeGreaterThan(from.turn)
    expect(inHand(state, from.turn)).toBe(false)
  })
  it('stays one while nothing changes', () => {
    const { turn } = run(at(agent()), all(true)).state
    expect(run(at(agent()), all(true), all(true)).state.turn).toBe(turn)
    expect(run(at(agent()), all(true), all(false)).state.turn).toBe(turn)
  })
})

describe('a lock taken off', () => {
  it('changes nothing where there is none', () => {
    const from = at(taken())
    expect(run(from, unlock).state).toBe(from)
  })
  it.each<[string, Hold, boolean, boolean]>([
    ['the agent has it, and knows better than to wait', agent(true), true, false],
    ['the person has it, and the agent waits on', taken(true), true, true],
    ['the person has it, and nobody waits', taken(true), false, false],
  ])('while %s', (_, hold, interrupted, waits) => {
    expect(run(at(hold, { interrupted }), unlock).state.interrupted).toBe(waits)
  })
})

describe('a card that is closed because nobody came', () => {
  it('is not closed twice, and not before its time', () => {
    const { state } = run(at(asked()), due)
    expect(dueAt(state)).toBeNull()
    expect(run(at(asked()), { kind: 'due', now: HOUR - 1 }).effects).toEqual([])
    expect(run(at(asked()), { kind: 'due', now: HOUR }).effects).toHaveLength(1)
  })
  it.each<[string, Hold, readonly HandoverEvent[], Hold]>([
    ['is closed', asked(), [closed(true)], agent()],
    ['had a person who left', asked(false, true), [closed(true)], agent()],
    ['cannot be closed', asked(), [closed(false)], asked()],
    ['sees the person come', asked(), [{ kind: 'touch', now }, closed(true)], taken()],
    ['sees them press take over', asked(), [take, closed(true)], taken()],
    ['sees them lock it', asked(), [lock, closed(true)], asked(true)],
    [
      'sees them lock everything',
      asked(),
      [{ kind: 'outer', locked: true, now }, closed(true)],
      asked(),
    ],
    ['sees them give it back', asked(), [back(), closed(true)], agent()],
  ])('%s', (_, from, meanwhile, to) => {
    const closing = run(at(from), due)
    expect(closing.effects).toEqual([{ do: 'close', token: 'c1' }])
    expect(run(closing.state, ...meanwhile).state.hold).toEqual(to)
  })
  it('is tried again after a while', () => {
    const { state } = run(at(asked()), due, closed(false))
    expect(dueAt(state)).toBe(2 * HOUR + 100)
  })
})

describe('an agent that is gone', () => {
  const left = { kind: 'left', now } as const
  it.each<[string, Handover, Hold]>([
    ['leaves it to the next one', at(taken()), agent()],
    ['takes its card along', at(asked()), agent()],
    ['leaves a lock where it is', at(taken(true)), agent(true)],
  ])('%s, and is owed nothing', (_, from, hold) => {
    const { state, effects } = run(from, heard(0), left)
    expect(effects).toEqual([])
    expect(state).toMatchObject({
      hold,
      owed: null,
      interrupted: false,
      reply: null,
      closing: null,
    })
    expect(state.turn).toBe(from.turn + 1)
  })
  it('does not take off a lock on all of them', () => {
    expect(barred(run(at(agent(), { outer: true }), left).state)).toBe(true)
  })
})

describe('the time it may lie untouched', () => {
  it.each<[string, Handover, number | null]>([
    ['runs while the person has it', at(taken()), HOUR],
    ['does not run while it is locked', at(taken(true)), null],
    ['does not run while all is locked', at(taken(), { outer: true }), null],
    ['does not run for the agent', at(agent()), null],
    ['never ends where the tenant said so', at(taken(), { returnAfterMs: null }), null],
  ])('%s', (_, state, ends) => expect(dueAt(state)).toBe(ends))
  it.each<[string, readonly HandoverEvent[]]>([
    ['a touch', [{ kind: 'touch', now }]],
    ['a lock taken off', [lock, unlock]],
    [
      'the lock on all taken off',
      [
        { kind: 'outer', locked: true, now: 1 },
        { kind: 'outer', locked: false, now },
      ],
    ],
    ['a new keeper of the account', [{ kind: 'reread', now }]],
  ])('begins anew with %s', (_, events) => {
    expect(dueAt(run(at(taken()), ...events).state)).toBe(now + HOUR)
  })
})

describe('what the agent is told', () => {
  const words = (...events: readonly HandoverEvent[]) => {
    const all: string[] = []
    let state = at(agent())
    for (const event of events) {
      const before = state.owed
      ;({ state } = stepHandover(state, event))
      if (state.owed !== null && state.owed !== before) all.push(state.owed.what)
    }
    return { all, state }
  }
  it.each<[string, readonly HandoverEvent[], readonly string[]]>([
    [
      'that it was stopped, and later that it may go on',
      [take, heard(1), back()],
      ['taken', 'returned'],
    ],
    [
      'of its return also when nobody knows whether it heard',
      [take, back()],
      ['taken', 'returned'],
    ],
    ['nothing of the return where it did not stop', [take, heard(1, false), back()], ['taken']],
    [
      'of its return though it was at rest when it heard of the second take over',
      [take, heard(1), back(), take, heard(3, false), back()],
      ['taken', 'returned', 'taken', 'returned'],
    ],
    [
      'nothing more of a return it heard of',
      [take, heard(1), back(), heard(2), take, heard(3, false), back()],
      ['taken', 'returned', 'taken'],
    ],
    [
      'nothing of a return where the lock before it was all it heard of',
      [take, heard(1), back(), lock, heard(3, false), take, heard(4, false), back()],
      ['taken', 'returned', 'locked', 'taken'],
    ],
    [
      'by its card where that wakes it first',
      [take, heard(1), ask, back(), wake(true, 'c2')],
      ['taken'],
    ],
    ['of its return after long', [take, heard(1), due], ['taken', 'returned']],
    ['of the lock once', [lock, lock], ['locked']],
    ['nothing of a lock taken off', [lock, heard(1), unlock], ['locked']],
    ['of a take over from behind the lock', [lock, heard(1), take], ['locked', 'taken']],
    ['nothing of a lock on what the person has', [take, heard(1), lock], ['taken']],
    [
      'by its card and not twice',
      [take, heard(1), ask, back(), { kind: 'replied', token: 'c2', heard: true }],
      ['taken'],
    ],
    [
      'itself where nobody waits for the card',
      [take, heard(1), ask, back(), { kind: 'replied', token: 'c2', heard: false }],
      ['taken', 'returned'],
    ],
    [
      'of the lock put on before the card knew',
      [take, heard(1), ask, back(), lock, wake(true, 'c2')],
      ['taken', 'locked'],
    ],
    [
      'nothing of a return behind that lock',
      [take, heard(1), ask, back(), lock, heard(4), { kind: 'replied', token: 'c2', heard: false }],
      ['taken', 'locked'],
    ],
    [
      'nothing of an errand after a lock that is off',
      [lock, heard(1), unlock, ask, wake(false, 'c2')],
      ['locked'],
    ],
  ])('%s', (_, events, told) => {
    expect(words(...events).all).toEqual(told)
  })
  it('is owed until it was heard, and what was heard late takes nothing off that came since', () => {
    const { state } = words(take, back())
    expect(state.owed).toEqual({ number: 2, what: 'returned' })
    expect(run(state, heard(1)).state.owed).toEqual(state.owed)
    expect(run(state, heard(2)).state.owed).toBeNull()
  })
  it('owes the card its answer until the card knows, also when it is given back again', () => {
    const { state } = run(at(asked()), back(), back())
    expect(state.reply).toEqual({ token: 'c1', did: 'done', stopped: false })
    expect(run(state, { kind: 'replied', token: 'c1', heard: true }).state.reply).toBeNull()
  })
})

const token = fc.constantFrom('c1', 'c2')
const event: fc.Arbitrary<HandoverEvent> = fc.oneof(
  fc.constantFrom<HandoverEvent>(take, lock, unlock, due, back(), back('cannot')),
  fc.record({ kind: fc.constant('touch' as const), now: fc.nat(9) }),
  fc.record({ kind: fc.constant('outer' as const), locked: fc.boolean(), now: fc.nat(9) }),
  token.map(token => ({ ...ask, token })),
  fc.tuple(token, fc.boolean()).map(([token, answered]) => wake(answered, token)),
  fc.tuple(token, fc.boolean()).map(([token, well]) => ({ ...closed(well), token })),
  fc
    .tuple(token, fc.boolean())
    .map(([token, heard]) => ({ kind: 'replied' as const, token, heard })),
  fc.nat(12).map(number => heard(number)),
  fc.constant({ kind: 'reread' as const, now }),
)

describe('in any order', () => {
  const always = (holds: (before: Handover, each: HandoverEvent, step: HandoverStep) => void) =>
    fc.assert(
      fc.property(fc.array(event, { maxLength: 40 }), events => {
        let state = at(AGENT_HOLD)
        for (const each of events) {
          const step = stepHandover(state, each)
          holds(state, each, step)
          ;({ state } = step)
        }
      }),
      { numRuns: 2000 },
    )

  it('nobody but the person takes a lock off', () => {
    always((before, { kind }, { state }) => {
      if (before.hold.locked && !state.hold.locked)
        expect(['take', 'unlock', 'give-back']).toContain(kind)
    })
  })
  it('what began before it was cut off never goes on', () => {
    const over = new Set<number>()
    always((before, _, { state }) => {
      if (before.turn === 0) over.clear()
      if (!barred(before) && barred(state)) {
        for (let turn = 0; turn <= before.turn; turn += 1) over.add(turn)
      }
      if (!barred(state)) expect(over.has(state.turn)).toBe(false)
      expect(inHand(state, state.turn)).toBe(!barred(state))
    })
  })
  it('no two words have the same number', () => {
    always((before, _, { state }) => {
      if (state.owed === null || state.owed === before.owed) return
      expect(state.owed.number).toBeGreaterThan(before.turn)
    })
  })
  it('whoever pressed take over keeps it until they give it back, it lies untouched for long, or the card is answered', () => {
    always((before, each, { state }) => {
      if (!(before.hold.holder === 'person' && before.hold.operating)) return
      if (state.hold.holder === 'person') return expect(state.hold.operating).toBe(true)
      expect(['give-back', 'due', 'closed', 'wake']).toContain(each.kind)
      if (each.kind === 'wake') expect(each.answered).toBe(true)
    })
  })
  it('work is cut off wherever the person takes or locks what the agent was at, or it asks them there itself', () => {
    always((before, { kind }, { effects }) => {
      const cuts = effects.some(effect => effect.do === 'cut')
      if (kind === 'take') expect(cuts).toBe(before.hold.holder === 'agent')
      else expect(cuts).toBe((kind === 'lock' || kind === 'ask') && !barred(before))
    })
  })
})
