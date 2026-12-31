import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/usage-cordis-contract/cordis')

it('exports the three usage services and their keys', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'USAGE_SOURCES_POINT',
    'UsageService',
    'UsageSessionScopeService',
    'UsageSourcesService',
    'usageKey',
    'usageSessionScopeKey',
    'usageSourcesKey',
  ])
  expect([cordis['usageKey'], cordis['usageSourcesKey'], cordis['usageSessionScopeKey']]).toEqual([
    'usage',
    'usageSources',
    'usageSessionScope',
  ])
})
