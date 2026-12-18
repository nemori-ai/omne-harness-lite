// What the driver holds in this process for a call that the host will not drive again until a new wake.
import type { TenantId } from '@omne-harness/legal-identity'
import type { ModelCallId } from '@omne-harness/model-contract'
import type { ModelInstanceHost, Publication } from '@omne-harness/model-contract/provider'
import { keyOf } from './call-key.ts'

type Call = Readonly<{ tenant: TenantId; call: ModelCallId }>
type Holdings = Readonly<{
  held: Readonly<{ release(input: Call): Promise<void> }>
  activities: Map<string, Readonly<{ publication: Publication }>>
  instances: Pick<ModelInstanceHost<unknown>, 'withdraw'>
}>

/** Gives back the held send, the activity and its publication. */
export async function letGoOf(holdings: Holdings, target: Call): Promise<void> {
  const key = keyOf(target)
  if (!key) return
  await holdings.held.release(target)
  const active = holdings.activities.get(key)
  holdings.activities.delete(key)
  if (active) await holdings.instances.withdraw(active.publication)
}
