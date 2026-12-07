import { describe, expect, it } from 'vitest'
import {
  createDelivery,
  createStrategyRegistry,
  createSubscriptions,
  type NotificationStore,
} from '@omne-harness/notification'
import {
  tieredDefaults,
  tieredKind,
  TIERED_KIND,
  type HostedStrategyKind,
  type Instant,
} from '@omne-harness/notification-contract'
import { declared, defaults, MINUTE, request, world } from './world.ts'

const ZERO = new Date(0).toISOString() as Instant
const PERSON = { kind: 'person' } as const
const NAME = 'test.kind'

/** A kind whose every function answers a promise, as a kind a Plugin put on the point does. It holds everything for five minutes. */
function asyncKind(over: Partial<HostedStrategyKind> = {}): HostedStrategyKind {
  return {
    title: 'Async test kind',
    batches: async () => [{ name: 'only', boundMs: 5 * MINUTE }],
    batchOf: async () => 'only',
    validate: async () => ({ kind: 'usable' }),
    plan: async () => ({ remind: [], askAgainAt: null }),
    usesZone: async () => false,
    ...over,
  }
}

function fallbackWorld(kind: HostedStrategyKind | null) {
  const w = world(declared({ defaults: { person: 'strong', agent: 'off' } }))
  const strategies = createStrategyRegistry()
  if (kind !== null) strategies.register(NAME, kind)
  strategies.register(TIERED_KIND, tieredKind)
  let notes = 0
  const store: NotificationStore = {
    ...w.store,
    noteStrategyFailure: (tenant, command) => {
      notes += 1
      return w.store.noteStrategyFailure(tenant, command)
    },
  }
  const delivery = createDelivery({
    ...w,
    store,
    defaults,
    config: {
      listLimit: 3,
      retry: { maxAttempts: 3, backoffMs: [MINUTE] },
      deliverTimeoutMs: 20,
      defaultBeatMinutes: 30,
    },
    strategies,
  })
  const set = w.store.setStrategy(w.ctx.tenant, {
    recipient: PERSON,
    chosen: { kind: NAME, params: { any: 1 } },
    at: ZERO,
  })
  w.clock.set('2026-11-18T06:01:00.000Z')
  const subscriptions = createSubscriptions({
    ...w,
    defaults,
    beatRange: { min: 5, max: 1440 },
    strategies,
    defaultBeatMinutes: 30,
  })
  const advance = () => set.then(() => delivery.advance(w.ctx.tenant))
  const failure = async () => {
    const read = await w.store.attention(w.ctx.tenant, PERSON, [], 0)
    return read.kind === 'read' ? read.value.failure : 'unreadable'
  }
  const readFailure = async () => {
    const read = await subscriptions.strategy(w.ctx, PERSON)
    return read.kind === 'done' ? read.value.failure : read
  }
  const kinds = () => w.inApp.deliveries.map(each => each.unit.kind)
  return { ...w, subscriptions, advance, failure, readFailure, kinds, notes: () => notes }
}

describe('a kind whose every function is asynchronous', () => {
  it('is awaited: its plan holds the strong one until its deadline, and no failure is noted', async () => {
    const w = fallbackWorld(asyncKind())
    await w.sending.send(w.ctx, request('e1'))
    await w.advance()
    expect(w.kinds()).toEqual([])
    expect(await w.failure()).toBeNull()
    w.clock.set('2026-11-18T06:06:00.000Z')
    await w.advance()
    expect(w.kinds()).toEqual(['strong'])
  })
})

const failures: readonly (readonly [string, HostedStrategyKind | null, string])[] = [
  ['the kind is not on the point', null, 'the kind is not on the point now'],
  [
    'batches is rejected',
    asyncKind({ batches: () => Promise.reject(new Error('no batches today')) }),
    'no batches today',
  ],
  [
    'batchOf answers a batch batches does not name',
    asyncKind({ batchOf: async () => 'elsewhere' }),
    'batchOf answered a batch that batches does not name: elsewhere',
  ],
  [
    'plan throws',
    asyncKind({
      plan: () => {
        throw new Error('plan broke')
      },
    }),
    'plan broke',
  ],
  [
    'plan answers a remind that is not a list',
    asyncKind({ plan: async () => ({ remind: 'all', askAgainAt: null }) as never }),
    'plan answered a remind that is not a list of strings',
  ],
  [
    'plan is rejected as timed out',
    asyncKind({ plan: () => Promise.reject(new Error('timed-out after 2000 ms')) }),
    'timed-out after 2000 ms',
  ],
]

describe('a kind that fails this pass', () => {
  for (const [when, kind, reason] of failures)
    it(`goes by the default and notes the failure when ${when}`, async () => {
      const w = fallbackWorld(kind)
      await w.sending.send(w.ctx, request('e1'))
      await w.advance()
      expect(w.kinds()).toEqual(['strong'])
      const noted = { kind: NAME, reason, at: '2026-11-18T06:01:00.000Z' }
      expect(await w.failure()).toEqual(noted)
      expect(await w.readFailure()).toEqual(noted)
    })
})

describe('the failure record', () => {
  it('is written once for the same reason, and cleared by the first pass the kind answers again', async () => {
    let broken = true
    const w = fallbackWorld(
      asyncKind({
        plan: async view =>
          broken
            ? Promise.reject(new Error('boom'))
            : { remind: view.pending.map(each => each.id), askAgainAt: null },
      }),
    )
    await w.sending.send(w.ctx, request('e1'))
    await w.advance()
    expect(w.notes()).toBe(1)
    w.clock.set('2026-11-18T06:02:00.000Z')
    await w.sending.send(w.ctx, request('e2'))
    await w.advance()
    expect(w.kinds()).toEqual(['strong', 'strong'])
    expect(w.notes()).toBe(1)
    expect(await w.failure()).toMatchObject({ reason: 'boom', at: '2026-11-18T06:01:00.000Z' })
    broken = false
    await w.sending.send(w.ctx, request('e3'))
    await w.advance()
    expect(w.notes()).toBe(2)
    expect(await w.failure()).toBeNull()
  })

  it('is cleared in the same commit when the owner sets the default back or another kind', async () => {
    for (const chosen of [null, { kind: TIERED_KIND, params: tieredDefaults(30) }]) {
      const w = fallbackWorld(null)
      await w.sending.send(w.ctx, request('e1'))
      await w.advance()
      expect(await w.failure()).not.toBeNull()
      const before = w.store.commits()
      const set = await w.subscriptions.setStrategy(w.ctx, PERSON, chosen)
      expect(set).toMatchObject({ kind: 'done', recalled: false, value: { failure: null } })
      expect(w.store.commits()).toBe(before + 1)
      expect(await w.failure()).toBeNull()
    }
  })

  it('that cannot be written does not keep the unit from forming', async () => {
    const w = fallbackWorld(null)
    await w.sending.send(w.ctx, request('e1'))
    w.store.fail('unknown-lost')
    await w.advance()
    expect(w.kinds()).toEqual(['strong'])
    expect(await w.failure()).toBeNull()
  })
})
