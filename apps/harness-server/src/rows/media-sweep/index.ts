import type { Context } from '@deepseek-ai/cordis'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import { z } from 'zod'
import { defineRow } from '../../row.ts'
import { tenantJobsKey, type TenantJobsService } from '../work-unit/index.ts'
import { sweepTenant } from './sweep.ts'

export const mediaSweepConfig = z.strictObject({
  intervalMs: z.number().int().min(1000).max(2_147_483_647).default(60_000),
  limit: z.number().int().min(1).max(1000).default(100),
})

const INJECTS = [mediaKey, tenantJobsKey]

/** The maintainer of media: the tenant unit runs one sweep for each tenant it holds, at the start and then per interval. */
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
      const jobs = ctx.get(tenantJobsKey) as TenantJobsService
      jobs.contribute({
        key: 'media-sweep',
        intervalMs,
        run: tenant => sweepTenant({ custody: () => ctx.get(mediaKey)?.custody, limit }, tenant),
      })
    },
  },
})
