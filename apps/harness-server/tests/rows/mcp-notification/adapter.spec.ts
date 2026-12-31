import {
  subscriptionArgumentsText,
  type EndpointRef,
  type EventType,
  type SubscriptionState,
  type SubscriptionView,
} from '@omne-harness/mcp-contract'
import type { SubscriptionRef } from '@omne-harness/mcp-contract/provider'
import type {
  Demand,
  EventTypeName,
  SourceDeclaration,
  SourceSide,
} from '@omne-harness/notification-contract'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import {
  createMcpNotificationAdapter,
  type AdapterPorts,
} from '../../../src/rows/mcp-notification/adapter.ts'
import { sourceNameOf, sourceOf } from '../../../src/rows/mcp-notification/sources.ts'
import type { SourceSendAnswer } from '../../../src/rows/notification/source-send.ts'

const T = 't-1'
const ME = 'system/mcp-notification'
const REF = { name: 'live', holding: 'held:1' } as EndpointRef
const OTHER = { name: 'other', holding: 'held:2' } as EndpointRef
const SOURCE = sourceNameOf(REF)
const INCIDENT = 'incident.created' as EventTypeName
const kind = (name: string, input: JsonValue = { kind: 'object', entries: [] }): EventType =>
  ({
    name,
    description: { untrusted: '' },
    delivery: ['push'],
    inputSchema: input,
    payloadSchema: { kind: 'object', entries: [] },
  }) as unknown as EventType
const TYPES = [kind('incident.created')]
function dataOf(text: string): JsonValue {
  const read = readJsonText(text, {
    maxBytes: 1000,
    maxDepth: 4,
    maxItems: 10,
    maxMembers: 10,
    maxStringLength: 100,
    maxNumberLength: 10,
  })
  if (read.kind !== 'ok') throw new Error(text)
  return read.value
}

/** A world the adapter looks at: what MCP and Notification answer is set by the test, what the adapter did is kept. */
function world() {
  const did: string[] = []
  const troubled: string[] = []
  const sent: unknown[] = []
  const timers: { moment: string; run: () => void }[] = []
  const w = {
    did,
    troubled,
    sent,
    timers,
    clock: Date.parse('2026-12-01T00:00:00.000Z'),
    endpoints: [REF] as readonly EndpointRef[] | 'unknown',
    types: TYPES as readonly EventType[] | 'none' | 'unknown',
    wanted: [] as EventTypeName[],
    side: undefined as readonly SourceSide[] | undefined,
    changesAt: null as string | null,
    demandThere: true,
    rows: new Map<
      string,
      {
        args: JsonValue
        state: SubscriptionState
        reason: string | null
        subscribers: Set<string>
      }
    >(),
    verdict: 'receiving' as SubscriptionState | 'failed',
    answer: { kind: 'taken', ref: 'x' } as SourceSendAnswer,
    placed: [] as SourceDeclaration[],
    mine: true,
    unitThere: true,
    viewsThere: true,
    listed: 0,
    reads: 0,
    asked: [] as readonly EventTypeName[],
    changesBy: new Map<string, string>(),
  }
  const views = (): SubscriptionView[] =>
    [...w.rows].map(([key, row]) => ({
      name: key.split(' ')[0]!,
      arguments: row.args,
      delivery: 'push',
      state: row.state,
      reason: row.reason as never,
      subscribers: row.subscribers.size,
    }))
  const keyOf = (name: string, args: JsonValue): string => {
    const text = subscriptionArgumentsText(args)
    return text === '{}' ? name : `${name} ${text}`
  }
  const ports: AdapterPorts = {
    endpoints: async () => {
      w.reads += 1
      return w.endpoints
    },
    eventTypes: async () => w.types,
    owns: async () => {
      if (!w.unitThere) throw new Error('the tenant unit cannot be asked')
      return w.mine
    },
    subscriptions: async () => {
      w.listed += 1
      return w.viewsThere ? views() : 'unknown'
    },
    async subscribe(_tenant, _ref, name, args) {
      const key = keyOf(name, args)
      did.push(`subscribe ${key}`)
      if (w.verdict === 'failed') return 'failed'
      const row = w.rows.get(key) ?? {
        args,
        state: w.verdict,
        reason: null,
        subscribers: new Set<string>(),
      }
      row.subscribers.add(ME)
      w.rows.set(key, row)
      return views()[[...w.rows.keys()].indexOf(key)]!
    },
    async unsubscribe(_tenant, _ref, name, args) {
      const key = keyOf(name, args)
      did.push(`unsubscribe ${key}`)
      const row = w.rows.get(key)
      row?.subscribers.delete(ME)
      if (row?.subscribers.size === 0) w.rows.delete(key)
    },
    demand: async (_tenant, source, types): Promise<Demand | 'unavailable'> => {
      w.asked = [...types]
      return w.demandThere
        ? {
            wanted: w.wanted,
            ...(w.side === undefined ? {} : { sourceSide: w.side }),
            changesAt: (w.changesBy.get(source) ?? w.changesAt) as never,
          }
        : 'unavailable'
    },
    place(_tenant, declaration) {
      w.placed.push(declaration)
      did.push(`place ${declaration.name}`)
      return () => void did.push(`withdraw ${declaration.name}`)
    },
    async send(event) {
      sent.push(event)
      return w.answer
    },
    tenantText: () => T,
    troubled: tenant => void troubled.push(tenant),
    now: () => new Date(w.clock).toISOString(),
    at(moment, run) {
      timers.push({ moment, run })
      return () => void timers.splice(0)
    },
    warn: line => void did.push(`warn ${line}`),
  }
  return { w, adapter: createMcpNotificationAdapter(ports, ME) }
}

const subscription = (subscribers: readonly string[], args = '{}'): SubscriptionRef =>
  ({
    tenant: {} as never,
    holding: REF.holding,
    endpoint: REF.name,
    name: 'incident.created',
    arguments: args,
    subscribers,
  }) as SubscriptionRef
const DATA = dataOf('{"id":7}')
const event = (eventId: string) => ({
  eventId,
  name: 'incident.created',
  timestamp: '2026-12-01T00:00:05Z',
  data: DATA,
  seq: 1,
})

describe('the endpoints of a tenant as sources', () => {
  it('places the source and asks the peer for nothing while nobody subscribes; what a run before left is given back once', async () => {
    const { w, adapter } = world()
    expect(adapter.troubles(T)).toBeNull()
    await adapter.look(T, 'quiet')
    expect(w.placed).toEqual([sourceOf(REF, TYPES)])
    expect(w.did).toEqual([`place ${SOURCE}`, 'unsubscribe incident.created'])
    await adapter.look(T, 'endpoint')
    await adapter.look(T, 'quiet')
    expect(w.did).toEqual([`place ${SOURCE}`, 'unsubscribe incident.created'])
    expect(adapter.troubles(T)).toEqual([])
  })

  it('subscribes with the first subscription that is not off, once, and leaves with the last', async () => {
    const { w, adapter } = world()
    await adapter.look(T, 'start')
    w.wanted = [INCIDENT]
    await adapter.look(T, 'quiet')
    await adapter.look(T, 'quiet')
    await adapter.look(T, 'endpoint')
    expect(w.did.slice(2)).toEqual(['subscribe incident.created'])
    expect(adapter.troubles(T)).toEqual([])
    w.wanted = []
    await adapter.look(T, 'quiet')
    expect(w.did.slice(3)).toEqual(['unsubscribe incident.created'])
    expect(w.rows.size).toBe(0)
  })

  it('hands each event to Notification as the source, by the identifier the peer gave it', async () => {
    const { w, adapter } = world()
    w.wanted = [INCIDENT]
    expect(await adapter.consumer.deliver(subscription([ME]), [event('evt-1')])).toBe('not-now')
    await adapter.look(T, 'start')
    expect(await adapter.consumer.deliver(subscription([ME]), [event('evt-1')])).toBe('accepted')
    expect(w.sent).toEqual([
      {
        tenant: T,
        source: SOURCE,
        eventId: 'evt-1',
        type: 'incident.created',
        subject: null,
        at: '2026-12-01T00:00:05.000Z',
        title: 'live：incident.created',
        body: '{"id":7}',
        locator: { kind: 'extension', ref: 'mcp:live' },
        named: [],
      },
    ])
  })

  it('answers MCP by what Notification answered, and leaves alone a subscription that is not its own', async () => {
    const { w, adapter } = world()
    w.wanted = [INCIDENT]
    await adapter.look(T, 'start')
    const answers: string[] = []
    for (const answer of [
      { kind: 'unavailable' },
      { kind: 'unknown' },
      { kind: 'refused', reason: 'too-large' },
    ] as SourceSendAnswer[]) {
      w.answer = answer
      answers.push(await adapter.consumer.deliver(subscription([ME]), [event('evt-2')]))
    }
    expect(answers).toEqual(['not-now', 'unknown', 'accepted'])
    expect(w.did.at(-1)).toBe(`warn tenant ${T}: ${SOURCE} incident.created was refused: too-large`)
    const before = w.sent.length
    expect(await adapter.consumer.deliver(subscription(['person:a']), [event('evt-3')])).toBe(
      'accepted',
    )
    expect(await adapter.consumer.deliver(subscription([ME], '{"a":1}'), [event('evt-3')])).toBe(
      'accepted',
    )
    expect(
      await adapter.consumer.report(subscription(['person:a']), {
        kind: 'gap',
        seq: 2,
        reason: 'trimmed',
      }),
    ).toBe('accepted')
    expect(w.sent).toHaveLength(before)
    expect(adapter.troubles(T)).toEqual([])
  })

  it('a kind somebody asks for that is not coming stands as 信源断了, and is asked for again only for a reason', async () => {
    const { w, adapter } = world()
    w.wanted = [INCIDENT]
    w.verdict = 'failed'
    await adapter.look(T, 'start')
    const item = {
      id: `${SOURCE}/incident.created/omne.source-down`,
      source: SOURCE,
      type: 'omne.source-down',
      subject: 'incident.created',
      title: 'live 的「incident.created」断了：订不上',
      locator: { kind: 'extension', ref: 'mcp:live' },
      since: '2026-12-01T00:00:00.000Z',
    }
    expect(adapter.troubles(T)).toEqual([item])
    const told = () => w.troubled.filter(each => each === T).length
    expect(told()).toBe(1)
    w.verdict = 'receiving'
    w.clock += 1000
    await adapter.look(T, 'endpoint')
    expect(w.did.filter(each => each.startsWith('subscribe'))).toHaveLength(1)
    expect(w.timers.at(-1)?.moment).toBe('2026-12-01T00:00:02.500Z')
    w.clock += 1500
    await adapter.look(T, 'quiet')
    expect(adapter.troubles(T)).toEqual([])
    expect(told()).toBe(2)
    const row = w.rows.get('incident.created')!
    Object.assign(row, { state: 'terminated', reason: 'refused' })
    await adapter.look(T, 'quiet')
    await adapter.look(T, 'endpoint')
    expect(w.did.filter(each => each.startsWith('subscribe'))).toHaveLength(2)
    expect(adapter.troubles(T)).toEqual([
      {
        ...item,
        title: 'live 的「incident.created」断了：对端拒绝了这条订阅',
        since: '2026-12-01T00:00:02.500Z',
      },
    ])
    w.clock += 60_000
    await adapter.look(T, 'endpoint')
    expect(w.did.slice(-2)).toEqual(['unsubscribe incident.created', 'subscribe incident.created'])
    expect(adapter.troubles(T)).toEqual([])
    Object.assign(w.rows.get('incident.created')!, { state: 'waiting' })
    await adapter.look(T, 'quiet')
    expect(adapter.troubles(T)).toMatchObject([
      { title: 'live 的「incident.created」断了：在等连接' },
    ])
  })

  it('a try that fails is told as a change of the endpoint: it is not tried again for that, but at its moment, which moves away up to a minute', async () => {
    const { w, adapter } = world()
    w.wanted = [INCIDENT]
    w.verdict = 'failed'
    const tries = () => w.did.filter(each => each.startsWith('subscribe')).length
    const start = w.clock
    await adapter.look(T, 'start')
    const waits: number[] = []
    for (let round = 1; round <= 7; round += 1) {
      await adapter.look(T, 'endpoint')
      await adapter.look(T, 'elsewhere')
      expect(tries()).toBe(round)
      const at = Date.parse(w.timers.at(-1)!.moment)
      waits.push(at - w.clock)
      w.clock = at
      await adapter.look(T, 'quiet')
    }
    expect(waits).toEqual([2_500, 5_000, 10_000, 20_000, 40_000, 60_000, 60_000])
    expect(w.clock).toBeGreaterThan(start)
  })

  it('a gap the peer told of stands as 漏了一段 until the next event of the kind is taken or the subscription ends', async () => {
    const { w, adapter } = world()
    w.wanted = [INCIDENT]
    await adapter.look(T, 'start')
    w.clock += 2000
    expect(
      await adapter.consumer.report(subscription([ME]), {
        kind: 'gap',
        seq: 2,
        reason: 'possibly-missed',
      }),
    ).toBe('accepted')
    await adapter.look(T, 'quiet')
    const item = {
      id: `${SOURCE}/incident.created/omne.gap`,
      source: SOURCE,
      type: 'omne.gap',
      subject: 'incident.created',
      title: 'live 的「incident.created」可能漏了一段',
      locator: { kind: 'extension', ref: 'mcp:live' },
      since: '2026-12-01T00:00:02.000Z',
    }
    expect(adapter.troubles(T)).toEqual([item])
    w.answer = { kind: 'unavailable' }
    await adapter.consumer.deliver(subscription([ME]), [event('evt-4')])
    expect(adapter.troubles(T)).toEqual([item])
    w.answer = { kind: 'taken', ref: 'x' }
    await adapter.consumer.deliver(subscription([ME]), [event('evt-4')])
    expect(adapter.troubles(T)).toEqual([])
    await adapter.consumer.report(subscription([ME]), { kind: 'gap', seq: 5, reason: 'trimmed' })
    w.wanted = []
    await adapter.look(T, 'quiet')
    expect(adapter.troubles(T)).toEqual([])
    w.wanted = [INCIDENT]
    await adapter.look(T, 'quiet')
    expect(adapter.troubles(T)).toEqual([])
  })

  it('what cannot be read is not read as nothing: the tenant is looked at again, and a source stays until its endpoint is gone', async () => {
    const { w, adapter } = world()
    w.endpoints = 'unknown'
    await adapter.look(T, 'start')
    expect(adapter.troubles(T)).toBeNull()
    expect(w.timers.map(each => each.moment)).toEqual(['2026-12-01T00:00:05.000Z'])
    w.endpoints = [REF]
    w.demandThere = false
    w.timers[0]!.run()
    await adapter.look(T, 'quiet')
    expect(adapter.troubles(T)).toBeNull()
    expect(w.timers.map(each => each.moment)).toEqual(['2026-12-01T00:00:20.000Z'])
    w.demandThere = true
    w.viewsThere = false
    await adapter.look(T, 'quiet')
    expect(adapter.troubles(T)).toBeNull()
    expect(w.timers.map(each => each.moment)).toEqual(['2026-12-01T00:00:40.000Z'])
    w.viewsThere = true
    w.changesAt = '2026-12-02T00:00:00.000Z'
    await adapter.look(T, 'quiet')
    expect(adapter.troubles(T)).toEqual([])
    expect(w.timers.map(each => each.moment)).toEqual(['2026-12-02T00:00:00.000Z'])
    w.types = 'unknown'
    await adapter.look(T, 'endpoint')
    expect(w.did.filter(each => /^(warn|withdraw)/u.test(each))).toEqual([])
    w.types = [{ ...kind('incident.created'), delivery: ['webhook'] } as unknown as EventType]
    await adapter.look(T, 'endpoint')
    expect(w.did.at(-1)).toBe(`withdraw ${SOURCE}`)
    w.types = TYPES
    await adapter.look(T, 'endpoint')
    expect(w.did.at(-1)).toBe(`place ${SOURCE}`)
    w.types = 'none'
    await adapter.look(T, 'endpoint')
    expect(w.did.at(-1)).toBe(`withdraw ${SOURCE}`)
    adapter.stop()
    await adapter.look(T, 'start')
    expect(w.did.at(-1)).toBe(`withdraw ${SOURCE}`)
  })
})

describe('a condition the peer can filter on', () => {
  const INPUT = dataOf(
    '{"type":"object","properties":{"service":{"type":"string"},"region":{"type":"string"},"n":{"type":"integer"}}}',
  )
  const FILTERED = [kind('incident.created', INPUT)]
  const side = (unfiltered: boolean, ...filters: SourceSide['filters']): SourceSide[] => [
    { type: INCIDENT, unfiltered, filters },
  ]
  function filtered() {
    const made = world()
    made.w.types = FILTERED
    made.w.wanted = [INCIDENT]
    return made
  }

  it('opens only the subscription without arguments while one subscription has no condition at the source', async () => {
    const { w, adapter } = filtered()
    w.side = side(true, { service: { equals: 'billing' } })
    await adapter.look(T, 'start')
    expect(w.did).toEqual([`place ${SOURCE}`, 'subscribe incident.created'])
  })

  it('opens one subscription with arguments for each value of each condition, and none without', async () => {
    const { w, adapter } = filtered()
    w.side = side(
      false,
      { service: { equals: 'billing' } },
      { region: { equals: 'eu' }, service: { in: ['search', 'auth'] } },
    )
    await adapter.look(T, 'start')
    expect(w.did).toEqual([
      `place ${SOURCE}`,
      'subscribe incident.created {"region":"eu","service":"auth"}',
      'subscribe incident.created {"region":"eu","service":"search"}',
      'subscribe incident.created {"service":"billing"}',
      'unsubscribe incident.created',
    ])
    expect(adapter.troubles(T)).toEqual([])
  })

  it('a condition on two values opens two subscriptions; a subscription without one comes and they go', async () => {
    const { w, adapter } = filtered()
    w.side = side(false, { service: { in: ['search', 'billing'] } })
    await adapter.look(T, 'start')
    expect(w.did.slice(1)).toEqual([
      'subscribe incident.created {"service":"billing"}',
      'subscribe incident.created {"service":"search"}',
      'unsubscribe incident.created',
    ])
    w.side = side(true, { service: { in: ['search', 'billing'] } })
    await adapter.look(T, 'quiet')
    expect(w.did.slice(4)).toEqual([
      'unsubscribe incident.created {"service":"billing"}',
      'unsubscribe incident.created {"service":"search"}',
      'subscribe incident.created',
    ])
    expect([...w.rows.keys()]).toEqual(['incident.created'])
    w.wanted = []
    w.side = []
    await adapter.look(T, 'quiet')
    expect(w.did.slice(7)).toEqual(['unsubscribe incident.created'])
    expect(w.rows.size).toBe(0)
  })

  it('gives back at the start a subscription with arguments that a run before left and nobody asks for now', async () => {
    const { w, adapter } = filtered()
    w.wanted = []
    w.rows.set('incident.created {"service":"billing"}', {
      args: dataOf('{"service":"billing"}'),
      state: 'receiving',
      reason: null,
      subscribers: new Set([ME]),
    })
    await adapter.look(T, 'start')
    expect(w.did).toEqual([
      `place ${SOURCE}`,
      'unsubscribe incident.created {"service":"billing"}',
      'unsubscribe incident.created',
    ])
    expect(w.rows.size).toBe(0)
  })

  it('hands an event to Notification with the attributes its data carries, the same by whichever subscription it came', async () => {
    const { w, adapter } = filtered()
    w.side = side(false, { service: { equals: 'billing' } }, { region: { equals: 'eu' } })
    await adapter.look(T, 'start')
    const data = dataOf('{"id":7,"service":"billing","region":"eu","n":"3","other":"x"}')
    const came = { ...event('evt-9'), data }
    for (const args of ['{"service":"billing"}', '{"region":"eu"}'])
      expect(await adapter.consumer.deliver(subscription([ME], args), [came])).toBe('accepted')
    const sent = {
      tenant: T,
      source: SOURCE,
      eventId: 'evt-9',
      type: 'incident.created',
      subject: null,
      at: '2026-12-01T00:00:05.000Z',
      title: 'live：incident.created',
      body: '{"id":7,"service":"billing","region":"eu","n":"3","other":"x"}',
      locator: { kind: 'extension', ref: 'mcp:live' },
      named: [],
      attributes: { service: 'billing', region: 'eu' },
    }
    expect(w.sent).toEqual([sent, sent])
    expect(await adapter.consumer.deliver(subscription([ME], '{"service":"x"}'), [came])).toBe(
      'accepted',
    )
    expect(w.sent).toHaveLength(2)
  })

  it('a subscription with arguments that is not coming stands as 信源断了 of its kind', async () => {
    const { w, adapter } = filtered()
    w.side = side(false, { service: { in: ['billing', 'search'] } })
    await adapter.look(T, 'start')
    Object.assign(w.rows.get('incident.created {"service":"search"}')!, { state: 'waiting' })
    await adapter.look(T, 'quiet')
    expect(adapter.troubles(T)).toEqual([
      {
        id: `${SOURCE}/incident.created/omne.source-down`,
        source: SOURCE,
        type: 'omne.source-down',
        subject: 'incident.created',
        title: 'live 的「incident.created」断了：在等连接',
        locator: { kind: 'extension', ref: 'mcp:live' },
        since: '2026-12-01T00:00:00.000Z',
      },
    ])
  })
})

describe('a tenant whose work another process does', () => {
  const theirs = (w: ReturnType<typeof world>['w']) =>
    w.rows.set('incident.created', {
      args: { kind: 'object', entries: [] },
      state: 'receiving',
      reason: null,
      subscribers: new Set([ME]),
    })

  it('has its sources placed here and nothing else: no subscription is listed, made or given back, nothing is known of what is wrong, and an event handed here is not taken', async () => {
    const { w, adapter } = world()
    w.mine = false
    w.wanted = [INCIDENT]
    theirs(w)
    await adapter.look(T, 'start')
    await adapter.look(T, 'quiet')
    await adapter.look(T, 'endpoint')
    expect(w.did).toEqual([`place ${SOURCE}`])
    expect(w.listed).toBe(0)
    expect(w.timers).toEqual([])
    expect(adapter.troubles(T)).toBeNull()
    expect(await adapter.consumer.deliver(subscription([ME]), [event('e1')])).toBe('not-now')
    expect(w.sent).toEqual([])
  })

  it('is looked at as at a start once its work is this process’s, and is let go of when it no longer is', async () => {
    const { w, adapter } = world()
    w.mine = false
    w.wanted = [INCIDENT]
    theirs(w)
    await adapter.look(T, 'start')
    w.mine = true
    await adapter.look(T, 'elsewhere')
    expect(w.did).toEqual([`place ${SOURCE}`, 'subscribe incident.created'])
    expect(adapter.troubles(T)).toEqual([])
    expect(await adapter.consumer.deliver(subscription([ME]), [event('e1')])).toBe('accepted')

    w.mine = false
    await adapter.look(T, 'quiet')
    expect(adapter.troubles(T)).toBeNull()
    expect(await adapter.consumer.deliver(subscription([ME]), [event('e2')])).toBe('not-now')
    expect(w.did).toEqual([`place ${SOURCE}`, 'subscribe incident.created'])
  })
})

describe('what a look goes by', () => {
  const left = (w: ReturnType<typeof world>['w']) =>
    w.rows.set('incident.created', {
      args: { kind: 'object', entries: [] },
      state: 'receiving',
      reason: null,
      subscribers: new Set([ME]),
    })

  it('a tenant unit that cannot be asked is not taken as this process’s: its sources are placed and nothing is listed or subscribed', async () => {
    const { w, adapter } = world()
    w.unitThere = false
    w.wanted = [INCIDENT]
    await adapter.look(T, 'start')
    expect([w.did, w.listed]).toEqual([[`place ${SOURCE}`], 0])
  })

  it('a quiet look of a tenant it knows asks the demand for the kinds of the source and does not read the endpoints again', async () => {
    const { w, adapter } = world()
    await adapter.look(T, 'start')
    await adapter.look(T, 'quiet')
    expect([w.reads, w.asked]).toEqual([1, [INCIDENT]])
  })

  it('a look because of a commit elsewhere is not hidden by a quiet one asked at the same time', async () => {
    const { w, adapter } = world()
    await adapter.look(T, 'start')
    w.types = [...TYPES, kind('incident.closed')]
    const first = adapter.look(T, 'quiet')
    void adapter.look(T, 'elsewhere')
    await adapter.look(T, 'quiet')
    await first
    expect(w.did.slice(-2)).toEqual([`withdraw ${SOURCE}`, `place ${SOURCE}`])
  })

  it('a start asked while a quiet look waits is not hidden: what a run before left is given back', async () => {
    const { w, adapter } = world()
    await adapter.look(T, 'start')
    left(w)
    const first = adapter.look(T, 'quiet')
    void adapter.look(T, 'quiet')
    await adapter.look(T, 'start')
    await first
    expect(w.did).toEqual([
      `place ${SOURCE}`,
      'unsubscribe incident.created',
      'unsubscribe incident.created',
    ])
  })

  it('an endpoint that went away while the tenant committed elsewhere makes it a look of changed endpoints: a subscription the peer ended is asked for again', async () => {
    const { w, adapter } = world()
    w.endpoints = [REF, OTHER]
    w.wanted = [INCIDENT]
    await adapter.look(T, 'start')
    Object.assign(w.rows.get('incident.created')!, { state: 'terminated', reason: 'refused' })
    w.clock += 120_000
    w.endpoints = [REF]
    await adapter.look(T, 'elsewhere')
    expect(w.did.slice(-3)).toEqual([
      `withdraw ${sourceNameOf(OTHER)}`,
      'unsubscribe incident.created',
      'subscribe incident.created',
    ])
  })

  it('looks again at the earliest moment the demand of any of the sources changes', async () => {
    const EARLY = '2026-12-02T00:00:00.000Z'
    const LATE = '2026-12-03T00:00:00.000Z'
    for (const [first, second] of [
      [EARLY, LATE],
      [LATE, EARLY],
    ] as const) {
      const { w, adapter } = world()
      w.endpoints = [REF, OTHER]
      w.changesBy.set(SOURCE, first).set(sourceNameOf(OTHER), second)
      await adapter.look(T, 'start')
      expect(w.timers.map(each => each.moment)).toEqual([EARLY])
    }
  })
})

describe('a look because the tenant committed somewhere', () => {
  it('reads the endpoints again and follows the demand, and argues with no verdict of the peer while the source is as it was', async () => {
    const { w, adapter } = world()
    w.wanted = [INCIDENT]
    await adapter.look(T, 'start')
    Object.assign(w.rows.get('incident.created')!, { state: 'terminated', reason: 'refused' })
    w.clock += 120_000
    await adapter.look(T, 'elsewhere')
    expect(w.did.filter(each => each.startsWith('subscribe'))).toHaveLength(1)

    w.types = [...TYPES, kind('incident.closed')]
    await adapter.look(T, 'elsewhere')
    expect(w.did.slice(-4)).toEqual([
      `withdraw ${SOURCE}`,
      `place ${SOURCE}`,
      'unsubscribe incident.created',
      'subscribe incident.created',
    ])

    w.wanted = []
    await adapter.look(T, 'elsewhere')
    expect(w.did.at(-1)).toBe('unsubscribe incident.created')
  })

  it('does not hide a look asked for a stronger reason at the same time', async () => {
    const { w, adapter } = world()
    w.wanted = [INCIDENT]
    await adapter.look(T, 'start')
    Object.assign(w.rows.get('incident.created')!, { state: 'terminated', reason: 'refused' })
    w.clock += 120_000
    const first = adapter.look(T, 'quiet')
    void adapter.look(T, 'endpoint')
    await adapter.look(T, 'elsewhere')
    await first
    expect(w.did.slice(-2)).toEqual(['unsubscribe incident.created', 'subscribe incident.created'])
  })
})
