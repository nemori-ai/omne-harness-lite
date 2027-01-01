import assert from 'node:assert/strict'
import {
  channelNameSchema,
  instantSchema,
  tenantIdSchema,
} from '@omne-harness/notification-contract'
import { BUILTIN_ID } from '../transactions/destinations.ts'
import type { StoreConformanceCase } from './store-conformance.ts'

const T1 = tenantIdSchema.parse('tenant-one')
const PERSON = { kind: 'person' } as const
const ON = { recipient: PERSON, id: BUILTIN_ID }
const DEFAULTS = {
  person: { channel: channelNameSchema.parse('in-app'), minLevel: 'weak' },
  agent: null,
} as const
const at = (minute: number) =>
  instantSchema.parse(new Date(Date.UTC(2026, 10, 18, 6, minute)).toISOString())

export const standingCases: readonly StoreConformanceCase[] = [
  {
    name: 'a beat of standing items alone forms once for one set of them, and the destination keeps which',
    async run(create) {
      const store = await create()
      const form = async (index: number, set?: string) => {
        const now = at(index * 30)
        const standing = { standingOpen: 1, ...(set === undefined ? {} : { standingSet: set }) }
        const slot = { index, start: now }
        const beat = { destination: ON, slot, now, listLimit: 3, ...standing }
        const answer = await store.formBeat(T1, { ...beat, defaults: DEFAULTS })
        return answer.kind === 'committed' ? answer.value.kind : answer.kind
      }
      const told = async () => {
        const read = await store.destinations(T1, PERSON)
        return read.kind === 'read' ? read.value[0]?.standingTold : read.kind
      }
      assert.equal(await form(1), 'formed')
      assert.equal(await told(), undefined)
      assert.equal(await form(2, 'a'), 'formed')
      assert.equal(await told(), 'a')
      assert.equal(await form(3, 'a'), 'nothing')
      assert.equal(await form(4, 'b'), 'formed')
      assert.equal(await told(), 'b')
      assert.equal(await form(5), 'formed')
      assert.equal(await told(), 'b')
    },
  },
]
