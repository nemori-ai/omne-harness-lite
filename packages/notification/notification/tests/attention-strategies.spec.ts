import { describe, expect, it } from 'vitest'
import { createDelivery, createStrategyRegistry } from '@omne-harness/notification'
import {
  eventTypeNameSchema,
  type Instant,
  type StrategyKind,
} from '@omne-harness/notification-contract'
import { declared, defaults, MINUTE, request, world } from './world.ts'

const ZERO = new Date(0).toISOString() as Instant
const weakType = eventTypeNameSchema.parse('noted')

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
function strategyWorld(name: string, kind: StrategyKind | null) {
  const w = world(
    declared({ defaults: { person: 'strong', agent: 'off' } }),
    declared({ name: weakType, defaults: { person: 'weak', agent: 'off' } }),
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
    strategyOf: () => ({ kind: name, params: null, revision: 1, since: ZERO }),
  })
  w.clock.set('2026-11-18T06:01:00.000Z')
  return { ...w, advance: () => delivery.advance(w.ctx.tenant) }
}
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
  it('gets no strong unit, and its beat as before', async () => {
    const w = strategyWorld(
      'test.kind',
      kindOf(24 * 60 * MINUTE, level => level === 'weak'),
    )
    await w.sending.send(w.ctx, request('e1'))
    await w.sending.send(w.ctx, request('w1', { type: weakType }))
    await w.advance()
    expect(kinds(w)).toEqual([])
    w.clock.set('2026-11-18T06:30:00.000Z')
    await w.advance()
    expect(kinds(w)).toEqual(['beat'])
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
