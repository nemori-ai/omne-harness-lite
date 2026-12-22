// What a settled call may still be owed: the cost its supplier publishes later, and the products of a job that
// outlived it. Both are asked for on the wakes of the call, and the sooner of their waits is the next one.
import type { TenantId } from '@omne-harness/legal-identity'
import type { ModelDelivery } from '@omne-harness/model-contract'
import type { ModelCommands } from '@omne-harness/model-contract/provider'
import { createCostLookups, type CostLookupsInput } from './cost-lookups.ts'
import { createLateProducts, type LateProductsInput } from './late-products.ts'
import { closureOf, savedResultOf } from './push-custody.ts'
import type { HeldDelivery, ResultPushRecord } from './runtime.ts'

type Access = Readonly<{ principal: unknown; tenant: TenantId }>

type FollowUpPorts = Readonly<{
  push<D extends ModelDelivery>(held: HeldDelivery<D>, access: Access): Promise<HeldDelivery<D>>
  recordLateFact: ModelCommands<unknown>['recordLateFact']
  stopping: AbortSignal
}>

const sooner = (one: number | null, other: number | null): number | null =>
  one === null || other === null ? (one ?? other) : Math.min(one, other)

export function createFollowUps(input: CostLookupsInput & LateProductsInput, ports: FollowUpPorts) {
  const { push, recordLateFact, stopping } = ports
  const costs = createCostLookups(input)
  const jobs = createLateProducts(input)

  /** Late products go to the consumer only once the result that ended the call did, and never after a refusal. */
  async function products(record: ResultPushRecord, access: Access): Promise<number | null> {
    const { origin, acknowledgement, call } = record
    if (origin === null || acknowledgement === 'abandoned') return null
    if (acknowledgement !== 'acknowledged' && savedResultOf(record) === null) return null
    return jobs.step({
      call,
      access,
      origin,
      recordLateFact,
      stopping,
      async deliver(delivery) {
        const held = { delivery, standing: { status: 'pending' }, attempts: 0 } as const
        return closureOf((await push(held, access)).standing)
      },
    })
  }

  return {
    async step(record: ResultPushRecord, access: Access): Promise<number | null> {
      const left = await products(record, access)
      return sooner(left, await costs.step(record.call, access, recordLateFact, stopping))
    },
  }
}
