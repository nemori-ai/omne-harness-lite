import type { browserProtocol } from '@omne-harness/browser-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { Heard } from '@omne-harness/ui-kit'

export type BrowserClient = ClientOf<typeof browserProtocol>

/** Whenever the tabs of a tenant may be others. */
export const tabsHeard = (client: BrowserClient, tenant: TenantId): Heard =>
  new Heard(signal => client.observe['observe-browser']({ tenant }, { signal }))
