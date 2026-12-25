import { expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { AssetTarget } from '@omne-harness/settings'
import {
  settingsHeldTarget,
  settingsHoldingOf,
} from '../../../src/rows/governance/tenant-settings-service.ts'
import type { TenantAssetsAccess } from '../../../src/rows/governance/tenant-runtime.ts'
import { fixtureTenant } from '../../entry/support.ts'

const A = fixtureTenant('a')
const encoded = tenantCodec.encode(A)
if (!encoded.ok) throw new Error('fixture: tenant text')
const TENANT = encoded.value
const TARGET: AssetTarget = { kind: 'asset', holdingRef: 'test.gadget.one', scopeRef: TENANT }
const GADGET = { category: 'gadget', name: 'one' }

type Answer = Awaited<ReturnType<TenantAssetsAccess['readHolding']>>

function holding(state: 'held' | 'removed', declared = false): Answer {
  return {
    kind: 'holding',
    holding: { ...GADGET, holdingRef: TARGET.holdingRef, scopeRef: TENANT, state },
    selected: declared ? { definitionRef: { providerId: 'p', definitionId: 'd' } } : null,
  } as unknown as Answer
}

function world(answer: Answer | undefined) {
  const reads: unknown[] = []
  const host = {
    async assets(tenantRef: string): Promise<TenantAssetsAccess | undefined> {
      reads.push(tenantRef)
      return answer === undefined
        ? undefined
        : {
            async readHolding(input) {
              reads.push(input)
              return answer
            },
            async readHeldCapability(input) {
              reads.push(input)
              return answer
            },
          }
    },
  }
  return { holdingOf: settingsHoldingOf(host), heldTarget: settingsHeldTarget(host), reads }
}

it('a held holding names its own category and name, read for the tenant of the request', async () => {
  const w = world(holding('held'))
  expect(await w.holdingOf(A, TARGET)).toEqual(GADGET)
  expect(w.reads).toEqual([TENANT, { holdingRef: 'test.gadget.one', scopeRef: TENANT }])
})

it('a holding that is removed or absent has no asset', async () => {
  expect(await world(holding('removed')).holdingOf(A, TARGET)).toBeUndefined()
  expect(await world({ kind: 'absent' }).holdingOf(A, TARGET)).toBeUndefined()
})

it('a holding that cannot be read, or a tenant whose assets are not open, throws', async () => {
  await expect(
    world({ kind: 'rejected', reason: 'unavailable' }).holdingOf(A, TARGET),
  ).rejects.toThrow(/the holding cannot be read: unavailable/)
  await expect(world(undefined).holdingOf(A, TARGET)).rejects.toThrow(
    /the assets of the tenant are unavailable/,
  )
})

it('the target of an asset is found by its capability in one read, when its version declares settings', async () => {
  const w = world(holding('held', true))
  expect(await w.heldTarget(A, GADGET)).toEqual(TARGET)
  expect(w.reads).toEqual([TENANT, { capability: GADGET }])
  expect(await world(holding('held')).heldTarget(A, GADGET)).toBeUndefined()
  expect(await world(holding('removed', true)).heldTarget(A, GADGET)).toBeUndefined()
  expect(await world({ kind: 'absent' }).heldTarget(A, GADGET)).toBeUndefined()
  await expect(
    world({ kind: 'rejected', reason: 'unavailable' }).heldTarget(A, GADGET),
  ).rejects.toThrow(/the holding cannot be read: unavailable/)
})
