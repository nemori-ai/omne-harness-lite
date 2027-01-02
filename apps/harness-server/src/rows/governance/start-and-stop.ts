import type { Context } from '@deepseek-ai/cordis'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import type { StopResult } from '../../types.ts'
import { registeredTenants, tenantOpeningQueue } from '../registered-tenants.ts'
import { tenantRegistrationsKey } from '../tenant-registrations.ts'
import type { TenantGovernanceHost } from './tenant-host.ts'

/** One queue opens the tenants registered before the start and each one registered after it; the
 * start awaits none, and a tenant somebody calls for opens at once, beside the one being opened. */
const LABEL = 'governance opening'

export function startAndStop(
  ctx: Context,
  host: Pick<TenantGovernanceHost, 'runtimeAtOnce' | 'close'>,
  sources: { close(): Promise<unknown> },
): { start(): Promise<void>; stop(deadline: number): Promise<StopResult> } {
  const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
  const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
  const warn = (message: string) => ctx.logger('governance').warn(message)
  const queue = tenantOpeningQueue(LABEL, {
    open: async tenant => void (await host.runtimeAtOnce(tenant)),
    warn,
  })
  let unsubscribe: (() => void) | undefined
  return {
    async start() {
      // Listening first: a tenant registered while the listing is read is in one of the two.
      unsubscribe = ctx.get(tenantRegistrationsKey)?.subscribe(queue.add)
      const listing = () => directory.enumerate({ principal: scanner })
      void registeredTenants(LABEL, { listing, warn }).then(tenants => tenants.forEach(queue.add))
    },
    async stop(deadline) {
      queue.stop()
      unsubscribe?.()
      const result = await host.close(deadline)
      if (result.kind === 'settled') await sources.close()
      return result
    },
  }
}
