import type { Context } from '@deepseek-ai/cordis'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import type {} from '@omne-harness/media-cordis-contract/cordis'
import { z } from 'zod'
import { runTimeOf } from '../../entry/time.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { defineRow } from '../../row.ts'
import { heldTenants } from '../work-unit/held-tenants.ts'
import { tenantJobsKey, textOf, type TenantJobsService } from '../work-unit/index.ts'
import { heldSweeps, tenantKey, type MediaSweepPorts } from './sweep.ts'
import { HEEDED } from '../work-unit/heeded.ts'

export const mediaSweepConfig = z.strictObject({
  /** How long till a tenant that still has something to delete is swept again; a round that failed waits this long first, then twice as long each time. */
  intervalMs: z.number().int().min(1000).max(2_147_483_647).default(60_000),
  limit: z.number().int().min(1).max(1000).default(100),
})

const INJECTS = [mediaKey, tenantJobsKey]
const RETRY_CAP_ROUNDS = 8

/** The maintainer of media, in the process that holds a tenant's unit: the tenant is swept once when the hold begins; after that when media says it may have something new, when a domain the tenant shares committed in another process, and at the instant its first row expires. A tenant with nothing that can expire is left alone. */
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
      const ports: MediaSweepPorts = {
        custody: () => ctx.get(mediaKey)?.custody,
        limit,
        againMs: intervalMs,
      }
      const sweeps = heldSweeps(runTimeOf(ctx), ports, () => held.tenants(), {
        retryMs: intervalMs,
        retryCapMs: intervalMs * RETRY_CAP_ROUNDS,
        background: true,
        warn: error => logger.warn('the media sweep of a tenant failed: %s', String(error)),
      })
      const held = heldTenants(ctx.get(tenantJobsKey) as TenantJobsService, 'media-sweep', tenant =>
        sweeps.wake(textOf(tenant)),
      )
      ctx.effect(() => {
        const unlisten = ctx.on('media-cordis-contract/maintenance', tenant => {
          const key = tenantKey(tenant)
          if (key !== null) sweeps.wake(key)
        })
        return () => {
          unlisten()
          held.withdraw()
          sweeps.stop()
        }
      }, 'media-sweep.rounds')
      ctx.inject([localityKey], function mediaSweepNoticed(child) {
        const locality = child.get(localityKey) as Locality
        const signal = locality.signal('media-sweep.noticed', { participants: HEEDED.MEDIA })
        const unsub = signal.subscribe(sweeps.wake)
        child.effect(
          () => () => {
            unsub()
            signal.withdraw()
          },
          'media-sweep.noticed',
        )
      })
    },
  },
})
