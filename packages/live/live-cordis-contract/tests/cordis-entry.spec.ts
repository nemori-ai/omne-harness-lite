import { expect, it } from 'vitest'

it('the cordis entry exports the service of the legs and its key', async () => {
  const cordis = (await import('@omne-harness/live-cordis-contract/cordis')) as Record<
    string,
    unknown
  >
  expect(Object.keys(cordis).sort()).toEqual(['LiveLegsService', 'liveLegsKey'])
  expect(cordis['liveLegsKey']).toBe('liveLegs')
})
