import { describe, expect, it } from 'vitest'
import {
  attributeNameSchema,
  decideSend,
  decideSubscription,
  demandOf,
  filterKey,
  filterSchema,
  objectsOf,
  sameFilter,
  sameSend,
  selectRecipients,
  type AttributeDeclaration,
  type Filter,
  type SourceLookup,
  type Subscription,
} from '@omne-harness/notification-contract'
import { agent, at, declaration, declared, event, identity, subscription } from './fixtures.ts'

const limits = { bodyLength: 100, causalDepth: 3 }
const attributes: readonly AttributeDeclaration[] = [
  { name: 'state', label: 'State', atSource: true },
  { name: 'kind', label: 'Kind', atSource: true },
]
const filter = (value: unknown): Filter => filterSchema.parse(value)

describe('decideSend checks what the type declared', () => {
  const lookup = (rule: Parameters<typeof declared>[0]): SourceLookup => ({
    kind: 'registered',
    declaration: declaration(declared(rule)),
  })
  const send = (lookedUp: SourceLookup, overrides: Parameters<typeof event>[0] = {}) =>
    decideSend(null, { identity: identity('e1'), event: event(overrides) }, lookedUp, [], limits)
  const refused = (reason: string) => ({ kind: 'refused', reason })
  const proceeds = (lookedUp: SourceLookup) => ({
    kind: 'proceed',
    declared: (lookedUp as Extract<SourceLookup, { kind: 'registered' }>).declaration.types[0],
  })
  const onlyRepo = {
    subject: {
      presence: 'optional' as const,
      hint: 'repo',
      accepts: (s: string) => s.startsWith('repo/'),
    },
  }

  it('takes further objects that fit the notation of the subject', () => {
    const lookedUp = lookup(onlyRepo)
    expect(send(lookedUp, { alsoAbout: ['repo/b', 'repo/c'] })).toEqual(proceeds(lookedUp))
  })

  it('refuses a further object that does not fit, and takes an event with none', () => {
    const lookedUp = lookup(onlyRepo)
    expect(send(lookedUp, { alsoAbout: ['repo/b', 'elsewhere'] })).toEqual(
      refused('invalid-subject'),
    )
    expect(send(lookedUp)).toEqual(proceeds(lookedUp))
  })

  it('a type that takes no object takes an event with none', () => {
    const lookedUp = lookup({ subject: { presence: 'none', hint: '' } })
    expect(send(lookedUp, { subject: null })).toEqual(proceeds(lookedUp))
  })

  it('takes the attributes the type declared and refuses one it did not', () => {
    const lookedUp = lookup({ attributes })
    expect(send(lookedUp, { attributes: { state: 'open', kind: 'bug' } })).toEqual(
      proceeds(lookedUp),
    )
    expect(send(lookedUp, { attributes: { state: 'open', colour: 'red' } })).toEqual(
      refused('undeclared-attribute'),
    )
    expect(send(lookup({}), { attributes: { state: 'open' } })).toEqual(
      refused('undeclared-attribute'),
    )
    expect(send(lookup({}))).toEqual(proceeds(lookup({})))
  })
})

describe('sameSend does not mind the order or the repeats of what is a set', () => {
  it('the order of the attributes does not matter, their values do', () => {
    const one = event({ attributes: { state: 'open', kind: 'bug' } })
    expect(sameSend(one, event({ attributes: { kind: 'bug', state: 'open' } }))).toBe(true)
    expect(sameSend(one, event({ attributes: { kind: 'bug', state: 'closed' } }))).toBe(false)
    expect(sameSend(one, event({ attributes: { state: 'open' } }))).toBe(false)
  })

  it('the order and the repeats of the further objects do not matter, the objects do', () => {
    const one = event({ alsoAbout: ['repo/b', 'repo/c'] })
    expect(sameSend(one, event({ alsoAbout: ['repo/c', 'repo/b'] }))).toBe(true)
    expect(sameSend(one, event({ alsoAbout: ['repo/c', 'repo/b', 'repo/b'] }))).toBe(true)
    expect(sameSend(one, event({ alsoAbout: ['repo/b', 'repo/d'] }))).toBe(false)
  })

  it('no further objects and an empty list are the same, and are not one object', () => {
    expect(sameSend(event(), event({ alsoAbout: [] }))).toBe(true)
    expect(sameSend(event({ alsoAbout: [] }), event())).toBe(true)
    expect(sameSend(event(), event({ alsoAbout: ['repo/b'] }))).toBe(false)
  })
})

describe('the objects of an event and the cause of a hit', () => {
  it('objectsOf lists the subject and the further objects, each once, without a missing subject', () => {
    expect(objectsOf({ subject: 'a' })).toEqual(['a'])
    expect(objectsOf({ subject: null })).toEqual([])
    expect(objectsOf({ subject: null, alsoAbout: ['x', 'y', 'x'] })).toEqual(['x', 'y'])
    expect(objectsOf({ subject: 'a', alsoAbout: ['a', 'x'] })).toEqual(['a', 'x'])
  })

  const hits = (sub: Subscription, overrides: Parameters<typeof event>[0] = {}) =>
    selectRecipients(
      event(overrides),
      declared({ defaults: { person: 'off', agent: 'off' } }),
      [agent('a')],
      [sub],
      at(5),
    )

  it('a further object of the event is matched by the scope of a subscription', () => {
    const sub = subscription(agent('a'), { kind: 'subject', equals: 'repo/b' })
    expect(hits(sub, { alsoAbout: ['repo/b'] })).toHaveLength(1)
    expect(hits(sub)).toEqual([])
    expect(hits(sub, { subject: null, alsoAbout: ['repo/b'] })).toHaveLength(1)
  })

  it('a subscription that keeps no object scope does not hit an event with no object', () => {
    const sub = subscription(agent('a'), { kind: 'subject-prefix', prefix: 'S' })
    expect(hits(sub, { subject: null })).toEqual([])
  })

  it('the reason names the filter only when the subscription has a condition', () => {
    const causeOf = (filterOf: Filter | undefined) => {
      const sub = subscription(
        agent('a'),
        { kind: 'all' },
        filterOf === undefined ? {} : { filter: filterOf },
      )
      return hits(sub, { attributes: { state: 'open' } })[0]!.cause
    }
    expect('filter' in causeOf(undefined)).toBe(false)
    expect('filter' in causeOf(filter({}))).toBe(false)
    expect(causeOf(filter({ state: { equals: 'open' } }))).toEqual({
      kind: 'subscription',
      scope: { kind: 'all' },
      filter: { state: { equals: 'open' } },
      note: null,
    })
  })
})

describe('filters', () => {
  it('names an attribute whole: lower case first, then lower case, digits, - and _', () => {
    for (const good of ['state', 'a', 'a-1_b'])
      expect(attributeNameSchema.safeParse(good).success).toBe(true)
    for (const bad of ['State', '1a', 'a b', 'a.b', '-a', 'aB', ''])
      expect(attributeNameSchema.safeParse(bad).success, bad).toBe(false)
    expect(attributeNameSchema.safeParse(`a${'b'.repeat(64)}`).success).toBe(false)
  })

  it('a filter has one key whatever the order of its names, of the values of a set and the repeats in it', () => {
    const one = filter({ state: { in: ['open', 'closed'] }, kind: { equals: 'bug' } })
    expect(
      filterKey(filter({ kind: { equals: 'bug' }, state: { in: ['closed', 'open', 'open'] } })),
    ).toBe(filterKey(one))
    expect(
      sameFilter(one, filter({ kind: { equals: 'bug' }, state: { in: ['closed', 'open'] } })),
    ).toBe(true)
  })

  it('a filter with no condition and no filter are one: key empty, same', () => {
    expect(filterKey(undefined)).toBe('')
    expect(filterKey(filter({}))).toBe('')
    expect(sameFilter(undefined, filter({}))).toBe(true)
  })

  it('other conditions are other filters', () => {
    const open = filter({ state: { equals: 'open' } })
    expect(sameFilter(open, filter({ state: { equals: 'closed' } }))).toBe(false)
    expect(sameFilter(open, filter({ kind: { equals: 'open' } }))).toBe(false)
    expect(sameFilter(open, filter({ state: { in: ['open', 'closed'] } }))).toBe(false)
    expect(sameFilter(open, undefined)).toBe(false)
    expect(sameFilter(undefined, open)).toBe(false)
    expect(sameFilter(open, open)).toBe(true)
    expect(filterKey(filter({ a: { in: ['x'] } }))).not.toBe(
      filterKey(filter({ a: { in: ['y'] } })),
    )
    expect(filterKey(filter({ a: { equals: 'x' } }))).not.toBe(
      filterKey(filter({ a: { equals: 'y' } })),
    )
  })

  it('a filter on a type that declares no attribute is refused, and one on a declared attribute is taken', () => {
    const decide = (filterOf: Filter, type = declared()) =>
      decideSubscription({
        change: {
          recipient: agent('a'),
          source: subscription(agent('a'), { kind: 'all' }).source,
          type: type.name,
          scope: { kind: 'all' },
          filter: filterOf,
          level: 'strong',
          note: null,
          term: { kind: 'standing' },
        },
        current: null,
        actor: { kind: 'owner' },
        creator: { kind: 'human', actorRef: 'acc' },
        declared: type,
        now: at(10),
      })
    expect(decide(filter({ state: { equals: 'open' } }))).toEqual({
      kind: 'refused',
      reason: 'filter-does-not-fit',
    })
    expect(decide(filter({ state: { equals: 'open' } }), declared({ attributes })).kind).toBe('set')
  })
})

describe('demandOf: the source side of one type is made of that type only', () => {
  const sub = (type: string, filterOf?: unknown, who = 'r') =>
    subscription(
      agent(`${who}${JSON.stringify(filterOf)}`),
      { kind: 'all' },
      {
        type: type as Subscription['type'],
        level: 'weak',
        ...(filterOf === undefined ? {} : { filter: filter(filterOf) }),
      },
    )
  const everywhere = () => ['state']

  it('another type, filtered or not, does not change the filters or the unfiltered flag of this one', () => {
    const answer = demandOf(
      [
        sub('changed', { state: { equals: 'open' } }),
        sub('opened', { state: { equals: 'closed' } }),
        sub('opened'),
      ],
      at(10),
      everywhere,
    )
    expect(answer.sourceSide).toEqual([
      { type: 'changed', unfiltered: false, filters: [{ state: { equals: 'open' } }] },
      {
        type: 'opened',
        unfiltered: true,
        filters: [{ state: { equals: 'closed' } }],
      },
    ])
  })

  it('the filters are in the order of their keys, whichever order they were asked in', () => {
    const asked = [
      filter({ state: { equals: 'a' } }),
      filter({ state: { equals: 'b' } }),
      filter({ state: { equals: 'c' } }),
    ]
    const keyed = [...asked].sort((x, y) => (filterKey(x) < filterKey(y) ? -1 : 1))
    for (const order of [asked, [...asked].reverse(), [asked[1]!, asked[2]!, asked[0]!]]) {
      const answer = demandOf(
        order.map(each => sub('changed', each)),
        at(10),
        everywhere,
      )
      expect(answer.sourceSide).toEqual([{ type: 'changed', unfiltered: false, filters: keyed }])
    }
  })
})
