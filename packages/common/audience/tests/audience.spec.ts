import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  comes,
  leaves,
  NOBODY,
  PICTURES_AHEAD,
  takes,
  tells,
  type Audience,
  type Weight,
} from '../src/index.ts'

type Sight = Readonly<{ id: number; weight: Weight }>
const weigh = ({ weight }: Sight) => weight
let id = 0
const sight = (weight: Weight): Sight => ({ id: (id += 1), weight })
const picture = (number: number, alone = false) => sight({ as: 'picture', number, alone })

/** Everything that waits for one of them, in order. */
function drained(audience: Audience<Sight>, who: number): readonly Sight[] {
  const next = takes(audience, who, weigh)
  return next.sight === undefined ? [] : [next.sight, ...drained(next.audience, who)]
}
const after = (audience: Audience<Sight>, ...sights: readonly Sight[]) =>
  sights.reduce((now, one) => tells(now, one, weigh).audience, audience)

describe('one who comes', () => {
  it('is told first what holds now, and gets no picture before one that stands on its own', () => {
    const [held, ask, other, hand] = [
      sight({ as: 'now', name: 'held', lasts: true }),
      sight({ as: 'word', opens: 'ask/1' }),
      sight({ as: 'word', opens: 'ask/2' }),
      sight({ as: 'now', name: 'hand', lasts: false }),
    ]
    const before = after(NOBODY, held, ask, other, hand, sight({ as: 'word', settles: 'ask/1' }))
    const come = comes(before, 1, 800)
    expect(come.look).toBe(800)
    const whole = picture(2, true)
    expect(drained(after(come.audience, picture(1), whole), 1)).toEqual([held, other, whole])
  })

  it('has the picture made as wide as the widest of them needs', () => {
    const one = comes(NOBODY as Audience<Sight>, 1, 800)
    expect(comes(one.audience, 2, 400).look).toBe(800)
    expect(comes(one.audience, 2, 900).look).toBe(900)
  })
})

describe('one who is behind', () => {
  it('loses the pictures in between, not what was said, and goes on from a whole one asked for once', () => {
    let { audience } = comes(NOBODY as Audience<Sight>, 1, 800)
    const word = sight({ as: 'word' })
    audience = after(audience, picture(1, true), word, picture(2), picture(3))
    const fell = tells(audience, picture(4), weigh)
    expect(fell.look).toBe(800)
    expect(tells(fell.audience, picture(5), weigh).look).toBeNull()
    const whole = picture(6, true)
    expect(drained(after(fell.audience, picture(5), whole), 1)).toEqual([word, whole])
  })

  it('is told of what changed only what it is now', () => {
    const { audience } = comes(NOBODY as Audience<Sight>, 1, 800)
    const [first, last] = [1, 2].map(() => sight({ as: 'now', name: 'held', lasts: true }))
    const hand = sight({ as: 'now', name: 'hand', lasts: false })
    expect(drained(after(audience, first!, hand, last!), 1)).toEqual([hand, last])
  })

  it('does not hold up one who keeps pace, who alone says how far the pictures were taken', () => {
    let { audience } = comes(comes(NOBODY as Audience<Sight>, 1, 800).audience, 2, 400)
    const seen: (number | null)[] = []
    for (let number = 1; number <= 10; number += 1) {
      audience = after(audience, picture(number, number === 1))
      const next = takes(audience, 1, weigh)
      ;({ audience } = next)
      seen.push(next.seen)
    }
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(drained(audience, 2)).toEqual([])
    const late = takes(after(audience, picture(11, true)), 2, weigh)
    expect(late.seen).toBe(11)
    expect(takes(late.audience, 1, weigh).seen).toBeNull()
  })
})

describe('one who leaves', () => {
  it('ends the pictures when they were the last, and once', () => {
    const { audience } = comes(comes(NOBODY as Audience<Sight>, 1, 1).audience, 2, 1)
    const one = leaves(audience, 1)
    expect(one.rest).toBe(false)
    expect(leaves(one.audience, 1).rest).toBe(false)
    const both = leaves(one.audience, 2)
    expect(both.rest).toBe(true)
    expect(leaves(both.audience, 2).rest).toBe(false)
    expect(takes(both.audience, 2, weigh).sight).toBeUndefined()
  })
})

describe('whatever order it comes in', () => {
  const step = fc.oneof(
    {
      weight: 6,
      arbitrary: fc.record({ do: fc.constant('picture' as const), alone: fc.boolean() }),
    },
    {
      weight: 2,
      arbitrary: fc.record({ do: fc.constant('now' as const), name: fc.constantFrom('a', 'b') }),
    },
    { weight: 2, arbitrary: fc.record({ do: fc.constant('word' as const) }) },
    {
      weight: 5,
      arbitrary: fc.record({ do: fc.constant('take' as const), who: fc.constantFrom(1, 2) }),
    },
    {
      weight: 1,
      arbitrary: fc.record({ do: fc.constant('come' as const), who: fc.constantFrom(1, 2) }),
    },
    {
      weight: 1,
      arbitrary: fc.record({ do: fc.constant('leave' as const), who: fc.constantFrom(1, 2) }),
    },
  )

  it('every picture taken can be shown, no word is lost, and the last that holds is known to all', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 120 }), steps => {
        let audience: Audience<Sight> = NOBODY
        let number = 0
        const lastPicture = new Map<number, number>()
        const words = new Map<number, number[]>()
        const holds = new Map<string, Sight>()
        const knows = new Map<string, Sight>()
        const took = (who: number, one: Sight) => {
          const { weight } = one
          if (weight.as === 'picture') {
            if (!weight.alone) expect(lastPicture.get(who)).toBe(weight.number - 1)
            lastPicture.set(who, weight.number)
          }
          if (weight.as === 'word') expect(words.get(who)!.shift()).toBe(one.id)
          if (weight.as === 'now') knows.set(`${String(who)} ${weight.name}`, one)
        }
        for (const one of steps) {
          if (one.do === 'come') {
            ;({ audience } = comes(leaves(audience, one.who).audience, one.who, 1))
            words.set(one.who, [])
            lastPicture.delete(one.who)
          } else if (one.do === 'leave') ({ audience } = leaves(audience, one.who))
          else if (one.do === 'take') {
            const next = takes(audience, one.who, weigh)
            ;({ audience } = next)
            if (next.sight !== undefined) took(one.who, next.sight)
          } else {
            const made =
              one.do === 'picture'
                ? picture((number += 1), one.alone)
                : one.do === 'word'
                  ? sight({ as: 'word' })
                  : sight({ as: 'now', name: one.name, lasts: true })
            if (made.weight.as === 'now') holds.set(made.weight.name, made)
            if (made.weight.as === 'word')
              for (const who of audience.lines.keys()) words.get(who)!.push(made.id)
            ;({ audience } = tells(audience, made, weigh))
          }
          for (const { told } of audience.lines.values()) {
            const waiting = told.filter(({ weight }) => weight.as === 'picture')
            expect(waiting.length).toBeLessThanOrEqual(PICTURES_AHEAD)
          }
        }
        for (const who of audience.lines.keys()) {
          for (const each of drained(audience, who)) took(who, each)
          expect(words.get(who)).toEqual([])
          for (const [name, one] of holds) expect(knows.get(`${String(who)} ${name}`)).toBe(one)
        }
      }),
      { numRuns: 400 },
    )
  })
})
