import type { Context } from '@deepseek-ai/cordis'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import type {} from '@omne-harness/media-cordis-contract/cordis'
import { rested } from '@omne-harness/time-source'
import { z } from 'zod'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { runTimeOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import { sweepTenant, tenantKey, tenantsToSweep, type MediaSweepPorts } from './sweep.ts'

export const mediaSweepConfig = z.strictObject({
  /** How long till a tenant that still has something to delete is swept again; a round that failed waits this long first, then twice as long each time. */
  intervalMs: z.number().int().min(1000).max(2_147_483_647).default(60_000),
  limit: z.number().int().min(1).max(1000).default(100),
})

const INJECTS = [mediaKey, tenantDomainsKey, TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY]
const RETRY_CAP_ROUNDS = 8

/** The maintainer of media: every tenant is swept once at the start; after that a tenant is swept when media says it may have something new, and at the instant its first row expires. A tenant with nothing that can expire is left alone. */
export const mediaSweepRow = defineRow({
  row: 'media-sweep',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: INJECTS, sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'media-sweep',
    inject: INJECTS,
    Config: mediaSweepConfig,
    apply(ctx: Context, raw: unknown) {
      const { intervalMs, limit } = mediaSweepConfig.parse(raw)
      const logger = ctx.logger('media-sweep')
      const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
      const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
      const ports: MediaSweepPorts = {
        custody: () => ctx.get(mediaKey)?.custody,
        limit,
        againMs: intervalMs,
      }
      const warned = <T>(what: string, round: Promise<T>): Promise<T> =>
        round.catch((error: unknown) => {
          logger.warn('%s: %s', what, String(error))
          throw error
        })
      ctx.effect(() => {
        const waits = {
          retryMs: intervalMs,
          retryCapMs: intervalMs * RETRY_CAP_ROUNDS,
          background: true,
        }
        const time = runTimeOf(ctx)
        const tenants = rested<string>(
          time,
          tenant => warned('the media sweep of a tenant failed', sweepTenant(ports, tenant)),
          waits,
        )
        const start = rested<'start'>(
          time,
          async () => {
            const listing = () => directory.enumerate({ principal: scanner })
            for (const tenant of await warned(
              'the media sweep has not started',
              tenantsToSweep(listing),
            ))
              tenants.wake(tenant)
            return 'rest'
          },
          waits,
        )
        start.wake('start')
        const unlisten = ctx.on('media-cordis-contract/maintenance', tenant => {
          const key = tenantKey(tenant)
          if (key !== null) tenants.wake(key)
        })
        return () => {
          unlisten()
          start.stop()
          tenants.stop()
        }
      }, 'media-sweep.rounds')
    },
  },
})
