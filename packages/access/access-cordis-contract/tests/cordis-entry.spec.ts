import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/access-cordis-contract/cordis')

it('exports the registry service, the in-process calls service, the credential calls service, their keys and defineAccessPlugin', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'AccessCallsService',
    'AccessRegistryService',
    'ProtocolCallsService',
    'accessCallsKey',
    'accessRegistryKey',
    'defineAccessPlugin',
    'protocolCallsKey',
  ])
  expect(cordis['accessRegistryKey']).toBe('accessRegistry')
  expect(cordis['accessCallsKey']).toBe('accessCalls')
  expect(cordis['protocolCallsKey']).toBe('protocolCalls')
})
