import type {
  EndpointRef,
  EventType,
  SubscriptionState,
  SubscriptionView,
} from '@omne-harness/mcp-contract'
import type { SubscriptionRef } from '@omne-harness/mcp-contract/provider'
import type { Demand, EventTypeName, SourceDeclaration } from '@omne-harness/notification-contract'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import {
  NO_ARGUMENTS,
  createMcpNotificationAdapter,
  type AdapterPorts,
} from '../../../src/rows/mcp-notification/adapter.ts'
import { sourceNameOf, sourceOf } from '../../../src/rows/mcp-notification/sources.ts'
import type { SourceSendAnswer } from '../../../src/rows/notification/source-send.ts'

const T = 't-1'
const ME = 'system/mcp-notification'
const REF = { name: 'live', holding: 'held:1' } as EndpointRef
const SOURCE = sourceNameOf(REF)
const INCIDENT = 'incident.created' as EventTypeName
const kind = (name: string): EventType =>
  ({
    name,
    description: { untrusted: '' },
    delivery: ['push'],
    inputSchema: { kind: 'object', entries: [] },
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
  const sent: unknown[] = []
  const timers: { moment: string; run: () => void }[] = []
  const w = {
    did,
    sent,
    timers,
    clock: Date.parse('2026-12-01T00:00:00.000Z'),
    endpoints: [REF] as readonly EndpointRef[] | 'unknown',
    types: TYPES as readonly EventType[] | 'none' | 'unknown',
    wanted: [] as EventTypeName[],
    changesAt: null as string | null,
    demandThere: true,
    rows: new Map<
      string,
      { state: SubscriptionState; reason: string | null; subscribers: Set<string> }
    >(),
    verdict: 'receiving' as SubscriptionState | 'failed',
    answer: { kind: 'taken', ref: 'x' } as SourceSendAnswer,
    placed: [] as SourceDeclaration[],
  }
  const views = (): SubscriptionView[] =>
    [...w.rows].map(([name, row]) => ({
      name,
      arguments: NO_ARGUMENTS,
      delivery: 'push',
      state: row.state,
      reason: row.reason as never,
      subscribers: row.subscribers.size,
    }))
  const ports: AdapterPorts = {
    endpoints: async () => w.endpoints,
    eventTypes: async () => w.types,
    subscriptions: async () => views(),
    async subscribe(_tenant, _ref, name) {
      did.push(`subscribe ${name}`)
      if (w.verdict === 'failed') return 'failed'
      const row = w.rows.get(name) ?? { state: w.verdict, reason: null, subscribers: new Set() }
      row.subscribers.add(ME)
      w.rows.set(name, row)
      return views().find(each => each.name === name) as SubscriptionView
    },
    async unsubscribe(_tenant, _ref, name) {
      did.push(`unsubscribe ${name}`)
      const row = w.rows.get(name)
      row?.subscribers.delete(ME)
      if (row?.subscribers.size === 0) w.rows.delete(name)
    },
    demand: async (): Promise<Demand | 'unavailable'> =>
      w.demandThere ? { wanted: w.wanted, changesAt: w.changesAt as never } : 'unavailable',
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
    w.verdict = 'receiving'
    w.clock += 1000
    await adapter.look(T, 'quiet')
    expect(adapter.troubles(T)).toEqual([])
    const row = w.rows.get('incident.created')!
    Object.assign(row, { state: 'terminated', reason: 'refused' })
    await adapter.look(T, 'quiet')
    await adapter.look(T, 'endpoint')
    expect(w.did.filter(each => each.startsWith('subscribe'))).toHaveLength(2)
    expect(adapter.troubles(T)).toEqual([
      {
        ...item,
        title: 'live 的「incident.created」断了：对端终止了订阅（refused）',
        since: '2026-12-01T00:00:01.000Z',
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
    w.demandThere = true
    w.changesAt = '2026-12-02T00:00:00.000Z'
    await adapter.look(T, 'quiet')
    expect(adapter.troubles(T)).toEqual([])
    expect(w.timers.map(each => each.moment)).toEqual(['2026-12-02T00:00:00.000Z'])
    w.types = 'unknown'
    await adapter.look(T, 'endpoint')
    expect(w.did.filter(each => each.startsWith('withdraw'))).toEqual([])
    w.types = 'none'
    await adapter.look(T, 'endpoint')
    expect(w.did.at(-1)).toBe(`withdraw ${SOURCE}`)
    adapter.stop()
    await adapter.look(T, 'start')
    expect(w.did.at(-1)).toBe(`withdraw ${SOURCE}`)
  })
})
