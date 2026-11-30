import { describe, expect, it } from 'vitest'
import { createDelivery, createStrategyRegistry } from '@omne-harness/notification'
import {
  eventTypeNameSchema,
  tieredDefaults,
  tieredKind,
  type TieredParams,
  type Instant,
  type StrategyKind,
} from '@omne-harness/notification-contract'
import { declared, defaults, MINUTE, request, world } from './world.ts'

const ZERO = new Date(0).toISOString() as Instant
const weakType = eventTypeNameSchema.parse('noted')
const digestType = eventTypeNameSchema.parse('digest')

/** A kind for the test only: one batch with this bound; `remind` picks what it answers from the pending. */
function kindOf(boundMs: number, remind: (level: 'strong' | 'weak') => boolean): StrategyKind {
  return {
    title: 'Test kind',
    batches: () => [{ name: 'only', boundMs }],
    batchOf: () => 'only',
    validate: () => ({ kind: 'usable' }),
    plan: view => ({
      remind: view.pending.filter(each => remind(each.level)).map(each => each.id),
      askAgainAt: null,
    }),
  }
}

/** The world of the delivery tests, its delivery taking strategies: every recipient uses `name`. */
function strategyWorld(name: string, kind: StrategyKind | null, params: unknown = null) {
  const w = world(
    declared({ defaults: { person: 'strong', agent: 'off' } }),
    declared({ name: weakType, defaults: { person: 'weak', agent: 'off' } }),
    declared({ name: digestType, defaults: { person: 'strong', agent: 'off' } }),
  )
  const strategies = createStrategyRegistry()
  if (kind !== null) strategies.register('test.kind', kind)
  const delivery = createDelivery({
    store: w.store,
    channels: w.channels,
    sources: w.sources,
    authority: w.authority,
    standing: w.standing,
    clock: w.clock,
    hints: w.hints,
    defaults,
    config: {
      listLimit: 3,
      retry: { maxAttempts: 3, backoffMs: [MINUTE] },
      deliverTimeoutMs: 20,
      defaultBeatMinutes: 30,
    },
    strategies,
    strategyOf: () => ({ kind: name, params, revision: 1, since: ZERO }),
  })
  w.clock.set('2026-11-18T06:01:00.000Z')
  return { ...w, advance: () => delivery.advance(w.ctx.tenant) }
}
const ids = (delivery: { unit: { members: readonly { eventId: string }[] } }) =>
  delivery.unit.members.map(member => member.eventId)
const kinds = (w: ReturnType<typeof strategyWorld>) =>
  w.inApp.deliveries.map(delivery => delivery.unit.kind)

describe('a recipient whose attention strategy holds everything', () => {
  it('gets no strong unit at once, and gets it at its deadline, which it was woken for', async () => {
    const w = strategyWorld(
      'test.kind',
      kindOf(5 * MINUTE, () => false),
    )
    await w.sending.send(w.ctx, request('e1'))
    await w.advance()
    expect(kinds(w)).toEqual([])
    expect(w.hints.wakes.map(wake => wake.at)).toContain('2026-11-18T06:06:00.000Z')
    w.clock.set('2026-11-18T06:05:59.000Z')
    await w.advance()
    expect(kinds(w)).toEqual([])
    w.clock.set('2026-11-18T06:06:00.000Z')
    await w.advance()
    expect(kinds(w)).toEqual(['strong'])
  })
})

describe('a recipient whose attention strategy reminds only weak ones', () => {
  it('gets no strong unit, and the weak one when the kind says, in a unit of its batch', async () => {
    const w = strategyWorld(
      'test.kind',
      kindOf(24 * 60 * MINUTE, level => level === 'weak'),
    )
    await w.sending.send(w.ctx, request('e1'))
    await w.sending.send(w.ctx, request('w1', { type: weakType }))
    await w.advance()
    expect(w.inApp.deliveries.map(each => [each.unit.kind, ids(each)])).toEqual([['beat', ['w1']]])
    w.clock.set('2026-11-18T06:30:00.000Z')
    await w.advance()
    expect(kinds(w)).toEqual(['beat', 'beat'])
  })
})

describe('a recipient whose strategy names a kind that is not there', () => {
  it('goes by the default and does not throw', async () => {
    const w = strategyWorld('test.missing', null)
    await w.sending.send(w.ctx, request('e1'))
    await expect(w.advance()).resolves.toBeUndefined()
    expect(kinds(w)).toEqual(['strong'])
  })
})

const DAY = 24 * 60 * MINUTE
const weekly = (time: string, boundMs = 8 * DAY) => ({
  name: 'weekly',
  schedule: { kind: 'weekly' as const, weekdays: [3], times: [time] },
  boundMs,
})
const tiered = (over: Partial<TieredParams>) => ({ ...tieredDefaults(30), ...over })
const units = (w: ReturnType<typeof strategyWorld>) =>
  w.inApp.deliveries.map(each => [each.unit.kind, ids(each)])

describe('the official kind with params of its own, through the delivery', () => {
  it('forms the strong ones it lets through now, keeps the held one pending, and forms it once at its time', async () => {
    const quiet = [
      {
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        from: '06:00',
        to: '07:00',
        breakthrough: { named: false, types: ['changed'] },
      },
    ]
    const w = strategyWorld('test.kind', tieredKind, tiered({ quiet }))
    await w.sending.send(w.ctx, request('e1'))
    await w.sending.send(w.ctx, request('held', { type: digestType }))
    await w.advance()
    expect(units(w)).toEqual([['strong', ['e1']]])
    w.clock.set('2026-11-18T06:10:00.000Z')
    await w.sending.send(w.ctx, request('e3'))
    await w.advance()
    expect(units(w)).toEqual([
      ['strong', ['e1']],
      ['strong', ['e3']],
    ])
    w.clock.set('2026-11-18T07:00:00.000Z')
    await w.advance()
    await w.advance()
    expect(units(w).filter(([kind]) => kind === 'strong')).toEqual([
      ['strong', ['e1']],
      ['strong', ['e3']],
      ['strong', ['held']],
    ])
  })

  it('leaves a weak one of a weekly batch out of the beat and forms it at the time of its batch, under a key of its own', async () => {
    const params = tiered({
      batches: [...tieredDefaults(30).batches, weekly('07:00')],
      assign: [{ by: 'type', equals: 'noted', batch: 'weekly' }],
    })
    const w = strategyWorld('test.kind', tieredKind, params)
    await w.sending.send(w.ctx, request('w1', { type: weakType }))
    w.clock.set('2026-11-18T06:30:00.000Z')
    await w.advance()
    expect(units(w)).toEqual([])
    w.clock.set('2026-11-18T07:00:00.000Z')
    await w.advance()
    expect(units(w)).toEqual([['beat', ['w1']]])
    expect(w.inApp.deliveries[0]?.unit.id).toContain('weekly@2026-11-18T07:00:00.000Z')
  })

  it('does not take again in the next beat what the last one took, when it reminds no more', async () => {
    const beat = { name: 'beat', schedule: { kind: 'every' as const, minutes: 30 }, boundMs: DAY }
    const w = strategyWorld('test.kind', tieredKind, tiered({ batches: [beat], remind: null }))
    await w.sending.send(w.ctx, request('w1', { type: weakType }))
    w.clock.set('2026-11-18T06:30:00.000Z')
    await w.advance()
    w.clock.set('2026-11-18T07:00:00.000Z')
    await w.advance()
    expect(units(w)).toEqual([['beat', ['w1']]])
  })

  it('forms a held strong one when its deadline comes, by the bound of its batch', async () => {
    const params = tiered({
      strong: { kind: 'batch', batch: 'weekly' },
      batches: [...tieredDefaults(30).batches, weekly('23:00', 5 * MINUTE)],
    })
    const w = strategyWorld('test.kind', tieredKind, params)
    await w.sending.send(w.ctx, request('e1'))
    await w.advance()
    expect(units(w)).toEqual([])
    w.clock.set('2026-11-18T06:06:00.000Z')
    await w.advance()
    expect(units(w)).toEqual([['strong', ['e1']]])
  })
})
