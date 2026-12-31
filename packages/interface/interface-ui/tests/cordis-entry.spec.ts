import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/interface-ui/cordis')

it('the cordis entry exports the interface module', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual(['createInterfaceUiModule'])
})
