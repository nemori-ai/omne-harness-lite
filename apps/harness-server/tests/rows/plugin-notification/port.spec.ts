import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import {
  declare,
  empty,
  install,
  type Contract,
  type Entry,
  type Registry,
} from '@omne-harness/dynamis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import type { CallContext, NotificationSending } from '@omne-harness/notification-contract'
import { describe, expect, it } from 'vitest'
import {
  NOTIFICATIONS_PORT,
  notificationsPort,
  notificationsPortDeps,
  notificationsPortEntry,
  type NotificationsPortDeps,
} from '../../../src/rows/plugin-notification/port.ts'

const CALLER = { principal: 'alice-login', tenant: 'tenant-a', plugin: 'courier' }
const event = (source: unknown) => ({
  identity: { tenant: 'tenant-a', source, eventId: 'e-1' },
  event: { type: 'arrived', subject: null, at: '2026-11-28T00:00:00.000Z' },
})

type Sent = readonly [CallContext, unknown]
function sendingThat(answer: Awaited<ReturnType<NotificationSending['send']>>) {
  const sent: Sent[] = []
  const sending = {
    send: async (context: CallContext, input: unknown) => {
      sent.push([context, input])
      return answer
    },
  } as unknown as NotificationSending
  return { sent, sending }
}

function portWith(
  over: Partial<NotificationsPortDeps>,
  sending = sendingThat({ kind: 'done', recalled: false, value: {} as never }),
) {
  const asked: string[] = []
  const deps: NotificationsPortDeps = {
    sending: () => sending.sending,
    declaredBy: (tenant, source, plugin) => {
      asked.push(`${tenant} ${source} ${plugin}`)
      return source === 'courier.parcels'
    },
    ...over,
  }
  const port = notificationsPort(deps)(CALLER) as { send(input: unknown): Promise<unknown> }
  return { send: port.send, sent: sending.sent, asked }
}

describe('the notifications port: who a send acts as', () => {
  it('a source the plugin declared is sent as that source itself, for the caller and its tenant', async () => {
    const { send, sent, asked } = portWith({})
    expect(await send(event('courier.parcels'))).toEqual({
      outcome: 'done',
      value: { recalled: false },
    })
    expect(asked).toEqual(['tenant-a courier.parcels courier'])
    expect(sent.map(([context]) => context)).toEqual([
      {
        tenant: 'tenant-a',
        subject: 'alice-login',
        actor: { kind: 'system', source: 'courier.parcels' },
      },
    ])
    expect(sent[0]?.[1]).toEqual(event('courier.parcels'))
  })

  it('a source it did not declare (another plugin, the deployment, none) is sent as the owner', async () => {
    const { send, sent } = portWith({})
    for (const source of ['other.parcels', 'owner.posts', 'extensions.changes'])
      await send(event(source))
    expect(sent.map(([context]) => context.actor)).toEqual([
      { kind: 'owner' },
      { kind: 'owner' },
      { kind: 'owner' },
    ])
  })

  it('an input with no source name is sent as the owner without asking whose it is; Notification judges it', async () => {
    const { send, sent, asked } = portWith({})
    for (const input of [null, 7, {}, { identity: null }, event('Not A Source'), event(3)])
      await send(input)
    expect(sent.map(([context]) => context.actor.kind)).toEqual(Array(6).fill('owner'))
    expect(sent.map(([, input]) => input)).toEqual([
      null,
      7,
      {},
      { identity: null },
      event('Not A Source'),
      event(3),
    ])
    expect(asked).toEqual([])
  })

  it('fills caller.tenant into identity.tenant when omitted, and keeps an explicit identity.tenant untouched', async () => {
    const { send, sent } = portWith({})
    await send({
      identity: { source: 'courier.parcels', eventId: 'e-omit' },
      event: { type: 'arrived', subject: null, at: '2026-11-28T00:00:00.000Z' },
    })
    await send({
      identity: { tenant: 'tenant-other', source: 'courier.parcels', eventId: 'e-explicit' },
      event: { type: 'arrived', subject: null, at: '2026-11-28T00:00:00.000Z' },
    })
    expect((sent[0]?.[1] as { identity?: { tenant?: string } } | undefined)?.identity?.tenant).toBe(
      'tenant-a',
    )
    expect((sent[1]?.[1] as { identity?: { tenant?: string } } | undefined)?.identity?.tenant).toBe(
      'tenant-other',
    )
  })
})

describe('the notifications port: its answers', () => {
  it('answers what Notification answers', async () => {
    const cases = [
      [
        { kind: 'done', recalled: true, value: {} },
        { outcome: 'done', value: { recalled: true } },
      ],
      [
        { kind: 'refused', reason: 'not-permitted' },
        { outcome: 'refused', reason: 'not-permitted' },
      ],
      [{ kind: 'unknown' }, { outcome: 'unknown' }],
      [
        { kind: 'basis-unavailable' },
        { outcome: 'unavailable', reason: 'notification cannot answer now' },
      ],
    ] as const
    for (const [answer, expected] of cases)
      expect(
        await portWith({}, sendingThat(answer as never)).send(event('courier.parcels')),
      ).toEqual(expected)
  })

  it('without Notification, or for a tenant text that is no tenant, it is unavailable and sends nothing', async () => {
    const absent = portWith({ sending: () => undefined })
    expect(await absent.send(event('courier.parcels'))).toEqual({
      outcome: 'unavailable',
      reason: 'notification is not there now',
    })
    const sending = sendingThat({ kind: 'unknown' })
    const port = notificationsPort({ sending: () => sending.sending, declaredBy: () => true })
    const made = port({ ...CALLER, tenant: '' }) as { send(input: unknown): Promise<unknown> }
    expect(await made.send(event('courier.parcels'))).toMatchObject({ outcome: 'unavailable' })
    expect(sending.sent).toEqual([])
  })

  it('is the item notifications on plugin.ports and says which sources it sends as', () => {
    const entry = notificationsPortEntry({ get: () => undefined } as unknown as Context)
    expect([entry.point, entry.key, Object.keys(entry.item.methods)]).toEqual([
      'plugin.ports',
      NOTIFICATIONS_PORT,
      ['send'],
    ])
    expect(JSON.stringify(entry.item.methods.send.takes)).toContain(
      'this plugin declares on notification.sources',
    )
  })
})

const SOURCES: Contract = {
  name: 'notification.sources',
  title: 'sources',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the source',
  gives: 'nothing',
  item: {
    kind: 'pure',
    fields: { name: 'string', label: 'string', types: 'array' },
    shape: { kind: 'json' },
  },
  trial: 'Put one, then read the point: it is there.',
  example: '{"point":"<point>","key":"<key>","data":{}}',
  resolve: 'conflict',
  binding: 'run',
  onError: 'none',
  version: 1,
  revision: 1,
  keys: 'public',
  conformance: null,
  summary: 'sources',
}

const source = (key: string, scope: readonly string[], lock = false): Entry => ({
  point: 'notification.sources',
  key,
  id: '',
  scope,
  rank: 0,
  digest: `${key}@${scope.join('/')}`,
  item: { name: key, label: key, types: [] },
  ...(lock && { lock: true }),
})

function registryWith(...placed: readonly (readonly [string, Entry])[]): Registry {
  let registry = empty
  const all: (readonly [string, Entry])[] = [['host', declare(SOURCES)], ...placed]
  for (const [fiber, entry] of all) {
    const outcome = install(registry, { fiber, generation: 1 }, [entry])
    if (outcome.kind !== 'installed') throw new Error(outcome.detail)
    registry = outcome.registry
  }
  return registry
}

const declaredBy = (registry: Registry | undefined) =>
  notificationsPortDeps({
    get: (key: string) =>
      key === dynamisKey && registry ? { registry: () => registry } : undefined,
  } as unknown as Context).declaredBy

describe('the notifications port: which plugin declared a source, read on the registry of now', () => {
  const a = scopeOfLayer('tenant', 'tenant-a')
  const b = scopeOfLayer('tenant', 'tenant-b')
  const registry = registryWith(
    ['plugin:courier', source('courier.parcels', a)],
    ['plugin:other', source('other.parcels', a)],
    ['plugin:courier~2', source('courier.only-b', b)],
    ['notification-local', source('owner.posts', [], true)],
    ['plugin:courier~3', source('owner.posts', a)],
  )

  it('is the plugin whose fiber put the one item this tenant reads', () => {
    const asks = [
      ['tenant-a', 'courier.parcels', 'courier', true],
      ['tenant-a', 'courier.parcels', 'other', false],
      ['tenant-a', 'other.parcels', 'courier', false],
      ['tenant-a', 'courier.only-b', 'courier', false],
      ['tenant-b', 'courier.parcels', 'courier', false],
      ['tenant-a', 'owner.posts', 'courier', false],
      ['tenant-a', 'courier.none', 'courier', false],
    ] as const
    const ask = declaredBy(registry)
    expect(asks.map(([tenant, name, plugin]) => ask(tenant, name, plugin))).toEqual(
      asks.map(each => each[3]),
    )
  })

  it('two items under one key are no source of anyone; no registry is no source either', () => {
    const twice = registryWith(
      ['plugin:courier', source('courier.parcels', scopeOfLayer('tenant', 'tenant-a'))],
      [
        'plugin:twin',
        { ...source('courier.parcels', scopeOfLayer('tenant', 'tenant-a')), digest: 'x' },
      ],
    )
    expect(declaredBy(twice)('tenant-a', 'courier.parcels', 'courier')).toBe(false)
    expect(declaredBy(undefined)('tenant-a', 'courier.parcels', 'courier')).toBe(false)
  })
})
