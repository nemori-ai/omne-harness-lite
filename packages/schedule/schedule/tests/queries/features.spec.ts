import { describe, expect, it } from 'vitest'
import { ScheduleFeatureInfoSchema } from '@omne-harness/schedule-contract'
import { createScheduleQueryApplication as create } from '@omne-harness/schedule'
import { context, fixture } from './fixtures.ts'

const info = ScheduleFeatureInfoSchema.parse({
  name: 'tea.daily',
  version: 1,
  title: 'Daily tea',
  description: 'Reminds to make tea',
  controllable: true,
  parameters: {},
  staggerWindowMs: 0,
  policyVersion: 'p1',
})

describe('the catalog of system features', () => {
  it('answers what is on the point without templates, an empty point as an empty catalog, an unreadable point as an error', async () => {
    const answers = []
    for (const found of [[{ ...info, template: () => null as never }], [], 'unreadable'] as const) {
      const { dependencies } = fixture()
      const features = { ...dependencies.features, list: () => found }
      answers.push(await create({ ...dependencies, features }).queries.features(context, {}))
    }
    expect(
      answers.map(answer => (answer.kind === 'ok' ? answer.value : answer.error.code)),
    ).toEqual([{ features: [info] }, { features: [] }, 'dependency_blocked'])
  })
})
