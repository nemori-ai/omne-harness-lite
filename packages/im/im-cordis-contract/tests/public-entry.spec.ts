import { expect, it } from 'vitest'

const cordis = await import('@omne-harness/im-cordis-contract/cordis')

it('exports the service definition under its key, and how the platforms of a tenant are read', () => {
  expect(cordis.ImExchangesService.provide).toBe(cordis.imExchangesKey)
  expect(Object.keys(cordis).toSorted()).toEqual([
    'ImExchangesService',
    'imExchangesKey',
    'imPointsPlugin',
    'providersFor',
  ])
})
