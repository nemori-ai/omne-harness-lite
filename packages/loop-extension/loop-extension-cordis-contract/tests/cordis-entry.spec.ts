import { expect, it } from 'vitest'
import {
  BuiltinExtensionsService,
  EnabledExtensionsViewsService,
  ExtensionSourcesService,
  RunLocationsService,
  loopExtensionBuiltinsKey,
  loopExtensionRunLocationsKey,
  loopExtensionSourcesKey,
  loopExtensionViewsKey,
} from '@omne-harness/loop-extension-cordis-contract/cordis'

const cordisEntry = await import('@omne-harness/loop-extension-cordis-contract/cordis')

it('writes each service key once, on its abstract Service, and exports a constant equal to it', () => {
  expect(EnabledExtensionsViewsService.provide).toBe('loopExtensionViews')
  expect(loopExtensionViewsKey).toBe(EnabledExtensionsViewsService.provide)
  expect(BuiltinExtensionsService.provide).toBe('loopExtensionBuiltins')
  expect(loopExtensionBuiltinsKey).toBe(BuiltinExtensionsService.provide)
  expect(ExtensionSourcesService.provide).toBe('loopExtensionSources')
  expect(loopExtensionSourcesKey).toBe(ExtensionSourcesService.provide)
  expect(RunLocationsService.provide).toBe('loopExtensionRunLocations')
  expect(loopExtensionRunLocationsKey).toBe(RunLocationsService.provide)
})

it('exports the four Service classes, the four key constants, the point of the category and the point of builtin implementations with its plugin', () => {
  const cordis: Record<string, unknown> = cordisEntry
  expect(Object.keys(cordis).sort()).toEqual([
    'BuiltinExtensionsService',
    'EnabledExtensionsViewsService',
    'ExtensionSourcesService',
    'LOOP_EXTENSION_BUILTINS_POINT',
    'RunLocationsService',
    'loopExtensionBuiltinsKey',
    'loopExtensionBuiltinsPlugin',
    'loopExtensionRunLocationsKey',
    'loopExtensionSourcesKey',
    'loopExtensionViewsKey',
    'loopExtensionsPoint',
  ])
})
