import { tenantCodec } from '@omne-harness/legal-identity'
import {
  answeredHere,
  createPrincipalCalls,
  type PrincipalCallsOptions,
  type SlotAccess,
} from './slot-reads.ts'
import type { Asked } from './types.ts'

/** Calls on the tenant-wide work of one tenant: the process that holds the tenant answers them, under the caller's
 *  principal re-signed there. A tenant nobody holds is taken here first, so two processes never both answer. */
export type TenantCalls<Op extends string> = Readonly<{
  call(op: Op, input: SlotAccess): Promise<Asked<unknown>>
  withdraw(): void
}>

export function createTenantCalls<Op extends string>(
  options: PrincipalCallsOptions<Op>,
): TenantCalls<Op> {
  const calls = createPrincipalCalls(options)
  const { locality, ops } = options
  return {
    async call(op, input) {
      const tenant = tenantCodec.encode(input.tenant)
      if (locality.selfSlot() === undefined || !tenant.ok) return answeredHere(ops, op, input)
      const taken = () => locality.ownsTenant(tenant.value)
      if (await taken()) return answeredHere(ops, op, input)
      const sent = await calls.send({ kind: 'tenant', tenant: tenant.value }, op, input)
      return sent.kind === 'absent' && (await taken()) ? answeredHere(ops, op, input) : sent
    },
    withdraw: () => calls.withdraw(),
  }
}
