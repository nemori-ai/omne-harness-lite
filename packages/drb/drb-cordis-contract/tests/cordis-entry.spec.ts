import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/drb-cordis-contract/cordis')

it('the cordis entry exports the four services, their keys, the point and its helpers', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'DRB_WRITES',
    'DrbChangesService',
    'DrbPortsService',
    'DrbResourcesService',
    'DrbService',
    'RESOURCE_KIND_EXAMPLE',
    'drbChangesKey',
    'drbKey',
    'drbPortsKey',
    'drbResourcesKey',
    'putResourceKind',
    'resourceKindProblem',
    'resourcesOn',
  ])
})
