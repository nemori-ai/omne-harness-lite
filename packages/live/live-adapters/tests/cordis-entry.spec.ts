import { expect, it } from 'vitest'

it('the cordis entry exports the providers and the plugin of the sources', async () => {
  const cordis = (await import('@omne-harness/live-adapters/cordis')) as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'LiveFrontService',
    'LiveHandshakeProvider',
    'LiveLegsProvider',
    'liveFrontKey',
    'liveSourcesPlugin',
  ])
})
