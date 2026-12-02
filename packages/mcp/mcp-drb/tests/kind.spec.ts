import type { Asker, Instant, Json, ResourceRef, Role, TenantId } from '@omne-harness/drb-contract'
import {
  bindScope,
  createMcpEndpointKind,
  type EndpointFacts,
  type EndpointLook,
} from '@omne-harness/mcp-drb'
import { describe, expect, it } from 'vitest'

const ASKER: Asker = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
const ROLE: Role = { name: 'thread', purpose: 'the mail thread with Zhang San' }
const SEND_SCHEMA = {
  type: 'object',
  properties: { thread: { type: 'string' }, text: { type: 'string' } },
  required: ['thread', 'text'],
}
const FACTS: EndpointFacts = {
  tool: 'mcp__mail',
  source: 'mcp.mail-abc',
  usable: { ok: true },
  programmable: true,
  actions: [
    {
      name: 'send_reply',
      summary: 'Replies in a thread.',
      parameters: ['thread', 'text'],
      schema: SEND_SCHEMA,
    },
    { name: 'list_threads', summary: 'Lists threads.', parameters: [], schema: { type: 'object' } },
  ],
  events: [{ name: 'reply.received', attributes: ['thread'] }],
}

const member = (scope?: Json, identity = 'mail'): ResourceRef => ({
  kind: 'mcp.endpoint',
  identity,
  ...(scope === undefined ? {} : { scope }),
})

/** The MCP port as a double: it answers what the test sets, and keeps every endpoint asked. */
function world(answer: EndpointLook | Error = { kind: 'found', facts: FACTS }) {
  const asked: string[] = []
  const kind = createMcpEndpointKind({
    async look(asker, endpoint) {
      expect(asker).toEqual(ASKER)
      asked.push(endpoint)
      if (answer instanceof Error) throw answer
      return answer
    },
  })
  return { kind, asked }
}
const found = (facts: Partial<EndpointFacts>): EndpointLook => ({
  kind: 'found',
  facts: { ...FACTS, ...facts },
})

describe('recognising a member', () => {
  it.each([
    ['an identity that is no endpoint name', member(undefined, 'no such name!'), []],
    ['a scope that is not an object', member(['t-42']), []],
    ['a scope with a value that is not text', member({ thread: 42 }), []],
  ])('names no member: %s, and asks nothing', async (_, ref, asked) => {
    const w = world()
    expect(await w.kind.resolve(ref, ASKER)).toEqual({ state: 'not-found' })
    expect(w.asked).toEqual(asked)
  })

  it.each([
    ['not found', { kind: 'not-found' } as const, { state: 'not-found' }],
    [
      'unreadable',
      { kind: 'unavailable', reason: 'MCP is not there' } as const,
      { state: 'basis-unavailable', reason: 'MCP is not there' },
    ],
    [
      'throwing',
      new Error('boom'),
      { state: 'basis-unavailable', reason: 'MCP could not be asked: boom' },
    ],
  ])('answers what MCP says when the endpoint is %s', async (_, answer, resolved) => {
    expect(await world(answer).kind.resolve(member({ thread: 't-42' }), ASKER)).toEqual(resolved)
  })

  it('finds the whole endpoint without a scope, and a part of it with one', async () => {
    const w = world()
    expect(await w.kind.resolve(member(), ASKER)).toEqual({
      state: 'found',
      title: 'mail',
      describe: '接入点 mail',
    })
    expect(await w.kind.resolve(member({ thread: 't-42' }), ASKER)).toEqual({
      state: 'found',
      title: 'mail (thread=t-42)',
      describe: '接入点 mail，范围 thread=t-42',
    })
    expect(w.asked).toEqual(['mail', 'mail'])
  })
})

describe('whether a member can be used now', () => {
  it.each([
    [
      'not found',
      { kind: 'not-found' } as const,
      { thread: 't-42' },
      { state: 'unavailable', reason: 'no such MCP endpoint, or you may not see it' },
    ],
    [
      'unreadable',
      { kind: 'unavailable', reason: 'down' } as const,
      { thread: 't-42' },
      { state: 'basis-unavailable', reason: 'down' },
    ],
    [
      'not usable now',
      found({ usable: { ok: false, reason: 'the peer is not connected' } }),
      { thread: 't-42' },
      {
        state: 'unavailable',
        reason: 'the endpoint cannot be used now: the peer is not connected',
      },
    ],
    [
      'scoped by a parameter nothing takes',
      found({}),
      { thread: 't-42', folder: 'inbox' },
      {
        state: 'unavailable',
        reason:
          'no action or event of this endpoint takes folder; its parameters are: text, thread',
      },
    ],
    [
      'not open to program calls',
      found({ programmable: false }),
      { thread: 't-42' },
      {
        state: 'missing',
        condition:
          'program calls of this endpoint are not allowed, and a DRB does its actions as program calls',
        next: 'allow program calls of this endpoint in the MCP settings',
      },
    ],
    ['ready', found({}), { thread: 't-42' }, { state: 'ready' }],
  ])('%s', async (_, answer, scope, availability) => {
    expect(await world(answer).kind.availability(member(scope), ASKER)).toEqual(availability)
  })
})

describe('the operations of a member', () => {
  it('offers the actions that take every parameter of the scope, bound to it, with an outside effect', async () => {
    const offered = await world().kind.operations(member({ thread: 't-42' }), ROLE, ASKER)
    if (offered.state !== 'supported') throw new Error('expected operations')
    expect(offered.value.map(({ bind: _bind, ...rest }) => rest)).toEqual([
      {
        name: 'send_reply',
        summary: 'Replies in a thread.',
        parameters: {
          type: 'object',
          properties: { text: { type: 'string' } },
          required: ['text'],
        },
        target: { tool: 'mcp__mail', command: 'send_reply' },
        effect: 'external',
      },
    ])
  })

  it('offers every action of the whole endpoint', async () => {
    const offered = await world().kind.operations(member(), ROLE, ASKER)
    if (offered.state !== 'supported') throw new Error('expected operations')
    expect(offered.value.map(each => [each.name, each.target.command, each.effect])).toEqual([
      ['send_reply', 'send_reply', 'external'],
      ['list_threads', 'list_threads', 'external'],
    ])
  })

  it.each([
    [
      'not found',
      { kind: 'not-found' } as const,
      { thread: 't-42' },
      'no such MCP endpoint, or you may not see it',
    ],
    [
      'scoped by a parameter no action takes',
      found({ events: [{ name: 'reply.received', attributes: ['thread', 'folder'] }] }),
      { folder: 'inbox' },
      'no action of this endpoint takes every parameter of the scope (folder=inbox)',
    ],
  ])('has none when %s', async (_, answer, scope, reason) => {
    expect(await world(answer).kind.operations(member(scope), ROLE, ASKER)).toEqual({
      state: 'unsupported',
      reason,
    })
  })

  it('throws when MCP cannot be read, so only this member answers unavailable', async () => {
    const w = world({ kind: 'unavailable', reason: 'down' })
    await expect(w.kind.operations(member({ thread: 't-42' }), ROLE, ASKER)).rejects.toThrow('down')
    await expect(w.kind.changes(member({ thread: 't-42' }), ASKER)).rejects.toThrow('down')
  })
})

describe('binding the scope into the arguments', () => {
  const scope = { thread: 't-42' }
  it.each([
    ['fills the scope in', { text: 'hi' }, { ok: true, arguments: { text: 'hi', thread: 't-42' } }],
    [
      'takes the same value again',
      { text: 'hi', thread: 't-42' },
      { ok: true, arguments: { text: 'hi', thread: 't-42' } },
    ],
    ['takes no input as no parameters', null, { ok: true, arguments: { thread: 't-42' } }],
    [
      'refuses another value',
      { text: 'hi', thread: 't-43' },
      { ok: false, reason: 'thread is "t-42" in this member; "t-43" leaves its scope' },
    ],
    [
      'refuses an input that is no object',
      ['hi'],
      { ok: false, reason: 'the input is not an object of parameters' },
    ],
  ])('%s', (_, input, bound) => {
    expect(bindScope(input as Json, scope)).toEqual(bound)
  })

  it('refuses a scope that is not written right', () => {
    expect(bindScope({}, { thread: 1 })).toEqual({
      ok: false,
      reason: 'the scope of this member is not written right',
    })
  })
})

describe('the changes of a member', () => {
  it.each([
    [
      'observable, filtered by each parameter of the scope',
      found({}),
      { thread: 't-42' },
      {
        state: 'observable',
        source: 'mcp.mail-abc',
        filter: { filter: { thread: { equals: 't-42' } } },
      },
    ],
    [
      'observable unfiltered for the whole endpoint',
      found({}),
      undefined,
      { state: 'observable', source: 'mcp.mail-abc', filter: { filter: {} } },
    ],
    [
      'unsupported without an event kind',
      found({ source: null, events: [] }),
      { thread: 't-42' },
      { state: 'unsupported', reason: 'this endpoint declares no event kind' },
    ],
    [
      'unsupported when no event kind filters by the scope',
      found({ events: [{ name: 'reply.received', attributes: [] }] }),
      { thread: 't-42' },
      {
        state: 'unsupported',
        reason: 'no event kind of this endpoint can be filtered by thread',
      },
    ],
    [
      'unsupported when not found',
      { kind: 'not-found' } as const,
      { thread: 't-42' },
      { state: 'unsupported', reason: 'no such MCP endpoint, or you may not see it' },
    ],
  ])('%s', async (_, answer, scope, changes) => {
    expect(await world(answer).kind.changes(member(scope), ASKER)).toEqual(changes)
  })

  it('writes one subscription for each event kind the scope can be told by, and says whether its events arrive', async () => {
    const since = '2026-12-02T10:00:00.000Z' as Instant
    const events = [
      { name: 'Reply Received', type: 'reply-received-x1a2b3c4d', attributes: ['thread'] },
      { name: 'digest.ready', type: 'digest.ready', attributes: [] },
      { name: 'legacy', attributes: ['thread'] },
    ]
    const watched = world(found({ events, watching: { state: 'watching' } })).kind
    expect(await watched.changes(member({ thread: 't-42' }), ASKER)).toEqual({
      state: 'observable',
      source: 'mcp.mail-abc',
      filter: { filter: { thread: { equals: 't-42' } } },
      subscriptions: [
        {
          type: 'reply-received-x1a2b3c4d',
          scope: { kind: 'all' },
          filter: { thread: { equals: 't-42' } },
        },
      ],
      standing: { state: 'watching' },
    })
    const standing = { state: 'interrupted', since, reason: 'the connection is down' } as const
    const cut = world(found({ events, watching: standing })).kind
    expect(await cut.changes(member(), ASKER)).toEqual({
      state: 'observable',
      source: 'mcp.mail-abc',
      filter: { filter: {} },
      subscriptions: [
        { type: 'reply-received-x1a2b3c4d', scope: { kind: 'all' } },
        { type: 'digest.ready', scope: { kind: 'all' } },
      ],
      standing,
    })
    const plain = { state: 'observable', source: 'mcp.mail-abc', filter: { filter: {} } }
    const untyped = world(found({ events: [events[2]!], watching: { state: 'watching' } })).kind
    const unwatched = world(found({ events })).kind
    expect([
      await untyped.changes(member(), ASKER),
      await unwatched.changes(member(), ASKER),
    ]).toEqual([plain, plain])
  })

  it('says what it last was, and when its actions were listed, while the endpoint cannot be reached; never that it is ready', async () => {
    const listedAt = '2026-12-02T09:30:00.000Z' as Instant
    const unreachable = { reason: 'the stream broke', listedAt }
    const cut = (facts: Partial<EndpointFacts> = {}) => world(found({ ...facts, unreachable })).kind
    const reason = 'the endpoint cannot be reached now: the stream broke'
    expect([
      await cut().availability(member({ thread: 't-42' }), ASKER),
      await cut({ programmable: false }).availability(member(), ASKER),
      await cut().availability(member({ nope: 'x' }), ASKER),
      await cut().resolve(member(), ASKER),
    ]).toEqual([
      { state: 'basis-unavailable', reason, lastKnown: { state: 'ready', at: listedAt } },
      { state: 'basis-unavailable', reason, lastKnown: { state: 'missing', at: listedAt } },
      { state: 'basis-unavailable', reason, lastKnown: { state: 'unavailable', at: listedAt } },
      { state: 'found', title: 'mail', describe: '接入点 mail' },
    ])
  })

  it('on waking lists the actions again and says whether the member was checked', async () => {
    const listedAt = '2026-12-02T09:30:00.000Z' as Instant
    const waking = async (facts: Partial<EndpointFacts>, refresh?: boolean | Error) => {
      const asked: string[] = []
      const kind = createMcpEndpointKind({
        look: async () => found(facts),
        ...(refresh === undefined
          ? {}
          : {
              async refresh(asker, endpoint) {
                expect(asker).toEqual(ASKER)
                asked.push(endpoint)
                if (refresh instanceof Error) throw refresh
                return refresh
              },
            }),
      })
      return [await kind.settle(member(), 'wake', 'drb_1' as never, ASKER), asked]
    }
    const unlisted = {
      state: 'done',
      verified: false,
      note: 'its actions could not be listed again',
    }
    expect([
      await waking({}, true),
      await waking({}),
      await waking({}, false),
      await waking({}, new Error('boom')),
      await waking({ unreachable: { reason: 'the stream broke', listedAt } }, false),
    ]).toEqual([
      [{ state: 'done', verified: true }, ['mail']],
      [{ state: 'done', verified: true }, []],
      [unlisted, ['mail']],
      [unlisted, ['mail']],
      [
        {
          state: 'done',
          verified: false,
          note: 'the endpoint cannot be reached now: the stream broke',
        },
        ['mail'],
      ],
    ])
    const { kind, asked } = world()
    for (const event of ['sleep', 'release', 'delete'] as const)
      expect(await kind.settle(member(), event, 'drb_1' as never, ASKER)).toEqual({ state: 'done' })
    expect(asked).toEqual([])
  })

  it('gives a session nothing and has nothing to settle', async () => {
    const { kind } = world()
    expect(await kind.contributes(member(), ASKER)).toEqual({ roots: [], layer: [] })
    expect(await kind.settle(member(), 'release', 'drb_1' as never, ASKER)).toEqual({
      state: 'done',
    })
  })
})
