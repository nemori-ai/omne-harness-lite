import assert from 'node:assert/strict'
import {
  instantSchema,
  sourceNameSchema,
  tenantIdSchema,
} from '@omne-harness/notification-contract'
import type { StoreAnswer, StoreRead } from '../store.ts'
import type { StoreConformanceCase } from './store-conformance.ts'

const T1 = tenantIdSchema.parse('tenant-one')
const T2 = tenantIdSchema.parse('tenant-two')
const at = (minute: number) =>
  instantSchema.parse(new Date(Date.UTC(2026, 10, 18, 6, minute)).toISOString())

function committed<T>(answer: StoreAnswer<T>): T {
  assert.equal(answer.kind, 'committed')
  return (answer as Extract<StoreAnswer<T>, { kind: 'committed' }>).value
}

function value<T>(read: StoreRead<T>): T {
  assert.equal(read.kind, 'read')
  return (read as Extract<StoreRead<T>, { kind: 'read' }>).value
}

export const pullStateCases: readonly StoreConformanceCase[] = [
  {
    name: 'a pull state is one per source of a tenant: none until written, read back, replaced, the other tenant apart',
    async run(create) {
      const store = await create()
      const [beta, alpha] = [
        sourceNameSchema.parse('demo.beta'),
        sourceNameSchema.parse('demo.alpha'),
      ]
      const first = { source: beta, cursor: null, failures: 2, nextAt: at(1), downSince: null }
      const down = { source: alpha, cursor: 'c-7', failures: 5, nextAt: at(9), downSince: at(4) }
      const states = async (tenant = T1) => value(await store.pullStates(tenant))
      assert.deepEqual(await states(), [])
      committed(await store.setPullState(T1, { state: first }))
      committed(await store.setPullState(T1, { state: down }))
      assert.deepEqual(await states(), [down, first])
      const pulled = { ...first, cursor: 'c-1', failures: 0, nextAt: at(2) }
      committed(await store.setPullState(T1, { state: pulled }))
      assert.deepEqual([await states(), await states(T2)], [[down, pulled], []])
    },
  },
]
