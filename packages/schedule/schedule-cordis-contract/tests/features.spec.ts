import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { ScheduleFeatureInfoSchema, type ScheduleFeature } from '@omne-harness/schedule-contract'
import {
  SCHEDULE_FEATURES_POINT,
  declareScheduleFeatures,
  placeScheduleFeature,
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
const places = (name: string, ...features: ScheduleFeature[]) => ({
  name,
  inject: ['dynamis'],
  apply: (ctx: Context) => {
    for (const one of features) placeScheduleFeature(ctx, one)
  },
})

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  const owner = root.plugin({
    name: 'schedule',
    inject: ['dynamis'],
    apply: declareScheduleFeatures,
  })
  await owner
  return { root, owner, read: scheduleFeaturesOn(root.dynamis, scopeOf) }
}
const names = (found: readonly ScheduleFeature[] | 'unreadable') =>
  found === 'unreadable' ? found : found.map(one => one.name).sort()

describe('the point schedule.features', () => {
  it('declared by its owner and empty: an empty catalog, an unknown name absent; undeclared: unreadable', async () => {
    const { read, owner } = await tree()
    const declared = [read.list('t1'), read.lookup('tea.daily', 't1')]
    await owner.dispose()
    expect([...declared, read.list('t1')]).toEqual([[], 'absent', 'unreadable'])
  })
  it('two rows each place one feature: both are there for any tenant; a row that unloads takes only its own', async () => {
    const { root, read } = await tree()
    const tea = feature('tea.daily')
    const idle = feature('drb.idle-check', 'Idle check')
    const first = root.plugin(places('tea row', tea))
    await first
    await root.plugin(places('drb row', idle))
    const both = [
      names(read.list('t1')),
      read.lookup('tea.daily', 't2'),
      read.lookup('drb.idle-check', 't1'),
    ]
    await first.dispose()
    expect([...both, names(read.list('t1'))]).toEqual([
      ['drb.idle-check', 'tea.daily'],
      tea,
      idle,
      ['drb.idle-check'],
    ])
  })
  it('a name with two different features is absent, and so is an item that is no feature', async () => {
    const { root, read } = await tree()
    await root.plugin(places('first', feature('tea.daily')))
    await root.plugin(
      places('second', feature('tea.daily', 'Other tea'), { ...feature('x.bad'), version: 0 }),
    )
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
