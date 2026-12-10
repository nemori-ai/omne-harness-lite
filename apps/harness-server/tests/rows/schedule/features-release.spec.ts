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

describe('the system features of the release', () => {
  it(
    'the release declares schedule.features and puts none: a tenant reads an empty catalog, not an unreadable one',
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
        }).toEqual({ listing: 'read', catalog: [] })
      })
      expect(exitCode).toBe(0)
    },
  )
})
