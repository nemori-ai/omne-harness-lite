import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/schedule-ui/cordis')

it('the cordis entry gives the module factory and its placements only', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'SCHEDULE_PAGE_ID',
    'SCHEDULE_PAGE_ORDER',
    'createScheduleUiModule',
    'scheduleJobTarget',
    'scheduleParts',
    'scheduleTarget',
  ])
  const create = cordis['createScheduleUiModule'] as () => unknown
  expect(create()).toMatchObject({ name: 'schedule-ui' })
})
