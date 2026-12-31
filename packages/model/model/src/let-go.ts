// What the driver holds in this process for a call that the host will not drive again until a new wake.
import type { TenantId } from '@omne-harness/legal-identity'
import type { ModelCallId, Reply } from '@omne-harness/model-contract'
import {
  isUnreadable,
  type ModelInstanceHost,
  type Publication,
} from '@omne-harness/model-contract/provider'
import { keyOf, onKeyOf } from './call-key.ts'
import type { createHeldSends } from './held-sends.ts'

type Call = Readonly<{ tenant: TenantId; call: ModelCallId }>
type Held<P> = ReturnType<typeof createHeldSends<P>>
type Holdings<P> = Readonly<{
  held: Held<P>
  activities: Map<
    string,
    Readonly<{ publication: Publication; stage: Parameters<Held<P>['settle']>[1] }>
  >
  instances: Pick<ModelInstanceHost<P>, 'withdraw'>
  ended(input: Call): void
}>

export function createLetGo<P>({ held, activities, instances, ended }: Holdings<P>) {
  /** Gives back the held send, the activity and its publication. */
  async function letGo(target: Call): Promise<void> {
    const key = keyOf(target)
    if (!key) return
    await held.release(target)
    const active = activities.get(key)
    activities.delete(key)
    if (active) await instances.withdraw(active.publication)
  }
  return {
    letGo,
    released: onKeyOf(key => activities.delete(key)),
    /** After a drive. Nothing can be written on a call whose stored rows do not read: this process gives it up. */
    async afterDrive(input: Call, ran: Awaited<Reply<void>>): Promise<void> {
      await held.settle(input, activities.get(keyOf(input) ?? '')?.stage, ran)
      if (!('failure' in ran && isUnreadable(ran.failure))) return
      ended(input)
      await letGo(input)
    },
  }
}
