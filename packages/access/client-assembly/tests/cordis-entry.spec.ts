import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/client-assembly/cordis')

it('exports the connection plugin, the protocol client plugin and the service name', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'ConnectionService',
    'connectionPlugin',
    'defineProtocolClient',
    'protocolServiceName',
  ])
})
