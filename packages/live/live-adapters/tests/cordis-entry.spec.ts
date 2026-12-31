import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/live-adapters/cordis')

it('the cordis entry exports the providers and the plugin of the sources', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'LiveFrontService',
    'LiveHandshakeProvider',
    'LiveLegsProvider',
    'liveFrontKey',
    'liveSourcesPlugin',
  ])
})
