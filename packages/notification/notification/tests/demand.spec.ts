import { describe, expect, it } from 'vitest'
import {
  eventTypeNameSchema,
  instantSchema,
  type SubscriptionChangeInput,
} from '@omne-harness/notification-contract'
import { createDemand } from '@omne-harness/notification'
import { agent, declared, source, typeName, world } from './world.ts'

const opened = eventTypeNameSchema.parse('opened')

function change(overrides: Partial<SubscriptionChangeInput> = {}): SubscriptionChangeInput {
  return {
    recipient: agent('a'),
    source: 'demo.things',
    type: 'changed',
    scope: { kind: 'all' },
    level: 'weak',
    note: null,
    term: { kind: 'standing' },
    ...overrides,
  }
}

function setup() {
  const w = world(declared(), declared({ name: opened, label: 'Opened' }))
  const demand = createDemand({ store: w.store, clock: w.clock })
  const wanted = () => demand.wanted(w.ctx.tenant, source, [typeName, opened])
  const subscribe = async (overrides: Partial<SubscriptionChangeInput> = {}) => {
    const answer = await w.subscriptions.set(w.ctx, change(overrides))
    if (answer.kind !== 'done') throw new Error(`set answered ${JSON.stringify(answer)}`)
  }
  return { w, wanted, subscribe }
}

describe('the demand on a source', () => {
  it('asks for nothing while nobody subscribes, though a type defaults to weak', async () => {
    const { wanted } = setup()
    expect(await wanted()).toEqual({ wanted: [], changesAt: null })
  })

  it('asks for a type one recipient subscribes to, weak or strong', async () => {
    const { wanted, subscribe } = setup()
    await subscribe({ type: 'opened' })
    expect(await wanted()).toEqual({ wanted: ['opened'], changesAt: null })
    await subscribe({ recipient: agent('b'), level: 'strong' })
    expect(await wanted()).toEqual({ wanted: ['changed', 'opened'], changesAt: null })
  })

  it('asks for nothing once the subscription is set to off', async () => {
    const { wanted, subscribe } = setup()
    await subscribe()
    await subscribe({ level: 'off' })
    expect(await wanted()).toEqual({ wanted: [], changesAt: null })
  })

  it('names the end of an until term, and stops asking after it', async () => {
    const { w, wanted, subscribe } = setup()
    const end = instantSchema.parse('2026-11-18T07:00:00.000Z')
    await subscribe({ term: { kind: 'until', at: end } })
    expect(await wanted()).toEqual({ wanted: ['changed'], changesAt: end })
    w.clock.set(end)
    expect(await wanted()).toEqual({ wanted: [], changesAt: null })
  })

  it('only reads the types it is asked about', async () => {
    const { w, subscribe } = setup()
    await subscribe({ type: 'opened' })
    const demand = createDemand({ store: w.store, clock: w.clock })
    expect(await demand.wanted(w.ctx.tenant, source, [typeName])).toEqual({
      wanted: [],
      changesAt: null,
    })
  })

  it('answers unavailable when the subscriptions cannot be read, never none', async () => {
    const { w, wanted, subscribe } = setup()
    await subscribe()
    w.store.fail('read-unavailable')
    expect(await wanted()).toBe('unavailable')
    expect(await wanted()).toEqual({ wanted: ['changed'], changesAt: null })
  })
})
