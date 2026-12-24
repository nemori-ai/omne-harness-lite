import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-observation')

it('exports exactly the declared root runtime surface', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DEFAULT_LOCATE_PAGES',
    'DEFAULT_OBSERVATION_REFRESH_POLICY',
    'INTERVAL_FLOOR',
    'createSessionObservation',
  ])
})
