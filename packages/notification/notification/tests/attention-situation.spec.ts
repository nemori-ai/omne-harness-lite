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
  type Instant,
  type RecipientRef,
  type TieredParams,
} from '@omne-harness/notification-contract'
import { fakeChannel } from '@omne-harness/notification/testing'
import { declared, defaults, MINUTE, request, world } from './world.ts'

const ZERO = new Date(0).toISOString() as Instant
const PERSON: RecipientRef = { kind: 'person' }
const AGENT: RecipientRef = { kind: 'agent', ref: 'a1' }
const weakType = eventTypeNameSchema.parse('noted')
const DAY = 24 * 60 * MINUTE
const hold = (over: Partial<TieredParams> = {}): TieredParams => ({
  ...tieredDefaults(null),
  holdWhenBusy: true,
  batches: [{ name: 'beat', schedule: { kind: 'none' }, boundMs: 10 * MINUTE }],
  ...over,
})

type Situated = Readonly<{
  recipient: RecipientRef
  params: TieredParams
  zoneOf?: (tenant: string) => Promise<string | null>
  /** Replaces the session channel by one that answers this when asked whether a place is busy. */
  busy?: () => Promise<boolean | 'unknown'>
}>

function situated({ recipient, params, zoneOf, busy }: Situated) {
  const w = world(
    declared({ defaults: { person: 'strong', agent: 'strong' } }),
    declared({ name: weakType, defaults: { person: 'weak', agent: 'weak' } }),
  )
  let session = w.session
  if (busy !== undefined) {
    void w.removeSession()
    session = { ...fakeChannel('session'), busy } as typeof session
    w.channels.register(session)
  }
  const strategies = createStrategyRegistry()
  strategies.register(TIERED_KIND, tieredKind)
  const delivery = createDelivery({
    ...w,
    defaults,
    config: {
      listLimit: 3,
      retry: { maxAttempts: 3, backoffMs: [MINUTE] },
      deliverTimeoutMs: 20,
      defaultBeatMinutes: 30,
    },
    strategies,
    ...(zoneOf === undefined ? {} : { zoneOf }),
  })
  const chosen = { kind: TIERED_KIND, params }
  const set = w.store.setStrategy(w.ctx.tenant, { recipient, chosen, at: ZERO })
  w.clock.set('2026-11-18T06:01:00.000Z')
  const advance = () => set.then(() => delivery.advance(w.ctx.tenant))
  const at = (instant: string) => (w.clock.set(instant), advance())
  const units = (channel: { deliveries: readonly { unit: unknown }[] }) =>
    channel.deliveries.map(each => {
      const unit = each.unit as { kind: string; members: readonly { eventId: string }[] }
      return [unit.kind, unit.members.map(member => member.eventId)]
    })
  return { ...w, session, advance, at, units }
}

describe('an agent whose strategy holds while it is busy', () => {
  const agentSend = (w: ReturnType<typeof situated>) =>
    w.sending.send(w.ctx, request('s1', { named: [AGENT] }))

  it('gets no strong unit while its channel says busy, and gets it once the channel says free', async () => {
    let busy = true
    const w = situated({ recipient: AGENT, params: hold(), busy: async () => busy })
    await agentSend(w)
    await w.advance()
    expect(w.units(w.session)).toEqual([])
    busy = false
    await w.at('2026-11-18T06:02:00.000Z')
    expect(w.units(w.session)).toEqual([['strong', ['s1']]])
  })

  it('gets it at its deadline though the channel says busy all along', async () => {
    const w = situated({ recipient: AGENT, params: hold(), busy: async () => true })
    await agentSend(w)
    await w.advance()
    await w.at('2026-11-18T06:10:59.000Z')
    expect(w.units(w.session)).toEqual([])
    await w.at('2026-11-18T06:11:00.000Z')
    expect(w.units(w.session)).toEqual([['strong', ['s1']]])
  })

  it('goes as free when the channel cannot say, or throws', async () => {
    for (const answer of [
      null,
      async () => 'unknown' as const,
      async () => Promise.reject(new Error('down')),
    ]) {
      const w = situated({
        recipient: AGENT,
        params: hold(),
        ...(answer === null ? {} : { busy: answer }),
      })
      await agentSend(w)
      await w.advance()
      expect(w.units(w.session)).toEqual([['strong', ['s1']]])
    }
  })
})

describe('a person whose strategy holds while it is busy', () => {
  it('gets no strong unit while its focus is on, and gets it once focus is off', async () => {
    const w = situated({ recipient: PERSON, params: hold() })
    await w.store.setFocus(w.ctx.tenant, { recipient: PERSON, on: true })
    await w.sending.send(w.ctx, request('s1'))
    await w.advance()
    expect(w.units(w.inApp)).toEqual([])
    await w.store.setFocus(w.ctx.tenant, { recipient: PERSON, on: false })
    await w.at('2026-11-18T06:02:00.000Z')
    expect(w.units(w.inApp)).toEqual([['strong', ['s1']]])
  })
})

describe('the zone of the tenant', () => {
  const weekly = (weekdays: number[], time: string) => ({
    name: 'weekly',
    schedule: { kind: 'weekly' as const, weekdays, times: [time] },
    boundMs: 8 * DAY,
  })
  const toWeekly = (batch: ReturnType<typeof weekly>) =>
    hold({
      holdWhenBusy: false,
      batches: [{ name: 'beat', schedule: { kind: 'none' }, boundMs: DAY }, batch],
      assign: [{ source: 'demo.things', type: 'noted', scope: null, batch: 'weekly' }],
    })

  it('not known now: a weekly batch is not formed at its time but at its deadline; a strong one goes at once', async () => {
    const batch = { ...weekly([3], '07:00'), boundMs: 2 * 60 * MINUTE }
    const w = situated({ recipient: PERSON, params: toWeekly(batch), zoneOf: async () => null })
    await w.sending.send(w.ctx, request('w1', { type: weakType }))
    await w.sending.send(w.ctx, request('s1'))
    await w.advance()
    expect(w.units(w.inApp)).toEqual([['strong', ['s1']]])
    await w.at('2026-11-18T07:00:00.000Z')
    expect(w.units(w.inApp)).toEqual([['strong', ['s1']]])
    await w.at('2026-11-18T08:01:00.000Z')
    expect(w.units(w.inApp)).toEqual([
      ['strong', ['s1']],
      ['beat', ['w1']],
    ])
  })

  it('is not read for params that count no wall clock, and is read for a weekly batch', async () => {
    let asked = 0
    const zoneOf = async () => {
      asked += 1
      return 'UTC'
    }
    const plain = situated({ recipient: PERSON, params: hold({ holdWhenBusy: false }), zoneOf })
    await plain.sending.send(plain.ctx, request('s1'))
    await plain.advance()
    expect(plain.units(plain.inApp)).toEqual([['strong', ['s1']]])
    expect(asked).toBe(0)
    const timed = situated({ recipient: PERSON, params: toWeekly(weekly([1], '09:00')), zoneOf })
    await timed.sending.send(timed.ctx, request('s2'))
    await timed.advance()
    expect(asked).toBeGreaterThan(0)
  })

  it('Asia/Shanghai: a weekly batch of Monday 09:00 is formed on Monday at 01:00 UTC', async () => {
    const params = toWeekly(weekly([1], '09:00'))
    const w = situated({ recipient: PERSON, params, zoneOf: async () => 'Asia/Shanghai' })
    await w.sending.send(w.ctx, request('w1', { type: weakType }))
    await w.at('2026-11-23T00:59:00.000Z')
    expect(w.units(w.inApp)).toEqual([])
    await w.at('2026-11-23T01:00:00.000Z')
    expect(w.units(w.inApp)).toEqual([['beat', ['w1']]])
  })
})

describe('a setting that changes what the delivery looks at', () => {
  function settings() {
    const w = world()
    const strategies = createStrategyRegistry()
    strategies.register(TIERED_KIND, tieredKind)
    const changed: string[] = []
    const subscriptions = createSubscriptions({
      ...w,
      defaults,
      beatRange: { min: 5, max: 1440 },
      strategies,
      defaultBeatMinutes: 30,
      changed: tenant => changed.push(tenant),
    })
    return { ...w, subscriptions, changed }
  }

  it('wakes the delivery once after each commit, and not when it was recalled', async () => {
    const w = settings()
    const chosen = { kind: TIERED_KIND, params: hold() }
    await w.subscriptions.setStrategy(w.ctx, PERSON, chosen)
    expect(w.changed).toEqual([w.ctx.tenant])
    await w.subscriptions.setStrategy(w.ctx, PERSON, chosen)
    await w.subscriptions.setFocus(w.ctx, PERSON, false)
    await w.subscriptions.setBeat(w.ctx, PERSON, { kind: 'default' })
    expect(w.changed).toEqual([w.ctx.tenant])
    await w.subscriptions.setFocus(w.ctx, PERSON, true)
    await w.subscriptions.setBeat(w.ctx, PERSON, { kind: 'off' })
    expect(w.changed).toEqual([w.ctx.tenant, w.ctx.tenant, w.ctx.tenant])
  })

  it('sets the focus of a person only, leaving the strategy record alone', async () => {
    const w = settings()
    await w.subscriptions.setStrategy(w.ctx, PERSON, { kind: TIERED_KIND, params: hold() })
    const on = await w.subscriptions.setFocus(w.ctx, PERSON, true)
    expect(on).toMatchObject({ kind: 'done', recalled: false, value: { focus: true } })
    expect(on.kind === 'done' && on.value.effective.revision).toBe(1)
    expect(await w.subscriptions.setFocus(w.ctx, PERSON, true)).toMatchObject({ recalled: true })
    expect(await w.subscriptions.strategy(w.ctx, PERSON)).toMatchObject({ value: { focus: true } })
    expect(await w.subscriptions.setFocus(w.ctx, AGENT, true)).toEqual({
      kind: 'refused',
      reason: 'invalid-request',
    })
    w.authority.answer(() => 'denied')
    expect(await w.subscriptions.setFocus(w.ctx, PERSON, false)).toEqual({
      kind: 'refused',
      reason: 'not-permitted',
    })
  })
})
