import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/utc-instant')

it('the public entry exports exactly the accepted runtime names', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'compareInstants',
    'encodeDuration',
    'encodeInstant',
    'leapSecondData',
    'parseDuration',
    'parseInstant',
    'readLeapSecondData',
  ])
})
