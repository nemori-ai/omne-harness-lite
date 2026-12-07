import type { Context } from '@deepseek-ai/cordis'
import type { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SqlStorage, TenantDomains } from '@omne-harness/sql-contract'
import { storageKey, tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { every } from '@omne-harness/time-source'
import { z } from 'zod'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { runTimeOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import { tenantUnitOf } from '../../unit-gate.ts'
import {
  beatTenantJobs,
  TenantJobsService,
  tenantJobsKey,
  tenantJobsOf,
  type TenantJobPorts,
} from './tenant-jobs.ts'

export { tenantJobsKey, TenantJobsService, tenantJobsOf } from './tenant-jobs.ts'

export const workUnitConfig = z.strictObject({
  tickMs: z.number().int().min(1000).max(2_147_483_647).default(15_000),
})

const INJECTS = [storageKey, tenantDomainsKey, TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY, dynamisKey]

/** The tenants the directory lists now; none when it cannot say. */
export async function tenantsOf(directory: TenantDomains<unknown>, scanner: unknown) {
  const listing = await directory.enumerate({ principal: scanner }).catch(() => null)
  if (listing?.kind !== 'ready') return []
  return listing.entries.flatMap(({ tenant, domain }): TenantId[] => {
    const parsed = tenantCodec.parse(tenant)
    return domain.scope.kind === 'tenant' && parsed.ok ? [parsed.value] : []
  })
}

/** Which process runs the tenant-wide work: the one that holds the tenant unit, and only it. */
export const workUnitRow = defineRow({
  row: 'work-unit',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [tenantJobsKey], injects: INJECTS, sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'work-unit',
    inject: INJECTS,
    Config: workUnitConfig,
    apply(ctx: Context, raw: unknown) {
      const { tickMs } = workUnitConfig.parse(raw)
      new TenantJobsService(ctx)
      const logger = ctx.logger('work-unit')
      const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
      const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
      const unit = tenantUnitOf(ctx.get(storageKey) as SqlStorage)
      const tree = ctx.get(dynamisKey) as DynamisService
      const ran = new Map<string, number>()
      let running = false
      const beat = () => {
        if (running) return
        running = true
        const ports: TenantJobPorts = {
          jobs: () => tenantJobsOf(tree),
          tenants: () => tenantsOf(directory, scanner),
          hold: async tenant => {
            // Without a unit gate this storage is one process's own: the tenant unit is this process's.
            if (unit === undefined) return 'held'
            const encoded = tenantCodec.encode(tenant)
            if (!encoded.ok) return 'unavailable'
            const answer = await unit.hold(encoded.value)
            return answer.kind === 'held'
              ? 'held'
              : answer.kind === 'elsewhere'
                ? 'elsewhere'
                : 'unavailable'
          },
          now: () => runTimeOf(ctx).now(),
          ran,
          log: line => logger.info(line),
          warn: line => logger.warn(line),
        }
        void beatTenantJobs(ports).finally(() => {
          running = false
        })
      }
      ctx.effect(() => {
        const time = runTimeOf(ctx)
        const first = time.after(0, beat, { background: true })
        const periodic = every(time, tickMs, beat, { background: true })
        return () => {
          first()
          periodic()
        }
      }, 'work-unit.beat')
    },
  },
})
