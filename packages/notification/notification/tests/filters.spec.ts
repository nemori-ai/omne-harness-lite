import { describe, expect, it } from 'vitest'
import type {
  AttributeDeclaration,
  SubscriptionChangeInput,
} from '@omne-harness/notification-contract'
import { createDemand } from '@omne-harness/notification'
import { agent, declared, request, source, typeName, world } from './world.ts'

const attributes: readonly AttributeDeclaration[] = [
  { name: 'state', label: 'State', atSource: true },
  { name: 'kind', label: 'Kind', atSource: false },
]
const quiet = declared({ attributes, defaults: { person: 'off', agent: 'off' } })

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

async function setup() {
  const w = world(quiet)
  const subscribe = async (overrides: Partial<SubscriptionChangeInput>) => {
    const answer = await w.subscriptions.set(w.ctx, change(overrides))
    if (answer.kind !== 'done') throw new Error(`set answered ${JSON.stringify(answer)}`)
  }
  return { w, subscribe }
}

describe('subscriptions with a filter', () => {
  it('keeps two subscriptions that differ only in their filter, and the filtered one wins when it holds', async () => {
    const { w, subscribe } = await setup()
    await subscribe({})
    await subscribe({ level: 'strong', filter: { state: { equals: 'open' } } })
    const listed = await w.subscriptions.list(w.ctx, agent('a'))
    expect(
      listed.kind === 'done' ? listed.value.map(each => [each.level, each.filter]) : listed,
    ).toEqual([
      ['weak', undefined],
      ['strong', { state: { equals: 'open' } }],
    ])
    await w.sending.send(w.ctx, request('open', { attributes: { state: 'open' } }))
    await w.sending.send(w.ctx, request('closed', { attributes: { state: 'closed' } }))
    expect((await w.list(agent('a'))).map(each => [each.title, each.level])).toEqual([
      ['Title open', 'strong'],
      ['Title closed', 'weak'],
    ])
  })

  it('refuses a filter on an attribute the type did not declare', async () => {
    const { w } = await setup()
    expect(
      await w.subscriptions.set(w.ctx, change({ filter: { colour: { equals: 'red' } } })),
    ).toEqual({
      kind: 'refused',
      reason: 'filter-does-not-fit',
    })
  })

  it('gives one notification per recipient for an event about several objects', async () => {
    const { w, subscribe } = await setup()
    await subscribe({ scope: { kind: 'subject-prefix', prefix: 'repo/' } })
    await subscribe({ scope: { kind: 'subject', equals: 'repo/b' }, level: 'strong' })
    await w.sending.send(w.ctx, request('e1', { subject: 'repo/a', alsoAbout: ['repo/b'] }))
    expect((await w.list(agent('a'))).map(each => [each.title, each.level])).toEqual([
      ['Title e1', 'strong'],
    ])
  })
})

describe('the demand on a source that can filter at the source', () => {
  it('answers the conditions the source can apply when it can read the declaration', async () => {
    const { w, subscribe } = await setup()
    await subscribe({ filter: { state: { equals: 'open' }, kind: { equals: 'bug' } } })
    await subscribe({ recipient: agent('b'), filter: { state: { in: ['open', 'closed'] } } })
    const demand = createDemand({ store: w.store, clock: w.clock, sources: w.sources })
    expect(await demand.wanted(w.ctx.tenant, source, [typeName])).toEqual({
      wanted: ['changed'],
      sourceSide: [
        {
          type: 'changed',
          unfiltered: false,
          filters: [{ state: { in: ['open', 'closed'] } }, { state: { equals: 'open' } }],
        },
      ],
      changesAt: null,
    })
    w.unregister()
    expect(await demand.wanted(w.ctx.tenant, source, [typeName])).toEqual({
      wanted: ['changed'],
      changesAt: null,
    })
  })
})
