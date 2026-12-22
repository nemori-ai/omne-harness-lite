import { describe, expect, it } from 'vitest'
import { undisturbed, type Input, type Witness } from '../src/person.ts'
import { interplay, type Part } from '../src/together.ts'

const typed = (text: string, delay = 0): Input[] =>
  [...text].map((what, at) => ({ at: at * 100 + delay, what }))
const awake: Witness = { from: -10, to: 990, awake: 1000, contacts: [] }
const limits = { skew: 2, delay: 100 }
const seen = (sent: Input[], got: Input[], witness = awake) =>
  undisturbed(sent, got, witness, limits)

describe('undisturbed', () => {
  it('holds when every key arrived in order and the witness was awake', () => {
    expect(seen(typed('hello'), typed('hello', 12))).toEqual({
      lost: 0,
      extra: 0,
      slowest: 12,
      verdict: 'undisturbed',
    })
  })

  it.each([
    ['a lost key', 'helo', { lost: 1, extra: 0 }],
    ['a key of the agent', 'hexllo', { lost: 0, extra: 1 }],
  ])('sees %s', (_, got, counts) => {
    expect(seen(typed('hello'), typed(got, 100))).toMatchObject({ ...counts, verdict: 'disturbed' })
  })

  it('sees two keys that swapped places', () => {
    const got = [
      { at: 150, what: 'i' },
      { at: 160, what: 'h' },
    ]
    expect(seen(typed('hi'), got)).toMatchObject({ lost: 1, extra: 1, verdict: 'disturbed' })
  })

  it('does not take a key that arrived before the person pressed it for theirs', () => {
    const sent = [{ at: 100, what: 'a' }]
    expect(seen(sent, [{ at: 5, what: 'a' }])).toMatchObject({ lost: 1, extra: 1 })
    expect(seen(sent, [{ at: 99, what: 'a' }]).verdict).toBe('undisturbed')
  })

  it('calls a key that was held back too long a disturbance', () => {
    const got = [{ at: 600, what: 'a' }]
    expect(seen([{ at: 0, what: 'a' }], got)).toMatchObject({ slowest: 600, verdict: 'disturbed' })
  })

  it('believes the witness when no key was lost', () => {
    const { verdict } = seen(typed('hi'), typed('hi'), { ...awake, contacts: ['raised'] })
    expect(verdict).toBe('disturbed')
  })

  it.each<[string, Witness]>([
    ['slept for a while', { ...awake, awake: 990 }],
    ['came too late', { ...awake, from: 50, awake: 940 }],
    ['left too early', { ...awake, to: 90, awake: 100 }],
  ])('does not pass when the witness %s', (_, witness) => {
    expect(seen(typed('hi'), typed('hi'), witness).verdict).toBe('unknown')
  })

  it('does not pass what nobody did, and refuses what cannot be', () => {
    expect(seen([], [])).toMatchObject({ verdict: 'unknown', slowest: undefined })
    expect(() => seen(typed('hi'), typed('hi'), { ...awake, awake: 2000 })).toThrow('more than')
    expect(() => seen(typed('hi'), typed('hi'), { ...awake, to: -10, awake: 0 })).toThrow('more')
    expect(() => seen(typed('hi').toReversed(), [])).toThrow('sent inputs are out of order')
    expect(() => seen([], typed('hi').toReversed())).toThrow('received inputs are out of order')
  })
})

describe('several agents at once', () => {
  const part = (agent: string, more: Partial<Part> = {}): Part => ({
    agent,
    alone: true,
    together: true,
    refused: false,
    struck: false,
    waited: 0,
    ...more,
  })
  const arrivals = [
    { window: 'a', sender: 'a' },
    { window: 'b', sender: 'a' },
  ]

  it('counts what was lost to company, without netting luck away', () => {
    const parts = [
      part('a', { together: false, waited: 3 }),
      part('b', { alone: false, waited: 9 }),
      part('c'),
    ]
    expect(interplay(parts, arrivals, 'no-loss')).toEqual({
      lost: 1,
      gained: 1,
      refused: 0,
      misdelivered: 1,
      longestWait: 9,
    })
    expect(() => interplay([], [], 'no-loss')).toThrow('no parts')
  })

  it('takes an honest refusal for an answer only where something is shared', () => {
    const parts = [part('a'), part('b', { together: false, refused: true })]
    expect(interplay(parts, arrivals, 'queue-or-refuse')).toMatchObject({ lost: 0, refused: 1 })
    expect(interplay(parts, arrivals, 'no-loss')).toMatchObject({ lost: 1, refused: 1 })
  })

  it('expects nothing of the agent the event struck', () => {
    const parts = [part('a', { together: false, struck: true }), part('b')]
    expect(interplay(parts, arrivals, 'no-loss').lost).toBe(0)
  })

  it('says that nothing was measured instead of zero', () => {
    const parts = [part('a', { alone: false, together: false })]
    expect(interplay(parts, [], 'no-loss')).toMatchObject({
      lost: undefined,
      misdelivered: undefined,
    })
  })
})
