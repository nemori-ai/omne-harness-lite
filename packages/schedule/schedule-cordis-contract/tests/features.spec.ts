import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { ScheduleFeatureInfoSchema, type ScheduleFeature } from '@omne-harness/schedule-contract'
import {
  SCHEDULE_FEATURES_POINT,
  putScheduleFeatures,
  scheduleFeaturesOn,
} from '@omne-harness/schedule-cordis-contract/cordis'

const feature = (name: string, title = 'Tea'): ScheduleFeature => ({
  ...ScheduleFeatureInfoSchema.parse({
    name,
    version: 1,
    title,
    description: 'Reminds to make tea',
    controllable: true,
    parameters: {},
    staggerWindowMs: 0,
    policyVersion: 'p1',
  }),
  template: () => {
    throw new Error('not asked here')
  },
})
const scopeOf = (tenant: string) => ['tenant', tenant] as const

async function tree(features: readonly ScheduleFeature[]) {
  const root = new Context()
  await root.plugin(DynamisService)
  const fork = root.plugin({
    name: 'features',
    inject: ['dynamis'],
    apply: ctx => putScheduleFeatures(ctx, features),
  })
  await fork
  return { root, fork, read: scheduleFeaturesOn(root.dynamis, scopeOf) }
}

describe('the point schedule.features', () => {
  it('an empty point answers an empty catalog, and an unknown name is absent', async () => {
    const { read } = await tree([])
    expect([read.list('t1'), read.lookup('tea.daily', 't1')]).toEqual([[], 'absent'])
  })
  it('reads a feature put for the deployment from any tenant, and loses it when its plugin unloads', async () => {
    const tea = feature('tea.daily')
    const { read, fork } = await tree([tea])
    const before = [read.list('t1'), read.lookup('tea.daily', 't2')]
    await fork.dispose()
    expect([...before, read.list('t1')]).toEqual([[tea], tea, 'unreadable'])
  })
  it('a name with two different features is absent, and so is an item that is no feature', async () => {
    const { root, read } = await tree([feature('tea.daily')])
    await root.plugin({
      name: 'second',
      inject: ['dynamis'],
      apply: ctx =>
        putScheduleFeatures(ctx, [
          feature('tea.daily', 'Other tea'),
          { ...feature('x.bad'), version: 0 },
        ]),
    })
    expect([read.lookup('tea.daily', 't1'), read.lookup('x.bad', 't1'), read.list('t1')]).toEqual([
      'absent',
      'absent',
      [],
    ])
  })
  it('is declared under its name', () => {
    expect(SCHEDULE_FEATURES_POINT).toEqual('schedule.features')
  })
})
