import { afterEach, expect, it, vi } from 'vitest'
import { createSourceRegistry, createSubscriptions } from '@omne-harness/notification'
import {
  DEFAULTS,
  context,
  createMemoryStore,
  fakeAuthority,
  fakeClock,
  fakeCreators,
} from '@omne-harness/notification/testing'
import { declared, source, typeName } from './world.ts'

afterEach(() => {
  vi.useRealTimers()
})

it('an answer in time leaves no timer behind', async () => {
  vi.useFakeTimers()
  const sources = createSourceRegistry()
  const scopes = { closing: typeName, admit: async () => 'open' as const }
  sources.register({ name: source, label: 'Demo', types: [declared()], scopes })
  const subscriptions = createSubscriptions({
    authority: fakeAuthority(),
    store: createMemoryStore(),
    sources,
    creators: fakeCreators(),
    clock: fakeClock(),
    defaults: DEFAULTS,
    beatRange: { min: 5, max: 1440 },
  })
  const change = {
    recipient: { kind: 'agent', ref: 'a1' },
    source,
    type: typeName,
    scope: { kind: 'subject', equals: 'repo/a' },
    level: 'strong',
    note: null,
    term: { kind: 'standing' },
  } as const
  const outcome = await subscriptions.set(context(), change)
  expect([outcome.kind, vi.getTimerCount()]).toEqual(['done', 0])
})
