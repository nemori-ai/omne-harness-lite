import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { ScheduleFeatureInfoSchema, type ScheduleFeature } from '@omne-harness/schedule-contract'
import {
  declareScheduleFeatures,
  placeScheduleFeature,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { featureSource } from '../../../src/rows/schedule/carriers.ts'
import { fixtureTenant } from '../../entry/support.ts'

const text = tenantCodec.encode(fixtureTenant('a'))
if (!text.ok) throw new Error('fixture tenant')
const tenant = { kind: 'tenant', tenantId: text.value, ownerId: 'owner:a' } as const
const system = { kind: 'system', systemScopeRef: 'system:schedule' } as const
const tea: ScheduleFeature = {
  ...ScheduleFeatureInfoSchema.parse({
    name: 'tea.daily',
    version: 1,
    title: 'Daily tea',
    description: 'Reminds to make tea',
    controllable: true,
    parameters: {},
    staggerWindowMs: 0,
    policyVersion: 'p1',
  }),
  template: () => {
    throw new Error('not asked here')
  },
}

describe('the system features a schedule owner reads', () => {
  it('are unreadable before the point is declared, empty as the release declares it, and a deployment feature for tenants and the system', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    const source = featureSource(root)
    const before = [source.list(tenant), source.lookup('tea.daily', tenant)]
    const release = root.plugin({
      name: 'release',
      inject: ['dynamis'],
      apply: ctx => declareScheduleFeatures(ctx),
    })
    await release
    const empty = [source.list(tenant), source.lookup('tea.daily', system)]
    await root.plugin({
      name: 'tea',
      inject: ['dynamis'],
      apply: ctx => placeScheduleFeature(ctx, tea),
    })
    expect({
      before,
      empty,
      put: [
        source.list(tenant),
        source.lookup('tea.daily', tenant),
        source.lookup('tea.daily', system),
      ],
    }).toEqual({
      before: ['unreadable', 'unreadable'],
      empty: [[], 'absent'],
      put: [[tea], tea, tea],
    })
  })
})
