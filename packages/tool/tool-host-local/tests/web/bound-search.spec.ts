import { createMemoryToolLedgerStore } from '@omne-harness/tool/testing'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  executeBoundWebSearch,
  searchTargetFingerprint,
  searxngSearchCodec,
} from '../../src/web.ts'
import { callAccess } from '../coordinator-values.ts'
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
  await reached.promise
  transport.destination.href = second.url('/changed')
  transport.configuration.language = 'de'
  requested.query = 'unapproved query'
  wait.resolve(true)
  expect(await running).toEqual({ ok: [] })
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
