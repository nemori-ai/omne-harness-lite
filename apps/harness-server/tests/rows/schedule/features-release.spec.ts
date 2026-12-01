// @module-tag slow
import { describe, expect, it } from 'vitest'
import { list } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  SCHEDULE_FEATURES_POINT,
  scheduleFeaturesOn,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { tenantText } from '../../../src/entry/tenant-scope.ts'
import { scheduleTenantScope } from '../../../src/rows/schedule/carriers.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'
import { DRB_IDLE_FEATURE } from '../../../src/rows/drb/idle-check.ts'
import { DRB_SETTLE_FEATURE } from '../../../src/rows/drb/settle-retry.ts'

describe('the system features of the release', () => {
  it(
    'the release declares schedule.features and puts two, the idle check and the settle retry of DRB: a tenant reads them, not controllable',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
        const { tenant } = tree.registrar()
        const text = tenantText(tenant)
        const dynamis = tree.scope.get(dynamisKey) as DynamisService
        const listing = list(
          dynamis.registry(),
          SCHEDULE_FEATURES_POINT,
          null,
          scheduleTenantScope(text),
        )
        expect({
          listing: listing.kind,
          catalog: scheduleFeaturesOn(dynamis, scheduleTenantScope).list(text),
        }).toEqual({ listing: 'read', catalog: [DRB_IDLE_FEATURE, DRB_SETTLE_FEATURE] })
      })
      expect(exitCode).toBe(0)
    },
  )
})
