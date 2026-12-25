import { createMemoryToolLedgerStore } from '@omne-harness/tool/testing'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  executeBoundWebSearch,
  searchTargetFingerprint,
  searxngSearchCodec,
} from '../../src/web.ts'
import { callHostDomain } from '../../src/host-domains.ts'
import { callAccess, failingNextCommit } from '../coordinator-values.ts'
import { startWebFixture, type WebFixture } from './fixture.ts'

let first: WebFixture
let second: WebFixture
beforeAll(async () => {
  first = await startWebFixture()
  second = await startWebFixture()
})
afterAll(async () => {
  await second.close()
  await first.close()
})

function original(call: string) {
  const requested = { query: 'released query', limit: 2 }
  const transport = {
    codec: searxngSearchCodec,
    configuration: { language: 'en' },
    destination: new URL(first.url('/exa')),
    allowInsecureHttp: true,
    timeoutMs: 2000,
  }
  const released = searchTargetFingerprint(
    call,
    transport.destination,
    transport.configuration,
    requested,
  )
  const position = {
    store: createMemoryToolLedgerStore(),
    call: callAccess(call),
    basis: call,
    requested,
    released,
    currentTarget: async () => released,
    synchronize: async () => true,
  }
  return { position, transport, requested, signal: new AbortController().signal }
}

it('captures the query, native settings and physical destination before waiting on the send fence', async () => {
  const { position, transport, requested, signal } = original('frozen-search')
  const before = [first.seen.length, second.seen.length]
  first.exa.answer = { status: 200, body: JSON.stringify({ results: [] }) }
  const wait = Promise.withResolvers<boolean>()
  const reached = Promise.withResolvers<void>()
  const running = executeBoundWebSearch(
    {
      ...position,
      synchronize: () => {
        reached.resolve()
        return wait.promise
      },
    },
    transport,
    requested,
    signal,
  )
  await Promise.race([
    reached.promise,
    running.then(() => {
      throw new Error('search returned before reaching the durability barrier')
    }),
  ])
  transport.destination.href = second.url('/changed')
  transport.configuration.language = 'de'
  requested.query = 'unapproved query'
  wait.resolve(true)
  expect(await running).toEqual({ ok: [] })
  expect(
    await position.store.read(
      callHostDomain(position.call.tenant, 'web-search', position.call.call),
    ),
  ).toMatchObject({
    kind: 'complete',
    revision: '1',
    records: [
      { kind: 'host', host: { key: 'initial-send', value: { target: position.released } } },
    ],
  })
  expect(first.seen.length).toBe(before[0]! + 1)
  expect(second.seen.length).toBe(before[1])
  const seen = first.seen.at(-1)
  expect(seen?.path).toBe('/exa')
  expect(new URLSearchParams(seen?.body).get('q')).toBe('released query')
  expect(new URLSearchParams(seen?.body).get('language')).toBe('en')
})

it.each(['commit reply lost', 'synchronization failed'] as const)(
  'returns unknown and leaves the claimed position spent when %s',
  async fault => {
    const { position, transport, requested, signal } = original(
      fault === 'commit reply lost' ? 'commit-lost' : 'sync-lost',
    )
    const before = first.seen.length
    const store =
      fault === 'commit reply lost'
        ? {
            ...position.store,
            commit: async (input: Parameters<typeof position.store.commit>[0]) => {
              await position.store.commit(input)
              throw new Error('commit reply lost')
            },
          }
        : position.store
    const result = await executeBoundWebSearch(
      {
        ...position,
        store,
        synchronize: async () => fault !== 'synchronization failed',
      },
      transport,
      requested,
      signal,
    )
    expect(result).toMatchObject({ failure: { kind: 'unknown' } })
    expect(await executeBoundWebSearch(position, transport, requested, signal)).toMatchObject({
      failure: { kind: 'unknown' },
    })
    expect(first.seen.length).toBe(before)
  },
)

it('classifies synchronously failing custody ports without transmitting', async () => {
  const { position, transport, requested, signal } = original('throwing-port')
  const before = first.seen.length
  const broken = () => {
    throw new Error('port unavailable')
  }
  const search = (overrides: Partial<typeof position>) =>
    executeBoundWebSearch({ ...position, ...overrides }, transport, requested, signal)
  expect(await search({ currentTarget: broken })).toMatchObject({
    failure: { kind: 'unavailable' },
  })
  expect(await search({ store: { ...position.store, commit: broken } })).toMatchObject({
    failure: { kind: 'unknown' },
  })
  expect(await search({ synchronize: broken })).toMatchObject({ failure: { kind: 'unknown' } })
  expect(first.seen.length).toBe(before)
})

it.each(['unavailable', 'rejected'] as const)(
  'reports %s from the position ledger without sending',
  async answer => {
    const { position, transport, requested, signal } = original('unavailable-position')
    const before = first.seen.length
    const store = failingNextCommit(position.store, answer)
    store.arm()
    expect(
      await executeBoundWebSearch({ ...position, store }, transport, requested, signal),
    ).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(first.seen.length).toBe(before)
  },
)

it('rejects each changed part of the release target before spending a sending position', async () => {
  const { position, transport, requested, signal } = original('changed-position')
  const before = [first.seen.length, second.seen.length]
  const changed = [
    executeBoundWebSearch(
      { ...position, basis: 'replacement-generation' },
      transport,
      requested,
      signal,
    ),
    executeBoundWebSearch(
      position,
      { ...transport, destination: new URL(second.url('/exa')) },
      requested,
      signal,
    ),
    executeBoundWebSearch(
      position,
      { ...transport, configuration: { language: 'de' } },
      requested,
      signal,
    ),
    executeBoundWebSearch(position, transport, { ...requested, query: 'modified query' }, signal),
    executeBoundWebSearch(
      position,
      transport,
      { ...requested, limit: requested.limit + 1 },
      signal,
    ),
    executeBoundWebSearch({ ...position, released: undefined }, transport, requested, signal),
    executeBoundWebSearch(
      position,
      { ...transport, configuration: { unsupported: () => undefined } },
      requested,
      signal,
    ),
  ]
  // Settings that cannot be read are no change of them.
  const kinds = (await Promise.all(changed)).map(result =>
    'failure' in result ? result.failure.kind : 'ok',
  )
  expect(kinds).toEqual([...Array(6).fill('changed'), 'unavailable'])
  expect([first.seen.length, second.seen.length]).toEqual(before)
  first.exa.answer = { status: 200, body: JSON.stringify({ results: [] }) }
  expect(await executeBoundWebSearch(position, transport, requested, signal)).toEqual({ ok: [] })
})

it.each([
  [
    undefined,
    {
      kind: 'unavailable',
      diagnostic: 'the search settings could not be read before the search was sent',
    },
  ],
  ['replacement', { kind: 'changed' }],
] as const)(
  'rechecks the current generation after committing the position (%s)',
  async (observed, failure) => {
    const { position, transport, requested, signal } = original(
      'withdrawn-position-' + (observed ?? 'missing'),
    )
    let current: string | undefined = position.released
    const before = first.seen.length
    expect(
      await executeBoundWebSearch(
        {
          ...position,
          currentTarget: async () => current,
          synchronize: async () => {
            current = observed
            return true
          },
        },
        transport,
        requested,
        signal,
      ),
    ).toEqual({ failure })
    expect(first.seen.length).toBe(before)
    expect(await executeBoundWebSearch(position, transport, requested, signal)).toMatchObject({
      failure: { kind: 'unknown' },
    })
  },
)
