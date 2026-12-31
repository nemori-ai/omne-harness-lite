import { expect, it } from 'vitest'

const cordisEntry = await import('../src/cordis.tsx')

it('the cordis entry gives the module factory, the example module, the two points and the place names', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual(
    [
      'USAGE_IN_SESSION',
      'USAGE_PAGE',
      'USAGE_PRESENTATION',
      'USAGE_STATUS',
      'USAGE_WIDGET',
      'createUsageUiModule',
      'memoryLayoutStore',
      'usageExampleModule',
      'usageParts',
      'usagePresentation',
      'usageWidget',
    ].sort(),
  )
})
