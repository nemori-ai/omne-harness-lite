import { describe, expect, it } from 'vitest'
import {
  creatorSchema,
  demandOf,
  instantSchema,
  subscriptionChangeSchema,
  type Instant,
  type Subscription,
} from '@omne-harness/notification-contract'

const BASE = Date.parse('2026-11-30T00:00:00.000Z')
const at = (minute: number): Instant =>
  instantSchema.parse(new Date(BASE + minute * 60_000).toISOString())
const NOW = at(10)

type Shape = Readonly<{
  recipient?: string
  type?: string
  level?: 'off' | 'weak' | 'strong'
  until?: number | null
  once?: boolean
  expired?: boolean
}>

function subscription(shape: Shape = {}): Subscription {
  const until = shape.until ?? null
  const term =
    until !== null
      ? { kind: 'until', at: at(until) }
      : shape.once === true
        ? { kind: 'once' }
        : { kind: 'standing' }
  return {
    ...subscriptionChangeSchema.parse({
      recipient: { kind: 'agent', ref: shape.recipient ?? 'a' },
      source: 'demo.things',
      type: shape.type ?? 'changed',
      scope: { kind: 'all' },
      level: shape.level ?? 'weak',
      note: null,
      term,
    }),
    creator: creatorSchema.parse({ kind: 'human', actorRef: 'owner' }),
    expired: shape.expired ?? false,
  }
}

describe('demandOf', () => {
  it('asks for nothing when nobody subscribes', () => {
    expect(demandOf([], NOW)).toEqual({ wanted: [], changesAt: null })
  })

  it('lists each wanted type once, in order, and the earliest end of a term', () => {
    const subscriptions = [
      subscription({ type: 'opened', until: 30 }),
      subscription({ type: 'changed', recipient: 'b', level: 'strong', until: 20 }),
      subscription({ type: 'changed' }),
    ]
    expect(demandOf(subscriptions, NOW)).toEqual({
      wanted: ['changed', 'opened'],
      changesAt: at(20),
    })
  })

  it('does not count off, expired or past subscriptions', () => {
    const subscriptions = [
      subscription({ level: 'off', until: 15 }),
      subscription({ type: 'opened', expired: true, once: true }),
      subscription({ type: 'closed', until: 10 }),
      subscription({ type: 'closed', until: 5 }),
    ]
    expect(demandOf(subscriptions, NOW)).toEqual({ wanted: [], changesAt: null })
  })
})

/** A seeded generator: the same seed gives the same run, so a failure names the run that shows it. */
function generator(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (low: number, high: number) => low + Math.floor(next() * (high - low + 1))
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)]!
  return { int, pick }
}

const TYPES = ['changed', 'opened', 'closed', 'merged']

function randomShape(random: ReturnType<typeof generator>): Shape {
  const term = random.int(0, 2)
  return {
    recipient: random.pick(['a', 'b', 'c']),
    type: random.pick(TYPES),
    level: random.pick(['off', 'weak', 'strong'] as const),
    until: term === 0 ? random.int(0, 40) : null,
    once: term === 1,
    expired: term === 1 && random.int(0, 1) === 1,
  }
}

const counts = (each: Subscription) =>
  each.level !== 'off' && !each.expired && (each.term.kind !== 'until' || NOW < each.term.at)

describe('demandOf over random subscription tables', () => {
  it('answers exactly the types a counted subscription asks for, and the earliest end among them', () => {
    const seen = new Set<string>()
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = generator(seed)
      const table = Array.from({ length: random.int(0, 8) }, () =>
        subscription(randomShape(random)),
      )
      seen.add(JSON.stringify(table))
      const answer = demandOf(table, NOW)
      const counted = table.filter(counts)
      const ends = counted.flatMap(each => (each.term.kind === 'until' ? [each.term.at] : []))
      const expected = {
        wanted: TYPES.filter(type => counted.some(each => each.type === type)).sort(),
        changesAt: ends.length === 0 ? null : [...ends].sort()[0],
      }
      expect(answer, `seed ${seed}`).toEqual(expected)
      const quiet = random.pick([
        subscription({ type: random.pick(TYPES), level: 'off' }),
        subscription({ type: random.pick(TYPES), until: random.int(0, 10) }),
        subscription({ type: random.pick(TYPES), once: true, expired: true }),
      ])
      expect(demandOf([...table, quiet], NOW), `seed ${seed} plus a quiet one`).toEqual(answer)
    }
    console.info(`demandOf: ${seen.size} distinct subscription tables`)
    expect(seen.size).toBeGreaterThan(250)
  })
})
