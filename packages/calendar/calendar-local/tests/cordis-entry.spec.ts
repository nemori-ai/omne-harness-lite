import { Context, type Plugin } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import {
  CalendarQueryService,
  CalendarSupplyService,
} from '@omne-harness/calendar-cordis-contract/cordis'
import { IndependentSettingsService } from '@omne-harness/assets-cordis-contract/cordis'
import { createSettingsRegistry } from '@omne-harness/settings'
import { calendarEnvironmentSettings } from '@omne-harness/calendar-local'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'

const cordisEntry = await import('@omne-harness/calendar-local/cordis')

it('exports local providers inheriting the unique calendar service definitions', () => {
  const cordis = cordisEntry
  expect(Object.keys(cordis).sort()).toEqual([
    'CalendarLocalQueryProvider',
    'CalendarLocalSupplyProvider',
    'calendarEnvironmentSettingsPlugin',
  ])
  expect(Object.getPrototypeOf(cordis.CalendarLocalQueryProvider)).toBe(CalendarQueryService)
  expect(Object.getPrototypeOf(cordis.CalendarLocalSupplyProvider)).toBe(CalendarSupplyService)
})

it('brings its own environment settings to the independent settings point', async () => {
  const { calendarEnvironmentSettingsPlugin } = cordisEntry
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin({
    name: 'independent-settings',
    inject: ['dynamis'],
    apply(ctx: Context) {
      const registry = createSettingsRegistry({ capacity: 4 })
      new IndependentSettingsService(ctx, registry, tenant => ['tenant', tenant])
    },
  } satisfies Plugin.Object)
  const fiber = root.plugin(calendarEnvironmentSettingsPlugin)
  await fiber.await()
  expect(root.independentSettings.view.list('t1')).toEqual([calendarEnvironmentSettings])
  await fiber.dispose()
  expect(root.independentSettings.view.list('t1')).toEqual([])
})
