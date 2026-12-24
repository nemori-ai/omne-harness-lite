import { expect, it } from 'vitest'

const cordis = await import('@omne-harness/plugin-ui/cordis')

it('the cordis entry exports the module of the loader, named after the member', () => {
  expect(Object.keys(cordis).sort()).toEqual(['createPluginUiModule', 'createPluginViewModule'])
  expect(cordis.createPluginUiModule().name).toBe('plugin-ui')
})
