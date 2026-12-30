import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/interface-access/cordis')

it('the cordis entry exports the plugin and the service of the inspections it provides', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'InterfaceInspectionsService',
    'createInterfaceAccessPlugin',
    'interfaceInspectionsKey',
  ])
})
