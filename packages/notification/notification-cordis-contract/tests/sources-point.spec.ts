import { Context, type Fiber } from '@deepseek-ai/cordis'
import { CATALOG, list, lockOver, standingOf, type Contract } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  PULL_TROUBLES_KEY,
  SOURCE_DOWN_TYPE,
  tenantIdSchema,
  type ChannelContribution,
  type SourceDeclaration,
} from '@omne-harness/notification-contract'
import {
  channelsOn,
  NOTIFICATION_CHANNELS_POINT,
  NOTIFICATION_SOURCES_POINT,
  NotificationChannelsService,
  notificationChannelsKey,
  NotificationSourcesService,
  notificationSourcesKey,
  sourcesOn,
} from '@omne-harness/notification-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'

const T1 = tenantIdSchema.parse('tenant-1')
const T2 = tenantIdSchema.parse('tenant-2')
const scopeOf = (tenant: string) => ['tenant', tenant]

class Sources extends NotificationSourcesService {
  readonly lookup = (name: SourceDeclaration['name'], tenant: typeof T1) =>
    sourcesOn(this.tree, scopeOf).lookup(name, tenant)
  registerFor(): () => void {
    throw new Error('this point is put on for the deployment only here')
  }
}

class Channels extends NotificationChannelsService {
  readonly lookup = (name: ChannelContribution['name'], tenant: typeof T1) =>
    channelsOn(this.tree, scopeOf).lookup(name, tenant)
  readonly placeChanged = () => {}
}

const SOURCE_DOWN = {
  name: SOURCE_DOWN_TYPE,
  label: '信源断了',
  description: '这个来源的拉取连续失败到了上限，它的新事件进不来。再拉到一次，这一条就没了。',
  kind: { kind: 'standing', binding: PULL_TROUBLES_KEY },
  subject: { presence: 'none', hint: '' },
  subscribable: ['person', 'agent'],
  nameable: [],
  defaults: { person: 'strong', agent: 'off' },
  external: false,
}

const source = (name: string, label = name): SourceDeclaration =>
  ({ name, label, types: [] }) as unknown as SourceDeclaration

const channel = (name: string, deliver: ChannelContribution['deliver']): ChannelContribution =>
  ({
    name,
    label: name,
    address: { hint: 'an address', accepts: () => true },
    leavesSystem: false,
    defaultMinIntervalMs: 0,
    deliver,
  }) as unknown as ChannelContribution

async function world() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(Sources)
  await root.plugin(Channels)
  const registering = (name: string, declared: SourceDeclaration): Fiber =>
    root.plugin({
      name,
      inject: [notificationSourcesKey],
      apply(ctx: Context) {
        ;(ctx.get(notificationSourcesKey) as Sources).register(declared)
      },
    })
  /** What the loader of a tenant's plugin puts: an item in the scope of that tenant. */
  const tenantPuts = (name: string, point: string, key: string, item: object, tenant: string) =>
    root.plugin({
      name,
      inject: ['dynamis'],
      apply(ctx: Context) {
        ctx.dynamis.put(by => [
          {
            point,
            key,
            id: '',
            scope: scopeOf(tenant),
            rank: 0,
            digest: `${key}@${by.fiber}`,
            item,
          },
        ])
      },
    })
  return { root, registering, tenantPuts, sources: sourcesOn(root.dynamis, scopeOf) }
}

function keysOn(root: Context): string[] {
  const read = list(root.dynamis.registry(), NOTIFICATION_SOURCES_POINT, null, [])
  if (read.kind !== 'read') throw new Error(`the sources point is ${read.kind}`)
  return read.items.map(({ entry }) => entry.key).sort()
}

describe('the point notification.sources', () => {
  it('is declared by the service with public keys, open, its item the declaration of a source', async () => {
    const { root } = await world()
    const declared = list<Contract>(root.dynamis.registry(), CATALOG, null, [])
    if (declared.kind !== 'read') throw new Error('the catalog is not read')
    const point = declared.items.find(({ entry }) => entry.key === NOTIFICATION_SOURCES_POINT)
    expect(point?.entry.item).toMatchObject({ tree: 'server', keys: 'public', revision: 4 })
    expect(point?.entry.item).not.toHaveProperty('scopes')
    expect(point?.entry.item.item).toEqual({
      kind: 'effect',
      fields: { name: 'string', label: 'string', types: 'array' },
      shape: expect.objectContaining({ kind: 'object' }),
    })
    expect(point?.entry.item.trial, 'an author reads how to try one').toMatch(/\S/u)
    expect(point?.entry.item.caller).toEqual({ argument: 0, field: 'principal' })
    expect(keysOn(root)).toEqual([])
  })

  it('a source registered is the whole declaration on the point, for as long as its registrant is there', async () => {
    const { root, registering, sources } = await world()
    const calendar = registering('calendar-row', source('calendar.events'))
    await registering('posts-row', source('owner.posts')).await()
    await calendar.await()
    expect(keysOn(root)).toEqual(['calendar.events', 'owner.posts'])
    expect(sources.lookup(source('owner.posts').name, T1)).toEqual({
      kind: 'registered',
      declaration: source('owner.posts'),
    })
    await calendar.dispose()
    expect(keysOn(root)).toEqual(['owner.posts'])
  })

  it('refuses a declaration that is not a source: the registrant fails and nothing is put', async () => {
    const { root, registering } = await world()
    const bad = registering('bad', source('Not A Name'))
    await expect(bad.await()).rejects.toThrow(/invalid source name/)
    expect(keysOn(root)).toEqual([])
  })

  it('a source a tenant put is there for that tenant only; one of the deployment is locked against it', async () => {
    const { root, registering, tenantPuts, sources } = await world()
    await registering('posts-row', source('owner.posts')).await()
    await tenantPuts(
      'plugin notes',
      NOTIFICATION_SOURCES_POINT,
      'notes.saved',
      source('notes.saved'),
      T1,
    ).await()
    expect(sources.lookup(source('notes.saved').name, T1)).toMatchObject({ kind: 'registered' })
    expect(sources.lookup(source('notes.saved').name, T2)).toEqual({ kind: 'absent' })
    expect(
      sources.list(T2).map(each => each.kind === 'registered' && each.declaration.name),
    ).toEqual(['owner.posts'])
    const scope = scopeOf(T1)
    expect(
      lockOver(root.dynamis.registry(), NOTIFICATION_SOURCES_POINT, 'owner.posts', '', scope),
    ).toMatchObject({ fiber: 'posts-row' })
  })

  it('two sources of one name in a tenant answer unreadable to it and to no one else; withdrawing one, the other stands', async () => {
    const { tenantPuts, sources } = await world()
    const first = tenantPuts(
      'one',
      NOTIFICATION_SOURCES_POINT,
      'notes.saved',
      source('notes.saved', 'one'),
      T1,
    )
    await first.await()
    await tenantPuts(
      'two',
      NOTIFICATION_SOURCES_POINT,
      'notes.saved',
      source('notes.saved', 'two'),
      T1,
    ).await()
    const name = source('notes.saved').name
    expect(sources.lookup(name, T1)).toEqual({ kind: 'unreadable' })
    expect(sources.list(T1)).toEqual([])
    expect(sources.lookup(name, T2)).toEqual({ kind: 'absent' })
    await first.dispose()
    expect(sources.lookup(name, T1)).toEqual({
      kind: 'registered',
      declaration: source('notes.saved', 'two'),
    })
  })

  it('a source a tenant put that does not hold, or is under another name, is not there for it; the others stand', async () => {
    const { registering, tenantPuts, sources } = await world()
    await registering('posts-row', source('owner.posts')).await()
    const typed = { ...source('notes.due'), types: [{ name: 'due', label: 'Due' }] }
    await tenantPuts('typed', NOTIFICATION_SOURCES_POINT, 'notes.due', typed, T1).await()
    await tenantPuts(
      'moved',
      NOTIFICATION_SOURCES_POINT,
      'notes.moved',
      source('notes.other'),
      T1,
    ).await()
    await tenantPuts(
      'fine',
      NOTIFICATION_SOURCES_POINT,
      'notes.fine',
      source('notes.fine'),
      T1,
    ).await()
    expect(sources.lookup(source('notes.due').name, T1)).toEqual({ kind: 'absent' })
    expect(sources.lookup(source('notes.moved').name, T1)).toEqual({ kind: 'absent' })
    expect(
      sources.list(T1).map(each => each.kind === 'registered' && each.declaration.name),
    ).toEqual(['notes.fine', 'owner.posts'])
  })
})

const pull = async () => ({ events: [], cursor: null })

describe('a source that pulls, as the point reads it', () => {
  it("a tenant's source with a pull is read, and listed, with the standing type 信源断了 of the host", async () => {
    const { tenantPuts, sources } = await world()
    const due = {
      name: 'due',
      label: 'Due',
      description: 'A note is due.',
      kind: { kind: 'event' },
      subject: { presence: 'none', hint: '' },
      subscribable: ['person'],
      nameable: [],
      defaults: { person: 'strong', agent: 'off' },
      external: false,
    }
    const pulling = { name: 'notes.feed', label: 'Feed', types: [due], pull, pullEveryMs: 60_000 }
    await tenantPuts('feed', NOTIFICATION_SOURCES_POINT, 'notes.feed', pulling, T1).await()
    const read = {
      kind: 'registered',
      declaration: { ...pulling, types: [due, SOURCE_DOWN] },
    }
    expect(sources.lookup(source('notes.feed').name, T1)).toEqual(read)
    expect(sources.list(T1)).toEqual([read])
    expect(sources.lookup(source('notes.feed').name, T2)).toEqual({ kind: 'absent' })
  })
})

describe('the point notification.channels', () => {
  it('is declared by the service, open, and its keys are private', async () => {
    const { root } = await world()
    const point = standingOf(root.dynamis.registry(), NOTIFICATION_CHANNELS_POINT, [])
    if (point.kind !== 'declared') throw new Error(point.kind)
    expect(point.contract).toMatchObject({ tree: 'server', keys: 'private' })
    expect(point.contract).not.toHaveProperty('scopes')
  })

  it('withdrawing a channel: absent at once, gone when the delivery in flight has its outcome (INV-NO22)', async () => {
    const { root } = await world()
    const landing: (() => void)[] = []
    const mail = channel(
      'mail',
      () => new Promise(resolve => landing.push(() => resolve({ kind: 'delivered' }))),
    )
    const contributor = root.plugin({
      name: 'mail-row',
      inject: [notificationChannelsKey],
      apply(ctx: Context) {
        ;(ctx.get(notificationChannelsKey) as Channels).register(mail)
      },
    })
    await contributor.await()
    const channels = root.get(notificationChannelsKey) as Channels
    const offered = channels.lookup(mail.name, T1)
    if (offered.kind !== 'registered') throw new Error('the channel is not registered')
    const flight = offered.channel.deliver({} as never)
    let withdrawn = false
    const disposing = contributor.dispose().then(() => void (withdrawn = true))
    await new Promise(resolve => setImmediate(resolve))
    expect(channels.lookup(mail.name, T1)).toEqual({ kind: 'absent' })
    expect(await offered.channel.deliver({} as never)).toMatchObject({
      reason: 'channel-withdrawn',
    })
    expect(withdrawn).toBe(false)
    landing[0]?.()
    expect(await flight).toEqual({ kind: 'delivered' })
    await disposing
    expect(withdrawn).toBe(true)
  })

  it('a channel a tenant put is there for that tenant only', async () => {
    const { root, tenantPuts } = await world()
    const mine = channel('webhook', async () => ({ kind: 'delivered' }) as never)
    await tenantPuts('plugin hook', NOTIFICATION_CHANNELS_POINT, 'webhook', mine, T1).await()
    const channels = channelsOn(root.dynamis, scopeOf)
    expect(channels.lookup(mine.name, T1)).toMatchObject({ kind: 'registered' })
    expect(channels.lookup(mine.name, T2)).toEqual({ kind: 'absent' })
    expect(channels.list(T2)).toEqual([])
  })

  it('a channel a tenant put that does not hold, or is under another name, is not there for it', async () => {
    const { root, tenantPuts } = await world()
    const deliver = async () => ({ kind: 'delivered' }) as never
    const blind = { ...channel('blind', deliver), address: { hint: 'an address' } }
    await tenantPuts('blind', NOTIFICATION_CHANNELS_POINT, 'blind', blind, T1).await()
    await tenantPuts(
      'moved',
      NOTIFICATION_CHANNELS_POINT,
      'moved',
      channel('other', deliver),
      T1,
    ).await()
    await tenantPuts(
      'hook',
      NOTIFICATION_CHANNELS_POINT,
      'hook',
      channel('hook', deliver),
      T1,
    ).await()
    const channels = channelsOn(root.dynamis, scopeOf)
    expect(channels.lookup(blind.name, T1)).toEqual({ kind: 'absent' })
    expect(channels.lookup(channel('moved', deliver).name, T1)).toEqual({ kind: 'absent' })
    expect(channels.list(T1).map(each => each.name)).toEqual(['hook'])
  })
})
