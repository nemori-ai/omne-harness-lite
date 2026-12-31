import { expect, it } from 'vitest'
import { RuntimeContextService } from '@omne-harness/runtime-context-cordis-contract/cordis'

const cordisEntry = await import('@omne-harness/runtime-context-cordis/cordis')

it('the cordis entry exports the concrete provider and the plugin factory', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'RuntimeContextProvider',
    'createRuntimeContextPlugin',
  ])
  const { RuntimeContextProvider, createRuntimeContextPlugin } = cordisEntry
  expect(RuntimeContextProvider.prototype).toBeInstanceOf(RuntimeContextService)
  expect(createRuntimeContextPlugin()).toBe(RuntimeContextProvider)
})
