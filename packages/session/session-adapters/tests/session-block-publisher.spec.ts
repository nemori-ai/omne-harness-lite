import { expect, it } from 'vitest'
import { succeed } from '@omne-harness/operation-result'
import { decodeScopeRef, type ProducerHandle } from '@omne-harness/runtime-context-contract'
import { memoryAccess, operationId } from '@omne-harness/session-contract/testing'
import {
  createSessionBlockPublisher,
  type SessionBlockObservation,
} from '../src/cordis/mode-publisher.ts'

const KEY = 'other.fact'
type Fact = Readonly<{ holds: boolean }>

/** A publisher of a block of another domain over a producer handle that records what it is given. */
function fixture(distinct: boolean) {
  const access = memoryAccess('block-a')
  const scope = decodeScopeRef({ ref: 'block-scope-a' })
  if ('failure' in scope) throw new Error('invalid scope')
  const published: unknown[] = []
  const invalidated: unknown[] = []
  const handle = {
    key: KEY,
    tenant: access.tenant,
    producer: { producer: 'other' },
    generation: 1,
    publish: async (input: { scope: unknown; value: unknown }) => {
      published.push(input.value)
      return { kind: 'published', scope: input.scope, revision: published.length }
    },
    invalidate: async (input: unknown) => {
      invalidated.push(input)
      return { kind: 'invalidated', scopes: [] }
    },
    dispose: async () => undefined,
  } as unknown as ProducerHandle<typeof KEY>
  const scopes = [
    { generation: '1', scope: scope.ok.ref, operation: operationId('fixture'), ended: null },
  ]
  const ready = (holds: boolean): SessionBlockObservation<Fact> => ({
    kind: 'ready',
    value: { holds },
    scopes,
  })
  let supply: ((input: object) => Promise<unknown>) | undefined
  const publisher = createSessionBlockPublisher<typeof KEY, Fact, string>({
    block: { key: KEY, producer: { producer: 'other' }, declaration: {} as never },
    tenant: access.tenant,
    principal: access.principal,
    runtime: {
      registerProducer: async (_principal, registration) => {
        supply = registration.supply as typeof supply
        return { kind: 'registered', handle }
      },
    },
    source: { read: async () => ready(true) },
    scopes: {
      lookup: async () => ({
        kind: 'known',
        tenant: access.tenant,
        session: access.session,
        generation: '1',
      }),
    },
    coordinator: async () => succeed(access.principal),
    ...(distinct ? { distinct: true as const } : {}),
  })
  const supplied = () =>
    supply?.({ principal: access.principal, tenant: access.tenant, scope: scope.ok })
  return { publisher, session: access.session, published, invalidated, ready, supplied }
}

it('gives a value that was observed just now, and not again while it is the one given last', async () => {
  const f = fixture(true)
  expect(await f.publisher.put(f.session, f.ready(true))).toEqual({ kind: 'refreshed' })
  expect(await f.publisher.put(f.session, f.ready(true))).toEqual({ kind: 'refreshed' })
  expect(f.published).toEqual([{ holds: true }])
  await f.publisher.put(f.session, f.ready(false))
  await f.publisher.put(f.session, f.ready(false))
  await f.publisher.put(f.session, f.ready(true))
  expect(f.published).toEqual([{ holds: true }, { holds: false }, { holds: true }])
  expect(f.invalidated).toEqual([])
})

it('withdraws the value while it cannot be read, and gives it again once it can, though it is the same', async () => {
  const f = fixture(true)
  await f.publisher.put(f.session, f.ready(true))
  expect(await f.publisher.put(f.session, { kind: 'unavailable' })).toEqual({ kind: 'unavailable' })
  expect(f.invalidated.length).toBe(1)
  await f.publisher.put(f.session, f.ready(true))
  expect(f.published).toEqual([{ holds: true }, { holds: true }])
})

it('withdraws once: a block that stays unreadable is not invalidated again at every settle', async () => {
  const f = fixture(true)
  await f.publisher.put(f.session, { kind: 'unavailable' })
  expect(f.invalidated).toEqual([])
  await f.publisher.put(f.session, f.ready(true))
  for (let settle = 0; settle < 3; settle++)
    expect(await f.publisher.put(f.session, { kind: 'unavailable' })).toEqual({
      kind: 'unavailable',
    })
  expect(f.invalidated.length).toBe(1)
  await f.publisher.put(f.session, f.ready(true))
  await f.publisher.put(f.session, { kind: 'unavailable' })
  expect(f.invalidated.length).toBe(2)
})

it('counts what a read was supplied with as given: the same value observed after it is not given again', async () => {
  const f = fixture(true)
  await f.publisher.refresh(f.session)
  await f.publisher.put(f.session, f.ready(true))
  expect(f.published).toEqual([{ holds: true }])
})

it('counts what a scope was supplied with on demand as given too', async () => {
  const f = fixture(true)
  await f.publisher.start()
  expect(await f.supplied()).toEqual({ kind: 'value', value: { holds: true } })
  expect(await f.publisher.put(f.session, f.ready(true))).toEqual({ kind: 'refreshed' })
  expect(f.published).toEqual([])
  await f.publisher.put(f.session, f.ready(false))
  expect(f.published).toEqual([{ holds: false }])
})

it('gives every observation where the block does not ask for distinct values', async () => {
  const f = fixture(false)
  await f.publisher.put(f.session, f.ready(true))
  await f.publisher.put(f.session, f.ready(true))
  expect(f.published).toEqual([{ holds: true }, { holds: true }])
})

it('answers closed once it was closed, and gives nothing', async () => {
  const f = fixture(true)
  await f.publisher.close()
  expect(await f.publisher.put(f.session, f.ready(true))).toEqual({ kind: 'closed' })
  expect(f.published).toEqual([])
})
