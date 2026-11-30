import { describe, expect, it } from 'vitest'
import {
  createDelivery,
  createStrategyRegistry,
  createSubscriptions,
} from '@omne-harness/notification'
import {
  eventTypeNameSchema,
  tieredDefaults,
  tieredKind,
  TIERED_KIND,
  type RecipientRef,
  type TenantId,
  type TieredParams,
  type WakeCeiling,
} from '@omne-harness/notification-contract'
import { fakeChannel } from '@omne-harness/notification/testing'
import { declared, defaults, MINUTE, request, world } from './world.ts'

const AGENT: RecipientRef = { kind: 'agent', ref: 'a1' }
const PERSON: RecipientRef = { kind: 'person' }
const weakType = eventTypeNameSchema.parse('noted')
const HOUR = 60 * MINUTE
const HOURLY: WakeCeiling = { windowMs: HOUR, max: 1 }

function ceiled(ceiling: WakeCeiling | null) {
  const w = world(
    declared({ defaults: { person: 'off', agent: 'strong' } }),
    declared({ name: weakType, defaults: { person: 'off', agent: 'weak' } }),
  )
  const strategies = createStrategyRegistry()
  strategies.register(TIERED_KIND, tieredKind)
  const delivery = createDelivery({
    ...w,
    defaults,
    config: {
      listLimit: 10,
      retry: { maxAttempts: 3, backoffMs: [MINUTE] },
      deliverTimeoutMs: 20,
      defaultBeatMinutes: 30,
    },
    strategies,
  })
  const changes: TenantId[] = []
  const subscriptions = createSubscriptions({
    ...w,
    defaults,
    beatRange: { min: 5, max: 1440 },
    strategies,
    defaultBeatMinutes: 30,
    changed: tenant => changes.push(tenant),
  })
  const set =
    ceiling === null
      ? Promise.resolve()
      : w.store.setCeiling(w.ctx.tenant, { recipient: AGENT, ceiling })
  w.clock.set('2026-11-18T06:01:00.000Z')
  const advance = () => set.then(() => delivery.advance(w.ctx.tenant))
  const at = (instant: string) => (w.clock.set(instant), advance())
  const send = (eventId: string, weak = false) =>
    w.sending.send(w.ctx, request(eventId, { named: [AGENT], ...(weak ? { type: weakType } : {}) }))
  const units = () =>
    w.session.deliveries.map(each => [
      each.unit.kind,
      each.unit.members.map(member => member.eventId),
    ])
  return { ...w, subscriptions, changes, advance, at, send, units, set }
}

describe('an agent recipient with a wake ceiling of one an hour', () => {
  it('forms the first strong one at once, holds the next two, and forms them together at the next allowed wake', async () => {
    const w = ceiled(HOURLY)
    await w.send('s1')
    await w.advance()
    expect(w.units()).toEqual([['strong', ['s1']]])
    await w.at('2026-11-18T06:04:00.000Z')
    await w.send('s2')
    await w.advance()
    await w.at('2026-11-18T06:07:00.000Z')
    await w.send('s3')
    await w.advance()
    await w.at('2026-11-18T07:00:59.000Z')
    expect(w.units()).toEqual([['strong', ['s1']]])
    expect(w.hints.wakes.map(wake => wake.at)).toContain('2026-11-18T07:01:00.000Z')
    await w.at('2026-11-18T07:01:00.000Z')
    // s1 is unresolved and its own bound has run out too, so it comes along.
    expect(w.units()).toHaveLength(2)
    expect(w.units()[1]?.[1]).toEqual(expect.arrayContaining(['s2', 's3']))
    await w.send('s4')
    for (const instant of ['2026-11-18T07:05:00.000Z', '2026-11-18T08:00:59.000Z'])
      await w.at(instant)
    expect(w.units()).toHaveLength(2)
  })

  it('keeps the ceiling when the kind the agent chose fails: the default it falls back to is asked under it', async () => {
    const w = ceiled(HOURLY)
    const chosen = { kind: 'gone.kind', params: {} }
    await w.store.setStrategy(w.ctx.tenant, {
      recipient: AGENT,
      chosen,
      at: '1970-01-01T00:00:00.000Z' as never,
    })
    await w.send('s1')
    await w.advance()
    await w.at('2026-11-18T06:04:00.000Z')
    await w.send('s2')
    await w.advance()
    await w.at('2026-11-18T06:30:00.000Z')
    expect(w.units()).toEqual([['strong', ['s1']]])
  })

  it('forms one unit of everything due when strong and weak meet at the allowed wake, and does not take the carried strong one for new', async () => {
    const w = ceiled(HOURLY)
    await w.send('s1')
    await w.advance()
    await w.at('2026-11-18T06:02:00.000Z')
    await w.send('w1', true)
    await w.at('2026-11-18T06:03:00.000Z')
    await w.send('s2')
    await w.advance()
    await w.at('2026-11-18T06:30:00.000Z')
    expect(w.units()).toEqual([['strong', ['s1']]])
    await w.at('2026-11-18T07:01:00.000Z')
    const wake = w.session.deliveries[1]!.unit
    expect(wake.kind).toBe('beat')
    expect(wake.id).toContain('wake@')
    expect(wake.members.map(member => member.eventId)).toEqual(expect.arrayContaining(['s2', 'w1']))
    expect(w.units()).toHaveLength(2)
    for (const instant of ['2026-11-18T07:30:00.000Z', '2026-11-18T08:01:00.000Z'])
      await w.at(instant)
    const strongs = w.units().filter(([kind]) => kind === 'strong')
    expect(strongs).toEqual([['strong', ['s1']]])
  })
})

describe('an agent recipient with two places and a ceiling of two an hour', () => {
  it('counts the units of one pass as one wake', async () => {
    const w = ceiled({ windowMs: HOUR, max: 2 })
    const mail = fakeChannel('mail')
    w.channels.register(mail)
    const place = { recipient: AGENT, channel: 'mail', address: 'a@x', minLevel: 'strong' } as const
    expect(await w.destinations.add(w.ctx, place)).toMatchObject({ kind: 'done' })
    await w.send('s1')
    await w.advance()
    expect([w.units(), mail.deliveries.length]).toEqual([[['strong', ['s1']]], 1])
    await w.at('2026-11-18T06:12:00.000Z')
    await w.send('s2')
    await w.advance()
    expect(w.units()).toEqual([
      ['strong', ['s1']],
      ['strong', ['s2']],
    ])
  })
})

describe('an agent recipient without a ceiling', () => {
  it('gets each strong one at once, kept apart only by the minimum interval of its place', async () => {
    const w = ceiled(null)
    await w.send('s1')
    await w.advance()
    await w.at('2026-11-18T06:04:00.000Z')
    await w.send('s2')
    await w.advance()
    expect(w.units()).toEqual([['strong', ['s1']]])
    await w.at('2026-11-18T06:11:00.000Z')
    expect(w.units()).toEqual([
      ['strong', ['s1']],
      ['strong', ['s2']],
    ])
    await w.send('s3')
    await w.at('2026-11-18T06:21:00.000Z')
    expect(w.units()).toHaveLength(3)
  })
})

describe('the default strategy under a ceiling', () => {
  it('stretches the reminder bound of the beat batch to the window', async () => {
    const w = ceiled({ windowMs: 2 * HOUR, max: 4 })
    await w.set
    const read = await w.subscriptions.strategy(w.ctx, AGENT)
    if (read.kind !== 'done') throw new Error(read.kind)
    const params = read.value.effective.params as TieredParams
    expect(params.batches[0]?.boundMs).toBe(2 * HOUR)
    expect(read.value.ceiling).toEqual({ windowMs: 2 * HOUR, max: 4 })
  })
})

const hourBeat = (strong: TieredParams['strong']): TieredParams => ({
  ...tieredDefaults(60),
  strong,
})

describe('setting a ceiling', () => {
  it('refuses a person, a malformed ceiling and a malformed recipient as an invalid request', async () => {
    const w = ceiled(null)
    for (const [recipient, ceiling] of [
      [PERSON, HOURLY],
      [AGENT, { windowMs: 59_000, max: 1 }],
      [AGENT, { windowMs: HOUR, max: 65 }],
      [{ kind: 'nobody' }, HOURLY],
    ] as const)
      expect(await w.subscriptions.setCeiling(w.ctx, recipient as RecipientRef, ceiling)).toEqual({
        kind: 'refused',
        reason: 'invalid-request',
      })
    expect(w.changes).toEqual([])
  })

  it('lets only the owner set one, and asks the authority to configure attention', async () => {
    const w = ceiled(null)
    expect(await w.subscriptions.setCeiling(w.as('a1'), AGENT, HOURLY)).toEqual({
      kind: 'refused',
      reason: 'not-permitted',
    })
    w.authority.answer((_, action) =>
      action.kind === 'configure-attention' ? 'denied' : 'allowed',
    )
    expect(await w.subscriptions.setCeiling(w.ctx, AGENT, HOURLY)).toEqual({
      kind: 'refused',
      reason: 'not-permitted',
    })
    expect(w.changes).toEqual([])
  })

  it('refuses a window longer than the bound of a batch of the chosen strategy, and writes nothing', async () => {
    const w = ceiled(null)
    const chosen = { kind: TIERED_KIND, params: tieredDefaults(30) }
    await w.subscriptions.setStrategy(w.ctx, AGENT, chosen)
    const before = w.store.commits()
    expect(await w.subscriptions.setCeiling(w.ctx, AGENT, HOURLY)).toEqual({
      kind: 'refused',
      reason: { kind: 'bound-shorter', batch: 'beat' },
    })
    expect(w.store.commits()).toBe(before)
  })

  it('recalls the same ceiling, and commits a new one, telling the change once', async () => {
    const w = ceiled(null)
    const first = await w.subscriptions.setCeiling(w.ctx, AGENT, HOURLY)
    expect(first).toMatchObject({ kind: 'done', recalled: false, value: { ceiling: HOURLY } })
    expect(w.changes).toEqual([w.ctx.tenant])
    const again = await w.subscriptions.setCeiling(w.ctx, AGENT, { ...HOURLY })
    expect(again).toMatchObject({ kind: 'done', recalled: true, value: { ceiling: HOURLY } })
    expect(w.changes).toHaveLength(1)
    const off = await w.subscriptions.setCeiling(w.ctx, AGENT, null)
    expect(off).toMatchObject({ kind: 'done', recalled: false, value: { ceiling: null } })
    expect(await w.subscriptions.strategy(w.ctx, AGENT)).toMatchObject({
      value: { ceiling: null },
    })
  })
})

describe('an agent setting its own strategy under a ceiling', () => {
  it('is refused strong-at-once with the ceiling named, and may take strong into an hourly beat', async () => {
    const w = ceiled(HOURLY)
    await w.set
    const now = { kind: TIERED_KIND, params: hourBeat({ kind: 'now' }) }
    expect(await w.subscriptions.setStrategy(w.as('a1'), AGENT, now)).toEqual({
      kind: 'refused',
      reason: { kind: 'over-ceiling', ceiling: HOURLY },
    })
    const batched = { kind: TIERED_KIND, params: hourBeat({ kind: 'batch', batch: 'beat' }) }
    expect(await w.subscriptions.setStrategy(w.as('a1'), AGENT, batched)).toMatchObject({
      kind: 'done',
      recalled: false,
    })
  })

  it('does not hold the owner to the ceiling', async () => {
    const w = ceiled(HOURLY)
    await w.set
    const now = { kind: TIERED_KIND, params: hourBeat({ kind: 'now' }) }
    expect(await w.subscriptions.setStrategy(w.ctx, AGENT, now)).toMatchObject({
      kind: 'done',
      recalled: false,
    })
  })
})
