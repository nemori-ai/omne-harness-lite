import { readTenantText } from '@omne-harness/public-contract'
import { describe, expect, it } from 'vitest'
import { treeOf } from '../src/model/json-tree.ts'
import { InboxHub } from '../src/model/inbox-hub.ts'
import { PreferencesDriver } from '../src/model/preferences-driver.ts'
import {
  STRATEGY_LANDING,
  TEXTS,
  destinationLanding,
  shownStrategyOf,
  typeRowsOf,
} from '../src/model/preferences-machine.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import {
  CHANNELS,
  SOURCES,
  TIERED,
  destination,
  strategyBody,
  subscription,
} from './fixtures/preferences.ts'

const TENANT_TEXT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const tenant = readTenantText(TENANT_TEXT)!
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const target = { tenant, recipient: { kind: 'person' } }
const ok = (body: unknown) => ({ outcome: 'succeeded', body })

async function opened(client = createFakeClient()) {
  const driver = new PreferencesDriver({ client: client.client, tenant })
  driver.open()
  return { fake: client, driver }
}

async function ready() {
  const { fake, driver } = await opened()
  ;(await fake.next('list-sources')).answer(ok({ sources: SOURCES }))
  ;(await fake.next('list-subscriptions')).answer(ok({ subscriptions: [] }))
  ;(await fake.next('read-strategy')).answer(ok(strategyBody()))
  ;(await fake.next('list-destinations')).answer(ok({ destinations: [destination('d1')] }))
  ;(await fake.next('list-channels')).answer(ok({ channels: CHANNELS }))
  await tick()
  return { fake, driver }
}

describe('the driver of the preferences of one tenant', () => {
  it('reads the three panes for the person the tenant is', async () => {
    const { fake, driver } = await ready()
    const bodies = Object.fromEntries(fake.calls.map(call => [call.operation, call.body]))
    expect(bodies).toEqual({
      'list-sources': { tenant },
      'list-subscriptions': target,
      'read-strategy': target,
      'list-destinations': target,
      'list-channels': { tenant },
    })
    const state = driver.getState()
    expect([state.subscriptions.status, state.strategy.status, state.destinations.status]).toEqual([
      'ready',
      'ready',
      'ready',
    ])
    expect(typeRowsOf(state).map(row => row.type)).toEqual(['done', 'waiting'])
  })

  it('sends each write as its operation and takes the answer', async () => {
    const { fake, driver } = await ready()
    const scope = { kind: 'all' } as const
    const cases = [
      {
        write: {
          kind: 'subscription',
          source: 'demo.things',
          type: 'done',
          scope,
          level: 'strong',
          note: null,
        },
        operation: 'set-subscription',
        body: {
          tenant,
          recipient: { kind: 'person' },
          source: 'demo.things',
          type: 'done',
          scope,
          level: 'strong',
          note: null,
          term: { kind: 'standing' },
        },
        answer: ok(subscription('done', scope, 'strong')),
      },
      {
        write: { kind: 'unsubscribe', source: 'demo.things', type: 'done', scope },
        operation: 'remove-subscription',
        body: { ...target, source: 'demo.things', type: 'done', scope },
        answer: ok({}),
      },
      {
        write: { kind: 'strategy', params: TIERED },
        operation: 'set-strategy',
        body: { ...target, chosen: { kind: 'notification.tiered', params: treeOf(TIERED) } },
        answer: ok(strategyBody()),
      },
      {
        write: { kind: 'strategy', params: null },
        operation: 'set-strategy',
        body: { ...target, chosen: null },
        answer: ok(strategyBody()),
      },
      {
        write: { kind: 'focus', on: true },
        operation: 'set-focus',
        body: { ...target, on: true },
        answer: ok(strategyBody()),
      },
      {
        write: {
          kind: 'add-destination',
          channel: 'mail',
          address: 'b@example.com',
          minLevel: 'weak',
        },
        operation: 'add-destination',
        body: { ...target, channel: 'mail', address: 'b@example.com', minLevel: 'weak' },
        answer: ok(destination('d2')),
      },
      {
        write: { kind: 'change-destination', id: 'd1', enabled: false },
        operation: 'change-destination',
        body: { ...target, id: 'd1', enabled: false },
        answer: ok(destination('d1', { state: 'disabled' })),
      },
      {
        write: { kind: 'remove-destination', id: 'd1' },
        operation: 'remove-destination',
        body: { ...target, id: 'd1' },
        answer: ok({}),
      },
    ] as const
    for (const c of cases) {
      driver.write(c.write)
      const call = await fake.next(c.operation)
      expect(call.body).toEqual(c.body)
      call.answer(c.answer)
      await tick()
      const settled = Object.values(driver.getState().attachments).filter(
        held => held.kind === 'pending',
      )
      expect(settled).toEqual([])
    }
    expect(driver.getState().destinations.value?.destinations).toEqual([destination('d2')])
  })

  it('a call that threw counts as not sent', async () => {
    const { fake, driver } = await ready()
    driver.write({ kind: 'focus', on: true })
    ;(await fake.next('set-focus')).fail(new Error('broken'))
    await tick()
    expect(driver.getState().attachments['focus']).toEqual({
      kind: 'failed',
      text: TEXTS.unavailable,
    })
    expect(shownStrategyOf(driver.getState())?.focus).toBe(false)
  })

  it('an unknown result reads the pane again', async () => {
    const { fake, driver } = await ready()
    driver.write({ kind: 'strategy', params: TIERED })
    ;(await fake.next('set-strategy')).answer({ outcome: 'unknown' })
    const again = await fake.next('read-strategy')
    expect(again.body).toEqual(target)
    again.answer(ok(strategyBody(TIERED, { focus: true })))
    await tick()
    expect(driver.getState().attachments[STRATEGY_LANDING]).toEqual({
      kind: 'failed',
      text: TEXTS.unknown,
    })
    expect(shownStrategyOf(driver.getState())?.focus).toBe(true)
  })

  it('a server without the strategy operations: the pane is unreadable and its writes cannot be done', async () => {
    const fake = createFakeClient()
    const { 'read-strategy': _, 'set-focus': __, ...rest } = fake.client as Record<string, unknown>
    const driver = new PreferencesDriver({ client: rest as never, tenant })
    driver.open()
    await tick()
    expect(driver.getState().strategy.status).toBe('unreadable')
    driver.write({ kind: 'focus', on: true })
    await tick()
    expect(driver.getState().attachments['focus']).toEqual({
      kind: 'failed',
      text: TEXTS.unavailable,
    })
    expect(driver.getState().subscriptions.status).toBe('loading')
  })

  it('reads the agent it is told to look at, and reads it again on retry only after it could not be read', async () => {
    const { fake, driver } = await ready()
    const agent = { tenant, recipient: { kind: 'agent', ref: 'ses_1' } }
    driver.pickAgent('ses_1')
    const first = await fake.next('read-strategy')
    expect(first.body).toEqual(agent)
    first.answer({ outcome: 'unavailable' })
    await tick()
    expect(driver.getState().agent?.read.status).toBe('unreadable')
    driver.retryAgent()
    const second = await fake.next('read-strategy')
    expect(second.body).toEqual(agent)
    second.answer(ok(strategyBody(TIERED, { ceiling: { windowMs: 60_000, max: 1 } })))
    await tick()
    expect(driver.getState().agent?.read.value?.ceiling).toEqual({ windowMs: 60_000, max: 1 })
    driver.retryAgent()
    await tick()
    expect(fake.calls.filter(call => call.operation === 'read-strategy')).toHaveLength(3)
  })

  it('sends nothing after it is disposed', async () => {
    const { fake, driver } = await ready()
    const before = fake.calls.length
    driver.dispose()
    driver.write({ kind: 'remove-destination', id: 'd1' })
    driver.retry('strategy')
    await tick()
    expect(fake.calls).toHaveLength(before)
    expect(driver.getState().attachments[destinationLanding('d1')]).toBeUndefined()
  })

  it('the hub gives one preferences driver per tenant', () => {
    const hub = new InboxHub({ client: createFakeClient().client })
    expect(hub.preferences(tenant)).toBe(hub.preferences(tenant))
    hub.dispose()
  })
})
