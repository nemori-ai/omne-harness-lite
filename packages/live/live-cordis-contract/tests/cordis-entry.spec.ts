import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/live-cordis-contract/cordis')

it('the cordis entry exports the service of the legs and its key', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'INTAKE_SOURCE_EXAMPLE',
    'LiveLegsService',
    'declareIntakeSources',
    'intakeSourcesContract',
    'intakeSourcesOn',
    'liveLegsKey',
    'putIntakeSource',
  ])
  expect(cordis['liveLegsKey']).toBe('liveLegs')
})
