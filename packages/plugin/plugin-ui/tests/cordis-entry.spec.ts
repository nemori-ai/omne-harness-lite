import { expect, it } from 'vitest'

const cordis = await import('@omne-harness/plugin-ui/cordis')

it('the cordis entry exports the module of the loader, named after the member, and the key of the plugins that are held and not there', () => {
  expect(Object.keys(cordis).sort()).toEqual([
    'asleepPluginsKey',
    'createPluginUiModule',
    'createPluginViewModule',
  ])
  expect(cordis.createPluginUiModule().name).toBe('plugin-ui')
})
