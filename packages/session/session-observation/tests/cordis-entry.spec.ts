import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/session-observation/cordis')

it('exports the Service, its key and the plugin from ./cordis', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'SessionObservationService',
    'createSessionObservationPlugin',
    'sessionObservationKey',
  ])
  expect(cordis['sessionObservationKey']).toBe('sessionObservation')
})
