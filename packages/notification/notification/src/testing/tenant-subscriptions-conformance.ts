import assert from 'node:assert/strict'
import {
  channelNameSchema,
  eventTypeNameSchema,
  sourceNameSchema,
  tenantIdSchema,
  type RecipientRef,
  type Subscription,
  type SubscriptionKey,
} from '@omne-harness/notification-contract'
import type { StoreAnswer, StoreRead } from '../store.ts'
import type { RecipientDefaults } from '../transactions/destinations.ts'
import type { StoreConformanceCase } from './store-conformance.ts'

const T1 = tenantIdSchema.parse('tenant-one')
const T2 = tenantIdSchema.parse('tenant-two')
const PERSON: RecipientRef = { kind: 'person' }
const DEFAULTS: RecipientDefaults = {
  person: { channel: channelNameSchema.parse('in-app'), minLevel: 'weak' },
  agent: null,
}

const subscriptionOf = (ref: string): SubscriptionKey => ({
  recipient: { kind: 'agent', ref },
  source: sourceNameSchema.parse('demo.things'),
  type: eventTypeNameSchema.parse('changed'),
  scope: { kind: 'all' },
})

function committed<T>(answer: StoreAnswer<T>): T {
  assert.equal(answer.kind, 'committed')
  return (answer as Extract<StoreAnswer<T>, { kind: 'committed' }>).value
}

function value<T>(read: StoreRead<T>): T {
  assert.equal(read.kind, 'read')
  return (read as Extract<StoreRead<T>, { kind: 'read' }>).value
}

export const tenantSubscriptionCases: readonly StoreConformanceCase[] = [
  {
    name: 'every subscription of a tenant is read with its recipient and its creator, and none of another tenant',
    async run(create) {
      const store = await create()
      const write = async (tenant: typeof T1, next: Subscription) =>
        committed(
          await store.subscribe(tenant, { defaults: DEFAULTS, key: next, expected: null, next }),
        )
      const byAgent: Subscription = {
        ...subscriptionOf('a1'),
        level: 'strong',
        note: 'watch it',
        term: { kind: 'standing' },
        creator: {
          kind: 'agent',
          actorRef: 'a1',
          originatingSessionRef: 'a1',
          originatingCallRef: 'call-1',
        },
        expired: false,
      }
      const byOwner: Subscription = {
        ...subscriptionOf('a1'),
        recipient: PERSON,
        level: 'weak',
        note: null,
        term: { kind: 'once' },
        creator: { kind: 'human', actorRef: 'owner' },
        expired: false,
      }
      const elsewhere: Subscription = { ...byOwner, recipient: { kind: 'agent', ref: 'a2' } }
      await write(T1, byAgent)
      await write(T1, byOwner)
      await write(T2, elsewhere)
      assert.deepEqual(value(await store.tenantSubscriptions(T1)), [byAgent, byOwner])
      assert.deepEqual(value(await store.tenantSubscriptions(T2)), [elsewhere])
    },
  },
]
