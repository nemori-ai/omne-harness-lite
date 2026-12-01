import { describe, expect, it } from 'vitest'
import {
  filterSchema,
  recipientKey,
  selectRecipients,
  type EventFacts,
  type Filter,
  type Scope,
  type Subscription,
} from '@omne-harness/notification-contract'
import { agent, at, declared, event, person, subscription } from './fixtures.ts'

const a = agent('a')
const b = agent('b')
const now = at(5)
const quiet = declared({ defaults: { person: 'off', agent: 'off' } })
const select = (
  subscriptions: readonly Subscription[],
  facts: EventFacts,
  recipients = [person, a, b],
) => selectRecipients(facts, quiet, recipients, subscriptions, now)
const hit = (sub: Subscription) => ({
  recipient: sub.recipient,
  level: sub.level,
  cause:
    sub.filter === undefined
      ? { kind: 'subscription', scope: sub.scope, note: sub.note }
      : { kind: 'subscription', scope: sub.scope, filter: sub.filter, note: sub.note },
  hit: sub,
})

const scopes: readonly Scope[] = [
  { kind: 'subject', equals: 'repo/a' },
  { kind: 'subject-prefix', prefix: 'repo/' },
  { kind: 'all' },
]
const filters = {
  none: undefined,
  met: filterSchema.parse({ state: { equals: 'open' } }),
  unmet: filterSchema.parse({ state: { in: ['closed', 'merged'] } }),
} as const

describe('selection with a filter', () => {
  it.each(scopes.flatMap(scope => Object.keys(filters).map(name => [scope, name] as const)))(
    'scope %j with the filter %s',
    (scope, name) => {
      const filter = filters[name as keyof typeof filters]
      const sub = subscription(a, scope, filter === undefined ? {} : { filter })
      const facts = event({ attributes: { state: 'open' } })
      expect(select([sub], facts, [a])).toEqual(name === 'unmet' ? [] : [hit(sub)])
    },
  )

  it('needs the attribute on the event: a filter on an attribute the event lacks does not hit', () => {
    const sub = subscription(a, { kind: 'all' }, { filter: filters.met })
    expect(select([sub], event(), [a])).toEqual([])
  })

  it.each([
    ['a filter beats none', { filter: filters.met }, {}],
    [
      'more conditions beat fewer',
      { filter: filterSchema.parse({ state: { equals: 'open' }, kind: { in: ['bug'] } }) },
      { filter: filters.met },
    ],
  ] as const)('with equal scopes %s', (_case, specific, general) => {
    const strong = subscription(a, { kind: 'all' }, { level: 'strong', ...specific })
    const weak = subscription(a, { kind: 'all' }, { level: 'weak', ...general })
    const facts = event({ attributes: { state: 'open', kind: 'bug' } })
    for (const order of [
      [strong, weak],
      [weak, strong],
    ])
      expect(select(order, facts, [a])).toEqual([hit(strong)])
  })

  it('the scope ranks before the filter', () => {
    const exact = subscription(a, scopes[0]!, { level: 'weak' })
    const filtered = subscription(a, scopes[1]!, { level: 'strong', filter: filters.met })
    const facts = event({ attributes: { state: 'open' } })
    expect(select([filtered, exact], facts, [a])).toEqual([hit(exact)])
  })
})

describe('an event about several objects', () => {
  it('hits a subscription whose scope matches any object, and takes the most specific over all', () => {
    const onB = subscription(a, { kind: 'subject', equals: 'repo/b' }, { level: 'weak' })
    const onPrefix = subscription(a, { kind: 'subject-prefix', prefix: 'repo/' })
    const facts = event({ subject: 'repo/a', alsoAbout: ['repo/b', 'repo/a'] })
    expect(select([onPrefix, onB], facts, [a])).toEqual([hit(onB)])
  })

  it('without a subject, the other objects still match', () => {
    const onB = subscription(a, { kind: 'subject', equals: 'repo/b' })
    expect(select([onB], event({ subject: null, alsoAbout: ['repo/b'] }), [a])).toEqual([hit(onB)])
  })
})

/** A seeded generator: the same seed gives the same run, so a failure names the run that shows it. */
function generator(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Random = ReturnType<typeof generator>
const pick = <T>(random: Random, from: readonly T[]): T => from[Math.floor(random() * from.length)]!

const OBJECTS = ['repo/a', 'repo/b', 'repo/ab', 'docs/x'] as const
const SCOPES: readonly Scope[] = [
  { kind: 'all' },
  ...OBJECTS.map(equals => ({ kind: 'subject', equals }) as const),
  ...['repo/', 'repo/a', 'docs/'].map(prefix => ({ kind: 'subject-prefix', prefix }) as const),
]
const FILTERS: readonly (Filter | undefined)[] = [
  undefined,
  filterSchema.parse({ state: { equals: 'open' } }),
  filterSchema.parse({ state: { in: ['open', 'closed'] } }),
  filterSchema.parse({ kind: { equals: 'bug' } }),
  filterSchema.parse({ state: { equals: 'closed' }, kind: { in: ['bug', 'task'] } }),
]
const RECIPIENTS = [person, a, b]

/** Distinct keys per recipient, as a store holds them; levels drawn from `levels`. */
function table(random: Random, levels: readonly Subscription['level'][]): Subscription[] {
  const kept = new Map<string, Subscription>()
  for (let count = Math.floor(random() * 8); count > 0; count -= 1) {
    const filter = pick(random, FILTERS)
    const sub = subscription(pick(random, RECIPIENTS), pick(random, SCOPES), {
      level: pick(random, levels),
      ...(filter === undefined ? {} : { filter }),
    })
    kept.set(JSON.stringify([recipientKey(sub.recipient), sub.scope, sub.filter ?? null]), sub)
  }
  return [...kept.values()]
}

function facts(random: Random): EventFacts {
  const objects = OBJECTS.filter(() => random() < 0.4)
  const attributes = Object.fromEntries(
    [
      ['state', pick(random, ['open', 'closed', 'merged'])],
      ['kind', pick(random, ['bug', 'task'])],
    ].filter(() => random() < 0.7),
  )
  return event({ subject: objects[0] ?? null, alsoAbout: objects.slice(1), attributes })
}

const shuffled = <T>(random: Random, items: readonly T[]): T[] =>
  items
    .map(item => [random(), item] as const)
    .sort(([x], [y]) => x - y)
    .map(([, item]) => item)

describe('properties of selection (INV-NO35)', () => {
  const runs = 500

  it('a condition only narrows: adding one never selects a recipient that was not selected', () => {
    const seen = new Set<string>()
    for (let seed = 1; seed <= runs; seed += 1) {
      const random = generator(seed)
      const subs = table(random, ['weak', 'strong'])
      const facts_ = facts(random)
      if (subs.length === 0) continue
      const index = Math.floor(random() * subs.length)
      const target = subs[index]!
      const added = pick(random, FILTERS.slice(1))!
      const narrowed = { ...target, filter: { ...added, ...target.filter } }
      const after = subs.map((each, at_) => (at_ === index ? narrowed : each))
      seen.add(JSON.stringify([subs, facts_, added]))
      const who = (list: readonly Subscription[]) =>
        select(list, facts_).map(each => recipientKey(each.recipient))
      const before = new Set(who(subs))
      expect(
        who(after).filter(key => !before.has(key)),
        `seed ${seed}`,
      ).toEqual([])
    }
    console.info(`narrowing: ${seen.size} distinct inputs`)
  })

  it('one recipient gets at most one, and neither the order of objects nor of subscriptions matters', () => {
    const seen = new Set<string>()
    for (let seed = 1; seed <= runs; seed += 1) {
      const random = generator(seed)
      const subs = table(random, ['off', 'weak', 'strong'])
      const facts_ = facts(random)
      seen.add(JSON.stringify([subs, facts_]))
      const answer = select(subs, facts_)
      const keys = answer.map(each => recipientKey(each.recipient))
      expect(new Set(keys).size, `seed ${seed}`).toEqual(keys.length)
      const objects = shuffled(random, [facts_.subject, ...(facts_.alsoAbout ?? [])])
      const reordered = event({
        ...facts_,
        subject: objects.find(each => each !== null) ?? null,
        alsoAbout: objects.filter(each => each !== null).slice(1),
      })
      expect(select(shuffled(random, subs), reordered), `seed ${seed}`).toEqual(answer)
    }
    console.info(`one per recipient: ${seen.size} distinct inputs`)
  })
})
