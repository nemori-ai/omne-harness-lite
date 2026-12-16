import { tenantCodec } from '@omne-harness/legal-identity'
import {
  answeredHere,
  createPrincipalCalls,
  type PrincipalCallsOptions,
  type SlotAccess,
} from './slot-reads.ts'
import type { Asked } from './types.ts'

/** Calls on one session: the process that holds the session answers them, under the caller's principal re-signed there. */
export type SessionCalls<Op extends string> = Readonly<{
  call(op: Op, input: SlotAccess & Readonly<{ session: string }>): Promise<Asked<unknown>>
  withdraw(): void
}>

export function createSessionCalls<Op extends string>(
  options: PrincipalCallsOptions<Op>,
): SessionCalls<Op> {
  const calls = createPrincipalCalls(options)
  return {
    async call(op, input) {
      const tenant = tenantCodec.encode(input.tenant)
      if (options.locality.selfSlot() === undefined || !tenant.ok)
        return answeredHere(options.ops, op, input)
      const unit = { kind: 'session', tenant: tenant.value, session: input.session } as const
      const sent = await calls.send(unit, op, input)
      return sent.kind === 'absent' ? answeredHere(options.ops, op, input) : sent
    },
    withdraw: () => calls.withdraw(),
  }
}
