import type { Context } from '@deepseek-ai/cordis'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import type { StopResult } from '../../types.ts'
import { openRegisteredTenants } from '../registered-tenants.ts'
import type { TenantGovernanceHost } from './tenant-host.ts'

/** The start opens the tenants registered before it, one at a time, and awaits none of them:
 * a tenant somebody calls for opens at once, beside the one this is opening. */
export function startAndStop(
  ctx: Context,
  host: Pick<TenantGovernanceHost, 'runtime' | 'close'>,
  sources: { close(): Promise<unknown> },
): { start(): Promise<void>; stop(deadline: number): Promise<StopResult> } {
  const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
  const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
  return {
    async start() {
      void openRegisteredTenants(
        'governance opening',
        {
          listing: () => directory.enumerate({ principal: scanner }),
          open: async tenant => void (await host.runtime(tenant)),
          warn: message => ctx.logger('governance').warn(message),
        },
        1,
      )
    },
    async stop(deadline) {
      const result = await host.close(deadline)
      if (result.kind === 'settled') await sources.close()
      return result
    },
  }
}
