import { describe, expect, it } from 'vitest'
import {
  decideSend,
  decideSubscription,
  demandOf,
  filterSchema,
  subscriptionChangeSchema,
  type AttributeDeclaration,
  type SourceLookup,
  type Subscription,
} from '@omne-harness/notification-contract'
import {
  agent,
  at,
  declaration,
  declared,
  event,
  identity,
  source,
  subscription,
  typeName,
} from './fixtures.ts'

const a = agent('a')
const now = at(10)
const attributes: readonly AttributeDeclaration[] = [
  { name: 'state', label: 'State', atSource: true },
  { name: 'kind', label: 'Kind', atSource: false },
]
const withAttributes = declared({ attributes })
const limits = { bodyLength: 100, causalDepth: 3 }

describe('decideSubscription with a filter', () => {
  const decide = (filter: unknown, type = withAttributes) =>
    decideSubscription({
      change: subscriptionChangeSchema.parse({
        recipient: a,
        source,
        type: typeName,
        scope: { kind: 'all' },
        filter,
        level: 'strong',
        note: null,
        term: { kind: 'standing' },
      }),
      current: null,
      actor: { kind: 'owner' },
      creator: { kind: 'human', actorRef: 'acc' },
      declared: type,
      now,
    })

  it.each([
    ['names only declared attributes', { state: { equals: 'open' } }, withAttributes, 'set'],
    [
      'names an attribute the type did not declare',
      { colour: { equals: 'red' } },
      withAttributes,
      'refused',
    ],
    [
      'is on a type that declares no attribute',
      { state: { equals: 'open' } },
      declared(),
      'refused',
    ],
  ] as const)('a filter that %s', (_case, filter, type, kind) => {
    expect(decide(filter, type)).toEqual(
      kind === 'set'
        ? { kind: 'set', creator: { kind: 'human', actorRef: 'acc' } }
        : { kind: 'refused', reason: 'filter-does-not-fit' },
    )
  })
})

describe('decideSend with objects and attributes', () => {
  const registered: SourceLookup = {
    kind: 'registered',
    declaration: declaration(
      declared({ attributes, subject: { presence: 'optional', hint: 'p' } }),
    ),
  }
  const send = (
    overrides: Parameters<typeof event>[0],
    known: ReturnType<typeof event> | null = null,
  ) =>
    decideSend(
      known === null ? null : { event: known },
      { identity: identity('e1'), event: event(overrides) },
      registered,
      [],
      limits,
    )

  it('refuses an attribute the type did not declare', () => {
    expect(send({ attributes: { colour: 'red' } })).toEqual({
      kind: 'refused',
      reason: 'undeclared-attribute',
    })
  })

  it('checks every further object as it checks the subject', () => {
    const none: SourceLookup = {
      kind: 'registered',
      declaration: declaration(declared({ subject: { presence: 'none', hint: '' } })),
    }
    const request = { identity: identity('e1'), event: event({ subject: null, alsoAbout: ['x'] }) }
    expect(decideSend(null, request, none, [], limits)).toEqual({
      kind: 'refused',
      reason: 'invalid-subject',
    })
  })

  it('is not recalled when only the attributes or the further objects differ', () => {
    const earlier = event({ attributes: { state: 'open' }, alsoAbout: ['repo/b'] })
    expect(send({ attributes: { state: 'closed' }, alsoAbout: ['repo/b'] }, earlier)).toEqual({
      kind: 'refused',
      reason: 'conflict',
    })
    expect(send({ attributes: { state: 'open' }, alsoAbout: ['repo/c'] }, earlier)).toEqual({
      kind: 'refused',
      reason: 'conflict',
    })
    expect(send({ attributes: { state: 'open' }, alsoAbout: ['repo/b'] }, earlier)).toEqual({
      kind: 'recalled',
      known: { event: earlier },
    })
  })
})

describe('demandOf with what each type can filter at its source', () => {
  const sub = (type: string, filter?: unknown, level: Subscription['level'] = 'weak') =>
    subscription(
      agent(`r${String(filter)}`),
      { kind: 'all' },
      {
        type: type as Subscription['type'],
        level,
        ...(filter === undefined ? {} : { filter: filterSchema.parse(filter) }),
      },
    )
  const atSource = (type: string) => (type === 'changed' ? ['state'] : [])

  it.each([
    ['no subscription', [], []],
    [
      'one without a filter',
      [sub('changed')],
      [{ type: 'changed', unfiltered: true, filters: [] }],
    ],
    [
      'filters on the source side, each once, in their canonical order',
      [
        sub('changed', { state: { equals: 'open' } }),
        sub('changed', { state: { in: ['open', 'closed'] } }),
        sub('changed', { state: { equals: 'open' }, kind: { equals: 'bug' } }),
      ],
      [
        {
          type: 'changed',
          unfiltered: false,
          filters: [{ state: { in: ['open', 'closed'] } }, { state: { equals: 'open' } }],
        },
      ],
    ],
    [
      'a filter with no part the source can apply counts as unfiltered',
      [sub('changed', { kind: { equals: 'bug' } }), sub('changed', { state: { equals: 'open' } })],
      [{ type: 'changed', unfiltered: true, filters: [{ state: { equals: 'open' } }] }],
    ],
    [
      'a type with nothing to filter at the source; off subscriptions ask for nothing',
      [
        sub('opened', { state: { equals: 'open' } }),
        sub('changed', { state: { equals: 'x' } }, 'off'),
      ],
      [{ type: 'opened', unfiltered: true, filters: [] }],
    ],
  ] as const)('%s', (_case, subscriptions, sourceSide) => {
    const answer = demandOf(subscriptions, now, atSource)
    expect(answer).toEqual({
      wanted: sourceSide.map(each => each.type),
      sourceSide,
      changesAt: null,
    })
  })

  it('does not answer the source side when not asked', () => {
    expect(demandOf([sub('changed', { state: { equals: 'open' } })], now)).toEqual({
      wanted: ['changed'],
      changesAt: null,
    })
  })
})
