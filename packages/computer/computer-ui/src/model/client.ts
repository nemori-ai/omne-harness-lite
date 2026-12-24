import type { computerProtocol } from '@omne-harness/computer-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { Heard } from '@omne-harness/ui-kit'

export type ComputerClient = ClientOf<typeof computerProtocol>

/** Whenever the windows of a tenant may be others. */
export const windowsHeard = (client: ComputerClient, tenant: TenantId): Heard =>
  new Heard(signal => client.observe['observe-desktop']({ tenant }, { signal }))
